/* Poner contraseña nueva — destino del enlace de recuperación (Fase 6).
   Se llega desde /auth/callback?next=/restablecer, que ya canjeó el
   código por una sesión de recuperación. Si no hay sesión (enlace
   caducado o ya usado), se avisa y se ofrece pedir otro enlace.
   La contraseña mínima es de 8 caracteres (igual que en el registro).
   Al cambiarla se registra el evento en la auditoría y se cierran
   las demás sesiones del usuario (otros dispositivos). */

"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { createClient } from "@/lib/supabase/client";
import { useSessionUser } from "@/components/useSessionUser";
import { logAuditEvent } from "@/lib/audit";

export default function RestablecerPage() {
  const router = useRouter();
  const { user, loading } = useSessionUser();
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      setNotice("Usa una contraseña de al menos 8 caracteres.");
      return;
    }
    if (password !== password2) {
      setNotice("Las contraseñas no coinciden.");
      return;
    }
    setBusy(true);
    setNotice("");
    const supabase = createClient();
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) {
      setNotice("No se pudo cambiar la contraseña. Pide un enlace nuevo e inténtalo de nuevo.");
      return;
    }
    /* Cierra las demás sesiones (otros dispositivos): el cambio de
       contraseña no debe dejar viva una sesión robada en otro
       dispositivo. La sesión actual (la de recuperación) sigue
       viva, así que el usuario llega a /perfil sin volver a entrar.
       Si el servidor ya las revocó por sí mismo, esta llamada no
       hace nada. */
    try {
      await supabase.auth.signOut({ scope: "others" });
    } catch {
      /* Sin otras sesiones que cerrar. */
    }
    await logAuditEvent("password_changed");
    setDone(true);
  }

  if (done) {
    return (
      <div className="auth-wrap">
        <Card>
          <h1>Contraseña actualizada</h1>
          <p className="sub">Ya puedes entrar con tu contraseña nueva.</p>
          <div className="form-actions">
            <Button
              variant="accent"
              onClick={() => {
                router.push("/perfil");
                router.refresh();
              }}
            >
              Ir a mi perfil
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="auth-wrap">
      <Card>
        <h1>Pon tu contraseña nueva</h1>
        <p className="sub">Al menos 8 caracteres. No la compartas con nadie.</p>
        {loading ? null : !user ? (
          <p className="notice" role="status" style={{ marginTop: ".9rem" }}>
            Este enlace ya no vale: pide uno nuevo desde{" "}
            <Link href="/recuperar">Recuperar contraseña</Link>.
          </p>
        ) : (
          <form onSubmit={submit}>
            <label htmlFor="password">Contraseña nueva</label>
            <div style={{ display: "flex", gap: ".5rem" }}>
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Al menos 8 caracteres"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                style={{ flex: 1 }}
              />
              <Button
                type="button"
                variant="ghost"
                size="small"
                onClick={() => setShowPassword((v) => !v)}
                ariaLabel={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
              >
                <Icon name={showPassword ? "eyeOff" : "eye"} size={18} />
              </Button>
            </div>
            <label htmlFor="password2">Repite tu contraseña nueva</label>
            <input
              id="password2"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="Tu contraseña nueva, otra vez"
              value={password2}
              onChange={(e) => setPassword2(e.target.value)}
              required
            />
            <div className="form-actions">
              <Button type="submit" variant="accent" disabled={busy}>
                {busy ? "Guardando…" : "Guardar contraseña nueva"}
              </Button>
            </div>
          </form>
        )}
        {notice ? <p className="notice" role="status">{notice}</p> : null}
      </Card>
    </div>
  );
}
