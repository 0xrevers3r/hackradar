/* =====================================================================
   HackRadar — Realtime (integración en línea): mensajes en vivo,
   "escribiendo…", presencia y notas.
   =====================================================================
   Usa el cliente del navegador (`src/lib/supabase/client.ts`, anon
   key + RLS): Realtime solo entrega a cada usuario lo que sus
   políticas de SELECT ya le permiten leer. Las tablas `messages`,
   `room_messages` y `community_messages` entran en la publicación
   `supabase_realtime` con la migración 007, `conversation_participants`
   con la 017 y `notes` con la 020; sin esas migraciones, las
   suscripciones se quedan esperando y no llega nada en vivo (la app
   sigue funcionando con lectura normal).

   LA CAUSA DE "HAY QUE RECARGAR PARA VER EL MENSAJE" (2026-12-11):
   realtime-js devuelve el canal EXISTENTE cuando se pide un tema ya
   creado (`channel(topic)` reutiliza por tema), y añadir callbacks
   `postgres_changes`/`presence` a un canal ya suscrito lanza error.
   El hilo pedía el tema `conversation:<id>` primero para el
   broadcast de "escribiendo…" (y se suscribía) y después para los
   mensajes: la segunda llamada recibía el mismo canal ya suscrito,
   `.on('postgres_changes', …)` lanzaba, el error quedaba tragado en
   el try/catch y nunca había suscripción de mensajes. El
   "escribiendo…" sí funcionaba; los mensajes solo aparecían al
   recargar. Reglas desde entonces:
   - Cada propósito tiene su propio tema (`dm-messages:`, `dm-typing:`,
     `dm-inbox:`, `notes-feed:`, `presence:`…), nunca compartido
     entre broadcast/presencia y postgres_changes.
   - Las suscripciones postgres_changes usan tema único por instancia:
     el nombre no necesita coincidir entre clientes y así ninguna
     remontada (StrictMode, cambio de conversación) puede chocar con
     un canal anterior aún cerrándose.
   - Broadcast (typing) y presencia SÍ necesitan tema determinista
     (emisor y receptor deben coincidir): se gestionan como canal
     compartido con contador de referencias, bindings añadidos una
     sola vez antes de subscribe() y limpieza al llegar a cero.
   - Cada suscripción devuelve su cleanup: hay que llamarlo al
     desmontar el componente (si no, el canal queda abierto).
   - Al (re)suscribirse se avisa con onResync para que el componente
     relea y cubra lo que haya llegado mientras no había canal.
   - Si Realtime no conecta (sin proyecto configurado, sin red, o
     la migración sin aplicar), nada de esto rompe la app.
   ===================================================================== */

import { createClient } from "@/lib/supabase/client";
import type { SupabaseClient, RealtimeChannel } from "@supabase/supabase-js";
import type { Message, RoomMessage } from "@/lib/types";

/** Un solo cliente compartido para todos los canales de esta capa. */
let sharedClient: SupabaseClient | null = null;

function getClient(): SupabaseClient | null {
  try {
    if (!sharedClient) sharedClient = createClient();
    return sharedClient;
  } catch {
    return null;
  }
}

/** Realtime no existe sin proyecto: con los valores neutros del
 *  cliente (sin NEXT_PUBLIC_SUPABASE_URL) no se suscribe nada. */
function isRealtimeAvailable(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  return url !== "" && !url.includes("placeholder");
}

/** Cleanup que no hace nada (para cuando no se pudo suscribir). */
function noopCleanup(): () => void {
  return () => {};
}

/** Tema único por instancia de suscripción postgres_changes: el
 *  nombre no viaja entre clientes, así que hacerlo único elimina
 *  toda colisión con canales anteriores del mismo propósito. */
let instanceCounter = 0;
function uniqueTopic(base: string): string {
  instanceCounter += 1;
  return `${base}:${instanceCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ------------------------- Conversación 1 a 1 ----------------------- */

export interface ConversationHandlers {
  /** Mensaje nuevo en la conversación abierta. */
  onInsert: (msg: Message) => void;
  /** Mensaje actualizado (read_at: el "Visto" en vivo). */
  onUpdate?: (msg: Message) => void;
  /** Canal (re)suscrito: releer para cubrir huecos sin conexión. */
  onResync?: () => void;
}

/**
 * Suscribe a los mensajes de una conversación 1:1 (INSERT y UPDATE).
 * Devuelve el cleanup (quita el canal).
 */
export function subscribeToConversation(
  conversationId: string,
  handlers: ConversationHandlers,
): () => void {
  if (!isRealtimeAvailable()) return noopCleanup();
  const supabase = getClient();
  if (!supabase) return noopCleanup();
  try {
    const channel: RealtimeChannel = supabase
      .channel(uniqueTopic(`dm-messages:${conversationId}`))
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          handlers.onInsert(payload.new as unknown as Message);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          handlers.onUpdate?.(payload.new as unknown as Message);
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") handlers.onResync?.();
      });
    return () => {
      void supabase.removeChannel(channel).catch(() => {});
    };
  } catch {
    return noopCleanup();
  }
}

/* ------------------------------ Bandeja ------------------------------ */

/** Fila de conversation_participants tal como llega por Realtime. */
export interface ParticipantRow {
  conversation_id: string;
  user_id: string;
  state?: "accepted" | "pending" | "declined";
}

export interface InboxHandlers {
  /** Mensaje nuevo en cualquiera de mis conversaciones (la RLS ya
   *  limita la entrega a las conversaciones donde participo). */
  onMessage: (msg: Message) => void;
  /** Fila de participante nueva o actualizada en mis conversaciones:
   *  conversación/solicitud que llega, aceptar/rechazar en vivo. */
  onParticipant: (row: ParticipantRow, event: "INSERT" | "UPDATE") => void;
  /** Canal (re)suscrito: releer la lista para cubrir huecos. */
  onResync?: () => void;
}

/**
 * Suscribe la bandeja completa: mensajes nuevos y cambios de
 * participantes de todas mis conversaciones, sin recargar. Sin
 * filtro en el servidor a propósito: la política SELECT de cada
 * tabla ya limita lo que Realtime entrega a lo que puedo leer.
 */
export function subscribeToInbox(
  myId: string,
  handlers: InboxHandlers,
): () => void {
  if (!isRealtimeAvailable()) return noopCleanup();
  const supabase = getClient();
  if (!supabase) return noopCleanup();
  try {
    const channel: RealtimeChannel = supabase
      .channel(uniqueTopic(`dm-inbox:${myId}`))
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          handlers.onMessage(payload.new as unknown as Message);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "conversation_participants",
        },
        (payload) => {
          handlers.onParticipant(
            payload.new as unknown as ParticipantRow,
            "INSERT",
          );
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "conversation_participants",
        },
        (payload) => {
          handlers.onParticipant(
            payload.new as unknown as ParticipantRow,
            "UPDATE",
          );
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") handlers.onResync?.();
      });
    return () => {
      void supabase.removeChannel(channel).catch(() => {});
    };
  } catch {
    return noopCleanup();
  }
}

/* ------------------------------- Notas ------------------------------- */

/**
 * Suscribe a cambios de notas (la RLS solo entrega la mía y las de
 * mis mutuos). onChange se llama con cualquier alta/edición/borrado
 * y también al (re)suscribirse, para releer la fila completa.
 */
export function subscribeToNotes(onChange: () => void): () => void {
  if (!isRealtimeAvailable()) return noopCleanup();
  const supabase = getClient();
  if (!supabase) return noopCleanup();
  try {
    const channel: RealtimeChannel = supabase
      .channel(uniqueTopic("notes-feed"))
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notes" },
        () => {
          onChange();
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") onChange();
      });
    return () => {
      void supabase.removeChannel(channel).catch(() => {});
    };
  } catch {
    return noopCleanup();
  }
}

/* --------------------- Salas / comunidades / eventos ----------------- */

/**
 * Suscribe a los mensajes nuevos (INSERT) de una sala de reuniones.
 * Devuelve el cleanup (quita el canal).
 */
export function subscribeToRoom(
  roomId: string,
  onMessage: (msg: RoomMessage) => void,
): () => void {
  if (!isRealtimeAvailable()) return noopCleanup();
  const supabase = getClient();
  if (!supabase) return noopCleanup();
  try {
    const channel: RealtimeChannel = supabase
      .channel(uniqueTopic(`room-messages:${roomId}`))
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "room_messages",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          onMessage(payload.new as unknown as RoomMessage);
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel).catch(() => {});
    };
  } catch {
    return noopCleanup();
  }
}

/**
 * Suscribe a los mensajes nuevos (INSERT) del chat de una comunidad.
 * El mensaje llega como `unknown` a propósito: quien lo use lo
 * valida antes de pintarlo. Devuelve el cleanup (quita el canal).
 */
export function subscribeToCommunityChat(
  communityId: string,
  onMessage: (msg: unknown) => void,
): () => void {
  if (!isRealtimeAvailable()) return noopCleanup();
  const supabase = getClient();
  if (!supabase) return noopCleanup();
  try {
    const channel: RealtimeChannel = supabase
      .channel(uniqueTopic(`community-messages:${communityId}`))
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "community_messages",
          filter: `community_id=eq.${communityId}`,
        },
        (payload) => {
          onMessage(payload.new as unknown);
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel).catch(() => {});
    };
  } catch {
    return noopCleanup();
  }
}

/**
 * Suscribe a los cambios (INSERT/UPDATE/DELETE) de asistencia a
 * hackatones. Devuelve el cleanup (quita el canal). Sin la migración
 * 013, la suscripción se queda esperando y no llega nada en vivo; la
 * app sigue funcionando con lectura normal.
 */
export function subscribeToHackathonAttendance(
  onChange: () => void,
): () => void {
  if (!isRealtimeAvailable()) return noopCleanup();
  const supabase = getClient();
  if (!supabase) return noopCleanup();
  try {
    const channel: RealtimeChannel = supabase
      .channel(uniqueTopic("hackathon-attendance"))
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "hackathon_attendance",
        },
        () => {
          onChange();
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel).catch(() => {});
    };
  } catch {
    return noopCleanup();
  }
}

/* ------------------------- Efímeros: typing -------------------------- */
/* Un canal broadcast por conversación, compartido entre enviar y
   escuchar (el tema debe coincidir entre clientes) y gestionado con
   contador de referencias: los bindings se añaden una sola vez,
   antes de subscribe(), y el canal se cierra al llegar a cero. */

interface TypingRoom {
  channel: RealtimeChannel;
  refs: number;
  listeners: Set<() => void>;
}

const typingRooms = new Map<string, TypingRoom>();

/**
 * Entra al canal de "escribiendo…" de una conversación: onTyping se
 * llama con cada aviso del otro lado (quien lo use pone el
 * temporizador de expiración, ~3 s) y send() emite el aviso propio.
 * leave() sale y cierra el canal si era el último.
 */
export function joinTyping(
  conversationId: string,
  onTyping: () => void,
): { send: () => void; leave: () => void } {
  const noop = { send: () => {}, leave: () => {} };
  if (!isRealtimeAvailable()) return noop;
  const supabase = getClient();
  if (!supabase) return noop;
  try {
    let room = typingRooms.get(conversationId);
    if (!room) {
      const channel = supabase.channel(`dm-typing:${conversationId}`, {
        config: { broadcast: { self: false } },
      });
      const created: TypingRoom = {
        channel,
        refs: 0,
        listeners: new Set(),
      };
      channel.on("broadcast", { event: "typing" }, () => {
        for (const listener of created.listeners) listener();
      });
      channel.subscribe();
      typingRooms.set(conversationId, created);
      room = created;
    }
    room.refs += 1;
    room.listeners.add(onTyping);
    const joined = room;
    let left = false;
    return {
      send: () => {
        void joined.channel
          .send({ type: "broadcast", event: "typing", payload: {} })
          .catch(() => {});
      },
      leave: () => {
        if (left) return;
        left = true;
        joined.listeners.delete(onTyping);
        joined.refs -= 1;
        if (joined.refs <= 0) {
          typingRooms.delete(conversationId);
          void supabase.removeChannel(joined.channel).catch(() => {});
        }
      },
    };
  } catch {
    return noop;
  }
}

/* ------------------------- Presencia --------------------------------- */
/* Igual que typing: un canal por tema, bindings de presencia una
   sola vez antes de subscribe(), contador de referencias. Antes,
   trackPresence y subscribeToPresence pedían el mismo tema por
   separado y el segundo recibía el canal ya suscrito: añadir
   callbacks de presencia lanzaba error. */

export interface PresenceUser {
  user_id: string;
  handle?: string;
  display_name?: string;
}

interface PresenceRoom {
  channel: RealtimeChannel;
  refs: number;
  listeners: Set<(users: PresenceUser[]) => void>;
  trackState: Record<string, unknown> | null;
  subscribed: boolean;
}

const presenceRooms = new Map<string, PresenceRoom>();

function emitPresence(room: PresenceRoom): void {
  try {
    const state = room.channel.presenceState() as Record<
      string,
      Array<Record<string, unknown>>
    >;
    const byId = new Map<string, PresenceUser>();
    for (const metas of Object.values(state)) {
      for (const meta of metas) {
        const userId = typeof meta.user_id === "string" ? meta.user_id : "";
        if (!userId || byId.has(userId)) continue;
        byId.set(userId, {
          user_id: userId,
          handle: typeof meta.handle === "string" ? meta.handle : undefined,
          display_name:
            typeof meta.display_name === "string"
              ? meta.display_name
              : undefined,
        });
      }
    }
    const users = [...byId.values()];
    for (const listener of room.listeners) listener(users);
  } catch {
    /* El state no se pudo leer: se ignora este cambio. */
  }
}

function getPresenceRoom(
  supabase: SupabaseClient,
  topic: string,
  key?: string,
): PresenceRoom {
  let room = presenceRooms.get(topic);
  if (room) return room;
  const channel = supabase.channel(topic, {
    config: { presence: { key: key ?? "" } },
  });
  const created: PresenceRoom = {
    channel,
    refs: 0,
    listeners: new Set(),
    trackState: null,
    subscribed: false,
  };
  channel
    .on("presence", { event: "sync" }, () => emitPresence(created))
    .on("presence", { event: "join" }, () => emitPresence(created))
    .on("presence", { event: "leave" }, () => emitPresence(created))
    .subscribe((status) => {
      if (status === "SUBSCRIBED") {
        created.subscribed = true;
        if (created.trackState) {
          void created.channel.track(created.trackState).catch(() => {});
        }
        emitPresence(created);
      }
    });
  presenceRooms.set(topic, created);
  room = created;
  return room;
}

function leavePresenceRoom(
  supabase: SupabaseClient,
  topic: string,
  room: PresenceRoom,
): void {
  room.refs -= 1;
  if (room.refs > 0) return;
  presenceRooms.delete(topic);
  void room.channel
    .untrack()
    .catch(() => {})
    .finally(() => {
      void supabase.removeChannel(room.channel).catch(() => {});
    });
}

/**
 * Suscribe a la presencia de un canal y entrega la lista actual de
 * presentes en cada cambio (sync/join/leave), deduplicada por
 * user_id. Devuelve el cleanup.
 */
export function subscribeToPresence(
  channelName: string,
  onState: (users: PresenceUser[]) => void,
): () => void {
  if (!isRealtimeAvailable()) return noopCleanup();
  const supabase = getClient();
  if (!supabase) return noopCleanup();
  try {
    const room = getPresenceRoom(supabase, channelName);
    room.refs += 1;
    room.listeners.add(onState);
    emitPresence(room);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      room.listeners.delete(onState);
      leavePresenceRoom(supabase, channelName, room);
    };
  } catch {
    return noopCleanup();
  }
}

/**
 * Publica el estado de presencia del usuario en un canal y lo
 * mantiene mientras el componente viva. Devuelve el cleanup: quita
 * la presencia y cierra el canal si era el último. La clave de
 * presencia es el user_id del state cuando viene.
 */
export function trackPresence(
  channelName: string,
  state: Record<string, unknown>,
): () => void {
  if (!isRealtimeAvailable()) return noopCleanup();
  const supabase = getClient();
  if (!supabase) return noopCleanup();
  try {
    const key =
      typeof state.user_id === "string" && state.user_id !== ""
        ? state.user_id
        : undefined;
    const room = getPresenceRoom(supabase, channelName, key);
    room.refs += 1;
    room.trackState = state;
    if (room.subscribed) {
      void room.channel.track(state).catch(() => {});
    }
    let left = false;
    return () => {
      if (left) return;
      left = true;
      if (room.trackState === state) {
        room.trackState = null;
        if (room.refs > 1) {
          /* Quedan suscriptores: solo se retira mi presencia. */
          void room.channel.untrack().catch(() => {});
        }
      }
      leavePresenceRoom(supabase, channelName, room);
    };
  } catch {
    return noopCleanup();
  }
}

/**
 * Presencia en Mensajes: mientras estoy en la sección, publico que
 * estoy en línea y recibo quién más lo está (ids de usuario). La
 * interfaz solo muestra el punto en conversaciones aceptadas. Sin
 * Realtime devuelve un cleanup vacío y nadie sale en línea.
 */
export function joinOnlinePresence(
  myId: string,
  onState: (onlineIds: Set<string>) => void,
): () => void {
  if (!isRealtimeAvailable()) return noopCleanup();
  const supabase = getClient();
  if (!supabase) return noopCleanup();
  try {
    const topic = "presence:mensajes";
    const room = getPresenceRoom(supabase, topic, myId);
    room.refs += 1;
    const listener = (users: PresenceUser[]) => {
      onState(new Set(users.map((u) => u.user_id)));
    };
    room.listeners.add(listener);
    const state = { user_id: myId };
    room.trackState = state;
    if (room.subscribed) {
      void room.channel.track(state).catch(() => {});
    }
    emitPresence(room);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      room.listeners.delete(listener);
      if (room.trackState === state) {
        room.trackState = null;
        if (room.refs > 1) {
          void room.channel.untrack().catch(() => {});
        }
      }
      leavePresenceRoom(supabase, topic, room);
    };
  } catch {
    return noopCleanup();
  }
}
