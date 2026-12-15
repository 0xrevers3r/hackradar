/* Puerta de clave única de 15 dígitos para /moderacion (2026-12-11,
   migración 021). Envuelve al panel sin tocar ModeracionView:
   - Sin sesión de equipo —sin sesión, rol usuario, ?demo=1 o sin
     backend— responde 404 estándar, igual que antes: la pantalla de
     clave nunca se muestra a quien no sea moderador/admin.
   - Con rol de equipo: primero el segundo factor TOTP si está
     enrolado (aal2, como ya hacía el panel; si no hay factor, se
     sigue y el panel muestra su aviso) y después la clave de 15
     dígitos. Solo entonces se monta el panel y carga la cola.
   - Primera entrada sin clave: crearla escribiéndola dos veces.
     Después cada entrada la pide; el desbloqueo dura 30 minutos de
     inactividad (la actividad lo renueva en el servidor) o hasta
     «Bloquear panel». 5 fallos bloquean 15 minutos en el servidor.
   - Si falta la migración 021, el equipo ve el aviso de aplicarla y
     el panel no se abre (fail-closed), nunca una pantalla muerta.
   - Quien tiene el poder de nombrar administradores (019) puede
     restablecer la clave de un miembro desde aquí, tras desbloquear;
     queda registrado en moderation_actions. */

"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button, Card, SectionHeader } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { NotFoundView } from "@/components/NotFoundView";
import { useSessionUser } from "@/components/useSessionUser";
import { isSupabaseConfigured } from "@/components/localProfile";
import { createClient } from "@/lib/supabase/client";
import { isModeratorRole } from "@/lib/moderation";
import type { ProfileRole } from "@/lib/types";

const KEY_LENGTH = 15;
const IDLE_LOCK_MS = 30 * 60 * 1000;
const TOUCH_EVERY_MS = 60 * 1000;

interface PanelKeyStatus {
  has_key: boolean;
  unlocked: boolean;
  unlocked_until: string | null;
  locked_until: string | null;
  attempts_left: number;
}

interface VerifyResult {
  ok: boolean;
  has_key: boolean;
  error: string | null;
  attempts_left: number;
  locked_until: string | null;
  unlocked_until: string | null;
}

interface TeamMember {
  id: string;
  handle: string;
  display_name: string;
  role: ProfileRole;
}

type Gate =
  | { state: "loading" }
  | { state: "notfound" }
  | { state: "error"; message: string }
  | { state: "mfa_code"; factorId: string }
  | { state: "mfa_error"; message: string }
  | { state: "migration_missing" }
  | { state: "create" }
  | { state: "verify"; attemptsLeft: number; lockedUntil: string | null }
  | { state: "unlocked" };

function isMigrationError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (["42P01", "42703", "PGRST202", "PGRST204", "PGRST205"].includes(err.code ?? ""))
    return true;
  const m = (err.message ?? "").toLowerCase();
  return (
    m.includes("does not exist") ||
    m.includes("schema cache") ||
    m.includes("could not find the function")
  );
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, "").slice(0, KEY_LENGTH);
}

function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return min > 0 ? `${min} min ${sec} s` : `${sec} s`;
}

/** Campo de clave enmascarado con puntos de progreso (n/15). */
function KeyField({
  id,
  label,
  value,
  onChange,
  onEnter,
  disabled,
  autoFocus,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onEnter?: () => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  return (
    <div style={{ marginTop: "0.8rem" }}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={KEY_LENGTH}
        placeholder="•••••••••••••••"
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        onChange={(e) => onChange(digitsOnly(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && onEnter) onEnter();
        }}
        style={{ letterSpacing: "0.35em", maxWidth: "22rem" }}
      />
      <div
        aria-hidden="true"
        style={{
          display: "flex",
          gap: "0.3rem",
          flexWrap: "wrap",
          marginTop: "0.5rem",
          alignItems: "center",
        }}
      >
        {Array.from({ length: KEY_LENGTH }, (_, i) => (
          <span
            key={i}
            style={{
              width: "0.55rem",
              height: "0.55rem",
              borderRadius: "50%",
              border: "1px solid var(--border-2)",
              background: i < value.length ? "var(--accent)" : "transparent",
            }}
          />
        ))}
        <span className="hint" style={{ marginLeft: "0.4rem" }}>
          {value.length}/{KEY_LENGTH} dígitos
        </span>
      </div>
    </div>
  );
}

export function PanelKeyGate({ children }: { children: ReactNode }) {
  const { user, loading: sessionLoading } = useSessionUser();
  const configured = isSupabaseConfigured();

  const [gate, setGate] = useState<Gate>({ state: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [actorId, setActorId] = useState<string | null>(null);

  const [mfaCode, setMfaCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  const [key, setKey] = useState("");
  const [keyConfirm, setKeyConfirm] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [changeOpen, setChangeOpen] = useState(false);
  const [newKey, setNewKey] = useState("");
  const [newKeyConfirm, setNewKeyConfirm] = useState("");
  const [changeBusy, setChangeBusy] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);
  const [changeNotice, setChangeNotice] = useState<string | null>(null);

  const [hasPower, setHasPower] = useState(false);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [resetConfirmId, setResetConfirmId] = useState<string | null>(null);
  const [resetBusyId, setResetBusyId] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  const lastActivityRef = useRef(0);
  const lastTouchRef = useRef(0);

  /* Paso 3 (tras rol y aal2): estado de la clave en el servidor. */
  const checkKeyStatus = useCallback(async () => {
    const { data, error } = await createClient().rpc("panel_key_status");
    if (error) {
      if (isMigrationError(error)) setGate({ state: "migration_missing" });
      else setGate({ state: "error", message: error.message });
      return;
    }
    const status = data as PanelKeyStatus;
    if (!status.has_key) setGate({ state: "create" });
    else if (status.unlocked) setGate({ state: "unlocked" });
    else
      setGate({
        state: "verify",
        attemptsLeft: status.attempts_left,
        lockedUntil: status.locked_until,
      });
  }, []);

  /* Pasos 1 y 2: sesión de equipo (si no, 404) y segundo factor. */
  useEffect(() => {
    if (sessionLoading) return;
    let alive = true;
    (async () => {
      if (!configured || !user) {
        if (alive) setGate({ state: "notfound" });
        return;
      }
      try {
        const own = await createClient()
          .from("profiles")
          .select("id,handle,display_name,role")
          .eq("id", user.id)
          .maybeSingle();
        if (!alive) return;
        if (own.error) {
          setGate({ state: "error", message: own.error.message });
          return;
        }
        const role = (own.data as { role: ProfileRole } | null)?.role;
        if (!own.data || !role || !isModeratorRole(role)) {
          setGate({ state: "notfound" });
          return;
        }
        setActorId(user.id);

        const supabase = createClient();
        const [aal, factors] = await Promise.all([
          supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
          supabase.auth.mfa.listFactors(),
        ]);
        if (!alive) return;
        if (aal.error) throw aal.error;
        if (factors.error) throw factors.error;
        const verified = (factors.data?.totp ?? []).filter(
          (f) => f.status === "verified",
        );
        if (verified.length && aal.data?.currentLevel !== "aal2") {
          setGate({ state: "mfa_code", factorId: verified[0].id });
          return;
        }
        await checkKeyStatus();
      } catch (e) {
        if (!alive) return;
        /* Solo se llega aquí con rol de equipo confirmado: si el
           chequeo aal2 falla por red, se ofrece reintentar o
           continuar con aviso, igual que hacía el panel. Si ni el
           rol se pudo confirmar, error genérico con reintento. */
        setGate((prev) =>
          prev.state === "loading"
            ? {
                state: "mfa_error",
                message:
                  e instanceof Error
                    ? e.message
                    : "No se pudo comprobar el segundo factor.",
              }
            : prev,
        );
      }
    })();
    return () => {
      alive = false;
    };
  }, [configured, sessionLoading, user, reloadKey, checkKeyStatus]);

  async function verifyMfaCode() {
    if (gate.state !== "mfa_code" || mfaCode.trim().length !== 6 || mfaBusy)
      return;
    setMfaBusy(true);
    setMfaError(null);
    try {
      const supabase = createClient();
      const challenge = await supabase.auth.mfa.challenge({
        factorId: gate.factorId,
      });
      if (challenge.error) throw challenge.error;
      const verify = await supabase.auth.mfa.verify({
        factorId: gate.factorId,
        challengeId: challenge.data.id,
        code: mfaCode.trim(),
      });
      if (verify.error) throw verify.error;
      setMfaCode("");
      await checkKeyStatus();
    } catch {
      setMfaError(
        "El código no se aceptó. Revisa tu app de autenticación e inténtalo de nuevo.",
      );
    } finally {
      setMfaBusy(false);
    }
  }

  async function createKey() {
    if (keyBusy || key.length !== KEY_LENGTH) return;
    if (key !== keyConfirm) {
      setKeyError("Las dos claves no coinciden. Escríbela igual en ambos campos.");
      return;
    }
    setKeyBusy(true);
    setKeyError(null);
    try {
      const { error } = await createClient().rpc("set_panel_key", {
        p_key: key,
      });
      if (error) {
        if (isMigrationError(error)) setGate({ state: "migration_missing" });
        else setKeyError(error.message);
        return;
      }
      setKey("");
      setKeyConfirm("");
      setGate({ state: "unlocked" });
    } finally {
      setKeyBusy(false);
    }
  }

  async function verifyKey() {
    if (gate.state !== "verify" || keyBusy || key.length !== KEY_LENGTH)
      return;
    setKeyBusy(true);
    setKeyError(null);
    try {
      const { data, error } = await createClient().rpc("verify_panel_key", {
        p_key: key,
      });
      if (error) {
        if (isMigrationError(error)) setGate({ state: "migration_missing" });
        else setKeyError(error.message);
        return;
      }
      const result = data as VerifyResult;
      setKey("");
      if (result.ok) {
        setGate({ state: "unlocked" });
      } else if (!result.has_key) {
        setGate({ state: "create" });
      } else {
        setKeyError(result.error ?? "Clave incorrecta.");
        setGate({
          state: "verify",
          attemptsLeft: result.attempts_left,
          lockedUntil: result.locked_until,
        });
      }
    } finally {
      setKeyBusy(false);
    }
  }

  const lockNow = useCallback(async () => {
    setChangeOpen(false);
    setKey("");
    setKeyError(null);
    try {
      await createClient().rpc("lock_panel");
    } catch {
      /* El bloqueo local manda aunque la llamada falle: el servidor
         caduca solo a los 30 minutos sin actividad. */
    }
    setGate({ state: "verify", attemptsLeft: 5, lockedUntil: null });
  }, []);

  /* Cuenta atrás del bloqueo por intentos. */
  const lockedUntil =
    gate.state === "verify" ? gate.lockedUntil : null;
  useEffect(() => {
    if (!lockedUntil || Date.parse(lockedUntil) <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [lockedUntil]);
  const lockRemainingMs = lockedUntil
    ? Date.parse(lockedUntil) - now
    : 0;
  const attemptLocked = lockRemainingMs > 0;

  /* Inactividad: la actividad renueva el desbloqueo en el servidor
     (como mucho una llamada por minuto); 30 minutos sin actividad
     bloquean la interfaz y el servidor caduca por su cuenta. */
  useEffect(() => {
    if (gate.state !== "unlocked") return;
    lastActivityRef.current = Date.now();
    lastTouchRef.current = Date.now();
    const mark = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener("pointerdown", mark);
    window.addEventListener("keydown", mark);
    const t = setInterval(() => {
      const nowMs = Date.now();
      if (nowMs - lastActivityRef.current > IDLE_LOCK_MS) {
        void lockNow();
        return;
      }
      if (
        lastActivityRef.current > lastTouchRef.current &&
        nowMs - lastTouchRef.current > TOUCH_EVERY_MS
      ) {
        lastTouchRef.current = nowMs;
        void createClient()
          .rpc("touch_panel_unlock")
          .then(({ data, error }) => {
            if (!error && data && !(data as { ok: boolean }).ok) {
              void lockNow();
            }
          });
      }
    }, 15000);
    return () => {
      window.removeEventListener("pointerdown", mark);
      window.removeEventListener("keydown", mark);
      clearInterval(t);
    };
  }, [gate.state, lockNow]);

  /* Reset de claves: solo quien tiene el poder (019). Si falta la
     019, la sección simplemente no aparece. */
  useEffect(() => {
    if (gate.state !== "unlocked") return;
    let alive = true;
    (async () => {
      const supabase = createClient();
      const ctx = await supabase.rpc("my_admin_appointment_context");
      if (!alive || ctx.error) return;
      const has = !!(ctx.data as { has_power?: boolean } | null)?.has_power;
      setHasPower(has);
      if (!has) return;
      const teamRes = await supabase
        .from("profiles")
        .select("id,handle,display_name,role")
        .in("role", ["moderador", "admin"])
        .order("role", { ascending: true })
        .order("handle", { ascending: true });
      if (!alive || teamRes.error) return;
      setTeam((teamRes.data ?? []) as TeamMember[]);
    })();
    return () => {
      alive = false;
    };
  }, [gate.state]);

  async function changeKey() {
    if (changeBusy || newKey.length !== KEY_LENGTH) return;
    if (newKey !== newKeyConfirm) {
      setChangeError("Las dos claves no coinciden. Escríbela igual en ambos campos.");
      return;
    }
    setChangeBusy(true);
    setChangeError(null);
    setChangeNotice(null);
    try {
      const { error } = await createClient().rpc("set_panel_key", {
        p_key: newKey,
      });
      if (error) {
        setChangeError(error.message);
        return;
      }
      setNewKey("");
      setNewKeyConfirm("");
      setChangeOpen(false);
      setChangeNotice("Tu clave del panel se cambió. La anterior ya no sirve.");
    } finally {
      setChangeBusy(false);
    }
  }

  async function resetMemberKey(member: TeamMember) {
    if (resetBusyId) return;
    setResetBusyId(member.id);
    setResetError(null);
    setResetNotice(null);
    try {
      const { error } = await createClient().rpc("reset_panel_key", {
        p_user_id: member.id,
      });
      if (error) {
        setResetError(error.message);
        return;
      }
      setResetConfirmId(null);
      if (member.id === actorId) {
        /* Autorreset del administrador 1: su clave ya no existe,
           toca crear una nueva para volver a entrar. */
        setGate({ state: "create" });
        return;
      }
      setResetNotice(
        `Clave de @${member.handle} restablecida: creará una nueva la próxima vez que entre al panel. Quedó registrado en el historial.`,
      );
    } finally {
      setResetBusyId(null);
    }
  }

  const header = (
    <SectionHeader
      title="Moderación"
      desc="Cola de reportes de la comunidad: investiga la cuenta, decide con motivo registrado y revisa baneos, historial y equipo."
    />
  );

  if (sessionLoading || gate.state === "loading") {
    return (
      <Card>
        <p style={{ margin: 0, color: "var(--muted)" }}>Cargando…</p>
      </Card>
    );
  }
  if (gate.state === "notfound") {
    return <NotFoundView />;
  }
  if (gate.state === "error") {
    return (
      <Card>
        <p style={{ margin: 0, color: "var(--ink2)" }}>
          Algo salió mal al cargar la página.
        </p>
        <div className="form-actions">
          <Button
            size="small"
            onClick={() => {
              setGate({ state: "loading" });
              setReloadKey((k) => k + 1);
            }}
          >
            Reintentar
          </Button>
        </div>
      </Card>
    );
  }
  if (gate.state === "mfa_code") {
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
          <label htmlFor="panel-mfa-codigo">Código de 6 dígitos</label>
          <input
            id="panel-mfa-codigo"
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
              {mfaBusy ? "Verificando…" : "Verificar y continuar"}
            </Button>
          </div>
        </Card>
      </>
    );
  }
  if (gate.state === "mfa_error") {
    return (
      <>
        {header}
        <Card>
          <h3 style={{ fontSize: "1rem", marginTop: 0 }}>
            No se pudo comprobar tu segundo factor
          </h3>
          <p style={{ color: "var(--ink2)", fontSize: ".92rem" }}>
            {gate.message} Puede ser un fallo de conexión. Reintenta; si sigue
            fallando, puedes continuar con aviso para no quedarte fuera de tu
            propio panel. Tu clave de 15 dígitos se pedirá igual.
          </p>
          <div className="form-actions">
            <Button
              size="small"
              variant="accent"
              onClick={() => {
                setGate({ state: "loading" });
                setReloadKey((k) => k + 1);
              }}
            >
              Reintentar
            </Button>
            <Button
              size="small"
              variant="ghost"
              onClick={() => void checkKeyStatus()}
            >
              Continuar sin verificar
            </Button>
          </div>
        </Card>
      </>
    );
  }
  if (gate.state === "migration_missing") {
    return (
      <>
        {header}
        <Card>
          <h3 style={{ fontSize: "1rem", marginTop: 0 }}>
            Falta aplicar la migración 021
          </h3>
          <p className="notice error" role="alert">
            La clave de 15 dígitos del panel aún no está activa en la base de
            datos. Corre la migración{" "}
            <span className="mono">021_clave_panel.sql</span> en el SQL Editor
            de Supabase (después de la 015–020) y recarga esta página. Hasta
            entonces el panel no se abre.
          </p>
          <div className="form-actions">
            <Button
              size="small"
              variant="accent"
              onClick={() => {
                setGate({ state: "loading" });
                setReloadKey((k) => k + 1);
              }}
            >
              Ya la apliqué, reintentar
            </Button>
          </div>
        </Card>
      </>
    );
  }
  if (gate.state === "create") {
    return (
      <>
        {header}
        <Card>
          <h3 style={{ fontSize: "1rem", marginTop: 0 }}>
            <Icon name="lock" size={15} /> Crea tu clave del panel
          </h3>
          <p style={{ color: "var(--ink2)", fontSize: ".92rem" }}>
            Es tu primera entrada con clave (o te la restablecieron). Elige una
            clave única de <b>15 dígitos</b>, solo números, y escríbela dos
            veces. Es solo tuya, no se comparte con el equipo, y se te pedirá
            cada vez que entres al panel. Guárdala donde guardas tus
            contraseñas: si la olvidas, solo el administrador 1 puede
            restablecerla.
          </p>
          <KeyField
            id="panel-clave-nueva"
            label="Clave de 15 dígitos"
            value={key}
            onChange={setKey}
            autoFocus
          />
          <KeyField
            id="panel-clave-confirmar"
            label="Repite la clave"
            value={keyConfirm}
            onChange={setKeyConfirm}
            onEnter={() => void createKey()}
          />
          {keyError ? (
            <p className="notice error" role="alert">
              {keyError}
            </p>
          ) : null}
          <div className="form-actions">
            <Button
              size="small"
              variant="accent"
              disabled={
                keyBusy ||
                key.length !== KEY_LENGTH ||
                keyConfirm.length !== KEY_LENGTH
              }
              onClick={() => void createKey()}
            >
              {keyBusy ? "Guardando…" : "Crear clave y entrar"}
            </Button>
          </div>
        </Card>
      </>
    );
  }
  if (gate.state === "verify") {
    return (
      <>
        {header}
        <Card>
          <h3 style={{ fontSize: "1rem", marginTop: 0 }}>
            <Icon name="lock" size={15} /> Panel bloqueado
          </h3>
          <p style={{ color: "var(--ink2)", fontSize: ".92rem" }}>
            Escribe tu clave única de 15 dígitos para entrar al panel de
            moderación. El desbloqueo dura 30 minutos de inactividad.
          </p>
          {attemptLocked ? (
            <p className="notice error" role="alert">
              Demasiados intentos fallidos. Podrás intentarlo de nuevo en{" "}
              {fmtCountdown(lockRemainingMs)}.
            </p>
          ) : null}
          <KeyField
            id="panel-clave"
            label="Clave de 15 dígitos"
            value={key}
            onChange={setKey}
            onEnter={() => void verifyKey()}
            disabled={attemptLocked}
            autoFocus
          />
          {keyError && !attemptLocked ? (
            <p className="notice error" role="alert">
              {keyError}
            </p>
          ) : null}
          {!attemptLocked && gate.attemptsLeft < 5 ? (
            <p className="hint">
              Intentos restantes antes del bloqueo temporal:{" "}
              {gate.attemptsLeft}
            </p>
          ) : null}
          <div className="form-actions">
            <Button
              size="small"
              variant="accent"
              disabled={keyBusy || attemptLocked || key.length !== KEY_LENGTH}
              onClick={() => void verifyKey()}
            >
              {keyBusy ? "Verificando…" : "Desbloquear panel"}
            </Button>
          </div>
        </Card>
      </>
    );
  }

  /* Desbloqueado: barra de estado, el panel y, si tiene el poder,
     el restablecimiento de claves del equipo. */
  return (
    <>
      <Card flat>
        <div
          style={{
            display: "flex",
            gap: "0.6rem",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span style={{ color: "var(--ink2)", fontSize: ".92rem" }}>
            <Icon name="lock" size={15} /> Panel desbloqueado con tu clave. Se
            bloquea tras 30 minutos sin actividad.
          </span>
          <span style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <Button
              size="small"
              variant="ghost"
              onClick={() => {
                setChangeOpen((v) => !v);
                setChangeError(null);
              }}
            >
              Cambiar mi clave
            </Button>
            <Button size="small" onClick={() => void lockNow()}>
              Bloquear panel
            </Button>
          </span>
        </div>
        {changeNotice ? (
          <p className="notice" role="status">
            {changeNotice}
          </p>
        ) : null}
        {changeOpen ? (
          <div>
            <KeyField
              id="panel-clave-cambio"
              label="Nueva clave de 15 dígitos"
              value={newKey}
              onChange={setNewKey}
            />
            <KeyField
              id="panel-clave-cambio-confirmar"
              label="Repite la nueva clave"
              value={newKeyConfirm}
              onChange={setNewKeyConfirm}
              onEnter={() => void changeKey()}
            />
            {changeError ? (
              <p className="notice error" role="alert">
                {changeError}
              </p>
            ) : null}
            <div className="form-actions">
              <Button
                size="small"
                variant="accent"
                disabled={
                  changeBusy ||
                  newKey.length !== KEY_LENGTH ||
                  newKeyConfirm.length !== KEY_LENGTH
                }
                onClick={() => void changeKey()}
              >
                {changeBusy ? "Guardando…" : "Guardar nueva clave"}
              </Button>
              <Button
                size="small"
                variant="ghost"
                onClick={() => setChangeOpen(false)}
              >
                Cancelar
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      {children}

      {hasPower ? (
        <Card>
          <h3 style={{ fontSize: "1rem", marginTop: 0 }}>
            Claves del panel del equipo
          </h3>
          <p style={{ color: "var(--ink2)", fontSize: ".92rem" }}>
            Solo tú, como administrador 1 o con el poder de nombrar
            administradores, puedes restablecer la clave de 15 dígitos de un
            miembro que la olvidó. Su clave actual deja de servir y creará
            una nueva al entrar; queda registrado en el historial.
          </p>
          {resetError ? (
            <p className="notice error" role="alert">
              {resetError}
            </p>
          ) : null}
          {resetNotice ? (
            <p className="notice" role="status">
              {resetNotice}
            </p>
          ) : null}
          {team.length === 0 ? (
            <p className="hint">Cargando equipo…</p>
          ) : (
            team.map((member) => (
              <div
                key={member.id}
                style={{
                  display: "flex",
                  gap: "0.6rem",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "0.45rem 0",
                  borderTop: "1px solid var(--border)",
                }}
              >
                <span>
                  <b>@{member.handle}</b>{" "}
                  <span className="tag">
                    {member.role === "admin" ? "Administrador" : "Moderador"}
                  </span>
                  {member.id === actorId ? (
                    <span className="hint"> (tú)</span>
                  ) : null}
                </span>
                {resetConfirmId === member.id ? (
                  <span style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                    <Button
                      size="small"
                      variant="danger"
                      disabled={resetBusyId === member.id}
                      onClick={() => void resetMemberKey(member)}
                    >
                      {resetBusyId === member.id
                        ? "Restableciendo…"
                        : `Sí, restablecer la de @${member.handle}`}
                    </Button>
                    <Button
                      size="small"
                      variant="ghost"
                      onClick={() => setResetConfirmId(null)}
                    >
                      Cancelar
                    </Button>
                  </span>
                ) : (
                  <Button
                    size="small"
                    onClick={() => {
                      setResetConfirmId(member.id);
                      setResetError(null);
                      setResetNotice(null);
                    }}
                  >
                    Restablecer clave
                  </Button>
                )}
              </div>
            ))
          )}
        </Card>
      ) : null}
    </>
  );
}
