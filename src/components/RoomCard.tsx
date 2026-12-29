/* Tarjeta de una sala de práctica: chat, enlace de reunión y
   agenda de pendientes con estados. Fase 4: borrar la sala solo lo
   ve quien la creó, en el menú "⋯" único y con confirmación.
   - Demo / local: todo en memoria, como antes.
   - Servidor (prop `server`): el chat se lee de `room_messages` y
     se recibe en vivo con Realtime (subscribeToRoom); enviar es un
     insert con el cliente del navegador. Si el envío falla, se avisa
     en pantalla y el mensaje no se envía. La presencia se anuncia
     con trackPresence al entrar en la sala y se muestra quién está
     dentro ahora con subscribeToPresence. La agenda vive en
     `room_tasks` (RLS: la crea su autor; la cambia su creador o la
     persona asignada): agregar y marcar pendientes son escrituras
     en el servidor, con aviso en pantalla si fallan.
   No hay videollamada dentro de la app: el enlace es a una reunión
   externa. */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { OverflowMenu } from "@/components/OverflowMenu";
import { ProfileLink } from "@/components/ProfileLink";
import { timeAgo, type DemoRoom } from "@/lib/demo";
import { createClient } from "@/lib/supabase/client";
import {
  subscribeToPresence,
  subscribeToRoom,
  trackPresence,
  type PresenceUser,
} from "@/lib/realtime";
import type { RoomMessage, RoomTask } from "@/lib/types";

/** Datos del modo servidor. Sin `server`, la tarjeta es demo/local. */
export interface RoomCardServer {
  roomId: string;
  myId: string;
  myHandle: string;
  myDisplayName: string;
}

interface AuthorProfile {
  handle: string;
  display_name: string;
  avatar_color: string;
}

export function RoomCard({
  room,
  onSendMessage,
  onToggleTask,
  onAddTask,
  onDelete,
  server,
}: {
  room: DemoRoom;
  onSendMessage?: (roomId: string, text: string) => void;
  onToggleTask?: (roomId: string, taskId: string) => void;
  onAddTask?: (roomId: string, text: string) => void;
  /** Borrar la sala (solo su creador lo ve). */
  onDelete?: (id: string) => void;
  server?: RoomCardServer | null;
}) {
  const [msg, setMsg] = useState("");
  const [task, setTask] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mine = !!room.mine;

  /* ------------------------- Modo servidor ------------------------- */
  const isServer = !!server;
  const roomId = server?.roomId ?? null;
  const myId = server?.myId ?? null;
  const [serverMessages, setServerMessages] = useState<RoomMessage[]>([]);
  const [authors, setAuthors] = useState<Record<string, AuthorProfile>>({});
  /* Quién está dentro de la sala ahora (presencia en vivo). */
  const [presentUsers, setPresentUsers] = useState<PresenceUser[]>([]);
  const [serverLoading, setServerLoading] = useState(!!server);
  const [serverError, setServerError] = useState("");
  const [sendNotice, setSendNotice] = useState("");
  /* Agenda en modo servidor: filas de `room_tasks` (ver arriba). */
  const [serverTasks, setServerTasks] = useState<RoomTask[]>([]);
  const [tasksError, setTasksError] = useState("");
  const [taskNotice, setTaskNotice] = useState("");
  /* Autores ya pedidos (evita pedir el mismo perfil dos veces). */
  const fetchedAuthorsRef = useRef<Set<string>>(new Set());
  /* Al cambiar de sala, reiniciar el chat (ajuste de estado durante
     el render, patrón recomendado por React). */
  const [prevRoomId, setPrevRoomId] = useState<string | null>(roomId);
  if (prevRoomId !== roomId) {
    setPrevRoomId(roomId);
    setServerMessages([]);
    setServerError("");
    setServerLoading(!!roomId);
    setPresentUsers([]);
    setServerTasks([]);
    setTasksError("");
    setTaskNotice("");
  }

  const ensureAuthor = useCallback((authorId: string) => {
    if (authorId === myId || fetchedAuthorsRef.current.has(authorId)) return;
    fetchedAuthorsRef.current.add(authorId);
    void createClient()
      .from("profiles_public")
      .select("handle,display_name,avatar_color")
      .eq("id", authorId)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        setAuthors((prev) => ({
          ...prev,
          [authorId]: data as AuthorProfile,
        }));
      });
  }, [myId]);

  useEffect(() => {
    if (!roomId || !myId) return;
    let alive = true;
    const supabase = createClient();
    supabase
      .from("room_messages")
      .select("id,room_id,author_id,body,created_at")
      .eq("room_id", roomId)
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (!alive) return;
        setServerLoading(false);
        if (error) {
          setServerError(
            "No se pudieron cargar los mensajes de la sala.",
          );
          return;
        }
        const rows = (data ?? []) as RoomMessage[];
        setServerMessages(rows);
        for (const m of rows) ensureAuthor(m.author_id);
      });
    /* En vivo: al montar la tarjeta, suscribirse; al salir, cancelar. */
    const off = subscribeToRoom(roomId, (m) => {
      if (!alive) return;
      /* Defensa en profundidad: el canal filtra por sala, pero si
         llegara un mensaje de otra sala, no se pinta en esta. */
      if (m.room_id !== roomId) return;
      setServerMessages((prev) =>
        prev.some((x) => x.id === m.id) ? prev : [...prev, m],
      );
      ensureAuthor(m.author_id);
    });
    return () => {
      alive = false;
      off();
    };
  }, [roomId, myId, ensureAuthor]);

  /* Agenda del servidor: pendientes de `room_tasks` de esta sala. */
  useEffect(() => {
    if (!roomId || !myId) return;
    let alive = true;
    createClient()
      .from("room_tasks")
      .select("id,room_id,title,description,assigned_to,status,created_by,created_at,updated_at")
      .eq("room_id", roomId)
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) {
          setTasksError("No se pudo cargar la agenda de la sala.");
          return;
        }
        setServerTasks((data ?? []) as RoomTask[]);
      });
    return () => {
      alive = false;
    };
  }, [roomId, myId]);

  /* Presencia: anunciar que estoy dentro de la sala. Solo en salas
     públicas: la presencia de Realtime (broadcast) no pasa por RLS
     y cualquiera podría unirse al canal `room:<id>` y ver quién está
     en una sala privada . En salas privadas no
     hay presencia: el chat y la agenda siguen funcionando. */
  const presenceHandle = server?.myHandle ?? "";
  const presenceName = server?.myDisplayName ?? "";
  useEffect(() => {
    if (!roomId || !myId || room.private) return;
    let off: (() => void) | undefined;
    try {
      off = trackPresence(`room:${roomId}`, {
        user_id: myId,
        handle: presenceHandle,
        display_name: presenceName,
      });
    } catch {
      /* La presencia es un extra: si falla, el chat sigue. */
    }
    return () => {
      off?.();
    };
  }, [roomId, myId, presenceHandle, presenceName, room.private]);

  /* Presencia: ver quién está dentro de la sala ahora. */
  useEffect(() => {
    if (!roomId || !myId || room.private) return;
    let off: (() => void) | undefined;
    try {
      off = subscribeToPresence(`room:${roomId}`, (users) => {
        setPresentUsers(users);
      });
    } catch {
      /* La presencia es un extra: si falla, el chat sigue. */
    }
    return () => {
      off?.();
      setPresentUsers([]);
    };
  }, [roomId, myId, room.private]);

  async function sendServer(text: string) {
    if (!roomId || !myId) return;
    setSendNotice("");
    const supabase = createClient();
    const { data, error } = await supabase
      .from("room_messages")
      .insert({ room_id: roomId, author_id: myId, body: text })
      .select("id,room_id,author_id,body,created_at")
      .single();
    if (error || !data) {
      setSendNotice("No se pudo enviar el mensaje. Revisa tu conexión e inténtalo de nuevo.");
      return;
    }
    const row = data as RoomMessage;
    setServerMessages((prev) =>
      prev.some((m) => m.id === row.id) ? prev : [...prev, row],
    );
  }

  /* ------------------------------ Envío ---------------------------- */
  function send() {
    const t = msg.trim();
    if (!t) return;
    if (isServer) {
      void sendServer(t);
    } else {
      onSendMessage?.(room.id, t);
    }
    setMsg("");
  }

  async function addTask() {
    const t = task.trim();
    if (!t) return;
    if (isServer) {
      if (!roomId || !myId) return;
      setTaskNotice("");
      const { data, error } = await createClient()
        .from("room_tasks")
        .insert({ room_id: roomId, title: t, created_by: myId, status: "pendiente" })
        .select("id,room_id,title,description,assigned_to,status,created_by,created_at,updated_at")
        .single();
      if (error || !data) {
        setTaskNotice("No se pudo agregar el pendiente. Revisa tu conexión e inténtalo de nuevo.");
        return;
      }
      setServerTasks((prev) => [...prev, data as RoomTask]);
    } else {
      onAddTask?.(room.id, t);
    }
    setTask("");
  }

  async function toggleTask(taskId: string) {
    if (isServer) {
      const current = serverTasks.find((x) => x.id === taskId);
      if (!current) return;
      const next = current.status === "hecho" ? "pendiente" : "hecho";
      setTaskNotice("");
      const { error } = await createClient()
        .from("room_tasks")
        .update({ status: next })
        .eq("id", taskId)
        .eq("room_id", roomId);
      if (error) {
        setTaskNotice(
          "No se pudo cambiar el pendiente: solo quien lo creó (o la persona asignada) puede cambiarlo.",
        );
        return;
      }
      setServerTasks((prev) =>
        prev.map((x) => (x.id === taskId ? { ...x, status: next } : x)),
      );
    } else {
      onToggleTask?.(room.id, taskId);
    }
  }

  /* Vista unificada del chat. */
  const viewMessages = isServer
    ? serverMessages.map((m) => ({
        id: m.id,
        text: m.body,
        ts: Date.parse(m.created_at),
        me: m.author_id === myId,
        author:
          m.author_id === myId
            ? "Tú"
            : (authors[m.author_id]?.display_name ||
              authors[m.author_id]?.handle ||
              "Alguien"),
        authorHandle:
          m.author_id === myId ? presenceHandle : (authors[m.author_id]?.handle ?? ""),
      }))
    : room.messages.map((m) => ({
        id: m.id,
        text: m.text,
        ts: m.ts,
        me: m.me,
        author: null as string | null,
        authorHandle: "",
      }));
  const viewTasks = isServer
    ? serverTasks.map((t) => ({
        id: t.id,
        text: t.title,
        done: t.status === "hecho",
      }))
    : room.tasks;

  return (
    <article className="card">
      <div
        style={{
          display: "flex",
          gap: ".6rem",
          flexWrap: "wrap",
          alignItems: "flex-start",
        }}
      >
        <div style={{ flex: 1, minWidth: "12rem" }}>
          <h3 style={{ fontSize: "1.08rem" }}>{room.name}</h3>
          <div className="rowtags">
            {room.private ? (
              <span className="tag">Privada</span>
            ) : (
              <span className="tag">Sala normal</span>
            )}
            {mine ? <span className="tag">Tu sala</span> : null}
            {isServer ? <span className="tag">En vivo</span> : null}
          </div>
        </div>
        {mine ? (
          <OverflowMenu
            label={`Más acciones de ${room.name}`}
            items={[
              {
                label: "Eliminar sala",
                icon: "trash",
                danger: true,
                onClick: () => setConfirmDelete(true),
              },
            ]}
          />
        ) : null}
      </div>
      {isServer && presentUsers.length > 0 ? (
        <p
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: ".4rem",
            fontSize: "0.8125rem",
            color: "var(--muted)",
            margin: ".6rem 0 0",
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: ".5rem",
              height: ".5rem",
              borderRadius: "50%",
              background: "var(--accent)",
              flex: "none",
            }}
          />
          En la sala ahora:{" "}
          {presentUsers.map((u, i) => (
            <span key={u.user_id}>
              {i > 0 ? ", " : ""}
              <ProfileLink handle={u.handle}>
                {u.user_id === myId ? "Tú" : u.display_name || u.handle || "Alguien"}
              </ProfileLink>
            </span>
          ))}
        </p>
      ) : null}
      <hr
        style={{
          border: 0,
          borderTop: "1px solid var(--border)",
          margin: "1rem 0",
        }}
      />
      <h4 style={{ margin: "0 0 .2rem", fontSize: ".92rem" }}>
        Chat de la sala
      </h4>
      {isServer && serverError ? (
        <div className="notice" role="status" style={{ margin: "0 0 .8rem" }}>
          {serverError}
        </div>
      ) : null}
      <div
        style={{ display: "flex", flexDirection: "column", gap: ".5rem" }}
      >
        {isServer && serverLoading ? (
          <p className="hint" role="status">Cargando mensajes…</p>
        ) : viewMessages.length === 0 ? (
          <p className="hint">
            Sin mensajes. Escribe el primero para abrir la conversación.
          </p>
        ) : (
          viewMessages.map((m) => (
            <div
              key={m.id}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: m.me ? "flex-end" : "flex-start",
              }}
            >
              {!m.me && m.author ? (
                <span
                  style={{
                    fontSize: "0.8125rem",
                    color: "var(--muted)",
                    marginBottom: ".15rem",
                  }}
                >
                  <ProfileLink handle={m.authorHandle}>{m.author}</ProfileLink>
                </span>
              ) : null}
              <div
                style={{
                  maxWidth: "78%",
                  padding: ".55rem .8rem",
                  borderRadius: 12,
                  fontSize: ".93rem",
                  background: m.me
                    ? "var(--accent-soft)"
                    : "var(--surface-2)",
                  border: "1px solid var(--border)",
                }}
              >
                {m.text}
              </div>
              <span
                style={{
                  fontSize: "0.8125rem",
                  color: "var(--muted)",
                  marginTop: ".15rem",
                }}
              >
                {timeAgo(m.ts)}
              </span>
            </div>
          ))
        )}
      </div>
      <div style={{ display: "flex", gap: ".5rem", marginTop: ".7rem" }}>
        <input
          type="text"
          placeholder="Mensaje para la sala…"
          maxLength={400}
          value={msg}
          onChange={(e) => setMsg(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") send();
          }}
          aria-label="Mensaje para la sala"
        />
        <Button size="small" onClick={send} disabled={!msg.trim()}>
          Enviar
        </Button>
      </div>
      {isServer && sendNotice ? (
        <p className="notice" role="status" style={{ margin: ".5rem 0 0" }}>
          {sendNotice}
        </p>
      ) : null}
      {isServer ? (
        <p className="hint" style={{ margin: ".5rem 0 0" }}>
          Los mensajes nuevos aparecen sin recargar.
        </p>
      ) : null}
      <hr
        style={{
          border: 0,
          borderTop: "1px solid var(--border)",
          margin: "1rem 0",
        }}
      />
      <h4 style={{ margin: 0, fontSize: ".92rem" }}>Agenda · pendientes</h4>
      {isServer && tasksError ? (
        <p className="notice" role="status" style={{ margin: ".5rem 0 0" }}>
          {tasksError}
        </p>
      ) : null}
      {viewTasks.length === 0 ? (
        <p className="hint">
          Sin pendientes. Agrega la primera tarea de la sala.
        </p>
      ) : (
        viewTasks.map((t) => (
          <div
            key={t.id}
            style={{
              display: "flex",
              gap: ".6rem",
              alignItems: "center",
              padding: ".5rem 0",
              borderTop: "1px solid var(--border)",
            }}
          >
            <input
              type="checkbox"
              checked={t.done}
              onChange={() => void toggleTask(t.id)}
              aria-label={`Marcar pendiente: ${t.text}`}
              style={{ width: "1.5rem", height: "1.5rem", flex: "none" }}
            />
            <span
              style={{
                flex: 1,
                textDecoration: t.done ? "line-through" : "none",
                opacity: t.done ? 0.65 : 1,
              }}
            >
              {t.text}
            </span>
            <span className="tag">{t.done ? "Hecho" : "Pendiente"}</span>
          </div>
        ))
      )}
      <div style={{ display: "flex", gap: ".5rem", marginTop: ".6rem" }}>
        <input
          type="text"
          placeholder="Nuevo pendiente…"
          maxLength={120}
          value={task}
          onChange={(e) => setTask(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void addTask();
          }}
          aria-label="Nuevo pendiente"
        />
        <Button size="small" variant="ghost" onClick={() => void addTask()}>
          Agregar
        </Button>
      </div>
      {isServer && taskNotice ? (
        <p className="notice" role="status" style={{ margin: ".5rem 0 0" }}>
          {taskNotice}
        </p>
      ) : null}
      {confirmDelete ? (
        <ConfirmDialog
          title={`¿Eliminar la sala «${room.name}»?`}
          text="La sala se borra con su chat y su agenda, y no se puede deshacer."
          onConfirm={() => {
            if (onDelete) onDelete(room.id);
          }}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
    </article>
  );
}
