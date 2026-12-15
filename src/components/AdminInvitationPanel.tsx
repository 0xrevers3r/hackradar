/* Panel temporal del invitado a administrador/moderador (migración
   019). Solo aparece con sesión real (nunca en demo), sin baneo y si
   la cuenta —o su correo— tiene una invitación pendiente: AppShell
   monta el componente y aquí se consulta la RPC
   my_pending_admin_invitations(), que solo devuelve las propias.
   Si no hay invitación o la migración 019 no está aplicada, no se
   muestra nada: nadie más se entera de que este panel existe.
   Aceptar pide el código aleatorio que llegó por correo a la cuenta
   invitada; al acertar, el rol cambia al instante en la base y se
   recarga la página para que la sesión y el perfil lo reconozcan. */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import type { InvitableRole, MyAdminInvitation } from "@/lib/types";

function roleLabel(role: InvitableRole): string {
  return role === "admin" ? "administrador" : "moderador";
}

function fmtExpiry(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "pronto";
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export function AdminInvitationPanel({ userId }: { userId: string }) {
  const [invitations, setInvitations] = useState<MyAdminInvitation[]>([]);
  const [dismissed, setDismissed] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acceptedRole, setAcceptedRole] = useState<InvitableRole | null>(null);
  const [confirmReject, setConfirmReject] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const { data, error: err } = await createClient().rpc(
        "my_pending_admin_invitations",
      );
      if (err) return; /* Sin migración 019 o sin permiso: silencio. */
      setInvitations((data ?? []) as MyAdminInvitation[]);
    } catch {
      /* Sin red: no se muestra nada. */
    }
  }, []);

  useEffect(() => {
    async function runLoad() {
      await load();
    }
    void runLoad();
  }, [load, userId]);

  const current = invitations[0] ?? null;

  useEffect(() => {
    if (current && !dismissed && !acceptedRole) {
      inputRef.current?.focus();
    }
  }, [current, dismissed, acceptedRole]);

  if (dismissed || (!current && !acceptedRole)) return null;

  async function accept() {
    if (!current || busy || code.trim().length < 8) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error: err } = await createClient().rpc(
        "accept_admin_invitation",
        { p_invitation_id: current.invitation_id, p_code: code.trim() },
      );
      if (err) {
        setError("No se pudo aceptar la invitación. Inténtalo de nuevo.");
        return;
      }
      const result = data as { ok?: boolean; error?: string; role?: InvitableRole };
      if (!result?.ok) {
        setError(result?.error ?? "El código no se aceptó.");
        /* Si la invitación dejó de estar pendiente, refresca la lista. */
        if ((result?.error ?? "").includes("ya no está pendiente")) {
          setCode("");
          void load();
        }
        return;
      }
      setAcceptedRole(result.role ?? current.invitation_role);
      setCode("");
    } catch {
      setError("No se pudo aceptar la invitación. Revisa tu conexión.");
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    if (!current || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error: err } = await createClient().rpc(
        "reject_admin_invitation",
        { p_invitation_id: current.invitation_id },
      );
      if (err) {
        setError("No se pudo rechazar la invitación. Inténtalo de nuevo.");
        return;
      }
      const result = data as { ok?: boolean; error?: string };
      if (!result?.ok) {
        setError(result?.error ?? "La invitación ya no está pendiente.");
      }
      setConfirmReject(false);
      setCode("");
      void load();
    } catch {
      setError("No se pudo rechazar la invitación. Revisa tu conexión.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-overlay">
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Invitación al equipo de HackRadar"
        style={{ maxWidth: "28rem", maxHeight: "90dvh", overflowY: "auto" }}
      >
        {acceptedRole ? (
          <>
            <h2>Ya eres {roleLabel(acceptedRole)} de HackRadar</h2>
            <p>
              Tu rol se actualizó al instante. Al continuar, la página se
              recarga para que tu sesión reconozca el nuevo rol
              {acceptedRole === "admin"
                ? " y veas la sección Equipo en el panel de moderación (desde Ajustes)."
                : " y veas la entrada al panel de moderación en Ajustes."}
            </p>
            <div className="dialog-actions">
              <Button
                size="small"
                variant="accent"
                onClick={() => window.location.reload()}
              >
                Continuar
              </Button>
            </div>
          </>
        ) : current ? (
          <>
            <h2>Invitación al equipo de HackRadar</h2>
            <p>
              {current.invitation_invited_by_handle
                ? `@${current.invitation_invited_by_handle} te invitó`
                : "Te invitaron"}{" "}
              a ser <b>{roleLabel(current.invitation_role)}</b> de HackRadar.
              Escribe el código aleatorio que te llegó por correo para
              aceptar. La invitación caduca el{" "}
              {fmtExpiry(current.invitation_expires_at)}.
            </p>
            {invitations.length > 1 ? (
              <p className="hint" style={{ marginTop: "0.5rem" }}>
                Tienes {invitations.length} invitaciones pendientes; esta es
                la más antigua.
              </p>
            ) : null}
            <label
              htmlFor="invitacion-admin-codigo"
              style={{ marginTop: "0.9rem" }}
            >
              Código de invitación
            </label>
            <input
              id="invitacion-admin-codigo"
              ref={inputRef}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === "Enter") void accept();
              }}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              disabled={busy}
              style={{ letterSpacing: "0.08em" }}
            />
            {error ? (
              <p className="notice error" role="alert">
                {error}
              </p>
            ) : null}
            {confirmReject ? (
              <>
                <p style={{ marginTop: "0.7rem" }}>
                  Si rechazas, la invitación se cierra y el código deja de
                  servir. ¿Seguro?
                </p>
                <div className="dialog-actions">
                  <Button
                    size="small"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmReject(false)}
                  >
                    Volver
                  </Button>
                  <Button
                    size="small"
                    variant="danger"
                    disabled={busy}
                    onClick={() => void reject()}
                  >
                    {busy ? "Rechazando…" : "Sí, rechazar"}
                  </Button>
                </div>
              </>
            ) : (
              <div className="dialog-actions">
                <Button
                  size="small"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setDismissed(true)}
                >
                  Decidir después
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setConfirmReject(true)}
                >
                  Rechazar
                </Button>
                <Button
                  size="small"
                  variant="accent"
                  disabled={busy || code.trim().length < 8}
                  onClick={() => void accept()}
                >
                  {busy ? "Aceptando…" : "Aceptar"}
                </Button>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
