/* Panel de moderación (/moderacion), oculto a propósito (2026-12-11).
   - No está en la navegación de nadie: se entra desde la entrada
     discreta de Ajustes (solo moderador/admin) o por URL directa.
   - Sin sesión de equipo —sin sesión, con rol usuario, con ?demo=1
     o sin backend— responde como una página que no existe (404,
     misma vista que src/app/not-found.tsx). Ya no hay datos demo:
     mostrar el panel de ejemplo revelaba que el panel existe.
   - Con sesión de equipo: si la cuenta tiene segundo factor TOTP
     verificado, se exige nivel aal2 (código reciente) antes de
     cargar la cola; si no tiene factor, entra con aviso persistente
     y enlace a Ajustes para activarlo. Si el chequeo de nivel
     falla (red), se muestra el error con reintento y opción de
     continuar con aviso: nunca una pantalla muerta que deje fuera
     al admin. Desde 027 el servidor también lo exige: panel_unlocked()
     comprueba aal2 si hay factor verificado, sin bypass.
   - Lee `reports`, `moderation_actions`, perfiles implicados,
     cuentas baneadas y equipo (migraciones 015/016). Las sanciones
     van por RPC (ban_user / unban_user / warn_user / set_user_role),
     que ya registran en `moderation_actions`; descartar y borrar
     contenido insertan su registro desde aquí. Cada acción cierra
     el reporte (resuelto/descartado) con resolución y nota.
   - La sección Equipo solo la ve un admin. Dentro, la subsección
     de invitaciones (migraciones 019/022) solo la ve quien tiene el
     poder de nombrar administradores: el administrador 1 y a quien
     él se lo dé. Administrador y moderador nuevos solo nacen
     aceptando una invitación con código enviado por correo;
     set_user_role ya no sube a nadie directamente, solo quita el rol
     de moderador. El historial completo solo lo ve el admin; un
     moderador ve sus acciones.
   - Si la migración 015 no está aplicada, se avisa sin romper y
     sin inventar datos (ese aviso solo lo ve el equipo). */

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Avatar, Button, Card, SectionHeader } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { NotFoundView } from "@/components/NotFoundView";
import { plural } from "@/components/format";
import { useSessionUser } from "@/components/useSessionUser";
import { removeFromStorageUrl } from "@/lib/storage";
import { isSupabaseConfigured } from "@/components/localProfile";
import { createClient } from "@/lib/supabase/client";
import type {
  AdminAppointmentContext,
  AdminAppointmentPower,
  AdminInvitationPending,
  CreatedAdminInvitation,
  InvitableRole,
  ModerationAction,
  ProfileRole,
  Report,
  ReportReason,
  ReportResolution,
  ReportStatus,
} from "@/lib/types";
import {
  MODERATION_ACTION_LABELS,
  REPORT_REASONS,
  REPORT_RESOLUTION_LABELS,
  REPORT_STATUS_LABELS,
  REPORT_TARGET_LABELS,
  banUntilLabel,
  isBanActive,
  isModeratorRole,
} from "@/lib/moderation";

/* ------------------------------ Tipos ------------------------------ */

interface ModProfile {
  id: string;
  handle: string;
  display_name: string;
  avatar_color: string;
  avatar_url: string | null;
  role: ProfileRole;
  created_at: string;
  banned_until: string | null;
  ban_reason: string | null;
  banned_by: string | null;
  banned_at: string | null;
}

type ModReport = Omit<Report, "updated_at">;

type ActionKind =
  | "descartar"
  | "borrar_contenido"
  | "advertir"
  | "suspender_24h"
  | "suspender_7d"
  | "banear"
  | "desbanear"
  | "quitar_rol";

interface PendingAction {
  kind: ActionKind;
  title: string;
  desc: string;
  confirmLabel: string;
  danger?: boolean;
  /** El motivo es obligatorio y queda registrado (reportes y
      desbaneo). Los cambios de rol no lo piden: el RPC no lo guarda. */
  requireReason: boolean;
  /** Confirmación fuerte (baneo permanente): hay que escribir el
      handle exacto de la cuenta para habilitar el botón. */
  confirmHandle?: string;
  report: ModReport | null;
  targetUserId: string;
}

interface ModState {
  reports: ModReport[];
  profiles: Record<string, ModProfile>;
  actions: ModerationAction[];
  postCounts: Record<string, number>;
}

type Access =
  | { state: "loading" }
  | { state: "notfound" }
  | { state: "ready"; actorId: string; actorRole: ProfileRole }
  | { state: "error"; message: string };

/** Puerta de segundo factor del panel (027 también la exige en servidor). */
type MfaGate =
  | { state: "checking" }
  | { state: "ok" }
  | { state: "no_factor" }
  | { state: "needs_code"; factorId: string }
  | { state: "error"; message: string };

type RiskFilter = "nuevas" | "reincidentes" | "24h" | null;

const PROFILE_COLS =
  "id,handle,display_name,avatar_color,avatar_url,role,created_at,banned_until,ban_reason,banned_by,banned_at";
const REPORT_COLS =
  "id,reporter_id,target_type,target_id,target_user_id,reason,details,content_snapshot,status,resolution,resolved_by,resolved_at,resolution_note,created_at";
const ACTION_COLS =
  "id,actor_id,target_user_id,action,reason,until,report_id,created_at";

/** Tabla de contenido por tipo de reporte. `user` no es borrable. */
const CONTENT_TABLES: Record<string, string> = {
  post: "posts",
  comment: "comments",
  message: "messages",
  community_post: "community_posts",
  reel: "reels",
  story: "stories",
};

const OPEN_STATUSES: ReportStatus[] = ["pendiente", "en_revision"];

/* --------------------------- Formato --------------------------- */

function fmtDateTime(iso: string | null): string {
  if (!iso) return "sin fecha";
  if (iso === "infinity") return "permanente";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

function accountAgeDays(createdAt: string): number {
  const t = Date.parse(createdAt);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
}

function reasonLabel(reason: ReportReason): string {
  return REPORT_REASONS.find((r) => r.value === reason)?.label ?? reason;
}

function roleLabel(role: ProfileRole): string {
  return role === "admin"
    ? "Administrador"
    : role === "moderador"
      ? "Moderador"
      : "Usuario";
}

/** ¿El error es de migración 015 sin aplicar (tabla/columna/RPC
    inexistente)? PostgREST: 42P01/42703 (Postgres), PGRST202/204/205. */
function isMigrationError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (["42P01", "42703", "PGRST202", "PGRST204", "PGRST205"].includes(err.code ?? ""))
    return true;
  const m = (err.message ?? "").toLowerCase();
  return (
    m.includes("does not exist") ||
    m.includes("schema cache") ||
    m.includes("could not find the table") ||
    m.includes("could not find the function")
  );
}

function isWithinLast24h(iso: string): boolean {
  return Date.parse(iso) >= Date.now() - 24 * 3600000;
}

function sortReports(reports: ModReport[]): ModReport[] {
  return [...reports].sort((a, b) => {
    const openA = OPEN_STATUSES.includes(a.status) ? 0 : 1;
    const openB = OPEN_STATUSES.includes(b.status) ? 0 : 1;
    if (openA !== openB) return openA - openB;
    return Date.parse(b.created_at) - Date.parse(a.created_at);
  });
}

/* --------------------- Diálogo con motivo --------------------- */

function ReasonDialog({
  pending,
  busy,
  onConfirm,
  onClose,
}: {
  pending: PendingAction;
  busy: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [typedHandle, setTypedHandle] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    panelRef.current?.querySelector<HTMLElement>("textarea, input, button")?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose, busy]);

  const handleOk =
    !pending.confirmHandle ||
    typedHandle.trim().replace(/^@/, "").toLowerCase() ===
      pending.confirmHandle.toLowerCase();
  const canConfirm =
    !busy && handleOk && (!pending.requireReason || reason.trim().length >= 3);

  return (
    <div className="dialog-overlay" onClick={busy ? undefined : onClose}>
      <div
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={pending.title}
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: "30rem", maxHeight: "90dvh", overflowY: "auto" }}
      >
        <h2>{pending.title}</h2>
        <p>{pending.desc}</p>
        {pending.requireReason ? (
          <>
            <label htmlFor="moderacion-motivo">Motivo (obligatorio, queda registrado)</label>
            <textarea
              id="moderacion-motivo"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explica la decisión en una o dos frases."
              disabled={busy}
            />
            {reason.trim().length > 0 && reason.trim().length < 3 ? (
              <p className="hint">Escribe al menos 3 caracteres.</p>
            ) : null}
          </>
        ) : null}
        {pending.confirmHandle ? (
          <>
            <label htmlFor="moderacion-confirmar-handle" style={{ marginTop: "0.8rem" }}>
              Confirmación fuerte: escribe el handle exacto,{" "}
              <span className="mono">@{pending.confirmHandle}</span>, para habilitar el
              baneo permanente
            </label>
            <input
              id="moderacion-confirmar-handle"
              value={typedHandle}
              onChange={(e) => setTypedHandle(e.target.value)}
              placeholder={`@${pending.confirmHandle}`}
              disabled={busy}
              autoComplete="off"
            />
            {typedHandle.trim() && !handleOk ? (
              <p className="hint">El handle no coincide todavía.</p>
            ) : null}
          </>
        ) : null}
        <div className="dialog-actions">
          <Button size="small" variant="ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button
            size="small"
            variant={pending.danger ? "danger" : "accent"}
            disabled={!canConfirm}
            onClick={() => onConfirm(reason.trim())}
          >
            {busy ? "Aplicando…" : pending.confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* -------- Invitaciones de administrador/moderador (019 + 022) --------
   Subsección de Equipo: solo la ve quien tiene el poder de nombrar
   administradores (el administrador 1 y a quien él se lo dé). Un
   admin sin el poder no la ve; los moderadores ni siquiera ven
   Equipo. La ruta API crea la invitación y envía el código aleatorio
   por correo al invitado; solo si el correo no está configurado o
   falla, el código vuelve una vez a esta UI como respaldo manual. */

function AdminInvitationsSection({
  actorId,
  team,
}: {
  actorId: string;
  team: ModProfile[];
}) {
  const [context, setContext] = useState<AdminAppointmentContext | null>(null);
  const [migrationMissing019, setMigrationMissing019] = useState(false);
  const [invitations, setInvitations] = useState<AdminInvitationPending[]>([]);
  const [powers, setPowers] = useState<AdminAppointmentPower[]>([]);
  const [destination, setDestination] = useState("");
  const [inviteRole, setInviteRole] = useState<InvitableRole>("admin");
  const [created, setCreated] = useState<CreatedAdminInvitation | null>(null);
  const [copied, setCopied] = useState(false);
  const [busyLocal, setBusyLocal] = useState(false);
  const [errorLocal, setErrorLocal] = useState<string | null>(null);
  const [noticeLocal, setNoticeLocal] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  const loadLists = useCallback(async () => {
    const supabase = createClient();
    const [invRes, powRes] = await Promise.all([
      supabase.rpc("list_admin_invitations"),
      supabase.rpc("list_admin_appointment_powers"),
    ]);
    if (!invRes.error) {
      setInvitations((invRes.data ?? []) as AdminInvitationPending[]);
    }
    if (!powRes.error) {
      setPowers((powRes.data ?? []) as AdminAppointmentPower[]);
    }
    if (invRes.error || powRes.error) {
      setErrorLocal(
        `Parte de las invitaciones no cargó: ${(invRes.error ?? powRes.error)?.message ?? "error desconocido"}`,
      );
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data, error: err } = await createClient().rpc(
        "my_admin_appointment_context",
      );
      if (!alive) return;
      if (err) {
        if (isMigrationError(err)) setMigrationMissing019(true);
        return;
      }
      const ctx = data as AdminAppointmentContext;
      setContext(ctx);
      if (ctx.has_power) void loadLists();
    })();
    return () => {
      alive = false;
    };
  }, [loadLists]);

  if (migrationMissing019) {
    return (
      <div
        style={{
          borderTop: "1px solid var(--border)",
          marginTop: "1rem",
          paddingTop: "0.4rem",
        }}
      >
        <p className="notice" role="status">
          Falta aplicar la migración 019 de invitaciones de administrador en
          Supabase. Corre solo{" "}
          <span className="mono">019_invitaciones_admin.sql</span> en el SQL
          Editor y recarga esta página para poder nombrar administradores con
          código.
        </p>
      </div>
    );
  }
  if (!context?.has_power) return null;

  async function createInvitation() {
    const dest = destination.trim();
    if (!dest || busyLocal) return;
    setBusyLocal(true);
    setErrorLocal(null);
    setNoticeLocal(null);
    setCreated(null);
    setCopied(false);
    try {
      const response = await fetch("/api/invitations/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destination: dest, role: inviteRole }),
      });
      const payload = (await response.json().catch(() => null)) as
        | CreatedAdminInvitation
        | { error?: string }
        | null;
      if (!response.ok || !payload || !("id" in payload)) {
        const message =
          payload && "error" in payload && payload.error
            ? payload.error
            : "No se pudo crear la invitación. Inténtalo de nuevo.";
        setErrorLocal(message);
        return;
      }
      setCreated(payload);
      setDestination("");
      void loadLists();
    } catch {
      setErrorLocal(
        "No se pudo crear la invitación. Revisa tu conexión e inténtalo de nuevo.",
      );
    } finally {
      setBusyLocal(false);
    }
  }

  async function runAction(
    fn: () => Promise<{ error: { message: string } | null }>,
    okMessage: string,
  ) {
    if (busyLocal) return;
    setBusyLocal(true);
    setErrorLocal(null);
    setNoticeLocal(null);
    const { error: err } = await fn();
    setBusyLocal(false);
    setConfirmKey(null);
    if (err) {
      setErrorLocal(err.message);
      return;
    }
    setNoticeLocal(okMessage);
    void loadLists();
  }

  const powerIds = new Set(powers.map((p) => p.power_user_id));
  const adminsWithoutPower = team.filter(
    (p) => p.role === "admin" && !powerIds.has(p.id),
  );

  return (
    <div
      style={{
        borderTop: "1px solid var(--border)",
        marginTop: "1rem",
        paddingTop: "0.4rem",
        minWidth: 0,
      }}
    >
      <h4 style={{ margin: "0.4rem 0 0.3rem", fontSize: "0.98rem" }}>
        Invitaciones al equipo
      </h4>
      <p className="hint" style={{ margin: 0 }}>
        {context.is_primary
          ? "Eres el administrador 1: solo tú nombras administradores y solo tú puedes dar o quitar ese poder a otro administrador."
          : "Tienes el poder de nombrar administradores. Solo el administrador 1 puede dar o quitar este poder."}{" "}
        Escribe el correo o el @handle de la persona y elige el rol. El
        código aleatorio se le envía automáticamente por correo; al
        iniciar sesión se le abrirá un panel temporal para ponerlo y solo
        entonces se vuelve{" "}
        {inviteRole === "admin" ? "administradora" : "moderadora"}. Pasar
        a moderador también exige esta invitación con código: ya no hay
        promoción directa. El código caduca en 48 horas y se bloquea tras
        5 intentos fallidos. Un administrador nuevo no recibe este poder
        automáticamente.
      </p>

      {errorLocal ? (
        <p className="notice error" role="alert">
          {errorLocal}
        </p>
      ) : null}
      {noticeLocal ? (
        <p className="notice" role="status">
          {noticeLocal}
        </p>
      ) : null}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 12rem), 1fr))",
          gap: "0.6rem",
          marginTop: "0.7rem",
        }}
      >
        <div>
          <label htmlFor="moderacion-invitar-destino">
            Correo o @handle de la persona
          </label>
          <input
            id="moderacion-invitar-destino"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void createInvitation();
            }}
            placeholder="correo@ejemplo.com o @handle"
            autoComplete="off"
            disabled={busyLocal}
          />
        </div>
        <div>
          <label htmlFor="moderacion-invitar-rol">Rol a otorgar</label>
          <select
            id="moderacion-invitar-rol"
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value as InvitableRole)}
            disabled={busyLocal}
          >
            <option value="admin">Administrador</option>
            <option value="moderador">Moderador</option>
          </select>
        </div>
      </div>
      <div className="form-actions">
        <Button
          size="small"
          variant="accent"
          disabled={busyLocal || !destination.trim()}
          onClick={() => void createInvitation()}
        >
          {busyLocal ? "Creando y enviando…" : "Crear invitación y enviar código"}
        </Button>
      </div>

      {created ? (
        <div
          style={{
            background: "var(--surface-2)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius-s)",
            padding: "0.75rem 0.85rem",
            marginTop: "0.7rem",
            minWidth: 0,
          }}
        >
          <p style={{ margin: 0, overflowWrap: "anywhere" }}>
            Invitación a{" "}
            <b>{created.role === "admin" ? "administrador" : "moderador"}</b>{" "}
            para{" "}
            {created.invitee_handle
              ? `@${created.invitee_handle}`
              : created.invitee_email}
            {created.has_account
              ? ""
              : " (ese correo aún no tiene cuenta: se vinculará cuando se registre o inicie sesión con él)"}
            . Caduca el {fmtDateTime(created.expires_at)}.
          </p>
          {created.email_sent ? (
            <>
              <p className="hint" style={{ margin: "0.55rem 0 0" }}>
                El código aleatorio ya se envió por correo a la persona
                invitada. No necesitas entregarlo tú: cuando entre a
                HackRadar se le abrirá el panel temporal para ponerlo y
                aceptar.
              </p>
              <div className="form-actions">
                <Button
                  size="small"
                  variant="ghost"
                  onClick={() => {
                    setCreated(null);
                    setCopied(false);
                  }}
                >
                  Entendido
                </Button>
              </div>
            </>
          ) : created.code ? (
            <>
              <p className="notice" role="status" style={{ marginTop: "0.6rem" }}>
                {created.email_message ??
                  "El correo no salió, así que este es el código de respaldo para entregarlo manualmente."}
              </p>
              <p
                className="mono"
                style={{
                  margin: "0.6rem 0 0",
                  fontSize: "1.15rem",
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  overflowWrap: "anywhere",
                }}
              >
                {created.code}
              </p>
              <p className="hint" style={{ margin: "0.45rem 0 0" }}>
                Este código de respaldo se muestra una sola vez y no se
                puede recuperar: entrégalo por un canal seguro y no lo
                publiques. Si se pierde, revoca la invitación y crea otra.
              </p>
              <div className="form-actions">
                <Button
                  size="small"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(created.code ?? "")
                      .then(() => setCopied(true))
                      .catch(() => setCopied(false));
                  }}
                >
                  {copied ? "Código copiado" : "Copiar código"}
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  onClick={() => {
                    setCreated(null);
                    setCopied(false);
                  }}
                >
                  Ya lo guardé, ocultar
                </Button>
              </div>
            </>
          ) : (
            <p className="notice error" role="alert" style={{ marginTop: "0.6rem" }}>
              La invitación se creó, pero no se pudo confirmar el envío del
              correo ni mostrar un código de respaldo. Revócala y crea otra.
            </p>
          )}
        </div>
      ) : null}

      <h4 style={{ margin: "1rem 0 0.3rem", fontSize: "0.95rem" }}>
        Invitaciones pendientes
      </h4>
      {invitations.length === 0 ? (
        <p className="hint" style={{ margin: 0 }}>
          No hay invitaciones pendientes.
        </p>
      ) : (
        invitations.map((inv) => {
          const key = `revoke-${inv.invitation_id}`;
          return (
            <div
              key={inv.invitation_id}
              style={{
                borderTop: "1px solid var(--border)",
                padding: "0.65rem 0 0.1rem",
                marginTop: "0.65rem",
                minWidth: 0,
              }}
            >
              <p style={{ margin: 0, overflowWrap: "anywhere" }}>
                <b>
                  {inv.invitation_role === "admin"
                    ? "Administrador"
                    : "Moderador"}
                </b>{" "}
                para{" "}
                {inv.invitation_handle
                  ? `@${inv.invitation_handle}`
                  : inv.invitation_email}
                {inv.invitation_has_account ? "" : " (sin cuenta todavía)"}
              </p>
              <p className="hint" style={{ margin: "0.2rem 0 0" }}>
                Invitada por{" "}
                {inv.invitation_invited_by_handle
                  ? `@${inv.invitation_invited_by_handle}`
                  : "cuenta no disponible"}{" "}
                el {fmtDateTime(inv.invitation_created_at)} · caduca el{" "}
                {fmtDateTime(inv.invitation_expires_at)}
                {inv.invitation_failed_attempts > 0
                  ? ` · ${inv.invitation_failed_attempts} intentos fallidos`
                  : ""}
              </p>
              <div className="form-actions">
                {confirmKey === key ? (
                  <>
                    <Button
                      size="small"
                      variant="danger"
                      disabled={busyLocal}
                      onClick={() =>
                        void runAction(
                          async () =>
                            createClient().rpc("revoke_admin_invitation", {
                              p_invitation_id: inv.invitation_id,
                            }),
                          "Invitación revocada: ese código ya no sirve.",
                        )
                      }
                    >
                      Sí, revocar
                    </Button>
                    <Button
                      size="small"
                      variant="ghost"
                      disabled={busyLocal}
                      onClick={() => setConfirmKey(null)}
                    >
                      Cancelar
                    </Button>
                  </>
                ) : (
                  <Button
                    size="small"
                    variant="danger"
                    disabled={busyLocal}
                    onClick={() => setConfirmKey(key)}
                  >
                    Revocar invitación
                  </Button>
                )}
              </div>
            </div>
          );
        })
      )}

      <h4 style={{ margin: "1rem 0 0.3rem", fontSize: "0.95rem" }}>
        Quiénes pueden nombrar administradores
      </h4>
      {powers.map((p) => {
        const key = `power-${p.power_user_id}`;
        return (
          <div
            key={p.power_user_id}
            style={{
              borderTop: "1px solid var(--border)",
              padding: "0.65rem 0 0.1rem",
              marginTop: "0.65rem",
              minWidth: 0,
            }}
          >
            <p style={{ margin: 0, overflowWrap: "anywhere" }}>
              <b>{p.power_display_name || p.power_handle || "Cuenta"}</b>{" "}
              {p.power_handle ? `@${p.power_handle}` : ""}
              {p.power_user_id === actorId ? " (tú)" : ""}{" "}
              <span className="tag">
                {p.power_is_primary ? "Administrador 1" : "Con el poder"}
              </span>
              {!p.power_effective ? (
                <span className="tag">Poder no efectivo ahora</span>
              ) : null}
            </p>
            <p className="hint" style={{ margin: "0.2rem 0 0" }}>
              {p.power_granted_by_handle
                ? `Poder dado por @${p.power_granted_by_handle} `
                : ""}
              el {fmtDateTime(p.power_granted_at)}.
            </p>
            {context.is_primary && !p.power_is_primary ? (
              <div className="form-actions">
                {confirmKey === key ? (
                  <>
                    <Button
                      size="small"
                      variant="danger"
                      disabled={busyLocal}
                      onClick={() =>
                        void runAction(
                          async () =>
                            createClient().rpc(
                              "revoke_admin_appointment_power",
                              { p_user_id: p.power_user_id },
                            ),
                          "Poder retirado: ya no puede nombrar administradores.",
                        )
                      }
                    >
                      Sí, quitar el poder
                    </Button>
                    <Button
                      size="small"
                      variant="ghost"
                      disabled={busyLocal}
                      onClick={() => setConfirmKey(null)}
                    >
                      Cancelar
                    </Button>
                  </>
                ) : (
                  <Button
                    size="small"
                    variant="danger"
                    disabled={busyLocal}
                    onClick={() => setConfirmKey(key)}
                  >
                    Quitar el poder
                  </Button>
                )}
              </div>
            ) : null}
          </div>
        );
      })}
      {context.is_primary && adminsWithoutPower.length > 0 ? (
        <>
          <p className="hint" style={{ margin: "0.7rem 0 0" }}>
            Administradores sin el poder (solo tú, como administrador 1,
            puedes dárselo):
          </p>
          {adminsWithoutPower.map((p) => {
            const key = `grant-${p.id}`;
            return (
              <div
                key={p.id}
                style={{
                  borderTop: "1px solid var(--border)",
                  padding: "0.65rem 0 0.1rem",
                  marginTop: "0.65rem",
                  minWidth: 0,
                }}
              >
                <p style={{ margin: 0, overflowWrap: "anywhere" }}>
                  <b>{p.display_name || p.handle}</b> @{p.handle}
                </p>
                <div className="form-actions">
                  {confirmKey === key ? (
                    <>
                      <Button
                        size="small"
                        variant="accent"
                        disabled={busyLocal}
                        onClick={() =>
                          void runAction(
                            async () =>
                              createClient().rpc(
                                "grant_admin_appointment_power",
                                { p_user_id: p.id },
                              ),
                            `Poder dado a @${p.handle}: ya puede nombrar administradores.`,
                          )
                        }
                      >
                        Sí, darle el poder
                      </Button>
                      <Button
                        size="small"
                        variant="ghost"
                        disabled={busyLocal}
                        onClick={() => setConfirmKey(null)}
                      >
                        Cancelar
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="small"
                      disabled={busyLocal}
                      onClick={() => setConfirmKey(key)}
                    >
                      Darle el poder de nombrar administradores
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </>
      ) : null}
    </div>
  );
}

/* ------------------------- Vista principal ------------------------- */

export function ModeracionView() {
  const { user, loading: sessionLoading } = useSessionUser();
  const configured = isSupabaseConfigured();

  const [access, setAccess] = useState<Access>({ state: "loading" });
  const [accessKey, setAccessKey] = useState(0);
  const [mfa, setMfa] = useState<MfaGate>({ state: "checking" });
  const [mfaCode, setMfaCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [data, setData] = useState<ModState>({
    reports: [],
    profiles: {},
    actions: [],
    postCounts: {},
  });
  const [dataLoading, setDataLoading] = useState(false);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [loadErrors, setLoadErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("abiertos");
  const [reasonFilter, setReasonFilter] = useState<string>("todos");
  const [riskFilter, setRiskFilter] = useState<RiskFilter>(null);
  const [historyFilter, setHistoryFilter] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const actorId = access.state === "ready" ? access.actorId : null;
  const actorRole: ProfileRole | null =
    access.state === "ready" ? access.actorRole : null;
  const mfaPassed =
    mfa.state === "ok" || mfa.state === "no_factor";

  /* -------- Paso 1: ¿hay sesión de equipo? Si no, 404. -------- */
  useEffect(() => {
    if (sessionLoading) return;
    let alive = true;
    (async () => {
      if (!configured || !user) {
        if (alive) setAccess({ state: "notfound" });
        return;
      }
      try {
        /* Solo columnas que ya existen antes de la 015, para no
           confundir "sin permiso" con "migración sin aplicar". */
        const own = await createClient()
          .from("profiles")
          .select("id,handle,display_name,role")
          .eq("id", user.id)
          .maybeSingle();
        if (!alive) return;
        if (own.error) {
          setAccess({ state: "error", message: own.error.message });
          return;
        }
        const role = (own.data as { role: ProfileRole } | null)?.role;
        if (!own.data || !role || !isModeratorRole(role)) {
          setAccess({ state: "notfound" });
          return;
        }
        setAccess({ state: "ready", actorId: user.id, actorRole: role });
      } catch (e) {
        if (alive) {
          setAccess({
            state: "error",
            message: e instanceof Error ? e.message : "Error inesperado al cargar.",
          });
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [configured, sessionLoading, user, accessKey]);

  /* -------- Paso 2: puerta de segundo factor (aal2). -------- */
  const checkMfa = useCallback(async () => {
    setMfa({ state: "checking" });
    setMfaError(null);
    try {
      const supabase = createClient();
      const [aal, factors] = await Promise.all([
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        supabase.auth.mfa.listFactors(),
      ]);
      if (aal.error) throw aal.error;
      if (factors.error) throw factors.error;
      const verified = (factors.data?.totp ?? []).filter(
        (f) => f.status === "verified",
      );
      if (!verified.length) {
        setMfa({ state: "no_factor" });
        return;
      }
      if (aal.data?.currentLevel === "aal2") {
        setMfa({ state: "ok" });
        return;
      }
      setMfa({ state: "needs_code", factorId: verified[0].id });
    } catch (e) {
      setMfa({
        state: "error",
        message:
          e instanceof Error
            ? e.message
            : "No se pudo comprobar el segundo factor.",
      });
    }
  }, []);

  useEffect(() => {
    async function runCheck() {
      if (access.state === "ready" && mfa.state === "checking") {
        await checkMfa();
      }
    }
    void runCheck();
  }, [access.state, mfa.state, checkMfa]);

  async function verifyMfaCode() {
    if (mfa.state !== "needs_code" || mfaCode.trim().length !== 6 || mfaBusy) return;
    setMfaBusy(true);
    setMfaError(null);
    try {
      const supabase = createClient();
      const challenge = await supabase.auth.mfa.challenge({
        factorId: mfa.factorId,
      });
      if (challenge.error) throw challenge.error;
      const verify = await supabase.auth.mfa.verify({
        factorId: mfa.factorId,
        challengeId: challenge.data.id,
        code: mfaCode.trim(),
      });
      if (verify.error) throw verify.error;
      setMfaCode("");
      setMfa({ state: "ok" });
    } catch {
      setMfaError(
        "El código no se aceptó. Revisa tu app de autenticación e inténtalo de nuevo.",
      );
    } finally {
      setMfaBusy(false);
    }
  }

  /* -------- Paso 3: cargar cola, historial, baneados y equipo. -------- */
  const loadData = useCallback(async () => {
    if (access.state !== "ready" || !user) return;
    const supabase = createClient();
    setDataLoading(true);
    try {
      const errors: string[] = [];
      let migration = false;
      const note = (label: string, err: { code?: string; message?: string } | null) => {
        if (!err) return;
        if (isMigrationError(err)) migration = true;
        else errors.push(`${label}: ${err.message ?? "error desconocido"}`);
      };

      const [reportsRes, actionsRes, bannedRes, teamRes] = await Promise.all([
        supabase
          .from("reports")
          .select(REPORT_COLS)
          .order("created_at", { ascending: false })
          .limit(200),
        supabase
          .from("moderation_actions")
          .select(ACTION_COLS)
          .order("created_at", { ascending: false })
          .limit(300),
        supabase
          .from("profiles")
          .select(PROFILE_COLS)
          .not("banned_until", "is", null)
          .order("banned_at", { ascending: false })
          .limit(200),
        supabase
          .from("profiles")
          .select(PROFILE_COLS)
          .in("role", ["moderador", "admin"])
          .order("created_at", { ascending: true })
          .limit(100),
      ]);
      note("Reportes", reportsRes.error);
      note("Historial", actionsRes.error);
      note("Cuentas baneadas", bannedRes.error);
      note("Equipo", teamRes.error);

      const reports = sortReports((reportsRes.data ?? []) as unknown as ModReport[]);
      const actions = (actionsRes.data ?? []) as unknown as ModerationAction[];
      const profiles: Record<string, ModProfile> = {};
      for (const p of [
        ...((bannedRes.data ?? []) as unknown as ModProfile[]),
        ...((teamRes.data ?? []) as unknown as ModProfile[]),
      ]) {
        profiles[p.id] = p;
      }

      /* Perfiles implicados que aún no tenemos (reportero, cuenta
         reportada, quien resolvió, quien baneó, actores). */
      const wanted = new Set<string>();
      for (const r of reports) {
        wanted.add(r.reporter_id);
        wanted.add(r.target_user_id);
        if (r.resolved_by) wanted.add(r.resolved_by);
      }
      for (const a of actions) {
        wanted.add(a.actor_id);
        wanted.add(a.target_user_id);
      }
      for (const p of Object.values(profiles)) {
        if (p.banned_by) wanted.add(p.banned_by);
      }
      wanted.add(user.id);
      const missing = [...wanted].filter((id) => !profiles[id]);
      if (missing.length) {
        const profRes = await supabase
          .from("profiles")
          .select(PROFILE_COLS)
          .in("id", missing);
        note("Perfiles implicados", profRes.error);
        for (const p of (profRes.data ?? []) as unknown as ModProfile[]) {
          profiles[p.id] = p;
        }
      }

      setMigrationMissing(migration);
      setLoadErrors(errors);
      setData((prev) => ({
        reports,
        profiles,
        actions,
        postCounts: prev.postCounts,
      }));
    } catch (e) {
      setLoadErrors([
        e instanceof Error ? e.message : "Error inesperado al cargar la cola.",
      ]);
    } finally {
      setDataLoading(false);
    }
  }, [access.state, user]);

  useEffect(() => {
    async function loadInitial() {
      if (access.state === "ready" && mfaPassed) {
        await loadData();
      }
    }
    void loadInitial();
  }, [access.state, mfaPassed, loadData, reloadKey]);

  /* Conteo de publicaciones al investigar una cuenta. */
  const ensurePostCount = useCallback(
    async (userId: string) => {
      if (data.postCounts[userId] !== undefined) return;
      const { count, error: err } = await createClient()
        .from("posts")
        .select("id", { count: "exact", head: true })
        .eq("author_id", userId);
      if (!err && typeof count === "number") {
        setData((prev) => ({
          ...prev,
          postCounts: { ...prev.postCounts, [userId]: count },
        }));
      }
    },
    [data.postCounts],
  );

  const profileOf = useCallback(
    (id: string | null | undefined): ModProfile | null =>
      id ? (data.profiles[id] ?? null) : null,
    [data.profiles],
  );

  const handleOf = useCallback(
    (id: string | null | undefined): string => {
      const p = profileOf(id);
      return p ? `@${p.handle}` : "cuenta no disponible";
    },
    [profileOf],
  );

  /* ------------------------- Acciones ------------------------- */

  /** Cierra el reporte tras la acción principal. Devuelve el
      mensaje de error si esa parte falla (la acción principal ya
      ocurrió: no se finge que todo salió bien). */
  async function closeReportOnline(
    report: ModReport,
    status: ReportStatus,
    resolution: ReportResolution,
    reason: string,
  ): Promise<string | null> {
    const { error: err } = await createClient()
      .from("reports")
      .update({
        status,
        resolution,
        resolved_by: actorId,
        resolved_at: new Date().toISOString(),
        resolution_note: reason,
      })
      .eq("id", report.id);
    return err ? err.message : null;
  }

  async function logActionOnline(
    action: ModerationAction["action"],
    targetUserId: string,
    reason: string,
    reportId: string | null,
  ): Promise<string | null> {
    const { error: err } = await createClient().from("moderation_actions").insert({
      actor_id: actorId,
      target_user_id: targetUserId,
      action,
      reason,
      report_id: reportId,
    });
    return err ? err.message : null;
  }

  async function execute(p: PendingAction, reason: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const report = p.report;
      let partial: string | null = null;

      if (p.kind === "descartar" && report) {
        const logErr = await logActionOnline("reporte_descartado", p.targetUserId, reason, report.id);
        if (logErr) throw new Error(`No se pudo registrar la acción: ${logErr}`);
        partial = await closeReportOnline(report, "descartado", "sin_accion", reason);
        if (partial) partial = `La acción quedó registrada, pero el reporte no se cerró: ${partial}`;
      } else if (p.kind === "borrar_contenido" && report) {
        const table = CONTENT_TABLES[report.target_type];
        if (!table) throw new Error("Este tipo de contenido no se puede borrar desde aquí.");
        /* URLs de medios antes de borrar: tras borrar la fila, los
           objetos también se quitan de Storage (A6; la política de
           027 deja borrar objetos ajenos con el panel desbloqueado). */
        const mediaCols =
          table === "reels"
            ? "video_url,poster_url"
            : table === "posts" || table === "stories" || table === "community_posts"
              ? "image_url"
              : null;
        let mediaUrls: string[] = [];
        if (mediaCols) {
          const { data: mediaRow } = await supabase
            .from(table)
            .select(mediaCols)
            .eq("id", report.target_id)
            .maybeSingle();
          mediaUrls = Object.values(
            (mediaRow ?? {}) as Record<string, unknown>,
          ).filter((v): v is string => typeof v === "string" && !!v);
        }
        const del = await supabase.from(table).delete().eq("id", report.target_id).select("id");
        if (!del.error) {
          for (const url of mediaUrls) void removeFromStorageUrl(url);
        }
        if (del.error) throw new Error(`No se pudo borrar el contenido: ${del.error.message}`);
        const alreadyGone = !del.data || del.data.length === 0;
        const logErr = await logActionOnline("contenido_borrado", p.targetUserId, reason, report.id);
        if (logErr)
          throw new Error(
            `El contenido se borró, pero no se pudo registrar la acción: ${logErr}`,
          );
        partial = await closeReportOnline(report, "resuelto", "contenido_borrado", reason);
        if (partial)
          partial = `El contenido se borró y la acción quedó registrada, pero el reporte no se cerró: ${partial}`;
        else if (alreadyGone)
          partial = "El contenido ya no existía; el reporte se cerró como contenido borrado.";
      } else if (p.kind === "advertir" && report) {
        const { error: err } = await supabase.rpc("warn_user", {
          p_user_id: p.targetUserId,
          p_reason: reason,
          p_report_id: report.id,
        });
        if (err) throw new Error(`No se pudo advertir: ${err.message}`);
        partial = await closeReportOnline(report, "resuelto", "advertencia", reason);
        if (partial) partial = `La advertencia se registró, pero el reporte no se cerró: ${partial}`;
      } else if (
        (p.kind === "suspender_24h" || p.kind === "suspender_7d" || p.kind === "banear") &&
        report
      ) {
        const until =
          p.kind === "banear"
            ? "infinity"
            : new Date(Date.now() + (p.kind === "suspender_24h" ? 24 : 7 * 24) * 3600000).toISOString();
        const { error: err } = await supabase.rpc("ban_user", {
          p_user_id: p.targetUserId,
          p_until: until,
          p_reason: reason,
          p_report_id: report.id,
        });
        if (err) throw new Error(`No se pudo aplicar la sanción: ${err.message}`);
        partial = await closeReportOnline(
          report,
          "resuelto",
          p.kind === "banear" ? "baneo" : "suspension",
          reason,
        );
        if (partial) partial = `La sanción se aplicó, pero el reporte no se cerró: ${partial}`;
      } else if (p.kind === "desbanear") {
        const { error: err } = await supabase.rpc("unban_user", {
          p_user_id: p.targetUserId,
          p_reason: reason,
          p_report_id: report?.id ?? null,
        });
        if (err) throw new Error(`No se pudo desbanear: ${err.message}`);
        if (report) {
          partial = await closeReportOnline(report, "resuelto", "sin_accion", reason);
          if (partial) partial = `La cuenta se desbaneó, pero el reporte no se cerró: ${partial}`;
        }
      } else if (p.kind === "quitar_rol") {
        const { error: err } = await supabase.rpc("set_user_role", {
          p_user_id: p.targetUserId,
          p_role: "usuario",
        });
        if (err) throw new Error(`No se pudo cambiar el rol: ${err.message}`);
      } else {
        throw new Error("Acción no disponible para este reporte.");
      }

      setPending(null);
      if (partial) setError(partial);
      else setNotice(`${p.title}: aplicado y registrado.`);
      setReloadKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "La acción falló.");
      setPending(null);
      setReloadKey((k) => k + 1);
    } finally {
      setBusy(false);
    }
  }

  async function markInReview(report: ModReport) {
    setError(null);
    setNotice(null);
    setBusy(true);
    const { error: err } = await createClient()
      .from("reports")
      .update({ status: "en_revision" })
      .eq("id", report.id);
    setBusy(false);
    if (err) {
      setError(`No se pudo marcar en revisión: ${err.message}`);
      return;
    }
    setNotice("Reporte marcado en revisión.");
    setReloadKey((k) => k + 1);
  }

  /* ------------------------- Derivados ------------------------- */

  const summary = useMemo(
    () => ({
      pendientes: data.reports.filter((r) => r.status === "pendiente").length,
      enRevision: data.reports.filter((r) => r.status === "en_revision").length,
      resueltos: data.reports.filter((r) => r.status === "resuelto").length,
      baneadas: Object.values(data.profiles).filter((p) => isBanActive(p.banned_until))
        .length,
    }),
    [data.reports, data.profiles],
  );

  /* Alertas de riesgo: conteos directos sobre los reportes y
     perfiles cargados, sin puntajes opacos ni datos inventados. */
  const risks = useMemo(() => {
    const open = data.reports.filter((r) => OPEN_STATUSES.includes(r.status));
    const openByTarget = new Map<string, number>();
    for (const r of open) {
      openByTarget.set(r.target_user_id, (openByTarget.get(r.target_user_id) ?? 0) + 1);
    }
    const nuevas = new Set<string>();
    const reincidentes = new Set<string>();
    for (const [targetId, count] of openByTarget) {
      const p = data.profiles[targetId];
      if (p && accountAgeDays(p.created_at) < 7) nuevas.add(targetId);
      if (count >= 3) reincidentes.add(targetId);
    }
    const ultimas24h = data.reports.filter((r) =>
      isWithinLast24h(r.created_at),
    ).length;
    return { nuevas, reincidentes, ultimas24h, openByTarget };
  }, [data.reports, data.profiles]);

  const visibleReports = useMemo(
    () =>
      data.reports.filter((r) => {
        if (statusFilter === "abiertos" && !OPEN_STATUSES.includes(r.status)) return false;
        if (
          statusFilter !== "abiertos" &&
          statusFilter !== "todos" &&
          r.status !== statusFilter
        )
          return false;
        if (reasonFilter !== "todos" && r.reason !== reasonFilter) return false;
        if (riskFilter === "nuevas") {
          if (!OPEN_STATUSES.includes(r.status) || !risks.nuevas.has(r.target_user_id))
            return false;
        } else if (riskFilter === "reincidentes") {
          if (!OPEN_STATUSES.includes(r.status) || !risks.reincidentes.has(r.target_user_id))
            return false;
        } else if (riskFilter === "24h") {
          if (!isWithinLast24h(r.created_at)) return false;
        }
        return true;
      }),
    [data.reports, statusFilter, reasonFilter, riskFilter, risks],
  );

  const bannedProfiles = useMemo(
    () =>
      Object.values(data.profiles)
        .filter((p) => isBanActive(p.banned_until))
        .sort((a, b) => Date.parse(b.banned_at ?? "") - Date.parse(a.banned_at ?? "")),
    [data.profiles],
  );

  const team = useMemo(
    () =>
      Object.values(data.profiles)
        .filter((p) => isModeratorRole(p.role))
        .sort((a, b) =>
          a.role === b.role
            ? a.handle.localeCompare(b.handle)
            : a.role === "admin"
              ? -1
              : 1,
        ),
    [data.profiles],
  );

  /* Historial: el admin ve todo; un moderador, solo sus acciones
     (la ficha de cada cuenta sí muestra su historial completo,
     porque hace falta para investigar). */
  const visibleActions = useMemo(() => {
    const base =
      actorRole === "admin"
        ? data.actions
        : data.actions.filter((a) => a.actor_id === actorId);
    const q = historyFilter.trim().toLowerCase().replace(/^@/, "");
    const filtered = q
      ? base.filter((a) => {
          const target = data.profiles[a.target_user_id];
          const actor = data.profiles[a.actor_id];
          return (
            (target?.handle ?? "").toLowerCase().includes(q) ||
            (target?.display_name ?? "").toLowerCase().includes(q) ||
            (actor?.handle ?? "").toLowerCase().includes(q)
          );
        })
      : base;
    return [...filtered].sort(
      (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
    );
  }, [data.actions, data.profiles, actorRole, actorId, historyFilter]);

  /* ------------------------- Ficha de cuenta ------------------------- */

  function renderFicha(report: ModReport) {
    const target = profileOf(report.target_user_id);
    const against = data.reports.filter((r) => r.target_user_id === report.target_user_id);
    const openAgainst = against.filter((r) => OPEN_STATUSES.includes(r.status)).length;
    const resolvedAgainst = against.filter((r) => r.status === "resuelto").length;
    const discardedAgainst = against.filter((r) => r.status === "descartado").length;
    const history = data.actions
      .filter((a) => a.target_user_id === report.target_user_id)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const warnings = history.filter((a) => a.action === "advertencia").length;
    const suspensions = history.filter((a) => a.action === "suspension").length;
    const bans = history.filter((a) => a.action === "baneo").length;
    const unbans = history.filter((a) => a.action === "desbaneo").length;
    const ageDays = target ? accountAgeDays(target.created_at) : null;
    const banActive = target ? isBanActive(target.banned_until) : false;
    const hadBan = bans > 0 || suspensions > 0 || !!target?.banned_at;
    const postCount = data.postCounts[report.target_user_id];
    const isSelf = report.target_user_id === actorId;
    const open = OPEN_STATUSES.includes(report.status);
    const deletable = !!CONTENT_TABLES[report.target_type];

    const ask = (p: PendingAction) => setPending(p);
    const base = { report, targetUserId: report.target_user_id, requireReason: true };

    return (
      <div
        style={{
          borderTop: "1px solid var(--border)",
          marginTop: "0.8rem",
          paddingTop: "0.8rem",
          minWidth: 0,
        }}
      >
        <h4 style={{ margin: "0 0 0.5rem", fontSize: "0.95rem" }}>
          Ficha de la cuenta reportada
        </h4>
        {target ? (
          <div style={{ display: "flex", gap: "0.7rem", alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
            <Avatar name={target.display_name || target.handle} photo={target.avatar_url ?? ""} color={target.avatar_color} />
            <div style={{ flex: 1, minWidth: "10rem" }}>
              <p style={{ margin: 0, fontWeight: 700, overflowWrap: "anywhere" }}>
                {target.display_name || target.handle}{" "}
                <span style={{ color: "var(--muted)", fontWeight: 500 }}>@{target.handle}</span>
              </p>
              <p className="hint" style={{ margin: "0.15rem 0 0" }}>
                {roleLabel(target.role)} · cuenta creada el {fmtDateTime(target.created_at)} (
                {plural(ageDays ?? 0, "día", "días")} de antigüedad) ·{" "}
                {postCount === undefined
                  ? "publicaciones: contando…"
                  : plural(postCount, "publicación", "publicaciones")}
              </p>
            </div>
            {banActive ? <span className="tag">Baneo activo</span> : null}
          </div>
        ) : (
          <p className="hint">
            No se pudo cargar el perfil de la cuenta reportada (puede haber sido eliminada).
            Los conteos de abajo salen de los reportes e historial cargados.
          </p>
        )}

        <p className="hint" style={{ margin: "0.7rem 0 0.35rem" }}>
          Indicadores (conteos directos, sin puntaje opaco):
        </p>
        <div className="chips">
          <span className="tag">{plural(openAgainst, "reporte abierto", "reportes abiertos")} contra la cuenta</span>
          <span className="tag">{plural(resolvedAgainst, "reporte resuelto", "reportes resueltos")}</span>
          <span className="tag">{plural(discardedAgainst, "reporte descartado", "reportes descartados")}</span>
          <span className="tag">{plural(history.length, "acción previa", "acciones previas")} en el historial</span>
          {ageDays !== null && ageDays < 7 ? (
            <span className="tag">Cuenta nueva: menos de 7 días</span>
          ) : null}
          {banActive && target ? (
            <span className="tag">Baneada {banUntilLabel(target.banned_until)}</span>
          ) : hadBan ? (
            <span className="tag">Tuvo suspensión o baneo antes</span>
          ) : (
            <span className="tag">Sin baneos previos registrados</span>
          )}
        </div>
        <p className="hint" style={{ margin: "0.5rem 0 0" }}>
          Historial: {plural(warnings, "advertencia", "advertencias")},{" "}
          {plural(suspensions, "suspensión", "suspensiones")},{" "}
          {plural(bans, "baneo", "baneos")}, {plural(unbans, "desbaneo", "desbaneos")}.
          {target && banActive
            ? ` Baneo actual: ${target.ban_reason || "sin motivo registrado"} (por ${handleOf(target.banned_by)}, ${fmtDateTime(target.banned_at)}).`
            : ""}
        </p>
        {history.length ? (
          <div style={{ marginTop: "0.5rem" }}>
            {history.slice(0, 8).map((a) => (
              <p key={a.id} className="hint" style={{ margin: "0.25rem 0", overflowWrap: "anywhere" }}>
                {fmtDateTime(a.created_at)} · {MODERATION_ACTION_LABELS[a.action]} por{" "}
                {handleOf(a.actor_id)}: {a.reason || "sin motivo"}
                {a.until ? ` (${banUntilLabel(a.until)})` : ""}
              </p>
            ))}
            {history.length > 8 ? (
              <p className="hint">Y {history.length - 8} acciones anteriores más.</p>
            ) : null}
          </div>
        ) : (
          <p className="hint" style={{ marginTop: "0.5rem" }}>
            Sin acciones de moderación previas contra esta cuenta.
          </p>
        )}

        {open ? (
          <>
            {isSelf ? (
              <p className="notice">
                Este reporte es contra tu propia cuenta: las sanciones están bloqueadas aquí.
                Que lo revise otra persona del equipo; sí puedes descartarlo o borrar el
                contenido si procede.
              </p>
            ) : null}
            <div className="form-actions">
              <Button
                size="small"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  ask({
                    ...base,
                    kind: "descartar",
                    title: "Descartar reporte",
                    desc: "El reporte se cierra como descartado, sin sanción. El motivo queda en el historial.",
                    confirmLabel: "Sí, descartar",
                  })
                }
              >
                Descartar
              </Button>
              {deletable ? (
                <Button
                  size="small"
                  variant="danger"
                  disabled={busy}
                  onClick={() =>
                    ask({
                      ...base,
                      kind: "borrar_contenido",
                      title: "Borrar contenido reportado",
                      desc: `Se elimina el contenido (${REPORT_TARGET_LABELS[report.target_type].toLowerCase()}) de forma permanente y el reporte se cierra como resuelto. No se puede deshacer.`,
                      confirmLabel: "Sí, borrar contenido",
                      danger: true,
                    })
                  }
                >
                  Borrar contenido
                </Button>
              ) : null}
              {!isSelf ? (
                <>
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() =>
                      ask({
                        ...base,
                        kind: "advertir",
                        title: "Advertir a la cuenta",
                        desc: `Se registra una advertencia contra ${handleOf(report.target_user_id)} y el reporte se cierra como resuelto.`,
                        confirmLabel: "Sí, advertir",
                      })
                    }
                  >
                    Advertir
                  </Button>
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() =>
                      ask({
                        ...base,
                        kind: "suspender_24h",
                        title: "Suspender 24 horas",
                        desc: `${handleOf(report.target_user_id)} no podrá usar su cuenta durante 24 horas. El reporte se cierra como resuelto.`,
                        confirmLabel: "Sí, suspender 24 h",
                      })
                    }
                  >
                    Suspender 24 h
                  </Button>
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() =>
                      ask({
                        ...base,
                        kind: "suspender_7d",
                        title: "Suspender 7 días",
                        desc: `${handleOf(report.target_user_id)} no podrá usar su cuenta durante 7 días. El reporte se cierra como resuelto.`,
                        confirmLabel: "Sí, suspender 7 días",
                      })
                    }
                  >
                    Suspender 7 días
                  </Button>
                  <Button
                    size="small"
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      ask({
                        ...base,
                        confirmHandle: target?.handle,
                        kind: "banear",
                        title: "Banear permanentemente",
                        desc: `${handleOf(report.target_user_id)} queda baneada de forma permanente (se puede desbanear después desde este panel). El reporte se cierra como resuelto. Para confirmar, escribe el handle exacto de la cuenta.`,
                        confirmLabel: "Sí, banear permanente",
                        danger: true,
                      })
                    }
                  >
                    Banear permanente
                  </Button>
                  {banActive ? (
                    <Button
                      size="small"
                      disabled={busy}
                      onClick={() =>
                        ask({
                          ...base,
                          kind: "desbanear",
                          title: "Desbanear cuenta",
                          desc: `Se levanta el baneo actual de ${handleOf(report.target_user_id)} y este reporte se cierra como resuelto sin acción.`,
                          confirmLabel: "Sí, desbanear",
                        })
                      }
                    >
                      Desbanear
                    </Button>
                  ) : null}
                </>
              ) : null}
            </div>
          </>
        ) : (
          <p className="hint" style={{ marginTop: "0.7rem" }}>
            Reporte cerrado: {REPORT_STATUS_LABELS[report.status]}
            {report.resolution
              ? ` · ${REPORT_RESOLUTION_LABELS[report.resolution]}`
              : ""}{" "}
            por {handleOf(report.resolved_by)} el {fmtDateTime(report.resolved_at)}
            {report.resolution_note ? `. Nota: ${report.resolution_note}` : "."}
          </p>
        )}
      </div>
    );
  }

  /* ------------------------- Encabezado y accesos ------------------------- */

  const header = (
    <SectionHeader
      title="Moderación"
      desc="Cola de reportes de la comunidad: investiga la cuenta, decide con motivo registrado y revisa baneos, historial y equipo."
      actions={
        actorRole ? (
          <span className="tag">
            <Icon name="shield" size={15} /> {roleLabel(actorRole)}
          </span>
        ) : undefined
      }
    />
  );

  /* Sin sesión de equipo la ruta no existe: misma vista que el 404
     estándar, sin confirmar que aquí hay un panel. Mientras se
     resuelve la sesión y el rol, solo un cargando neutro. */
  if (sessionLoading || access.state === "loading") {
    return (
      <Card>
        <p style={{ margin: 0, color: "var(--muted)" }}>Cargando…</p>
      </Card>
    );
  }
  if (access.state === "notfound") {
    return <NotFoundView />;
  }
  if (access.state === "error") {
    return (
      <Card>
        <p style={{ margin: 0, color: "var(--ink2)" }}>
          Algo salió mal al cargar la página.
        </p>
        <div className="form-actions">
          <Button
            size="small"
            onClick={() => {
              setAccess({ state: "loading" });
              setAccessKey((k) => k + 1);
            }}
          >
            Reintentar
          </Button>
        </div>
      </Card>
    );
  }

  /* Puerta de segundo factor: solo la ve quien ya pasó el rol. */
  if (mfa.state === "checking") {
    return (
      <>
        {header}
        <Card>
          <p style={{ margin: 0, color: "var(--muted)" }}>
            Comprobando tu segundo factor…
          </p>
        </Card>
      </>
    );
  }
  if (mfa.state === "needs_code") {
    return (
      <>
        {header}
        <Card>
          <h3 style={{ fontSize: "1rem", marginTop: 0 }}>
            Confirma tu segundo factor
          </h3>
          <p style={{ color: "var(--ink2)", fontSize: ".92rem" }}>
            Tu cuenta tiene segundo factor activado. Para entrar al panel de
            moderación, escribe el código de 6 dígitos de tu app de
            autenticación.
          </p>
          <label htmlFor="moderacion-mfa-codigo">Código de 6 dígitos</label>
          <input
            id="moderacion-mfa-codigo"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
            value={mfaCode}
            onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") void verifyMfaCode();
            }}
          />
          {mfaError ? (
            <p className="notice error" role="alert">
              {mfaError}
            </p>
          ) : null}
          <div className="form-actions">
            <Button
              size="small"
              variant="accent"
              disabled={mfaBusy || mfaCode.trim().length !== 6}
              onClick={() => void verifyMfaCode()}
            >
              {mfaBusy ? "Verificando…" : "Verificar y entrar"}
            </Button>
          </div>
        </Card>
      </>
    );
  }
  if (mfa.state === "error") {
    return (
      <>
        {header}
        <Card>
          <h3 style={{ fontSize: "1rem", marginTop: 0 }}>
            No se pudo comprobar tu segundo factor
          </h3>
          <p style={{ color: "var(--ink2)", fontSize: ".92rem" }}>
            {mfa.message} Puede ser un fallo de conexión. Reintenta; si sigue
            fallando, sin comprobar el segundo factor no se puede entrar
            al panel (el servidor también lo exige desde la 027).
          </p>
          <div className="form-actions">
            <Button size="small" variant="accent" onClick={() => void checkMfa()}>
              Reintentar
            </Button>
          </div>
        </Card>
      </>
    );
  }

  /* ------------------------- Render ------------------------- */

  const riskRows: {
    key: Exclude<RiskFilter, null>;
    label: string;
    count: number;
    status: string;
  }[] = [
    {
      key: "nuevas",
      label: "Cuentas nuevas (menos de 7 días) con reportes abiertos",
      count: risks.nuevas.size,
      status: "abiertos",
    },
    {
      key: "reincidentes",
      label: "Cuentas con 3 o más reportes abiertos",
      count: risks.reincidentes.size,
      status: "abiertos",
    },
    {
      key: "24h",
      label: "Reportes recibidos en las últimas 24 horas",
      count: risks.ultimas24h,
      status: "todos",
    },
  ];

  return (
    <>
      {header}

      {mfa.state === "no_factor" ? (
        <p className="notice" role="status">
          Tu cuenta de equipo no tiene segundo factor activado. Actívalo en{" "}
          <a href="/ajustes#seguridad">Ajustes → Seguridad de tu cuenta</a>: con
          él, este panel pedirá tu código de 6 dígitos antes de mostrar la
          cola.
        </p>
      ) : null}
      {migrationMissing ? (
        <p className="notice error" role="alert">
          Falta aplicar la migración 015 de moderación en Supabase (tablas{" "}
          <span className="mono">reports</span> y{" "}
          <span className="mono">moderation_actions</span>, columnas de baneo en{" "}
          <span className="mono">profiles</span> y funciones RPC). Corre la migración 015 en
          el SQL Editor y recarga esta página; mientras tanto la cola no se puede leer y no
          se muestra ningún dato inventado.
        </p>
      ) : null}
      {loadErrors.length ? (
        <p className="notice error" role="alert">
          Parte de los datos no cargó: {loadErrors.join(" · ")}
        </p>
      ) : null}
      {error ? (
        <p className="notice error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="notice" role="status">
          {notice}
        </p>
      ) : null}

      <Card>
        <div className="stat-row">
          <div className="stat">
            <b>{summary.pendientes}</b>
            <span>Pendientes</span>
          </div>
          <div className="stat">
            <b>{summary.enRevision}</b>
            <span>En revisión</span>
          </div>
          <div className="stat">
            <b>{summary.resueltos}</b>
            <span>Resueltos</span>
          </div>
          <div className="stat">
            <b>{summary.baneadas}</b>
            <span>Cuentas baneadas</span>
          </div>
        </div>
        {dataLoading ? <p className="hint">Actualizando datos…</p> : null}
      </Card>

      <Card>
        <h3>Riesgos</h3>
        <p className="hint" style={{ margin: "0.3rem 0 0" }}>
          Conteos directos sobre los reportes cargados, sin puntajes opacos.
          Toca una alerta para filtrar la cola.
        </p>
        {riskRows.map((row) => (
          <div
            key={row.key}
            style={{
              display: "flex",
              gap: "0.7rem",
              alignItems: "center",
              flexWrap: "wrap",
              borderTop: "1px solid var(--border)",
              padding: "0.65rem 0 0.1rem",
              marginTop: "0.65rem",
              minWidth: 0,
            }}
          >
            <p style={{ margin: 0, flex: 1, minWidth: "12rem" }}>
              <b>{row.count}</b> · {row.label}
            </p>
            <Button
              size="small"
              variant={riskFilter === row.key ? "accent" : "ghost"}
              disabled={row.count === 0 && riskFilter !== row.key}
              onClick={() => {
                if (riskFilter === row.key) {
                  setRiskFilter(null);
                } else {
                  setRiskFilter(row.key);
                  setStatusFilter(row.status);
                }
              }}
            >
              {riskFilter === row.key ? "Quitar filtro" : "Ver en la cola"}
            </Button>
          </div>
        ))}
        {data.reports.length >= 200 ? (
          <p className="hint" style={{ marginTop: "0.6rem" }}>
            Se cargan los 200 reportes más recientes: estos conteos cubren esa
            ventana, no todo el histórico.
          </p>
        ) : null}
      </Card>

      <Card>
        <h3>Cola de reportes</h3>
        <p className="hint" style={{ margin: "0.3rem 0 0" }}>
          Primero los abiertos (pendientes y en revisión), luego por fecha. Se cargan los
          200 reportes más recientes.
        </p>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 11rem), 1fr))",
            gap: "0.6rem",
            marginTop: "0.7rem",
          }}
        >
          <div>
            <label htmlFor="moderacion-filtro-estado">Estado</label>
            <select
              id="moderacion-filtro-estado"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="abiertos">Abiertos (pendientes y en revisión)</option>
              <option value="todos">Todos</option>
              <option value="pendiente">Pendiente</option>
              <option value="en_revision">En revisión</option>
              <option value="resuelto">Resuelto</option>
              <option value="descartado">Descartado</option>
            </select>
          </div>
          <div>
            <label htmlFor="moderacion-filtro-motivo">Motivo</label>
            <select
              id="moderacion-filtro-motivo"
              value={reasonFilter}
              onChange={(e) => setReasonFilter(e.target.value)}
            >
              <option value="todos">Todos los motivos</option>
              {REPORT_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {visibleReports.length === 0 ? (
          <p className="hint" style={{ marginTop: "0.9rem" }}>
            {migrationMissing
              ? "Sin migración 015 no hay cola que mostrar."
              : "No hay reportes con estos filtros."}
          </p>
        ) : (
          visibleReports.map((report) => {
            const selected = selectedId === report.id;
            const target = profileOf(report.target_user_id);
            return (
              <div
                key={report.id}
                style={{
                  borderTop: "1px solid var(--border)",
                  padding: "0.85rem 0 0.2rem",
                  marginTop: "0.85rem",
                  minWidth: 0,
                }}
              >
                <div className="chips">
                  <span className="tag">{REPORT_STATUS_LABELS[report.status]}</span>
                  <span className="tag">{reasonLabel(report.reason)}</span>
                  <span className="tag">{REPORT_TARGET_LABELS[report.target_type]}</span>
                  {target && isBanActive(target.banned_until) ? (
                    <span className="tag">Cuenta baneada</span>
                  ) : null}
                </div>
                <p className="hint" style={{ margin: "0.5rem 0 0", overflowWrap: "anywhere" }}>
                  {fmtDateTime(report.created_at)} · reportó {handleOf(report.reporter_id)}{" "}
                  · cuenta reportada:{" "}
                  {target
                    ? `${target.display_name || target.handle} (@${target.handle})`
                    : handleOf(report.target_user_id)}
                </p>
                {report.content_snapshot ? (
                  <div
                    style={{
                      background: "var(--surface-2)",
                      border: "1px solid var(--border)",
                      borderRadius: "var(--radius-s)",
                      padding: "0.6rem 0.75rem",
                      marginTop: "0.55rem",
                      fontSize: "0.92rem",
                      whiteSpace: "pre-wrap",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {report.content_snapshot}
                  </div>
                ) : (
                  <p className="hint" style={{ marginTop: "0.55rem" }}>
                    Sin copia del contenido (reporte contra la cuenta o contenido ya
                    retirado).
                  </p>
                )}
                {report.details ? (
                  <p
                    style={{
                      margin: "0.55rem 0 0",
                      fontSize: "0.92rem",
                      whiteSpace: "pre-wrap",
                      overflowWrap: "anywhere",
                    }}
                  >
                    Detalles del reporte: {report.details}
                  </p>
                ) : null}
                {!OPEN_STATUSES.includes(report.status) ? (
                  <p className="hint" style={{ margin: "0.45rem 0 0", overflowWrap: "anywhere" }}>
                    {REPORT_STATUS_LABELS[report.status]}
                    {report.resolution
                      ? ` · ${REPORT_RESOLUTION_LABELS[report.resolution]}`
                      : ""}{" "}
                    por {handleOf(report.resolved_by)} el {fmtDateTime(report.resolved_at)}
                    {report.resolution_note ? `. Nota: ${report.resolution_note}` : "."}
                  </p>
                ) : null}
                <div className="form-actions">
                  <Button
                    size="small"
                    variant={selected ? "ghost" : "accent"}
                    disabled={busy}
                    onClick={() => {
                      setSelectedId(selected ? null : report.id);
                      if (!selected) void ensurePostCount(report.target_user_id);
                    }}
                  >
                    {selected ? "Cerrar ficha" : "Investigar cuenta"}
                  </Button>
                  {report.status === "pendiente" ? (
                    <Button
                      size="small"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void markInReview(report)}
                    >
                      Marcar en revisión
                    </Button>
                  ) : null}
                </div>
                {selected ? renderFicha(report) : null}
              </div>
            );
          })
        )}
      </Card>

      <Card>
        <h3>Cuentas baneadas</h3>
        {bannedProfiles.length === 0 ? (
          <p className="hint" style={{ margin: "0.4rem 0 0" }}>
            {migrationMissing
              ? "Sin migración 015 no se pueden leer los baneos."
              : "No hay cuentas con baneo activo."}
          </p>
        ) : (
          bannedProfiles.map((p) => (
            <div
              key={p.id}
              style={{
                borderTop: "1px solid var(--border)",
                padding: "0.75rem 0 0.2rem",
                marginTop: "0.75rem",
                minWidth: 0,
              }}
            >
              <div style={{ display: "flex", gap: "0.7rem", alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
                <Avatar name={p.display_name || p.handle} photo={p.avatar_url ?? ""} color={p.avatar_color} size="sm" />
                <div style={{ flex: 1, minWidth: "10rem" }}>
                  <p style={{ margin: 0, fontWeight: 700, overflowWrap: "anywhere" }}>
                    {p.display_name || p.handle}{" "}
                    <span style={{ color: "var(--muted)", fontWeight: 500 }}>@{p.handle}</span>
                  </p>
                  <p className="hint" style={{ margin: "0.15rem 0 0", overflowWrap: "anywhere" }}>
                    Baneada {banUntilLabel(p.banned_until)} · motivo:{" "}
                    {p.ban_reason || "sin motivo registrado"} · por {handleOf(p.banned_by)} el{" "}
                    {fmtDateTime(p.banned_at)}
                  </p>
                </div>
              </div>
              <div className="form-actions">
                <Button
                  size="small"
                  disabled={busy || p.id === actorId}
                  onClick={() =>
                    setPending({
                      kind: "desbanear",
                      title: "Desbanear cuenta",
                      desc: `Se levanta el baneo de @${p.handle} (${banUntilLabel(p.banned_until)}). El motivo queda registrado en el historial.`,
                      confirmLabel: "Sí, desbanear",
                      requireReason: true,
                      report: null,
                      targetUserId: p.id,
                    })
                  }
                >
                  Desbanear
                </Button>
              </div>
            </div>
          ))
        )}
      </Card>

      <Card>
        <h3>Historial de acciones</h3>
        <p className="hint" style={{ margin: "0.3rem 0 0" }}>
          {actorRole === "admin"
            ? "Todas las acciones de moderación registradas: quién hizo qué, a quién, cuándo y por qué."
            : "Tus acciones de moderación registradas. El historial completo solo lo ve el administrador; la ficha de cada cuenta sí muestra su historial para investigar."}{" "}
          Se cargan las 300 acciones más recientes.
        </p>
        <div style={{ marginTop: "0.7rem" }}>
          <label htmlFor="moderacion-historial-filtro">
            Filtrar por cuenta (handle o nombre)
          </label>
          <input
            id="moderacion-historial-filtro"
            value={historyFilter}
            onChange={(e) => setHistoryFilter(e.target.value)}
            placeholder="@handle"
            autoComplete="off"
          />
        </div>
        {visibleActions.length === 0 ? (
          <p className="hint" style={{ marginTop: "0.8rem" }}>
            {migrationMissing
              ? "Sin migración 015 no hay historial que mostrar."
              : historyFilter.trim()
                ? "Ninguna acción coincide con ese filtro."
                : "Todavía no hay acciones registradas."}
          </p>
        ) : (
          <>
            {visibleActions.slice(0, 50).map((a) => (
              <div
                key={a.id}
                style={{
                  borderTop: "1px solid var(--border)",
                  padding: "0.6rem 0 0.1rem",
                  marginTop: "0.6rem",
                  minWidth: 0,
                }}
              >
                <p style={{ margin: 0, overflowWrap: "anywhere" }}>
                  <b>{MODERATION_ACTION_LABELS[a.action]}</b> ·{" "}
                  {handleOf(a.actor_id)} → {handleOf(a.target_user_id)}
                  {a.until ? ` (${banUntilLabel(a.until)})` : ""}
                </p>
                <p className="hint" style={{ margin: "0.2rem 0 0", overflowWrap: "anywhere" }}>
                  {fmtDateTime(a.created_at)} · {a.reason || "sin motivo registrado"}
                </p>
              </div>
            ))}
            {visibleActions.length > 50 ? (
              <p className="hint" style={{ marginTop: "0.6rem" }}>
                Mostrando las 50 más recientes de {visibleActions.length}. Filtra
                por cuenta para ver el resto.
              </p>
            ) : null}
          </>
        )}
      </Card>

      {actorRole === "admin" ? (
        <Card>
          <h3>Equipo de moderación</h3>
          <p className="hint" style={{ margin: "0.3rem 0 0" }}>
            Solo un administrador ve esta sección. Administrador y
            moderador nuevos solo nacen aceptando una invitación con código
            enviado por correo (abajo, si tienes el poder de nombrar
            administradores); ya no hay promoción directa a moderador ni
            creación directa de admins desde la app. Quitar el rol de
            moderador sí sigue siendo una acción directa con confirmación.
          </p>
          {team.length === 0 ? (
            <p className="hint" style={{ margin: "0.4rem 0 0" }}>
              {migrationMissing
                ? "Sin migración 015 no se puede leer el equipo completo."
                : "No hay administradores ni moderadores registrados."}
            </p>
          ) : (
            team.map((p) => (
              <div
                key={p.id}
                style={{
                  borderTop: "1px solid var(--border)",
                  padding: "0.7rem 0 0.2rem",
                  marginTop: "0.7rem",
                  minWidth: 0,
                }}
              >
                <div style={{ display: "flex", gap: "0.7rem", alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
                  <Avatar name={p.display_name || p.handle} photo={p.avatar_url ?? ""} color={p.avatar_color} size="sm" />
                  <div style={{ flex: 1, minWidth: "10rem" }}>
                    <p style={{ margin: 0, fontWeight: 700, overflowWrap: "anywhere" }}>
                      {p.display_name || p.handle}{" "}
                      <span style={{ color: "var(--muted)", fontWeight: 500 }}>@{p.handle}</span>
                      {p.id === actorId ? (
                        <span style={{ color: "var(--muted)", fontWeight: 500 }}> (tú)</span>
                      ) : null}
                    </p>
                    <p className="hint" style={{ margin: "0.15rem 0 0" }}>
                      {roleLabel(p.role)} · cuenta desde el {fmtDateTime(p.created_at)}
                    </p>
                  </div>
                  <span className="tag">{roleLabel(p.role)}</span>
                </div>
                {p.role === "moderador" && p.id !== actorId ? (
                  <div className="form-actions">
                    <Button
                      size="small"
                      variant="danger"
                      disabled={busy}
                      onClick={() =>
                        setPending({
                          kind: "quitar_rol",
                          title: "Quitar rol de moderador",
                          desc: `@${p.handle} vuelve a ser usuario normal y pierde acceso a este panel.`,
                          confirmLabel: "Sí, quitar rol",
                          danger: true,
                          requireReason: false,
                          report: null,
                          targetUserId: p.id,
                        })
                      }
                    >
                      Quitar rol de moderador
                    </Button>
                  </div>
                ) : null}
              </div>
            ))
          )}

          {actorId ? (
            <AdminInvitationsSection actorId={actorId} team={team} />
          ) : null}
        </Card>
      ) : null}

      {pending ? (
        <ReasonDialog
          pending={pending}
          busy={busy}
          onClose={() => setPending(null)}
          onConfirm={(reason) => void execute(pending, reason)}
        />
      ) : null}
    </>
  );
}
