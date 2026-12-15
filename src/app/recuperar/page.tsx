/* Recuperar contraseña — conectado a Supabase Auth (Fase 6).
   Pide el correo y envía el enlace de recuperación. El mensaje es
   SIEMPRE el mismo, exista o no la cuenta: revelar si un correo
   está registrado permite enumerar usuarios. El enlace lleva a
   /auth/callback?next=/restablecer, donde se pone la contraseña
   nueva. Sin conexión con el servidor, avisa y no finge el envío. */

"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Card } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { getAppUrl } from "@/lib/appUrl";
import { maskEmail } from "@/lib/maskEmail";
import { isSupabaseConfigured } from "@/components/localProfile";

export default function RecuperarPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const configured = isSupabaseConfigured();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.includes("@")) {
      setNotice("Escribe un correo válido.");
      return;
    }
    if (!configured) {
      setNotice(
        "La recuperación no está disponible: No hay conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.",
      );
      return;
    }
    setBusy(true);
    const supabase = createClient();
    /* La URL del enlace sale de getAppUrl(): en producción es
       https://hackradarmx.vercel.app aunque NEXT_PUBLIC_APP_URL
       no esté definida; nunca localhost en producción. */
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${getAppUrl()}/auth/callback?next=/restablecer`,
    });
    setBusy(false);
    if (error) {
      /* Supabase solo devuelve error por correo inválido o por
         límite de envíos, nunca por "cuenta inexistente": este
         aviso no revela si el correo está registrado. */
      setNotice("No se pudo enviar el enlace. Espera unos minutos e inténtalo de nuevo.");
      return;
    }
    /* Sin error, el resultado no se distingue a propósito: el
       mensaje es el mismo exista o no la cuenta con ese correo. */
    setSent(true);
  }

  if (sent) {
    return (
      <div className="auth-wrap">
        <Card>
          <h1>Revisa tu correo</h1>
          <p className="sub">
            Si existe una cuenta con <b>{maskEmail(email)}</b>, te enviamos un enlace para poner una
            contraseña nueva. El enlace caduca en una hora.
          </p>
          <p className="hint">Si no ves el correo, revisa tu carpeta de spam.</p>
          <div className="form-actions">
            <Button href="/login" variant="accent">
              Volver a iniciar sesión
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="auth-wrap">
      <Card>
        <h1>Recuperar contraseña</h1>
        <p className="sub">Te enviamos un enlace para poner una contraseña nueva.</p>
        {!configured ? (
          <p className="notice" role="status" style={{ marginTop: ".9rem" }}>
            La recuperación aún no está lista: la está creando el fundador.
          </p>
        ) : null}
        <form onSubmit={submit}>
          <label htmlFor="email">Correo</label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="tu@correo.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <div className="form-actions">
            <Button type="submit" variant="accent" disabled={busy}>
              {busy ? "Enviando…" : "Enviar enlace"}
            </Button>
          </div>
        </form>
        {notice ? <p className="notice" role="status">{notice}</p> : null}
        <p className="hint" style={{ marginTop: "1rem" }}>
          ¿Ya recordaste tu contraseña? <Link href="/login">Inicia sesión</Link>.
        </p>
      </Card>
    </div>
  );
}
