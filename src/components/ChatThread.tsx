/* Hilo de una conversación 1 a 1: burbujas agrupadas con separadores
   por día, confirmación de lectura y caja de envío.
   El hilo llena el panel derecho del layout de Mensajes: la cabecera
   y la caja de envío quedan fijas y solo la lista de mensajes rueda.
   - Demo / local: como antes, todo en memoria (useState). Los
     mensajes propios que ya venían en la conversación muestran
     "Leído"; los que se envían en esta pantalla muestran "Enviado".
   - Servidor (prop `server`): los mensajes se leen de la tabla
     `messages` y se reciben en vivo con Realtime
     (subscribeToConversation, tema propio `dm-messages:`: antes se
     compartía tema con el broadcast de "escribiendo…" y la
     suscripción de mensajes nunca nacía, por eso había que
     recargar). Enviar pinta la burbuja al instante (optimista, con
     id generado en el cliente para reconciliar sin duplicar) y el
     "Visto" llega en vivo por el UPDATE de read_at. Al abrir el hilo
     y al llegar mensajes se marcan como leídos. "Está escribiendo…"
     va por broadcast (joinTyping, efímero, no se guarda) y expira a
     los 3 s sin aviso nuevo. En solicitud sin aceptar no hay ni
     "leído" ni "escribiendo" (017). */

"use client";

import { useEffect, useRef, useState } from "react";
import { Avatar, Button, EmptyState } from "@/components/ui";
import { presenceLabel } from "@/components/format";
import { ReportButton } from "@/components/ReportButton";
import { type DemoConversation } from "@/lib/demo";
import { createClient } from "@/lib/supabase/client";
import { joinTyping, subscribeToConversation } from "@/lib/realtime";
import type { Message } from "@/lib/types";

const bubbleBase: React.CSSProperties = {
  maxWidth: "78%",
  padding: ".55rem .8rem",
  fontSize: ".93rem",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};

/** Datos del modo servidor. Sin `server`, el hilo es demo/local. */
export interface ChatThreadServer {
  conversationId: string;
  myId: string;
}

interface ViewMessage {
  id: string;
  text: string;
  ts: number;
  me: boolean;
  senderId: string;
  read: boolean;
  /** Solo optimistas: enviando o falló (tocar para reintentar). */
  status?: "sending" | "failed";
}

const MESES = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];

/** "Hoy" / "Ayer" / "12 dic 2026" para el separador del día. */
function dayLabel(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(today) - startOf(d)) / 86_400_000);
  if (diffDays === 0) return "Hoy";
  if (diffDays === 1) return "Ayer";
  return `${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()}`;
}

function sameDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

/** Hora legible "18:47" para la burbuja. */
function timeLabel(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Marca de tiempo para la burbuja optimista (fuera del componente:
    el lint de pureza no quiere Date.now() en el cuerpo). */
function nowTs(): number {
  return Date.now();
}

export function ChatThread({
  conv,
  onBack,
  onSend,
  server,
  otherUserId,
  onServerMessage,
  showBack = true,
  privacy = false,
  otherOnline = false,
}: {
  conv: DemoConversation;
  onBack: () => void;
  onSend: (text: string) => void;
  server?: ChatThreadServer | null;
  /** Cuenta del otro participante, para reportar mensajes/cuenta. */
  otherUserId?: string;
  /** El padre actualiza el último mensaje y los no leídos de la lista. */
  onServerMessage?: (msg: Message) => void;
  /** En el layout de dos paneles (escritorio) la lista siempre está
      visible y el botón para volver no hace falta. */
  showBack?: boolean;
  /** Solicitud sin aceptar: sin "leído" ni "escribiendo" (017). */
  privacy?: boolean;
  /** La otra persona está ahora en Mensajes (presencia en vivo). */
  otherOnline?: boolean;
}) {
  const [draft, setDraft] = useState("");
  /* Ids de los mensajes que ya existían al abrir el hilo: esos son
     los que muestran "Leído". Los nuevos muestran "Enviado". */
  const [initialIds] = useState(
    () => new Set(conv.messages.map((m) => m.id)),
  );

  /* ------------------------- Modo servidor ------------------------- */
  const conversationId = server?.conversationId ?? null;
  const myId = server?.myId ?? null;
  const [serverMessages, setServerMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState<ViewMessage[]>([]);
  const [serverLoading, setServerLoading] = useState(!!server);
  const [serverError, setServerError] = useState("");
  const [sendNotice, setSendNotice] = useState("");
  const onServerMessageRef = useRef(onServerMessage);
  useEffect(() => {
    onServerMessageRef.current = onServerMessage;
  });
  const privacyRef = useRef(privacy);
  useEffect(() => {
    privacyRef.current = privacy;
  });
  /* Al cambiar de conversación, reiniciar el hilo (ajuste de estado
     durante el render, patrón recomendado por React). */
  const [prevConversationId, setPrevConversationId] = useState<
    string | null
  >(conversationId);
  if (prevConversationId !== conversationId) {
    setPrevConversationId(conversationId);
    setServerMessages([]);
    setPending([]);
    setServerError("");
    setSendNotice("");
    setServerLoading(!!conversationId);
  }
  /* "Está escribiendo": canal compartido gestionado (joinTyping). */
  const typingRef = useRef<{ send: () => void; leave: () => void } | null>(
    null,
  );
  const lastTypingRef = useRef(0);
  const [peerTyping, setPeerTyping] = useState(false);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!conversationId || !myId || privacy) return;
    const typing = joinTyping(conversationId, () => {
      setPeerTyping(true);
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      typingTimerRef.current = setTimeout(() => {
        setPeerTyping(false);
      }, 3000);
    });
    typingRef.current = typing;
    return () => {
      typing.leave();
      if (typingRef.current === typing) typingRef.current = null;
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      setPeerTyping(false);
    };
  }, [conversationId, myId, privacy]);

  useEffect(() => {
    if (!conversationId || !myId) return;
    let alive = true;
    const supabase = createClient();

    const markRead = (ids?: string[]) => {
      if (privacyRef.current) return;
      let query = supabase
        .from("messages")
        .update({ read_at: new Date().toISOString() })
        .eq("conversation_id", conversationId)
        .neq("sender_id", myId)
        .is("read_at", null);
      if (ids && ids.length > 0) query = query.in("id", ids);
      void query.then(({ error }) => {
        if (error) {
          /* No bloquea el hilo: el remitente verá "Enviado". */
          console.warn(
            "[Mensajes] No se pudo marcar como leído.",
            error.message,
          );
        }
      });
    };

    const load = () => {
      void supabase
        .from("messages")
        .select("id,conversation_id,sender_id,body,read_at,created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true })
        .then(({ data, error }) => {
          if (!alive) return;
          setServerLoading(false);
          if (error) {
            setServerError(
              "No se pudieron cargar los mensajes. Revisa tu conexión e inténtalo de nuevo.",
            );
            return;
          }
          const rows = (data ?? []) as Message[];
          /* Fusión por id: lo que ya llegó en vivo no se pierde ni
             se duplica al releer tras una reconexión. */
          setServerMessages((prev) => {
            const byId = new Map(prev.map((m) => [m.id, m]));
            for (const row of rows) byId.set(row.id, row);
            return [...byId.values()].sort(
              (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
            );
          });
          /* Los optimistas que ya están en el servidor se retiran. */
          const serverIds = new Set(rows.map((r) => r.id));
          setPending((prev) => prev.filter((p) => !serverIds.has(p.id)));
        });
    };

    load();
    markRead();
    /* En vivo: al abrir el DM, suscribirse; al salir, cancelar. El
       tema es propio de mensajes (dm-messages:) y único por
       instancia: ya no choca con el canal de "escribiendo…". */
    const off = subscribeToConversation(conversationId, {
      onInsert: (msg) => {
        if (!alive) return;
        /* Defensa en profundidad: si llegara un mensaje de otra
           conversación, no se pinta en este hilo. */
        if (msg.conversation_id !== conversationId) return;
        setServerMessages((prev) =>
          prev.some((m) => m.id === msg.id) ? prev : [...prev, msg],
        );
        /* Mi optimista con el mismo id se reconcilia solo. */
        setPending((prev) => prev.filter((p) => p.id !== msg.id));
        if (msg.sender_id !== myId) markRead([msg.id]);
        onServerMessageRef.current?.(msg);
      },
      onUpdate: (msg) => {
        if (!alive || msg.conversation_id !== conversationId) return;
        /* read_at en vivo: el "Visto" sin recargar. */
        setServerMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, ...msg } : m)),
        );
      },
      onResync: () => {
        if (!alive) return;
        load();
        markRead();
      },
    });
    return () => {
      alive = false;
      off();
    };
  }, [conversationId, myId]);

  async function deliver(optimistic: ViewMessage) {
    if (!conversationId || !myId) return;
    const supabase = createClient();
    const { data, error } = await supabase
      .from("messages")
      .insert({
        id: optimistic.id,
        conversation_id: conversationId,
        sender_id: myId,
        body: optimistic.text,
      })
      .select("id,conversation_id,sender_id,body,read_at,created_at")
      .single();
    if (error || !data) {
      /* 23505: el mensaje sí llegó en un intento anterior y solo se
         perdió la respuesta; se da por enviado. */
      if (error?.code === "23505") {
        setPending((prev) => prev.filter((p) => p.id !== optimistic.id));
        return;
      }
      console.warn("[Mensajes] No se pudo enviar.", error?.code, error?.message);
      setPending((prev) =>
        prev.map((p) =>
          p.id === optimistic.id ? { ...p, status: "failed" as const } : p,
        ),
      );
      setSendNotice(
        "No se pudo enviar el mensaje. Toca la burbuja para reintentar.",
      );
      return;
    }
    const row = data as Message;
    setServerMessages((prev) =>
      prev.some((m) => m.id === row.id) ? prev : [...prev, row],
    );
    setPending((prev) => prev.filter((p) => p.id !== row.id));
    onServerMessageRef.current?.(row);
  }

  function sendServer(text: string) {
    if (!conversationId || !myId) return;
    setSendNotice("");
    const optimistic: ViewMessage = {
      id: crypto.randomUUID(),
      text,
      ts: nowTs(),
      me: true,
      senderId: myId,
      read: false,
      status: "sending",
    };
    setPending((prev) => [...prev, optimistic]);
    void deliver(optimistic);
  }

  function retryFailed(message: ViewMessage) {
    setSendNotice("");
    setPending((prev) =>
      prev.map((p) =>
        p.id === message.id ? { ...p, status: "sending" as const } : p,
      ),
    );
    void deliver({ ...message, status: "sending" });
  }

  function handleDraftChange(value: string) {
    setDraft(value);
    if (!conversationId || privacy || !value.trim()) return;
    const now = Date.now();
    if (now - lastTypingRef.current < 3000) return;
    lastTypingRef.current = now;
    typingRef.current?.send();
  }

  /* ------------------------------ Envío ---------------------------- */
  function send() {
    const text = draft.trim();
    if (!text) return;
    if (server) {
      sendServer(text);
    } else {
      onSend(text);
    }
    setDraft("");
  }

  const isServer = !!server;
  /* Vista unificada: en servidor, los mensajes reales más los
     optimistas aún sin confirmar; si no, los de la demo/local. */
  const viewMessages: ViewMessage[] = isServer
    ? [
        ...serverMessages.map((m) => ({
          id: m.id,
          text: m.body,
          ts: Date.parse(m.created_at),
          me: m.sender_id === myId,
          senderId: m.sender_id,
          read: !privacy && m.read_at !== null,
        })),
        ...pending,
      ].sort((a, b) => a.ts - b.ts)
    : conv.messages.map((m) => ({
        id: m.id,
        text: m.text,
        ts: m.ts,
        me: m.me,
        senderId: m.me ? (myId ?? "") : (otherUserId ?? ""),
        read: !privacy && initialIds.has(m.id),
      }));

  /* Presencia: en línea ahora mismo (solo conversaciones aceptadas)
     o, como antes, por última actividad. */
  const presence =
    isServer && otherOnline && !privacy
      ? "En línea"
      : conv.updatedAt > 0
        ? presenceLabel(conv.updatedAt)
        : "Sin mensajes todavía";

  const messagesRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const firstScrollRef = useRef(true);
  useEffect(() => {
    firstScrollRef.current = true;
    nearBottomRef.current = true;
  }, [conversationId]);
  /* Al abrir el hilo, bajar al final sin animación; con mensajes
     nuevos, bajar suave solo si ya estaba cerca del final (o el
     mensaje es mío), sin arrastrar a quien está leyendo arriba. */
  const lastMessage = viewMessages[viewMessages.length - 1];
  useEffect(() => {
    const el = messagesRef.current;
    if (!el || viewMessages.length === 0) return;
    if (firstScrollRef.current) {
      el.scrollTop = el.scrollHeight;
      firstScrollRef.current = false;
      return;
    }
    if (nearBottomRef.current || lastMessage?.me) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
    // Solo cuando cambia el último mensaje o la conversación.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMessage?.id, conversationId, peerTyping]);

  const draftRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = draftRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [draft]);

  return (
    <div
      className="card"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        marginTop: 0,
        border: 0,
        borderRadius: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          gap: ".6rem",
          alignItems: "center",
          flexWrap: "wrap",
          flex: "none",
        }}
      >
        {showBack ? (
          <Button size="small" variant="ghost" onClick={onBack}>
            ← Volver
          </Button>
        ) : null}
        <span style={{ position: "relative", display: "inline-flex" }}>
          <Avatar name={conv.name} />
          {isServer && otherOnline && !privacy ? (
            <span
              aria-hidden="true"
              style={{
                position: "absolute",
                right: "-.1rem",
                bottom: "-.1rem",
                width: ".7rem",
                height: ".7rem",
                borderRadius: "50%",
                background: "var(--accent)",
                border: "2px solid var(--surface)",
              }}
            />
          ) : null}
        </span>
        <div style={{ flex: 1, minWidth: "10rem" }}>
          <b>{conv.name}</b>
          <div style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
            {conv.handle ? `${conv.handle} · ` : ""}
            {presence}
          </div>
        </div>
        <ReportButton
          label="Reportar cuenta"
          target={{
            targetType: "user",
            targetId: otherUserId ?? conv.id,
            targetUserId: otherUserId,
            snapshot: `Cuenta ${conv.handle || conv.name}`,
            targetLabel: conv.handle || conv.name,
          }}
        />
      </div>
      <hr
        style={{
          border: 0,
          borderTop: "1px solid var(--border)",
          margin: "1rem 0",
        }}
      />
      {isServer && serverError ? (
        <div className="notice" style={{ margin: "0 0 .8rem" }}>
          {serverError}
        </div>
      ) : null}
      <div
        ref={messagesRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          nearBottomRef.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 140;
        }}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          paddingRight: ".2rem",
        }}
      >
        {isServer && serverLoading && viewMessages.length === 0 ? (
          <p className="hint">Cargando mensajes…</p>
        ) : viewMessages.length === 0 ? (
          <EmptyState
            icon="💬"
            title="Sin mensajes todavía"
            text="Escribe el primero para abrir la conversación."
          />
        ) : (
          viewMessages.map((m, i) => {
            const prev = viewMessages[i - 1];
            const next = viewMessages[i + 1];
            const newDay = !prev || !sameDay(prev.ts, m.ts);
            /* Grupo: mismo lado, mismo día y menos de 5 min entre
               mensajes. Solo el último del grupo muestra hora/estado. */
            const groupedWithPrev =
              !!prev &&
              prev.me === m.me &&
              sameDay(prev.ts, m.ts) &&
              m.ts - prev.ts < 5 * 60_000;
            const groupedWithNext =
              !!next &&
              next.me === m.me &&
              sameDay(next.ts, m.ts) &&
              next.ts - m.ts < 5 * 60_000;
            const showMeta = !groupedWithNext;
            return (
              <div key={m.id} style={{ display: "contents" }}>
                {newDay ? (
                  <div
                    aria-hidden="true"
                    style={{
                      alignSelf: "center",
                      margin: ".9rem 0 .5rem",
                      padding: ".15rem .7rem",
                      borderRadius: "999px",
                      border: "1px solid var(--border)",
                      background: "var(--surface-2)",
                      fontSize: ".75rem",
                      color: "var(--muted)",
                      fontWeight: 600,
                    }}
                  >
                    {dayLabel(m.ts)}
                  </div>
                ) : null}
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: m.me ? "flex-end" : "flex-start",
                    marginTop: groupedWithPrev ? ".18rem" : ".55rem",
                  }}
                >
                  <div
                    role={m.status === "failed" ? "button" : undefined}
                    tabIndex={m.status === "failed" ? 0 : undefined}
                    title={
                      m.status === "failed"
                        ? "No se envió. Toca para reintentar."
                        : undefined
                    }
                    onClick={
                      m.status === "failed" ? () => retryFailed(m) : undefined
                    }
                    onKeyDown={
                      m.status === "failed"
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              retryFailed(m);
                            }
                          }
                        : undefined
                    }
                    style={{
                      ...bubbleBase,
                      background: m.me
                        ? "var(--accent-soft)"
                        : "var(--surface-2)",
                      border: "1px solid var(--border)",
                      borderRadius: m.me
                        ? `1rem 1rem ${groupedWithNext ? ".35rem" : "1rem"} 1rem`
                        : `1rem 1rem 1rem ${groupedWithNext ? ".35rem" : "1rem"}`,
                      opacity: m.status === "sending" ? 0.65 : 1,
                      cursor: m.status === "failed" ? "pointer" : undefined,
                    }}
                  >
                    {m.text}
                  </div>
                  {showMeta ? (
                    <span
                      style={{
                        fontSize: "0.75rem",
                        color: "var(--muted)",
                        marginTop: ".15rem",
                      }}
                    >
                      {timeLabel(m.ts)}
                      {m.me
                        ? m.status === "sending"
                          ? " · Enviando…"
                          : m.status === "failed"
                            ? " · No se envió"
                            : m.read
                              ? " · Visto"
                              : " · Enviado"
                        : ""}
                    </span>
                  ) : null}
                  {!m.me && showMeta ? (
                    <ReportButton
                      target={{
                        targetType: "message",
                        targetId: m.id,
                        targetUserId: m.senderId || otherUserId,
                        snapshot: m.text,
                        targetLabel: conv.handle || conv.name,
                      }}
                    />
                  ) : null}
                </div>
              </div>
            );
          })
        )}
        {isServer && !privacy && peerTyping ? (
          <div
            aria-live="polite"
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
              marginTop: ".55rem",
            }}
          >
            <div
              style={{
                ...bubbleBase,
                background: "var(--surface-2)",
                border: "1px solid var(--border)",
                borderRadius: "1rem 1rem 1rem .35rem",
                color: "var(--muted)",
              }}
            >
              está escribiendo…
            </div>
          </div>
        ) : null}
      </div>
      <div
        style={{
          display: "flex",
          gap: ".5rem",
          marginTop: "1rem",
          flex: "none",
          alignItems: "flex-end",
        }}
      >
        <textarea
          ref={draftRef}
          rows={1}
          placeholder="Escribe un mensaje…"
          maxLength={800}
          value={draft}
          onChange={(e) => handleDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          aria-label="Escribe un mensaje"
          style={{
            flex: 1,
            minWidth: 0,
            resize: "none",
            maxHeight: "120px",
            overflowY: "auto",
          }}
        />
        <Button size="small" onClick={send} disabled={!draft.trim()}>
          Enviar
        </Button>
      </div>
      {isServer && sendNotice ? (
        <p className="notice" style={{ margin: ".5rem 0 0" }}>
          {sendNotice}
        </p>
      ) : null}
      <p className="hint" style={{ margin: ".5rem 0 0" }}>
        {isServer
          ? "Enter envía · Shift+Enter salta de línea. Los mensajes llegan en vivo, sin recargar."
          : "El mensaje solo se guarda en esta pantalla hasta que Supabase esté conectado."}
      </p>
    </div>
  );
}
