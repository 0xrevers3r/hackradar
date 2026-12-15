/* Tarjeta de un hackatón: asistencia, equipos participantes y
   resultado final.
   Fase 4: los formularios de organizador (equipos participantes,
   resultado final, eliminar) solo los ve quien creó el hackatón;
   los demás solo leen y confirman asistencia.
   Asistencia (migración 013, tabla `hackathon_attendance`): en línea
   se guarda en Supabase ("Asistiré" / "Me interesa" / quitar, y
   "Recordarme" solo cuando se asistirá); en demo se guarda solo en
   memoria. Los contadores salen de la tabla, no se inventan. */

"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { OverflowMenu } from "@/components/OverflowMenu";
import { plural } from "@/components/format";
import { ProfileLink } from "@/components/ProfileLink";
import { isSafeExternalUrl } from "@/lib/safeUrl";

export interface HackathonResultView {
  id: string;
  userHandle: string;
  teamName: string | null;
  place: number | null;
  prize: string | null;
  mine: boolean;
}

/** Un asistente confirmado (para la lista de la tarjeta). */
export interface HackathonAttendeeView {
  handle: string;
  displayName: string;
  avatarColor: string;
  /** Soy yo (se muestra "Tú" en vez del handle). */
  isMe: boolean;
}

/** Asistencia de un hackatón: contadores reales de la tabla
 *  `hackathon_attendance` (o del estado local en demo) y mi estado. */
export interface HackathonAttendanceInfo {
  /** Cuántos confirmaron asistencia. */
  going: number;
  /** Cuántos marcaron interés. */
  interested: number;
  /** Mi estado: null si no marqué nada. */
  myStatus: "asistire" | "interesa" | null;
  /** Recordatorio activado (solo tiene sentido con "asistire"). */
  myRemind: boolean;
  /** Primeros asistentes confirmados (máx. los cargados). */
  attendees: HackathonAttendeeView[];
  /** Total de asistentes confirmados (puede ser mayor que attendees). */
  attendeesTotal: number;
  /** Se está guardando un cambio de asistencia. */
  busy: boolean;
}

export interface HackathonView {
  id: string;
  title: string;
  description: string;
  /** "12 dic 2026" o "Fecha por definir". */
  dateLabel: string;
  location: string;
  url: string | null;
  /** Yo lo creé (organizador). */
  mine: boolean;
  /** Inscrito (solo demo: no hay tabla de inscripciones en línea). */
  joined: boolean;
  /** Resultado final en texto (solo demo). */
  resultsText: string;
  /** Equipos anotados por el organizador (solo demo). */
  teams: string[];
  /** Resultados registrados (solo en línea). */
  results: HackathonResultView[];
}

/** 1 -> "1.er lugar", 2 -> "2.º lugar", 3 -> "3.er lugar". */
export function placeLabel(place: number | null): string {
  if (place === null || place === undefined) return "Sin lugar";
  if (place === 1) return "1.er lugar";
  if (place === 2) return "2.º lugar";
  if (place === 3) return "3.er lugar";
  return `${place}.º lugar`;
}

export function HackathonCard({
  hackathon,
  mode,
  onToggleJoin,
  onAddTeam,
  onSaveResult,
  onDelete,
  loggedIn,
  myTeams,
  onRegisterResult,
  onDeleteResult,
  attendance,
  onSetAttendance,
  onToggleRemind,
}: {
  hackathon: HackathonView;
  mode: "demo" | "online";
  onToggleJoin?: (id: string) => void;
  /** Anotar un equipo participante (solo demo). */
  onAddTeam?: (id: string, team: string) => void;
  /** Guardar el resultado final en texto (solo demo). */
  onSaveResult?: (id: string, result: string) => void;
  /** Borrar el hackatón (solo su creador lo ve). */
  onDelete?: (id: string) => void;
  loggedIn?: boolean;
  /** Mis equipos, para registrar un resultado con equipo. */
  myTeams?: { id: string; name: string }[];
  onRegisterResult?: (
    hackathonId: string,
    input: { place: number | null; prize: string; teamId: string | null },
  ) => void;
  onDeleteResult?: (hackathonId: string, resultId: string) => void;
  /** Asistencia (en línea y demo). Sin esto, en demo se muestran los
   *  botones viejos de inscripción local. */
  attendance?: HackathonAttendanceInfo | null;
  /** Confirmar asistencia / interés, o quitarla (null). */
  onSetAttendance?: (
    hackathonId: string,
    status: "asistire" | "interesa" | null,
  ) => void;
  /** Activar o quitar el recordatorio (solo con "asistire"). */
  onToggleRemind?: (hackathonId: string) => void;
}) {
  const [teamName, setTeamName] = useState("");
  const [result, setResult] = useState(hackathon.resultsText);
  const [place, setPlace] = useState("");
  const [prize, setPrize] = useState("");
  const [resultTeamId, setResultTeamId] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDeleteResult, setConfirmDeleteResult] = useState<
    string | null
  >(null);
  /* Solo el organizador ve los formularios de organizador. */
  const mine = !!hackathon.mine;

  function addTeam() {
    const t = teamName.trim();
    if (!t) return;
    if (onAddTeam) onAddTeam(hackathon.id, t);
    setTeamName("");
  }

  function registerResult() {
    if (!onRegisterResult) return;
    const p = place.trim() === "" ? null : parseInt(place, 10);
    if (p !== null && (Number.isNaN(p) || p < 1)) return;
    onRegisterResult(hackathon.id, {
      place: p,
      prize: prize.trim(),
      teamId: resultTeamId === "" ? null : resultTeamId,
    });
    setPlace("");
    setPrize("");
    setResultTeamId("");
  }

  const resultToDelete = confirmDeleteResult
    ? hackathon.results.find((r) => r.id === confirmDeleteResult) ?? null
    : null;

  return (
    <article className="card">
      <div
        style={{
          display: "flex",
          gap: ".6rem",
          alignItems: "flex-start",
          flexWrap: "wrap",
        }}
      >
        <div style={{ flex: 1, minWidth: "12rem" }}>
          <h3 style={{ fontSize: "1.08rem" }}>{hackathon.title}</h3>
          <div style={{ color: "var(--muted)", fontSize: ".82rem" }}>
            {hackathon.dateLabel}
            {hackathon.location ? ` · ${hackathon.location}` : ""}
          </div>
        </div>
        {mine ? <span className="tag accent">Organizas este hackatón</span> : null}
        {!attendance && mode === "demo" ? (
          hackathon.joined ? (
            <>
              <span className="tag accent">Inscrito</span>
              <Button size="small" variant="ghost" onClick={() => onToggleJoin?.(hackathon.id)}>
                Cancelar inscripción
              </Button>
            </>
          ) : (
            <Button size="small" onClick={() => onToggleJoin?.(hackathon.id)}>
              Inscribirme
            </Button>
          )
        ) : null}
        {mine ? (
          <OverflowMenu
            label={`Más acciones de ${hackathon.title}`}
            items={[
              {
                label: "Eliminar hackatón",
                icon: "trash",
                danger: true,
                onClick: () => setConfirmDelete(true),
              },
            ]}
          />
        ) : null}
      </div>
      {hackathon.description ? (
        <p
          style={{
            color: "var(--muted)",
            fontSize: ".93rem",
            margin: ".5rem 0 0",
          }}
        >
          {hackathon.description}
        </p>
      ) : null}
      {hackathon.url ? (
        <p style={{ fontSize: ".93rem", margin: ".5rem 0 0" }}>
          {/* La URL la escribe un admin al crear el hackatón: solo se
             enlaza si es https://. Un `data:text/html` o `javascript:`
             guardado en la base se mostraría como texto plano, nunca
             como enlace clicable . */}
          {isSafeExternalUrl(hackathon.url) ? (
            <a href={hackathon.url} target="_blank" rel="noreferrer">
              Sitio del hackatón
            </a>
          ) : (
            <span style={{ color: "var(--muted)" }}>{hackathon.url}</span>
          )}
        </p>
      ) : null}
      {attendance ? (
        <>
          <hr
            style={{
              border: 0,
              borderTop: "1px solid var(--border)",
              margin: "1rem 0",
            }}
          />
          <h4 style={{ margin: "0 0 .3rem", fontSize: ".9rem" }}>
            Asistencia
          </h4>
          <p
            style={{
              fontSize: ".93rem",
              margin: "0 0 .5rem",
              color: "var(--muted)",
            }}
          >
            {plural(attendance.going, "persona asistirá", "personas asistirán")}
            {" · "}
            {plural(attendance.interested, "interesado", "interesados")}
          </p>
          {attendance.attendees.length > 0 ? (
            <div className="rowtags" style={{ marginBottom: ".6rem" }}>
              {attendance.attendees.map((a) => (
                <ProfileLink key={a.handle} handle={a.handle} className="tag" ariaLabel={`Ver perfil de ${a.displayName || a.handle}`}>
                  {a.isMe ? "Tú" : `@${a.handle}`}
                </ProfileLink>
              ))}
              {attendance.attendeesTotal > attendance.attendees.length ? (
                <span style={{ fontSize: ".85rem", color: "var(--muted)" }}>
                  y {attendance.attendeesTotal - attendance.attendees.length}{" "}
                  más
                </span>
              ) : null}
            </div>
          ) : null}
          {loggedIn ? (
            <>
              <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
                <Button
                  size="small"
                  variant={
                    attendance.myStatus === "asistire" ? "accent" : "ghost"
                  }
                  disabled={attendance.busy}
                  ariaPressed={attendance.myStatus === "asistire"}
                  onClick={() => onSetAttendance?.(hackathon.id, "asistire")}
                >
                  {attendance.myStatus === "asistire" ? "Asistirás" : "Asistiré"}
                </Button>
                <Button
                  size="small"
                  variant={
                    attendance.myStatus === "interesa" ? "accent" : "ghost"
                  }
                  disabled={attendance.busy}
                  ariaPressed={attendance.myStatus === "interesa"}
                  onClick={() => onSetAttendance?.(hackathon.id, "interesa")}
                >
                  {attendance.myStatus === "interesa" ? "Te interesa" : "Me interesa"}
                </Button>
                {attendance.myStatus ? (
                  <Button
                    size="small"
                    variant="ghost"
                    disabled={attendance.busy}
                    onClick={() => onSetAttendance?.(hackathon.id, null)}
                  >
                    Quitar
                  </Button>
                ) : null}
              </div>
              {attendance.myStatus === "asistire" ? (
                <div style={{ marginTop: ".5rem" }}>
                  <Button
                    size="small"
                    variant={attendance.myRemind ? "accent" : "ghost"}
                    disabled={attendance.busy}
                    ariaPressed={attendance.myRemind}
                    onClick={() => onToggleRemind?.(hackathon.id)}
                  >
                    {attendance.myRemind
                      ? "Recordatorio activado"
                      : "Recordarme"}
                  </Button>
                  <span className="hint" style={{ marginLeft: ".5rem" }}>
                    Te aparece en “Tus próximos eventos”.
                  </span>
                </div>
              ) : null}
            </>
          ) : (
            <p className="hint" style={{ margin: 0 }}>
              <Link href="/login?next=/hackatones">Inicia sesión</Link> para
              confirmar tu asistencia a este hackatón.
            </p>
          )}
        </>
      ) : null}
      {mode === "demo" && !mine && hackathon.resultsText ? (
        <p style={{ fontSize: ".93rem", margin: ".5rem 0 0" }}>
          <b>Resultado final:</b> {hackathon.resultsText}
        </p>
      ) : null}
      {mode === "online" && hackathon.results.length > 0 ? (
        <>
          <hr
            style={{
              border: 0,
              borderTop: "1px solid var(--border)",
              margin: "1rem 0",
            }}
          />
          <h4 style={{ margin: "0 0 .3rem", fontSize: ".9rem" }}>
            Resultados
          </h4>
          {hackathon.results.map((r) => (
            <div
              key={r.id}
              style={{
                display: "flex",
                gap: ".6rem",
                alignItems: "center",
                padding: ".45rem 0",
                borderTop: "1px solid var(--border)",
              }}
            >
              <div style={{ flex: 1, fontSize: ".93rem" }}>
                <b>{placeLabel(r.place)}</b>
                {r.teamName ? ` · ${r.teamName}` : ""}
                {r.prize ? ` · ${r.prize}` : ""}
                <span style={{ color: "var(--muted)" }}>
                  {" "}
                  · <ProfileLink handle={r.userHandle}>@{r.userHandle}</ProfileLink>
                </span>
              </div>
              {r.mine ? (
                <Button
                  size="small"
                  variant="ghost"
                  onClick={() => setConfirmDeleteResult(r.id)}
                  ariaLabel={`Borrar mi resultado en ${hackathon.title}`}
                >
                  Borrar
                </Button>
              ) : null}
            </div>
          ))}
        </>
      ) : null}
      {mode === "online" ? (
        <>
          <hr
            style={{
              border: 0,
              borderTop: "1px solid var(--border)",
              margin: "1rem 0",
            }}
          />
          <h4 style={{ margin: "0 0 .3rem", fontSize: ".9rem" }}>
            Registrar mi resultado
          </h4>
          {loggedIn ? (
            <>
              <label htmlFor={`hplace-${hackathon.id}`}>Lugar obtenido</label>
              <input
                id={`hplace-${hackathon.id}`}
                type="number"
                min={1}
                placeholder="Ej. 1"
                value={place}
                onChange={(e) => setPlace(e.target.value)}
              />
              <label htmlFor={`hprize-${hackathon.id}`}>Premio</label>
              <input
                id={`hprize-${hackathon.id}`}
                type="text"
                maxLength={90}
                placeholder="Ej. Mejor proyecto · $5,000"
                value={prize}
                onChange={(e) => setPrize(e.target.value)}
              />
              <label htmlFor={`hteam-${hackathon.id}`}>Equipo (opcional)</label>
              <select
                id={`hteam-${hackathon.id}`}
                value={resultTeamId}
                onChange={(e) => setResultTeamId(e.target.value)}
              >
                <option value="">Sin equipo / individual</option>
                {(myTeams ?? []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <div className="form-actions">
                <Button size="small" variant="ghost" onClick={registerResult}>
                  Registrar resultado
                </Button>
              </div>
            </>
          ) : (
            <p className="hint" style={{ margin: 0 }}>
              <Link href="/login?next=/hackatones">Inicia sesión</Link> para
              registrar tu resultado en este hackatón.
            </p>
          )}
        </>
      ) : null}
      {mine && mode === "demo" ? (
        <>
          <hr
            style={{
              border: 0,
              borderTop: "1px solid var(--border)",
              margin: "1rem 0",
            }}
          />
          <h4 style={{ margin: "0 0 .3rem", fontSize: ".9rem" }}>
            Equipos participantes
          </h4>
          {hackathon.teams.length > 0 ? (
            <div className="rowtags">
              {hackathon.teams.map((t) => (
                <span key={t} className="tag">
                  {t}
                </span>
              ))}
            </div>
          ) : (
            <p className="hint">Sin equipos anotados todavía.</p>
          )}
          <div style={{ display: "flex", gap: ".5rem", marginTop: ".6rem" }}>
            <input
              type="text"
              placeholder="Nombre del equipo"
              maxLength={40}
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addTeam();
              }}
              aria-label="Nombre del equipo"
            />
            <Button size="small" variant="ghost" onClick={addTeam}>
              Agregar
            </Button>
          </div>
          <label htmlFor={`hres-${hackathon.id}`}>Resultado final</label>
          <input
            id={`hres-${hackathon.id}`}
            type="text"
            maxLength={90}
            placeholder="Ej. 2.º lugar · Premio a mejor proyecto"
            value={result}
            onChange={(e) => setResult(e.target.value)}
          />
          <div className="form-actions">
            <Button size="small" variant="ghost" onClick={() => onSaveResult?.(hackathon.id, result)}>
              Guardar resultado
            </Button>
          </div>
        </>
      ) : null}
      {confirmDelete ? (
        <ConfirmDialog
          title={`¿Eliminar «${hackathon.title}»?`}
          text="El hackatón se borra con sus equipos y su resultado, y no se puede deshacer."
          onConfirm={() => {
            if (onDelete) onDelete(hackathon.id);
          }}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
      {resultToDelete ? (
        <ConfirmDialog
          title="¿Borrar tu resultado?"
          text={`Se borra tu ${placeLabel(resultToDelete.place).toLowerCase()} en «${hackathon.title}».`}
          confirmLabel="Sí, borrar"
          onConfirm={() => {
            if (onDeleteResult) onDeleteResult(hackathon.id, resultToDelete.id);
            setConfirmDeleteResult(null);
          }}
          onClose={() => setConfirmDeleteResult(null)}
        />
      ) : null}
    </article>
  );
}
