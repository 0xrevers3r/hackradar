/* Tarjeta de un equipo: miembros con rol y habilidades.
   Fase 4: agregar/quitar miembros y borrar el equipo solo los ve
   quien creó el equipo; la "×" suelta se reemplaza por "Quitar" con
   confirmación.
   En línea (Supabase): los miembros son perfiles reales (handle,
   habilidades del perfil); el creador agrega por handle, cambia
   roles (lider/miembro) y expulsa; cualquiera con sesión puede
   unirse y salir. En demo se mantiene el modelo local de antes. */

"use client";

import { useState } from "react";
import { ProfileLink } from "@/components/ProfileLink";
import Link from "next/link";
import { Avatar, Button } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { OverflowMenu } from "@/components/OverflowMenu";
import { plural } from "@/components/format";

export interface TeamMemberView {
  /** Id de la fila en team_members (en línea) o `local-<índice>` (demo). */
  key: string;
  name: string;
  handle: string;
  /** Etiqueta que se muestra ("Líder", "Miembro", "Web"…). */
  roleLabel: string;
  roleValue: "lider" | "miembro";
  skills: string[];
  color: string;
  isMe: boolean;
}

export interface TeamView {
  id: string;
  name: string;
  description: string;
  /** "Buscando integrantes" (solo demo: no hay columna en la BD). */
  looking: boolean;
  /** Yo lo creé. */
  mine: boolean;
  /** Yo soy miembro. */
  isMember: boolean;
  /** Tengo sesión y no soy miembro (puedo unirme). */
  canJoin: boolean;
  members: TeamMemberView[];
}

export function TeamCard({
  team,
  mode,
  onJoin,
  onLeave,
  onRemoveMember,
  onSetRole,
  onAddMember,
  onAddMemberByHandle,
  onDelete,
}: {
  team: TeamView;
  mode: "demo" | "online";
  onJoin?: (teamId: string) => void;
  onLeave?: (teamId: string) => void;
  onRemoveMember?: (teamId: string, memberKey: string) => void;
  onSetRole?: (
    teamId: string,
    memberKey: string,
    role: "lider" | "miembro",
  ) => void;
  /** Agregar miembro por nombre (solo demo: sin servidor). */
  onAddMember?: (
    teamId: string,
    member: { name: string; role: string; skills: string[] },
  ) => void;
  /** Agregar miembro por handle (solo en línea, solo el creador). */
  onAddMemberByHandle?: (
    teamId: string,
    handle: string,
    role: "lider" | "miembro",
  ) => void;
  /** Borrar el equipo (solo su creador lo ve). */
  onDelete?: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [skills, setSkills] = useState("");
  const [handle, setHandle] = useState("");
  const [newRole, setNewRole] = useState<"lider" | "miembro">("miembro");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  /* Solo el creador administra miembros y puede borrar el equipo. */
  const mine = !!team.mine;

  function add() {
    const n = name.trim();
    if (!n) return;
    if (onAddMember) {
      onAddMember(team.id, {
        name: n,
        role: role.trim() || "Miembro",
        skills: skills
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
    }
    setName("");
    setRole("");
    setSkills("");
  }

  function addByHandle() {
    const h = handle.trim().replace(/^@/, "");
    if (!h || !onAddMemberByHandle) return;
    onAddMemberByHandle(team.id, h, newRole);
    setHandle("");
    setNewRole("miembro");
  }

  const memberToRemove = confirmRemove
    ? team.members.find((m) => m.key === confirmRemove) ?? null
    : null;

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
          <h3 style={{ fontSize: "1.08rem" }}>{team.name}</h3>
          <div className="rowtags">
            {team.looking ? (
              <span className="tag accent">Buscando integrantes</span>
            ) : null}
            <span className="tag">{plural(team.members.length, "miembro", "miembros")}</span>
            {team.mine ? <span className="tag">Tu equipo</span> : null}
          </div>
        </div>
        {mine ? (
          <OverflowMenu
            label={`Más acciones de ${team.name}`}
            items={[
              {
                label: "Eliminar equipo",
                icon: "trash",
                danger: true,
                onClick: () => setConfirmDelete(true),
              },
            ]}
          />
        ) : null}
      </div>
      {team.description ? (
        <p
          style={{
            color: "var(--muted)",
            fontSize: ".93rem",
            margin: ".5rem 0 0",
          }}
        >
          {team.description}
        </p>
      ) : null}
      <hr
        style={{
          border: 0,
          borderTop: "1px solid var(--border)",
          margin: "1rem 0",
        }}
      />
      <h4 style={{ margin: 0, fontSize: ".92rem" }}>Miembros</h4>
      {team.members.length === 0 ? (
        <p className="hint">Sin miembros todavía. Agrega al primero abajo.</p>
      ) : (
        team.members.map((m) => (
          <div
            key={m.key}
            style={{
              display: "flex",
              gap: ".6rem",
              alignItems: "center",
              padding: ".55rem 0",
              borderTop: "1px solid var(--border)",
            }}
          >
            <ProfileLink handle={m.handle} ariaLabel={`Ver perfil de ${m.name}`}>
              <Avatar name={m.name} color={m.color} size="sm" />
            </ProfileLink>
            <div style={{ flex: 1, minWidth: 0 }}>
              <ProfileLink handle={m.handle}>
                <b>{m.name}</b>{" "}
                {m.handle ? (
                  <span style={{ color: "var(--muted)", fontSize: ".85rem" }}>
                    @{m.handle}
                  </span>
                ) : null}
              </ProfileLink>{" "}
              <span className="tag">{m.roleLabel}</span>
              {m.isMe ? <span className="tag">Tú</span> : null}
              <div style={{ fontSize: ".83rem", color: "var(--muted)" }}>
                {m.skills.join(", ")}
              </div>
            </div>
            {mode === "online" && mine && onSetRole ? (
              <select
                value={m.roleValue}
                onChange={(e) =>
                  onSetRole(
                    team.id,
                    m.key,
                    e.target.value as "lider" | "miembro",
                  )
                }
                aria-label={`Rol de ${m.name} en ${team.name}`}
                style={{ maxWidth: "8.5rem" }}
              >
                <option value="miembro">Miembro</option>
                <option value="lider">Líder</option>
              </select>
            ) : null}
            {mine ? (
              <Button
                size="small"
                variant="ghost"
                onClick={() => setConfirmRemove(m.key)}
                ariaLabel={`Quitar a ${m.name} del equipo`}
              >
                Quitar
              </Button>
            ) : null}
          </div>
        ))
      )}
      {mode === "online" ? (
        <div style={{ marginTop: ".8rem" }}>
          {team.isMember && !mine ? (
            <Button
              size="small"
              variant="ghost"
              onClick={() => setConfirmLeave(true)}
            >
              Salir del equipo
            </Button>
          ) : null}
          {!team.isMember && team.canJoin ? (
            <Button size="small" onClick={() => onJoin?.(team.id)}>
              Unirme al equipo
            </Button>
          ) : null}
          {!team.isMember && !team.canJoin && !mine ? (
            <p className="hint" style={{ margin: 0 }}>
              <Link href="/login?next=/equipos">Inicia sesión</Link> para
              unirte a este equipo.
            </p>
          ) : null}
        </div>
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
          <h4 style={{ margin: 0, fontSize: ".92rem" }}>Agregar miembro</h4>
          <label htmlFor={`m-name-${team.id}`}>Nombre</label>
          <input
            id={`m-name-${team.id}`}
            type="text"
            maxLength={40}
            placeholder="Nombre o apodo"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <label htmlFor={`m-role-${team.id}`}>Rol</label>
          <input
            id={`m-role-${team.id}`}
            type="text"
            maxLength={30}
            placeholder="Ej. Web, Forense, Cripto, Líder…"
            value={role}
            onChange={(e) => setRole(e.target.value)}
          />
          <label htmlFor={`m-skills-${team.id}`}>Habilidades</label>
          <input
            id={`m-skills-${team.id}`}
            type="text"
            maxLength={90}
            placeholder="Ej. Burp Suite, Python, Linux"
            value={skills}
            onChange={(e) => setSkills(e.target.value)}
          />
          <div className="form-actions">
            <Button size="small" variant="ghost" onClick={add} disabled={!name.trim()}>
              Agregar miembro
            </Button>
          </div>
        </>
      ) : null}
      {mine && mode === "online" && onAddMemberByHandle ? (
        <>
          <hr
            style={{
              border: 0,
              borderTop: "1px solid var(--border)",
              margin: "1rem 0",
            }}
          />
          <h4 style={{ margin: 0, fontSize: ".92rem" }}>
            Agregar miembro por handle
          </h4>
          <label htmlFor={`m-handle-${team.id}`}>Handle en HackRadar</label>
          <input
            id={`m-handle-${team.id}`}
            type="text"
            maxLength={50}
            placeholder="Ej. 0xjuarez (sin @)"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addByHandle();
            }}
          />
          <label htmlFor={`m-newrole-${team.id}`}>Rol</label>
          <select
            id={`m-newrole-${team.id}`}
            value={newRole}
            onChange={(e) =>
              setNewRole(e.target.value as "lider" | "miembro")
            }
          >
            <option value="miembro">Miembro</option>
            <option value="lider">Líder</option>
          </select>
          <div className="form-actions">
            <Button
              size="small"
              variant="ghost"
              onClick={addByHandle}
              disabled={!handle.trim()}
            >
              Agregar miembro
            </Button>
          </div>
        </>
      ) : null}
      {confirmDelete ? (
        <ConfirmDialog
          title={`¿Eliminar el equipo «${team.name}»?`}
          text="El equipo se borra con su lista de miembros, y no se puede deshacer."
          onConfirm={() => {
            if (onDelete) onDelete(team.id);
          }}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
      {memberToRemove ? (
        <ConfirmDialog
          title={`¿Quitar a ${memberToRemove.name} del equipo?`}
          text="La persona deja de aparecer en la lista de miembros del equipo."
          confirmLabel="Sí, quitar"
          onConfirm={() => {
            if (onRemoveMember) onRemoveMember(team.id, memberToRemove.key);
            setConfirmRemove(null);
          }}
          onClose={() => setConfirmRemove(null)}
        />
      ) : null}
      {confirmLeave ? (
        <ConfirmDialog
          title={`¿Salir del equipo «${team.name}»?`}
          text="Dejas de aparecer en la lista de miembros del equipo."
          confirmLabel="Sí, salir"
          onConfirm={() => {
            if (onLeave) onLeave(team.id);
            setConfirmLeave(false);
          }}
          onClose={() => setConfirmLeave(false)}
        />
      ) : null}
    </article>
  );
}
