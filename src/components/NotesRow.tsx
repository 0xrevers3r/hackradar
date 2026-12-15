/* Fila de notas arriba de Mensajes (estilo Instagram, adaptado):
   burbujas con texto corto sobre el avatar de cada mutuo, caducan a
   las 24 h (migración 020). Mi nota va primero: tocarla abre el
   editor (crear/editar/borrar); tocar la de otra persona la muestra
   y permite responderla por mensaje directo. La visibilidad la
   manda la base: aquí solo llega lo que la RLS deja leer. */

"use client";

import { useState } from "react";
import { Avatar, Button } from "@/components/ui";
import { BottomSheet } from "@/components/BottomSheet";
import { NOTE_MAX_LENGTH, type NoteView } from "@/lib/notes";

const bubbleStyle: React.CSSProperties = {
  maxWidth: "4.6rem",
  minHeight: "1.9rem",
  padding: ".3rem .45rem",
  borderRadius: ".8rem",
  border: "1px solid var(--border)",
  background: "var(--surface-2)",
  fontSize: ".72rem",
  lineHeight: 1.2,
  textAlign: "center",
  overflowWrap: "anywhere",
  display: "-webkit-box",
  WebkitLineClamp: 3,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
  position: "relative",
  zIndex: 1,
  marginBottom: "-.45rem",
};

function NoteItem({
  note,
  onClick,
}: {
  note: NoteView;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Nota de ${note.name}: ${note.body}`}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: ".25rem",
        width: "4.9rem",
        flex: "none",
        background: "none",
        border: 0,
        padding: ".2rem 0",
        color: "var(--text)",
        cursor: "pointer",
      }}
    >
      <span style={bubbleStyle}>{note.body}</span>
      <Avatar name={note.name} size="lg" />
      <span
        style={{
          fontSize: ".75rem",
          color: "var(--muted)",
          maxWidth: "4.9rem",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {note.mine ? "Tu nota" : note.name}
      </span>
    </button>
  );
}

export function NotesRow({
  notes,
  myName,
  onSaveMine,
  onDeleteMine,
  onReply,
}: {
  /** Notas visibles (puede incluir la mía). */
  notes: NoteView[];
  /** Mi nombre para el avatar de "comparte una nota". */
  myName: string;
  /** Devuelve mensaje de error o null si guardó. */
  onSaveMine: (body: string) => Promise<string | null>;
  onDeleteMine: () => Promise<string | null>;
  /** Responder la nota por DM; devuelve error o null. */
  onReply: (note: NoteView, text: string) => Promise<string | null>;
}) {
  const mine = notes.find((n) => n.mine) ?? null;
  const others = notes.filter((n) => !n.mine);
  const [editing, setEditing] = useState(false);
  const [viewing, setViewing] = useState<NoteView | null>(null);
  const [draft, setDraft] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function openEditor() {
    setDraft(mine?.body ?? "");
    setError("");
    setEditing(true);
  }

  async function save() {
    if (busy || !draft.trim()) return;
    setBusy(true);
    const err = await onSaveMine(draft.trim());
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    setEditing(false);
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    const err = await onDeleteMine();
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    setEditing(false);
  }

  async function sendReply() {
    if (busy || !viewing || !reply.trim()) return;
    setBusy(true);
    const err = await onReply(viewing, reply.trim());
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    setReply("");
    setViewing(null);
  }

  return (
    <div
      aria-label="Notas"
      style={{
        display: "flex",
        gap: ".4rem",
        overflowX: "auto",
        padding: ".55rem .9rem .15rem",
        flex: "none",
        scrollbarWidth: "thin",
      }}
    >
      {mine ? (
        <NoteItem note={mine} onClick={openEditor} />
      ) : (
        <button
          type="button"
          onClick={openEditor}
          aria-label="Comparte una nota"
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: ".25rem",
            width: "4.9rem",
            flex: "none",
            background: "none",
            border: 0,
            padding: ".2rem 0",
            color: "var(--text)",
            cursor: "pointer",
          }}
        >
          <span style={{ ...bubbleStyle, color: "var(--muted)" }}>
            Comparte una nota
          </span>
          <span style={{ position: "relative", display: "inline-flex" }}>
            <Avatar name={myName} size="lg" />
            <span
              aria-hidden="true"
              style={{
                position: "absolute",
                right: "-.15rem",
                bottom: "-.15rem",
                width: "1.05rem",
                height: "1.05rem",
                borderRadius: "50%",
                background: "var(--accent)",
                color: "var(--on-accent, #fff)",
                fontSize: ".8rem",
                lineHeight: "1.05rem",
                textAlign: "center",
                border: "2px solid var(--surface)",
              }}
            >
              +
            </span>
          </span>
          <span style={{ fontSize: ".75rem", color: "var(--muted)" }}>
            Tu nota
          </span>
        </button>
      )}
      {others.map((note) => (
        <NoteItem
          key={note.userId}
          note={note}
          onClick={() => {
            setReply("");
            setError("");
            setViewing(note);
          }}
        />
      ))}

      {editing ? (
        <BottomSheet title="Tu nota" onClose={() => setEditing(false)}>
          <label htmlFor="noteBody">Nota (máximo {NOTE_MAX_LENGTH} caracteres)</label>
          <textarea
            id="noteBody"
            rows={3}
            maxLength={NOTE_MAX_LENGTH}
            placeholder="Ej. ¿Quién va al CTF del sábado?"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            autoFocus
          />
          <p className="hint" style={{ margin: ".4rem 0 0" }}>
            {draft.trim().length}/{NOTE_MAX_LENGTH} · Solo la ven las
            personas que se siguen mutuamente contigo. Caduca en 24
            horas.
          </p>
          {error ? (
            <p className="notice" style={{ margin: ".6rem 0 0" }}>
              {error}
            </p>
          ) : null}
          <div
            className="form-actions"
            style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}
          >
            <Button
              variant="accent"
              disabled={busy || !draft.trim()}
              onClick={() => void save()}
            >
              {busy ? "Guardando…" : "Publicar nota"}
            </Button>
            {mine ? (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void remove()}
              >
                Borrar nota
              </Button>
            ) : null}
          </div>
        </BottomSheet>
      ) : null}

      {viewing ? (
        <BottomSheet
          title={`Nota de ${viewing.name}`}
          onClose={() => setViewing(null)}
        >
          <div
            style={{
              display: "flex",
              gap: ".7rem",
              alignItems: "center",
              marginBottom: ".8rem",
            }}
          >
            <Avatar name={viewing.name} size="lg" />
            <div style={{ minWidth: 0 }}>
              <b>{viewing.name}</b>
              {viewing.handle ? (
                <div
                  style={{ fontSize: ".85rem", color: "var(--muted)" }}
                >
                  {viewing.handle}
                </div>
              ) : null}
            </div>
          </div>
          <div
            style={{
              ...bubbleStyle,
              maxWidth: "100%",
              fontSize: "1rem",
              padding: ".8rem 1rem",
              marginBottom: "1rem",
              display: "block",
              overflow: "visible",
            }}
          >
            {viewing.body}
          </div>
          <label htmlFor="noteReply">Responder por mensaje directo</label>
          <div style={{ display: "flex", gap: ".5rem" }}>
            <input
              id="noteReply"
              type="text"
              maxLength={800}
              placeholder={`Responder a ${viewing.name}…`}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void sendReply();
              }}
              style={{ flex: 1, minWidth: 0 }}
            />
            <Button
              variant="accent"
              disabled={busy || !reply.trim()}
              onClick={() => void sendReply()}
            >
              {busy ? "Enviando…" : "Enviar"}
            </Button>
          </div>
          {error ? (
            <p className="notice" style={{ margin: ".6rem 0 0" }}>
              {error}
            </p>
          ) : null}
          <p className="hint" style={{ margin: ".6rem 0 0" }}>
            Tu respuesta le llega como mensaje directo.
          </p>
        </BottomSheet>
      ) : null}
    </div>
  );
}
