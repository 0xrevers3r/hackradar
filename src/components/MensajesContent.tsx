/* Mensajes: conversaciones 1 a 1, estilo Messenger: página dedicada
   con dos paneles (lista a la izquierda, hilo a la derecha). En
   móvil (<=900px) solo se ve un panel: la lista, y al tocar una
   conversación el hilo a pantalla completa con botón para volver.
   - Demo (?demo=1): como antes, todo en memoria (Fati y Equipo CTF).
   - Sin conexión con el servidor: NO hay modo local de DMs. Se avisa
     con honestidad que los mensajes directos exigen el servidor.
   - Servidor: conversaciones reales de `conversations` /
     `conversation_participants` / `messages` (RLS: solo
     participantes), con último mensaje y no leídos. La lista se
     actualiza en vivo (subscribeToInbox: mensajes nuevos,
     conversaciones/solicitudes que llegan, aceptar/rechazar) y el
     hilo (ChatThread) recibe en vivo por Realtime, sin recargar.
     Sin sesión, se redirige a /login.
   - Solicitudes (017): si la otra persona no te sigue, tu DM nace
     como solicitud para ella; las que recibes viven en la pestaña
     "Solicitudes" hasta aceptarlas o rechazarlas. La creación va
     por la función create_dm() del servidor.
   - Notas (020): fila de notas de mutuos arriba de la lista,
     caducan a las 24 h; responder una nota es un DM normal.
   - Presencia: punto de "en línea" mientras la otra persona está
     en Mensajes (solo conversaciones aceptadas). */

"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { Avatar, Button, EmptyState, SectionHeader } from "@/components/ui";
import { BackendNotice } from "@/components/BackendNotice";
import { ChatThread } from "@/components/ChatThread";
import { NotesRow } from "@/components/NotesRow";
import { plural, presenceLabel } from "@/components/format";
import { isSupabaseConfigured } from "@/components/localProfile";
import { createClient } from "@/lib/supabase/client";
import {
  deleteMyNote,
  demoNotes,
  fetchNotes,
  saveMyNote,
  type NoteView,
} from "@/lib/notes";
import {
  joinOnlinePresence,
  subscribeToInbox,
  subscribeToNotes,
} from "@/lib/realtime";
import { timeAgo, type DemoConversation, type DemoData } from "@/lib/demo";
import type {
  ConversationParticipantState,
  Message,
} from "@/lib/types";

type ParticipantState = ConversationParticipantState;
type MensajesTab = "inbox" | "requests";

/** Error de Supabase a consola con su código (para depurar sin
    filtrar detalles internos en la interfaz). */
function logSupabaseError(
  context: string,
  error: { code?: string; message?: string } | null,
) {
  if (!error) return;
  console.error(
    `[Mensajes] ${context}: ${error.code ?? "sin-codigo"} ${error.message ?? ""}`,
  );
}

/** Mensaje útil para crear una conversación, sin detalles internos. */
function createErrorNotice(error: {
  code?: string;
  message?: string;
}): string {
  const msg = error.message ?? "";
  if (error.code === "P0002" || /la cuenta no existe/i.test(msg)) {
    return "Esa cuenta ya no existe. Revisa el apodo.";
  }
  if (/cuenta suspendida/i.test(msg)) {
    return "Tu cuenta está suspendida: no puedes crear conversaciones.";
  }
  if (
    error.code === "42501" ||
    /permiso denegado|row-level security/i.test(msg)
  ) {
    return "No tienes permiso para crear esta conversación.";
  }
  if (error.code === "PGRST202" || /create_dm/i.test(msg)) {
    return "Los mensajes se están actualizando en el servidor. Inténtalo de nuevo en unos minutos.";
  }
  return "El servidor no pudo crear la conversación. Revisa tu conexión e inténtalo de nuevo.";
}

export function MensajesContent({ demo }: { demo: DemoData | null }) {
  const configured = isSupabaseConfigured();
  if (demo) return <MensajesLocal demo={demo} />;
  if (!configured) return <MensajesSinServidor />;
  return <MensajesServidor />;
}

/* ------------------- Sin servidor: aviso honesto ------------------- */

function MensajesSinServidor() {
  return (
    <>
      <SectionHeader
        title="Mensajes"
        desc="Tus conversaciones 1 a 1 con la comunidad."
      />
      <BackendNotice text="Los mensajes directos necesitan el servidor: sin conexión con Supabase no se puede escribir a nadie ni recibir mensajes. Revisa tu conexión e inténtalo de nuevo." />
      <EmptyState
        icon="💬"
        title="Sin mensajes"
        text="Cuando el servidor esté configurado e inicies sesión, tus conversaciones 1 a 1 aparecerán aquí."
      />
    </>
  );
}

/* ------------- Layout Messenger (compartido demo/servidor) -------- */

/** <=900px: solo se ve un panel (lista o chat); en escritorio, los dos. */
function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 900px)");
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return narrow;
}

/** Filtro de búsqueda: nombre, apodo o último mensaje. */
function matchesQuery(query: string, ...texts: string[]) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return texts.some((t) => t.toLowerCase().includes(q));
}

/** Hora de la lista como en las apps de mensajes: hoy la hora,
    ayer "Ayer", antes la fecha corta. */
function listTimeLabel(ts: number): string {
  if (ts <= 0) return "";
  const d = new Date(ts);
  const today = new Date();
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(today) - startOf(d)) / 86_400_000);
  if (diffDays === 0) {
    return `${String(d.getHours()).padStart(2, "0")}:${String(
      d.getMinutes(),
    ).padStart(2, "0")}`;
  }
  if (diffDays === 1) return "Ayer";
  const meses = [
    "ene", "feb", "mar", "abr", "may", "jun",
    "jul", "ago", "sep", "oct", "nov", "dic",
  ];
  return `${d.getDate()} ${meses[d.getMonth()]}`;
}

/** Dos paneles: lista a la izquierda, hilo a la derecha. En móvil
    solo se muestra uno: la lista, o el hilo cuando hay selección. */
function MessengerLayout({
  narrow,
  hasSelection,
  list,
  detail,
}: {
  narrow: boolean;
  hasSelection: boolean;
  list: ReactNode;
  detail: ReactNode;
}) {
  const showList = !narrow || !hasSelection;
  const showDetail = !narrow || hasSelection;
  return (
    <div
      style={{
        display: "flex",
        height: narrow ? "calc(100dvh - 10.5rem)" : "calc(100dvh - 8.5rem)",
        minHeight: "26rem",
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: "var(--radius)",
        overflow: "hidden",
      }}
    >
      {showList ? (
        <div
          style={{
            width: narrow ? "100%" : "20rem",
            flex: narrow ? "1" : "none",
            minWidth: 0,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            borderRight: narrow ? "0" : "1px solid var(--border)",
          }}
        >
          {list}
        </div>
      ) : null}
      {showDetail ? (
        <div
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
          }}
        >
          {detail}
        </div>
      ) : null}
    </div>
  );
}

/** Panel izquierdo: título, botón de nueva, aviso, formulario,
    buscador, notas y lista con su propio desplazamiento. */
function MessengerListPanel({
  search,
  onSearchChange,
  onNew,
  notice,
  form,
  notes,
  summary,
  children,
}: {
  search: string;
  onSearchChange: (value: string) => void;
  onNew: () => void;
  notice?: string;
  form?: ReactNode;
  notes?: ReactNode;
  summary?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: ".5rem",
          padding: ".8rem .9rem .6rem",
          flex: "none",
        }}
      >
        <b style={{ fontSize: "1.05rem", flex: 1, minWidth: 0 }}>Mensajes</b>
        <Button size="small" variant="accent" onClick={onNew}>
          + Nueva
        </Button>
      </div>
      {notice ? (
        <div
          className="notice"
          style={{ margin: "0 .9rem .6rem", flex: "none" }}
        >
          {notice}
        </div>
      ) : null}
      {form ? (
        <div
          style={{
            padding: "0 .9rem .7rem",
            borderBottom: "1px solid var(--border)",
            flex: "none",
          }}
        >
          {form}
        </div>
      ) : null}
      <div style={{ padding: ".6rem .9rem 0", flex: "none" }}>
        <input
          type="search"
          placeholder="Buscar conversaciones…"
          aria-label="Buscar conversaciones"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </div>
      {notes ?? null}
      {summary ? (
        <div style={{ padding: ".6rem .9rem 0", flex: "none" }}>
          {summary}
        </div>
      ) : null}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: ".4rem .9rem .9rem",
        }}
      >
        {children}
      </div>
    </>
  );
}

/** Una fila de la lista: avatar, nombre, meta, último mensaje y no
    leídos. La seleccionada queda marcada. */
function ConversationRow({
  name,
  meta,
  lastText,
  unread,
  selected,
  online = false,
  onClick,
}: {
  name: string;
  meta: string;
  lastText: string;
  unread: number;
  selected: boolean;
  /** Punto de "en línea" sobre el avatar (presencia en vivo). */
  online?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={selected ? "page" : undefined}
      style={{
        display: "flex",
        gap: ".7rem",
        alignItems: "center",
        width: "100%",
        padding: ".7rem .5rem",
        background: selected ? "var(--surface-2)" : "none",
        border: 0,
        borderTop: "1px solid var(--border)",
        borderRadius: "var(--radius-s)",
        color: "var(--text)",
        textAlign: "left",
        fontWeight: 400,
      }}
    >
      <span style={{ position: "relative", display: "inline-flex", flex: "none" }}>
        <Avatar name={name} />
        {online ? (
          <span
            aria-label="En línea"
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
      <span style={{ flex: 1, minWidth: 0 }}>
        <span
          style={{
            display: "flex",
            gap: ".5rem",
            alignItems: "baseline",
          }}
        >
          <b>{name}</b>
          <span style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
            {meta}
          </span>
        </span>
        <span
          style={{
            display: "block",
            fontSize: ".88rem",
            color: unread > 0 ? "var(--text)" : "var(--muted)",
            fontWeight: unread > 0 ? 600 : 400,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {lastText}
        </span>
      </span>
      {unread > 0 ? <span className="navbadge">{unread}</span> : null}
    </button>
  );
}

/** Panel derecho sin selección (solo escritorio: en móvil se ve la
    lista hasta tocar una conversación). */
function NoConversationSelected() {
  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: ".4rem",
        padding: "1rem",
        textAlign: "center",
      }}
    >
      <b style={{ fontSize: "1.05rem" }}>Elige una conversación</b>
      <p className="hint" style={{ margin: 0, maxWidth: "26rem" }}>
        Selecciona una conversación de la lista para leer y responder tus
        mensajes.
      </p>
    </div>
  );
}

/** Pestañas Bandeja / Solicitudes (el contador vive aquí dentro,
    no en el sidebar). */
function MensajesTabs({
  tab,
  requests,
  onChange,
}: {
  tab: MensajesTab;
  requests: number;
  onChange: (tab: MensajesTab) => void;
}) {
  const base: React.CSSProperties = {
    flex: 1,
    padding: ".45rem .5rem",
    borderRadius: "var(--radius-s)",
    border: "1px solid var(--border)",
    background: "none",
    color: "var(--muted)",
    fontWeight: 600,
  };
  const active: React.CSSProperties = {
    ...base,
    background: "var(--surface-2)",
    color: "var(--text)",
  };
  return (
    <div style={{ display: "flex", gap: ".5rem" }} role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={tab === "inbox"}
        style={tab === "inbox" ? active : base}
        onClick={() => onChange("inbox")}
      >
        Bandeja
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={tab === "requests"}
        style={tab === "requests" ? active : base}
        onClick={() => onChange("requests")}
      >
        Solicitudes{requests > 0 ? ` (${requests})` : ""}
      </button>
    </div>
  );
}

/** Aviso sobre el hilo cuando la conversación es una solicitud. */
function RequestBanner({
  myState,
  otherState,
  otherName,
  busy,
  onAccept,
  onDecline,
}: {
  myState: ParticipantState;
  otherState: ParticipantState;
  otherName: string;
  busy?: boolean;
  onAccept?: () => void;
  onDecline?: () => void;
}) {
  if (myState === "pending") {
    return (
      <div
        className="notice"
        style={{
          margin: ".8rem .9rem 0",
          display: "flex",
          flexDirection: "column",
          gap: ".6rem",
        }}
      >
        <span>
          {otherName} quiere enviarte mensajes. Si aceptas, la
          conversación pasa a tu bandeja; si rechazas, desaparece sin
          avisarle. Responder también la acepta.
        </span>
        <span style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
          <Button size="small" variant="accent" disabled={busy} onClick={onAccept}>
            Aceptar
          </Button>
          <Button size="small" variant="ghost" disabled={busy} onClick={onDecline}>
            Rechazar
          </Button>
        </span>
      </div>
    );
  }
  if (otherState === "pending") {
    return (
      <div className="notice" style={{ margin: ".8rem .9rem 0" }}>
        Solicitud enviada: {otherName} todavía no te sigue, así que la
        conversación está en sus solicitudes. Podrá leer tus mensajes y
        decidir si la acepta.
      </div>
    );
  }
  if (otherState === "declined") {
    return (
      <div className="notice" style={{ margin: ".8rem .9rem 0" }}>
        Esta conversación está en solicitudes del otro lado. Si vuelves
        a buscar a {otherName} con «+ Nueva», la solicitud se reenvía.
      </div>
    );
  }
  return null;
}

/* ---------------- Demo / local: comportamiento original ------------- */

function MensajesLocal({ demo }: { demo: DemoData }) {
  const [convs, setConvs] = useState<DemoConversation[]>(
    demo?.conversations ?? [],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<MensajesTab>("inbox");
  const [notes, setNotes] = useState<NoteView[]>(() => demoNotes());
  const narrow = useNarrow();
  /* Solo demo: las conversaciones son de ejemplo y viven solo en
     memoria en esta visita; el estado del servidor no importa aquí. */

  const selected = convs.find((c) => c.id === selectedId) ?? null;
  const totalUnread = convs
    .filter((c) => (c.myState ?? "accepted") === "accepted")
    .reduce((a, c) => a + c.unread, 0);
  const requestCount = convs.filter(
    (c) => c.myState === "pending",
  ).length;

  function openConv(id: string) {
    setConvs((prev) =>
      prev.map((c) => (c.id === id ? { ...c, unread: 0 } : c)),
    );
    setSelectedId(id);
  }

  function sendMessage(text: string) {
    if (!selectedId) return;
    const id = `local-${Date.now()}`;
    setConvs((prev) =>
      prev.map((c) =>
        c.id === selectedId
          ? {
              ...c,
              myState: "accepted" as const,
              updatedAt: Date.now(),
              messages: [
                ...c.messages,
                { id, text, ts: Date.now(), me: true },
              ],
            }
          : c,
      ),
    );
  }

  function createConversation() {
    const n = name.trim();
    const h = handle.trim().replace(/^@/, "");
    if (!n && !h) {
      setNotice("Escribe el nombre o el apodo de la persona.");
      return;
    }
    const conv: DemoConversation = {
      id: `local-${Date.now()}`,
      name: n || h,
      handle: h ? `@${h}` : "",
      unread: 0,
      updatedAt: Date.now(),
      messages: [],
      myState: "accepted",
      otherState: "pending",
    };
    setConvs((prev) => [conv, ...prev]);
    setName("");
    setHandle("");
    setShowForm(false);
    setTab("inbox");
    setNotice(
      "Solicitud creada (solo en esta demostración: no se guarda). Si esa persona no te sigue, la verá en sus solicitudes.",
    );
    setSelectedId(conv.id);
  }

  function respondRequest(id: string, state: ParticipantState) {
    setConvs((prev) =>
      prev.map((c) => (c.id === id ? { ...c, myState: state } : c)),
    );
    if (state === "accepted") {
      setTab("inbox");
      setNotice("Solicitud aceptada: ya está en tu bandeja.");
    } else {
      setSelectedId(null);
      setNotice("Solicitud rechazada.");
    }
  }

  /* Notas demo: todo en memoria, como el resto de la demostración. */
  async function saveDemoNote(body: string): Promise<string | null> {
    setNotes((prev) => [
      {
        userId: "demo-yo",
        name: demo.profile.name,
        handle: "",
        body,
        createdAt: Date.now(),
        mine: true,
      },
      ...prev.filter((n) => !n.mine),
    ]);
    setNotice("Nota publicada (solo en esta demostración).");
    return null;
  }

  async function deleteDemoNote(): Promise<string | null> {
    setNotes((prev) => prev.filter((n) => !n.mine));
    setNotice("Nota borrada.");
    return null;
  }

  async function replyDemoNote(
    note: NoteView,
    text: string,
  ): Promise<string | null> {
    const existing = convs.find((c) => c.handle === note.handle);
    if (existing) {
      setConvs((prev) =>
        prev.map((c) =>
          c.id === existing.id
            ? {
                ...c,
                myState: "accepted" as const,
                updatedAt: Date.now(),
                messages: [
                  ...c.messages,
                  {
                    id: `local-${Date.now()}`,
                    text,
                    ts: Date.now(),
                    me: true,
                  },
                ],
              }
            : c,
        ),
      );
      setTab("inbox");
      setSelectedId(existing.id);
    } else {
      const conv: DemoConversation = {
        id: `local-${Date.now()}`,
        name: note.name,
        handle: note.handle,
        unread: 0,
        updatedAt: Date.now(),
        messages: [
          { id: `local-${Date.now()}`, text, ts: Date.now(), me: true },
        ],
        myState: "accepted",
        otherState: "accepted",
      };
      setConvs((prev) => [conv, ...prev]);
      setTab("inbox");
      setSelectedId(conv.id);
    }
    setNotice(`Respuesta enviada a ${note.name}.`);
    return null;
  }

  const visible = [...convs]
    .filter((c) =>
      tab === "requests"
        ? c.myState === "pending"
        : (c.myState ?? "accepted") === "accepted",
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((c) => {
      const last = c.messages[c.messages.length - 1];
      return matchesQuery(query, c.name, c.handle, last?.text ?? "");
    });

  return (
    <MessengerLayout
      narrow={narrow}
      hasSelection={selected !== null}
      list={
        <MessengerListPanel
          search={query}
          onSearchChange={setQuery}
          onNew={() => setShowForm((v) => !v)}
          notice={notice || undefined}
          notes={
            <NotesRow
              notes={notes}
              myName={demo.profile.name}
              onSaveMine={saveDemoNote}
              onDeleteMine={deleteDemoNote}
              onReply={replyDemoNote}
            />
          }
          summary={
            <>
              <MensajesTabs
                tab={tab}
                requests={requestCount}
                onChange={(next) => {
                  setTab(next);
                  setSelectedId(null);
                }}
              />
              <p className="hint" style={{ margin: ".6rem 0 .3rem" }}>
                Demostración: las conversaciones son de ejemplo y no se
                guardan.
              </p>
              <p className="hint" style={{ margin: 0 }}>
                {totalUnread > 0
                  ? `Tienes ${plural(totalUnread, "mensaje", "mensajes")} sin leer.`
                  : "No tienes mensajes sin leer."}{" "}
                La presencia se calcula con la última actividad de cada
                conversación.
              </p>
            </>
          }
          form={
            showForm ? (
              <>
                <label htmlFor="mcName">Nombre de la persona *</label>
                <input
                  id="mcName"
                  type="text"
                  maxLength={50}
                  placeholder="Ej. Nombre de tu amigo o de tu equipo"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <label htmlFor="mcHandle">Apodo (handle) o correo</label>
                <input
                  id="mcHandle"
                  type="text"
                  maxLength={60}
                  placeholder="ej. 0xusuario o correo@ejemplo.com"
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                />
                <div className="form-actions">
                  <Button onClick={createConversation}>
                    Empezar conversación
                  </Button>
                </div>
              </>
            ) : undefined
          }
        >
          {visible.length === 0 && !query.trim() ? (
            <EmptyState
              icon="💬"
              title={
                tab === "requests"
                  ? "No tienes solicitudes"
                  : "No tienes mensajes"
              }
              text={
                tab === "requests"
                  ? "Cuando te escriba alguien que no sigues, su solicitud aparecerá aquí para que decidas si aceptarla."
                  : "Cuando alguien te escriba, la conversación aparecerá aquí. Abre tu primera conversación con el botón de arriba: escribe a un amigo, a tu equipo o a quien conociste en un CTF."
              }
            />
          ) : visible.length === 0 ? (
            <p className="hint" style={{ margin: ".8rem 0 0" }}>
              Sin resultados para «{query.trim()}».
            </p>
          ) : (
            visible.map((c) => {
              const last = c.messages[c.messages.length - 1];
              return (
                <ConversationRow
                  key={c.id}
                  name={c.name}
                  meta={`${c.myState === "pending" ? "Solicitud · " : c.otherState === "pending" ? "Solicitud enviada · " : ""}${presenceLabel(c.updatedAt)} · ${timeAgo(c.updatedAt)}`}
                  lastText={
                    last
                      ? last.text
                      : "Sin mensajes todavía. Escribe el primero."
                  }
                  unread={c.unread}
                  selected={c.id === selectedId}
                  onClick={() => openConv(c.id)}
                />
              );
            })
          )}
        </MessengerListPanel>
      }
      detail={
        selected ? (
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
            }}
          >
            <RequestBanner
              myState={selected.myState ?? "accepted"}
              otherState={selected.otherState ?? "accepted"}
              otherName={selected.name}
              onAccept={() => respondRequest(selected.id, "accepted")}
              onDecline={() => respondRequest(selected.id, "declined")}
            />
            <ChatThread
              conv={selected}
              onBack={() => setSelectedId(null)}
              onSend={sendMessage}
              showBack={narrow}
              privacy={
                (selected.myState ?? "accepted") !== "accepted" ||
                (selected.otherState ?? "accepted") !== "accepted"
              }
            />
          </div>
        ) : (
          <NoConversationSelected />
        )
      }
    />
  );
}

/* ------------------------- Modo servidor --------------------------- */

interface ServerConv {
  id: string;
  otherId: string;
  name: string;
  handle: string;
  lastBody: string;
  lastAt: number;
  unread: number;
  myState: ParticipantState;
  otherState: ParticipantState;
}

function MensajesServidor() {
  const router = useRouter();
  const [myId, setMyId] = useState<string | null>(null);
  const [myName, setMyName] = useState("");
  const [convs, setConvs] = useState<ServerConv[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [handle, setHandle] = useState("");
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  const [serverDown, setServerDown] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<MensajesTab>("inbox");
  const [responding, setResponding] = useState(false);
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const [blockBusy, setBlockBusy] = useState(false);
  /* Notas visibles; null = migración 020 sin aplicar (fila oculta). */
  const [notes, setNotes] = useState<NoteView[] | null>(null);
  const [onlineIds, setOnlineIds] = useState<Set<string>>(new Set());
  const narrow = useNarrow();

  const selectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  const convIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    convIdsRef.current = new Set(convs.map((c) => c.id));
  }, [convs]);
  const fetchingConvRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
    /* GoTrue pide la apikey en /auth/v1/health: sin ella devuelve
       401 aunque el servidor esté arriba, y el banner de "sin
       conexión" salía en falso (visto en la consola de /mensajes:
       tres 401 seguidos con todo lo demás funcionando). La anon key
       es pública por diseño (ya va en el bundle del cliente, igual
       que en cada llamada de supabase-js), así que se manda como la
       manda el cliente: apikey + Authorization Bearer. */
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    if (url) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      fetch(`${url}/auth/v1/health`, {
        signal: ctrl.signal,
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
        },
      })
        .then((r) => {
          if (!r.ok) setServerDown(true);
        })
        .catch(() => setServerDown(true))
        .finally(() => clearTimeout(timer));
      return () => {
        clearTimeout(timer);
        ctrl.abort();
      };
    }
    return undefined;
  }, []);

  /* Carga completa de la lista. Se reutiliza al abrir la sección y
     como resincronización cuando el canal en vivo se (re)suscribe:
     así lo que llegó sin conexión aparece sin recargar la página. */
  const loadConvs = useCallback(async (userId: string) => {
    const supabase = createClient();
    /* Con la 017 aplicada se lee también el estado de solicitud;
       si aún no está, se cae a la lectura anterior para que la
       bandeja siga cargando (crear sí exigirá la migración). */
    let parts: { conversation_id: string; state?: string }[] | null =
      null;
    const withState = await supabase
      .from("conversation_participants")
      .select("conversation_id,state")
      .eq("user_id", userId);
    if (withState.error) {
      logSupabaseError("cargar participantes", withState.error);
      const fallback = await supabase
        .from("conversation_participants")
        .select("conversation_id")
        .eq("user_id", userId);
      if (fallback.error) {
        logSupabaseError("cargar participantes (respaldo)", fallback.error);
        setLoadError("No se pudieron cargar tus conversaciones.");
        setLoading(false);
        return;
      }
      parts = fallback.data;
    } else {
      parts = withState.data;
    }
    const myStateByConv = new Map<string, ParticipantState>(
      (parts ?? []).map((part) => [
        part.conversation_id,
        (part.state as ParticipantState | undefined) ?? "accepted",
      ]),
    );
    const convIds = (parts ?? []).map((part) => part.conversation_id);
    if (convIds.length === 0) {
      setConvs([]);
      setLoading(false);
      return;
    }
    const [othersResult, { data: msgs }] = await Promise.all([
      supabase
        .from("conversation_participants_view")
        .select("conversation_id,user_id,state")
        .in("conversation_id", convIds)
        .neq("user_id", userId),
      supabase
        .from("messages")
        .select("id,conversation_id,sender_id,body,read_at,created_at")
        .in("conversation_id", convIds)
        .order("created_at", { ascending: false })
        .limit(500),
    ]);
    let others = othersResult.data as
      | { conversation_id: string; user_id: string; state?: string }[]
      | null;
    if (othersResult.error) {
      logSupabaseError("cargar otros participantes", othersResult.error);
      const fallback = await supabase
        .from("conversation_participants_view")
        .select("conversation_id,user_id")
        .in("conversation_id", convIds)
        .neq("user_id", userId);
      others = fallback.data;
    }
    const otherByConv = new Map<string, string>();
    const otherStateByConv = new Map<string, ParticipantState>();
    for (const o of others ?? []) {
      otherByConv.set(o.conversation_id, o.user_id);
      otherStateByConv.set(
        o.conversation_id,
        (o.state as ParticipantState | undefined) ?? "accepted",
      );
    }
    const otherIds = [...new Set(otherByConv.values())];
    const { data: profiles } = await supabase
      .from("profiles_public")
      .select("id,handle,display_name,avatar_color")
      .in(
        "id",
        otherIds.length > 0
          ? otherIds
          : ["00000000-0000-0000-0000-000000000000"],
      );
    const profileById = new Map(
      ((profiles ?? []) as {
        id: string;
        handle: string;
        display_name: string;
        avatar_color: string;
      }[]).map((p) => [p.id, p]),
    );
    const lastByConv = new Map<string, Message>();
    const unreadByConv = new Map<string, number>();
    for (const m of (msgs ?? []) as Message[]) {
      if (!lastByConv.has(m.conversation_id)) {
        lastByConv.set(m.conversation_id, m);
      }
      if (m.sender_id !== userId && m.read_at === null) {
        unreadByConv.set(
          m.conversation_id,
          (unreadByConv.get(m.conversation_id) ?? 0) + 1,
        );
      }
    }
    const list: ServerConv[] = convIds
      .map((id) => {
        const otherId = otherByConv.get(id) ?? "";
        const p = profileById.get(otherId);
        const last = lastByConv.get(id);
        return {
          id,
          otherId,
          name: p?.display_name || p?.handle || "Usuario",
          handle: p?.handle ? `@${p.handle}` : "",
          lastBody: last?.body ?? "",
          lastAt: last ? Date.parse(last.created_at) : 0,
          /* La conversación abierta no resucita como no leída al
             resincronizar (su read_at puede ir en camino). */
          unread:
            selectedIdRef.current === id
              ? 0
              : (unreadByConv.get(id) ?? 0),
          myState: myStateByConv.get(id) ?? "accepted",
          otherState: otherStateByConv.get(id) ?? "accepted",
        };
      })
      .sort((a, b) => b.lastAt - a.lastAt);
    setConvs(list);
    setLoading(false);
  }, []);

  /* Una conversación que llega en vivo y aún no está en la lista
     (solicitud nueva o primer mensaje de alguien): se trae su ficha
     y se añade sin recargar. */
  const fetchConv = useCallback(
    async (userId: string, conversationId: string) => {
      if (convIdsRef.current.has(conversationId)) return;
      if (fetchingConvRef.current.has(conversationId)) return;
      fetchingConvRef.current.add(conversationId);
      try {
        const supabase = createClient();
        const [{ data: parts }, { data: msgs }] = await Promise.all([
          supabase
            .from("conversation_participants_view")
            .select("user_id,state")
            .eq("conversation_id", conversationId),
          supabase
            .from("messages")
            .select("id,conversation_id,sender_id,body,read_at,created_at")
            .eq("conversation_id", conversationId)
            .order("created_at", { ascending: false })
            .limit(50),
        ]);
        const rows = (parts ?? []) as {
          user_id: string;
          state?: string;
        }[];
        const mine = rows.find((r) => r.user_id === userId);
        if (!mine) return;
        const other = rows.find((r) => r.user_id !== userId);
        const otherId = other?.user_id ?? "";
        let name = "Usuario";
        let handle = "";
        if (otherId) {
          const { data: profile } = await supabase
            .from("profiles_public")
            .select("handle,display_name")
            .eq("id", otherId)
            .maybeSingle();
          if (profile) {
            name = profile.display_name || profile.handle || name;
            handle = profile.handle ? `@${profile.handle}` : "";
          }
        }
        const messages = (msgs ?? []) as Message[];
        const last = messages[0];
        const conv: ServerConv = {
          id: conversationId,
          otherId,
          name,
          handle,
          lastBody: last?.body ?? "",
          lastAt: last ? Date.parse(last.created_at) : Date.now(),
          unread: messages.filter(
            (m) => m.sender_id !== userId && m.read_at === null,
          ).length,
          myState: (mine.state as ParticipantState | undefined) ?? "accepted",
          otherState:
            (other?.state as ParticipantState | undefined) ?? "accepted",
        };
        setConvs((prev) =>
          prev.some((c) => c.id === conversationId)
            ? prev
            : [conv, ...prev],
        );
      } finally {
        fetchingConvRef.current.delete(conversationId);
      }
    },
    [],
  );

  useEffect(() => {
    let alive = true;
    const supabase = createClient();
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!alive) return;
      if (!user) {
        router.push("/login");
        return;
      }
      setMyId(user.id);
      void loadConvs(user.id);
      void supabase
        .from("user_blocks")
        .select("blocked_id")
        .eq("blocker_id", user.id)
        .then(({ data }) => {
          if (data) {
            setBlockedIds(
              new Set(data.map((r) => String(r.blocked_id))),
            );
          }
        });
      void supabase
        .from("profiles")
        .select("handle,display_name")
        .eq("id", user.id)
        .maybeSingle()
        .then(({ data }) => {
          if (alive && data) {
            setMyName(data.display_name || data.handle || "");
          }
        });
    })();
    return () => {
      alive = false;
    };
  }, [router, loadConvs]);

  /* Bandeja en vivo: mensajes nuevos (también de conversaciones que
     no están abiertas), conversaciones/solicitudes que llegan y
     aceptar/rechazar, todo sin recargar. Al (re)suscribirse el canal
     se resincroniza la lista para cubrir huecos sin conexión. */
  useEffect(() => {
    if (!myId) return;
    const off = subscribeToInbox(myId, {
      onMessage: (msg) => {
        if (!convIdsRef.current.has(msg.conversation_id)) {
          void fetchConv(myId, msg.conversation_id);
          return;
        }
        setConvs((prev) =>
          prev.map((c) => {
            if (c.id !== msg.conversation_id) return c;
            const isMine = msg.sender_id === myId;
            const isOpen = selectedIdRef.current === msg.conversation_id;
            return {
              ...c,
              /* Escribir acepta la solicitud (trigger de la 017). */
              myState: isMine ? ("accepted" as const) : c.myState,
              lastBody: msg.body,
              lastAt: Date.parse(msg.created_at),
              unread: isMine || isOpen ? c.unread : c.unread + 1,
            };
          }),
        );
      },
      onParticipant: (row, event) => {
        if (event === "INSERT") {
          if (
            row.user_id === myId &&
            !convIdsRef.current.has(row.conversation_id)
          ) {
            void fetchConv(myId, row.conversation_id);
          }
          return;
        }
        if (!row.state) return;
        setConvs((prev) =>
          prev.map((c) => {
            if (c.id !== row.conversation_id) return c;
            return row.user_id === myId
              ? { ...c, myState: row.state as ParticipantState }
              : { ...c, otherState: row.state as ParticipantState };
          }),
        );
      },
      onResync: () => {
        void loadConvs(myId);
      },
    });
    return off;
  }, [myId, loadConvs, fetchConv]);

  /* Notas en vivo: leer al entrar y releer con cada cambio. Si la
     020 no está aplicada, fetchNotes devuelve null y la fila se
     oculta sin romper nada. */
  useEffect(() => {
    if (!myId) return;
    let alive = true;
    const reload = () => {
      void fetchNotes(myId).then((list) => {
        if (alive) setNotes(list);
      });
    };
    reload();
    const off = subscribeToNotes(reload);
    return () => {
      alive = false;
      off();
    };
  }, [myId]);

  /* Presencia: publico que estoy en Mensajes y sé quién más está. */
  useEffect(() => {
    if (!myId) return;
    const off = joinOnlinePresence(myId, (ids) => {
      setOnlineIds(ids);
    });
    return off;
  }, [myId]);

  const selected = convs.find((c) => c.id === selectedId) ?? null;
  const totalUnread = convs
    .filter((c) => c.myState === "accepted")
    .reduce((a, c) => a + c.unread, 0);
  const requestCount = convs.filter((c) => c.myState === "pending").length;

  function openConv(id: string) {
    setConvs((prev) =>
      prev.map((c) => (c.id === id ? { ...c, unread: 0 } : c)),
    );
    setSelectedId(id);
  }

  /** Un mensaje del hilo abierto actualiza la lista al instante
      (la suscripción de bandeja también lo trae; es idempotente). */
  function handleServerMessage(msg: Message) {
    setConvs((prev) =>
      prev.map((c) => {
        if (c.id !== msg.conversation_id) return c;
        const isMine = myId !== null && msg.sender_id === myId;
        return {
          ...c,
          myState: isMine ? ("accepted" as const) : c.myState,
          lastBody: msg.body,
          lastAt: Date.parse(msg.created_at),
          unread: c.unread,
        };
      }),
    );
  }

  async function respondRequest(
    conversationId: string,
    state: ParticipantState,
  ) {
    if (!myId || responding) return;
    setResponding(true);
    setNotice("");
    const supabase = createClient();
    const { error } = await supabase
      .from("conversation_participants")
      .update({ state, responded_at: new Date().toISOString() })
      .eq("conversation_id", conversationId)
      .eq("user_id", myId);
    setResponding(false);
    if (error) {
      logSupabaseError("responder solicitud", error);
      setNotice(
        /cuenta suspendida|permiso denegado/i.test(error.message ?? "")
          ? "No tienes permiso para responder esta solicitud."
          : "No se pudo guardar tu respuesta. Revisa tu conexión e inténtalo de nuevo.",
      );
      return;
    }
    setConvs((prev) =>
      prev.map((c) =>
        c.id === conversationId ? { ...c, myState: state, unread: 0 } : c,
      ),
    );
    if (state === "accepted") {
      setTab("inbox");
      setNotice("Solicitud aceptada: ya está en tu bandeja.");
    } else {
      setSelectedId(null);
      setNotice("Solicitud rechazada.");
    }
  }

  async function toggleBlock(otherId: string) {
    if (!myId || blockBusy || !otherId) return;
    setBlockBusy(true);
    setNotice("");
    const supabase = createClient();
    const blocked = blockedIds.has(otherId);
    const { error } = blocked
      ? await supabase
          .from("user_blocks")
          .delete()
          .eq("blocker_id", myId)
          .eq("blocked_id", otherId)
      : await supabase
          .from("user_blocks")
          .insert({ blocker_id: myId, blocked_id: otherId });
    setBlockBusy(false);
    if (error) {
      logSupabaseError("bloquear usuario", error);
      setNotice("No se pudo guardar el bloqueo. Revisa tu conexión e inténtalo de nuevo.");
      return;
    }
    setBlockedIds((prev) => {
      const next = new Set(prev);
      if (blocked) next.delete(otherId);
      else next.add(otherId);
      return next;
    });
    setNotice(
      blocked
        ? "Usuario desbloqueado: ya pueden escribirse."
        : "Usuario bloqueado: ya no puede escribirte ni reabrir la conversación.",
    );
  }

  async function createConversation() {
    if (!myId) return;
    const h = handle.trim().replace(/^@/, "");
    if (!h) {
      setNotice("Escribe el apodo de la persona.");
      return;
    }
    setCreating(true);
    setNotice("");
    const supabase = createClient();
    const { data: profile, error: profileError } = await supabase
      .from("profiles_public")
      .select("id,handle,display_name,avatar_color")
      .eq("handle", h)
      .maybeSingle();
    if (profileError) {
      logSupabaseError("buscar perfil por handle", profileError);
      setNotice(
        "El servidor no pudo buscar esa cuenta. Revisa tu conexión e inténtalo de nuevo.",
      );
      setCreating(false);
      return;
    }
    if (!profile) {
      setNotice(`No encontramos a @${h}. Revisa el apodo.`);
      setCreating(false);
      return;
    }
    if (profile.id === myId) {
      setNotice("No puedes escribirte a ti mismo.");
      setCreating(false);
      return;
    }
    /* Creación atómica en el servidor (017): decide si entra directo
       o como solicitud según si la otra persona te sigue. */
    const { data, error } = await supabase.rpc("create_dm", {
      p_other_id: profile.id,
    });
    if (error || !data) {
      logSupabaseError("create_dm", error);
      setNotice(
        error
          ? createErrorNotice(error)
          : "El servidor no pudo crear la conversación. Inténtalo de nuevo.",
      );
      setCreating(false);
      return;
    }
    const result = data as {
      conversation_id: string;
      my_state: ParticipantState;
      other_state: ParticipantState;
      created: boolean;
    };
    const convId = result.conversation_id;
    setConvs((prev) => {
      const existing = prev.find((c) => c.id === convId);
      if (existing) {
        return prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                myState: result.my_state,
                otherState: result.other_state,
              }
            : c,
        );
      }
      const created: ServerConv = {
        id: convId,
        otherId: profile.id,
        name: profile.display_name || profile.handle,
        handle: `@${profile.handle}`,
        lastBody: "",
        lastAt: Date.now(),
        unread: 0,
        myState: result.my_state,
        otherState: result.other_state,
      };
      return [created, ...prev];
    });
    setHandle("");
    setShowForm(false);
    setCreating(false);
    setTab(result.my_state === "pending" ? "requests" : "inbox");
    setSelectedId(convId);
    if (result.other_state === "pending") {
      setNotice(
        `Solicitud enviada a @${profile.handle}: la verá en sus solicitudes y podrá aceptarla o rechazarla.`,
      );
    }
  }

  /* ------------------------------ Notas ------------------------------ */

  async function saveNote(body: string): Promise<string | null> {
    if (!myId) return "Inicia sesión para publicar una nota.";
    const { error } = await saveMyNote(myId, body);
    if (!error) {
      setNotes((prev) => [
        {
          userId: myId,
          name: myName || "Tú",
          handle: "",
          body: body.trim(),
          createdAt: Date.now(),
          mine: true,
        },
        ...(prev ?? []).filter((n) => !n.mine),
      ]);
      setNotice("Nota publicada: la ven tus mutuos durante 24 horas.");
    }
    return error;
  }

  async function deleteNote(): Promise<string | null> {
    if (!myId) return "Inicia sesión para borrar tu nota.";
    const { error } = await deleteMyNote(myId);
    if (!error) {
      setNotes((prev) => (prev ?? []).filter((n) => !n.mine));
      setNotice("Nota borrada.");
    }
    return error;
  }

  /** Responder una nota = DM normal vía create_dm (017): como solo
      los mutuos ven notas, entra directo; si la relación cambió, la
      regla de solicitudes se aplica igual. */
  async function replyNote(
    note: NoteView,
    text: string,
  ): Promise<string | null> {
    if (!myId) return "Inicia sesión para responder.";
    const supabase = createClient();
    const { data, error } = await supabase.rpc("create_dm", {
      p_other_id: note.userId,
    });
    if (error || !data) {
      logSupabaseError("create_dm (nota)", error);
      return error
        ? createErrorNotice(error)
        : "El servidor no pudo abrir la conversación. Inténtalo de nuevo.";
    }
    const result = data as {
      conversation_id: string;
      my_state: ParticipantState;
      other_state: ParticipantState;
      created: boolean;
    };
    const { error: sendError } = await supabase.from("messages").insert({
      conversation_id: result.conversation_id,
      sender_id: myId,
      body: text,
    });
    if (sendError) {
      logSupabaseError("enviar respuesta a nota", sendError);
      return /cuenta suspendida/i.test(sendError.message ?? "")
        ? "Tu cuenta está suspendida: no puedes enviar mensajes."
        : "No se pudo enviar la respuesta. Revisa tu conexión e inténtalo de nuevo.";
    }
    setConvs((prev) => {
      const existing = prev.find((c) => c.id === result.conversation_id);
      if (existing) {
        return prev.map((c) =>
          c.id === result.conversation_id
            ? {
                ...c,
                myState: result.my_state,
                otherState: result.other_state,
                lastBody: text,
                lastAt: Date.now(),
              }
            : c,
        );
      }
      return [
        {
          id: result.conversation_id,
          otherId: note.userId,
          name: note.name,
          handle: note.handle,
          lastBody: text,
          lastAt: Date.now(),
          unread: 0,
          myState: result.my_state,
          otherState: result.other_state,
        },
        ...prev,
      ];
    });
    setTab(result.my_state === "pending" ? "requests" : "inbox");
    setSelectedId(result.conversation_id);
    setNotice(`Respuesta enviada a ${note.name}.`);
    return null;
  }

  /* Conversación seleccionada, en el formato que espera ChatThread. */
  const threadConv: DemoConversation | null = selected
    ? {
        id: selected.id,
        name: selected.name,
        handle: selected.handle,
        unread: 0,
        updatedAt: selected.lastAt,
        messages: [],
        myState: selected.myState,
        otherState: selected.otherState,
      }
    : null;

  const visible = convs
    .filter(
      (c) =>
        (tab === "requests"
          ? c.myState === "pending"
          : c.myState === "accepted") &&
        matchesQuery(query, c.name, c.handle, c.lastBody),
    )
    .sort((a, b) => b.lastAt - a.lastAt);

  return (
    <>
      {serverDown ? (
        <BackendNotice text="No pudimos conectar con el servidor. Revisa tu conexión: tus mensajes no se guardan hasta que vuelva la conexión." />
      ) : null}
      <MessengerLayout
        narrow={narrow}
        hasSelection={selected !== null}
        list={
          <MessengerListPanel
            search={query}
            onSearchChange={setQuery}
            onNew={() => setShowForm((v) => !v)}
            notice={notice || undefined}
            notes={
              notes !== null ? (
                <NotesRow
                  notes={notes}
                  myName={myName || "Tú"}
                  onSaveMine={saveNote}
                  onDeleteMine={deleteNote}
                  onReply={replyNote}
                />
              ) : undefined
            }
            summary={
              <>
                <MensajesTabs
                  tab={tab}
                  requests={requestCount}
                  onChange={(next) => {
                    setTab(next);
                    setSelectedId(null);
                  }}
                />
                <p className="hint" style={{ margin: ".6rem 0 0" }}>
                  {tab === "requests"
                    ? requestCount > 0
                      ? `Tienes ${plural(requestCount, "solicitud", "solicitudes")} por revisar.`
                      : "No tienes solicitudes pendientes."
                    : totalUnread > 0
                      ? `Tienes ${plural(totalUnread, "mensaje", "mensajes")} sin leer.`
                      : "No tienes mensajes sin leer."}
                </p>
              </>
            }
            form={
              showForm ? (
                <>
                  <label htmlFor="mcHandle">
                    Apodo (handle) de la persona *
                  </label>
                  <input
                    id="mcHandle"
                    type="text"
                    maxLength={60}
                    placeholder="ej. 0xusuario"
                    value={handle}
                    onChange={(e) => setHandle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void createConversation();
                    }}
                  />
                  <p className="hint">
                    Buscamos por su apodo en HackRadar. Si ya tienes una
                    conversación con esa persona, se abre directamente.
                    Si no te sigue, le llegará como solicitud.
                  </p>
                  <div className="form-actions">
                    <Button
                      onClick={() => void createConversation()}
                      disabled={creating}
                    >
                      {creating ? "Buscando…" : "Empezar conversación"}
                    </Button>
                  </div>
                </>
              ) : undefined
            }
          >
            {loading ? (
              <p className="hint">Cargando conversaciones…</p>
            ) : loadError ? (
              <div className="notice">{loadError}</div>
            ) : visible.length === 0 && !query.trim() ? (
              <EmptyState
                icon="💬"
                title={
                  tab === "requests"
                    ? "No tienes solicitudes"
                    : "No tienes mensajes"
                }
                text={
                  tab === "requests"
                    ? "Cuando te escriba alguien que no sigues, su solicitud aparecerá aquí para que decidas si aceptarla."
                    : "Cuando alguien te escriba, la conversación aparecerá aquí. Abre tu primera conversación con el botón de arriba: escribe a un amigo, a tu equipo o a quien conociste en un CTF."
                }
              />
            ) : visible.length === 0 ? (
              <p className="hint" style={{ margin: ".8rem 0 0" }}>
                Sin resultados para «{query.trim()}».
              </p>
            ) : (
              visible.map((c) => (
                <ConversationRow
                  key={c.id}
                  name={c.name}
                  meta={`${c.myState === "pending" ? "Solicitud · " : c.otherState === "pending" ? "Solicitud enviada · " : ""}${c.handle}${c.lastAt > 0 ? ` · ${listTimeLabel(c.lastAt)}` : ""}`}
                  lastText={
                    c.lastBody
                      ? c.lastBody
                      : "Sin mensajes todavía. Escribe el primero."
                  }
                  unread={c.unread}
                  selected={c.id === selectedId}
                  online={
                    c.myState === "accepted" && onlineIds.has(c.otherId)
                  }
                  onClick={() => openConv(c.id)}
                />
              ))
            )}
          </MessengerListPanel>
        }
        detail={
          selected && threadConv && myId ? (
            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
              }}
            >
              <RequestBanner
                myState={selected.myState}
                otherState={selected.otherState}
                otherName={selected.name}
                busy={responding}
                onAccept={() =>
                  void respondRequest(selected.id, "accepted")
                }
                onDecline={() =>
                  void respondRequest(selected.id, "declined")
                }
              />
              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  padding: ".4rem .8rem 0",
                }}
              >
                <Button
                  size="small"
                  variant="ghost"
                  disabled={blockBusy}
                  onClick={() => void toggleBlock(selected.otherId)}
                >
                  {blockedIds.has(selected.otherId)
                    ? "Desbloquear usuario"
                    : "Bloquear usuario"}
                </Button>
              </div>
              <ChatThread
                conv={threadConv}
                onBack={() => setSelectedId(null)}
                onSend={() => {
                  /* En servidor, el envío lo hace ChatThread. */
                }}
                server={{ conversationId: selected.id, myId }}
                otherUserId={selected.otherId}
                onServerMessage={handleServerMessage}
                showBack={narrow}
                privacy={
                  selected.myState !== "accepted" ||
                  selected.otherState !== "accepted"
                }
                otherOnline={onlineIds.has(selected.otherId)}
              />
            </div>
          ) : (
            <NoConversationSelected />
          )
        }
      />
    </>
  );
}
