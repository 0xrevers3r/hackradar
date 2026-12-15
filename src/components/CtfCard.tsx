/* Tarjeta de una competencia CTF: sus retos con puntos, entrega de
   bandera y formulario para publicar un reto nuevo.
   La bandera de un reto del servidor se verifica con la función RPC
   verify_ctf_flag() (prop onVerifyFlag): el hash nunca se compara en
   el cliente. Los retos locales o demo mantienen la comprobación
   local de siempre (y se resuelven directo si no tienen bandera). */

"use client";

import { useState } from "react";
import { Button, EmptyState } from "@/components/ui";
import { BottomSheet } from "@/components/BottomSheet";
import { Icon } from "@/components/Icon";
import { fmtDate } from "@/components/format";
import type { LocalChallenge, LocalCtf } from "@/components/CtfContent";

export const CTF_CATS = [
  "Web",
  "Forense",
  "Cripto",
  "OSINT",
  "Reversing",
  "Pwn",
  "Redes",
  "Otro",
];

export function CtfCard({
  event,
  onSolve,
  onAddChallenge,
  onVerifyFlag,
  requireFlag,
}: {
  event: LocalCtf;
  onSolve: (eventId: string, challengeId: string) => void;
  onAddChallenge: (
    eventId: string,
    ch: Omit<LocalChallenge, "id" | "solved">,
  ) => void;
  /* Si está presente, el reto es del servidor: la bandera se verifica
     con verify_ctf_flag() y el resultado decide si se marca resuelto. */
  onVerifyFlag?: (
    challengeId: string,
    flag: string,
  ) => Promise<"ok" | "wrong" | "error">;
  /* En el servidor, publicar un reto exige bandera (sin ella nadie
     podría resolverlo con verificación). */
  requireFlag?: boolean;
}) {
  const [flagFor, setFlagFor] = useState<string | null>(null);
  const [flagValue, setFlagValue] = useState("");
  const [flagError, setFlagError] = useState("");
  const [validating, setValidating] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState("");
  const [cat, setCat] = useState(CTF_CATS[0]);
  const [pts, setPts] = useState(100);
  const [flag, setFlag] = useState("");

  const evPts = event.challenges.reduce(
    (a, ch) => a + (ch.solved ? ch.pts : 0),
    0,
  );

  async function submitFlag(ch: LocalChallenge) {
    if (onVerifyFlag) {
      const value = flagValue.trim();
      if (!value) {
        setFlagError("Escribe la bandera para validarla.");
        return;
      }
      setValidating(true);
      setFlagError("");
      const res = await onVerifyFlag(ch.id, value);
      setValidating(false);
      if (res === "ok") {
        setFlagFor(null);
        setFlagValue("");
        setFlagError("");
      } else if (res === "wrong") {
        setFlagError("Esa no es la bandera. Sigue intentando.");
      } else {
        setFlagError("No se pudo verificar la bandera. Intenta de nuevo.");
      }
      return;
    }
    if (ch.flag) {
      if (flagValue.trim() === ch.flag) {
        onSolve(event.id, ch.id);
        setFlagFor(null);
        setFlagValue("");
        setFlagError("");
      } else {
        setFlagError("Esa no es la bandera. Sigue intentando.");
      }
    } else {
      onSolve(event.id, ch.id);
      setFlagFor(null);
    }
  }

  function addChallenge() {
    const t = title.trim();
    if (!t) return;
    onAddChallenge(event.id, {
      title: t,
      cat,
      pts: Number.isFinite(pts) && pts > 0 ? pts : 100,
      flag: flag.trim() || undefined,
    });
    setTitle("");
    setCat(CTF_CATS[0]);
    setPts(100);
    setFlag("");
    setShowAdd(false);
  }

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
          <h3 style={{ fontSize: "1.08rem" }}>{event.name}</h3>
          <div style={{ color: "var(--muted)", fontSize: ".82rem" }}>
            {event.date ? fmtDate(event.date) : "Fecha por definir"} ·{" "}
            {evPts} pts ganados
          </div>
        </div>
      </div>
      {event.desc ? (
        <p
          style={{
            color: "var(--muted)",
            fontSize: ".93rem",
            margin: ".4rem 0 0",
          }}
        >
          {event.desc}
        </p>
      ) : null}
      <hr
        style={{
          border: 0,
          borderTop: "1px solid var(--border)",
          margin: "1rem 0",
        }}
      />
      {event.challenges.length === 0 ? (
        <EmptyState
          icon="🎯"
          title="Sin retos todavía"
          text="Agrega el primero abajo: título, categoría, puntos y bandera."
        />
      ) : (
        event.challenges.map((ch) => (
          <div
            key={ch.id}
            className="ctf-row"
            style={{
              display: "flex",
              gap: ".5rem",
              alignItems: "center",
              flexWrap: "wrap",
              padding: ".55rem 0",
              borderTop: "1px solid var(--border)",
            }}
          >
            <div style={{ flex: 1, minWidth: "10rem" }}>
              <b>{ch.title}</b>{" "}
              <span className="tag">{ch.cat}</span>{" "}
              <span className="tag">{ch.pts} pts</span>{" "}
              {ch.solved ? (
                <span
                  style={{
                    fontSize: ".82rem",
                    fontWeight: 600,
                    color: "var(--text)",
                  }}
                >
                  <Icon name="check" size={14} /> Resuelto
                </span>
              ) : null}
            </div>
            {!ch.solved && flagFor !== ch.id ? (
              <Button size="small" onClick={() => setFlagFor(ch.id)}>
                Entregar bandera
              </Button>
            ) : null}
            {!ch.solved && flagFor === ch.id ? (
              <div
                style={{
                  display: "flex",
                  gap: ".5rem",
                  flex: 1,
                  minWidth: "16rem",
                }}
              >
                <input
                  type="text"
                  className="mono"
                  placeholder="flag{...}"
                  value={flagValue}
                  onChange={(e) => setFlagValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void submitFlag(ch);
                  }}
                  aria-label={`Bandera del reto ${ch.title}`}
                />
                <Button
                  size="small"
                  onClick={() => void submitFlag(ch)}
                  disabled={validating}
                >
                  {validating ? "Validando…" : "Validar"}
                </Button>
              </div>
            ) : null}
            {flagFor === ch.id && flagError ? (
              <p
                style={{
                  width: "100%",
                  margin: 0,
                  fontSize: ".85rem",
                  color: "var(--red)",
                }}
              >
                {flagError}
              </p>
            ) : null}
          </div>
        ))
      )}
      <hr
        style={{
          border: 0,
          borderTop: "1px solid var(--border)",
          margin: "1rem 0",
        }}
      />
      <Button
        size="small"
        variant="ghost"
        onClick={() => setShowAdd(true)}
      >
        + Agregar reto
      </Button>
      {showAdd ? (
        <BottomSheet title="Agregar reto" onClose={() => setShowAdd(false)}>
          <label htmlFor={`ch-title-${event.id}`}>Título del reto</label>
          <input
            id={`ch-title-${event.id}`}
            type="text"
            maxLength={60}
            placeholder="Ej. Login inseguro"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <label htmlFor={`ch-cat-${event.id}`}>Categoría</label>
          <select
            id={`ch-cat-${event.id}`}
            value={cat}
            onChange={(e) => setCat(e.target.value)}
          >
            {CTF_CATS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <label htmlFor={`ch-pts-${event.id}`}>Puntos</label>
          <input
            id={`ch-pts-${event.id}`}
            type="number"
            min={10}
            max={1000}
            step={10}
            value={pts}
            onChange={(e) => setPts(parseInt(e.target.value, 10))}
          />
          <label htmlFor={`ch-flag-${event.id}`}>
            {requireFlag
              ? "Bandera correcta (obligatoria en el servidor)"
              : "Bandera correcta (opcional, para validarla aquí)"}
          </label>
          <input
            id={`ch-flag-${event.id}`}
            type="text"
            className="mono"
            maxLength={80}
            placeholder="flag{...}"
            value={flag}
            onChange={(e) => setFlag(e.target.value)}
          />
          <div className="form-actions">
            <Button
              size="small"
              onClick={addChallenge}
              disabled={!title.trim() || (requireFlag && !flag.trim())}
            >
              Publicar reto (+50 XP)
            </Button>
            <Button size="small" variant="ghost" onClick={() => setShowAdd(false)}>
              Cancelar
            </Button>
          </div>
          <p className="hint">
            {requireFlag
              ? "Publicar un reto da 50 XP. Se guarda en el servidor y su bandera se verifica ahí; por eso la bandera es obligatoria."
              : "Publicar un reto da 50 XP. Se registra en tu cuenta cuando Supabase esté conectado; por ahora solo se suma en esta pantalla."}
          </p>
        </BottomSheet>
      ) : null}
    </article>
  );
}
