/* Formulario de inicio de sesión (Supabase Auth, signInWithPassword).
   Es la tarjeta que antes vivía dentro de src/app/login/page.tsx:
   se extrajo tal cual para reutilizarla en la bienvenida de la raíz
   (src/components/Welcome.tsx), sin duplicar la lógica de Auth.
   `next` y `aviso` llegan por props (la raíz los lee de su URL):
   tras entrar se respeta `next` (solo rutas internas) y `aviso=enlace`
   muestra el mensaje del enlace de correo caducado o ya usado.
   Si el proyecto Supabase aún no está configurado (valores
   placeholder en .env.local), el formulario lo dice claramente y NO
   finge que entró. Sin texto técnico en la pantalla. */

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import { logAuditEvent } from "@/lib/audit";

/* Bloqueo temporal en el cliente (Fase 6): 5 intentos fallidos
   seguidos bloquean el formulario 5 minutos en este dispositivo.
   Es defensa en profundidad: Supabase Auth ya limita los intentos
   en el servidor. El contador vive en localStorage y no revela si
   el correo existe. Cuando el bloqueo ya expiró, el contador se
   reinicia a 0: sin esto, tras expirar, un solo fallo volvía a
   bloquear 5 minutos porque `intentos` seguía en 5. */
const LOCK_KEY = "hr-login-bloqueo";
const MAX_INTENTOS = 5;
const BLOQUEO_MS = 5 * 60 * 1000;

function leerBloqueo(): { intentos: number; hasta: number } {
  try {
    const raw = localStorage.getItem(LOCK_KEY);
    if (!raw) return { intentos: 0, hasta: 0 };
    const v = JSON.parse(raw) as { intentos: number; hasta: number };
    if (typeof v.intentos !== "number" || typeof v.hasta !== "number") {
      return { intentos: 0, hasta: 0 };
    }
    /* Bloqueo expirado (`hasta` en el pasado): contador a 0 y
       5 intentos frescos. Sin este reinicio, el siguiente fallo
       sumaba sobre intentos=5 y bloqueaba de inmediato otra vez. */
    if (v.hasta > 0 && v.hasta <= Date.now()) {
      try {
        localStorage.removeItem(LOCK_KEY);
      } catch {
        /* Sin almacenamiento: nada que limpiar. */
      }
      return { intentos: 0, hasta: 0 };
    }
    return v;
  } catch {
    return { intentos: 0, hasta: 0 };
  }
}

function guardarBloqueo(v: { intentos: number; hasta: number }) {
  try {
    localStorage.setItem(LOCK_KEY, JSON.stringify(v));
  } catch {
    /* Sin almacenamiento: el bloqueo solo dura esta visita. */
  }
}

function limpiarBloqueo() {
  try {
    localStorage.removeItem(LOCK_KEY);
  } catch {
    /* Nada que limpiar. */
  }
}

function friendlyError(message: string): string {
  /* Mensaje genérico a propósito: es el mismo exista o no la
     cuenta con ese correo (revelarlo permite enumerar usuarios).
     La guía sí es concreta: confirmar el correo o recuperar la
     contraseña son los dos caminos cuando el acceso no entra. */
  if (message.toLowerCase().includes("email not confirmed")) {
    return "Tu cuenta aún no está confirmada. Revisa tu correo y sigue el enlace; si no llegó, usa el botón de abajo para reenviarlo.";
  }
  if (message.includes("Invalid login credentials")) {
    return "Correo o contraseña incorrectos. Si aún no confirmaste tu cuenta, revisa tu correo; si olvidaste tu contraseña, recupérala desde «Recuperar contraseña».";
  }
  if (message.toLowerCase().includes("too many requests")) {
    return "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";
  }
  return "No se pudo iniciar sesión. Inténtalo de nuevo en un momento.";
}

export default function LoginForm({
  next,
  aviso,
}: {
  /* Ruta interna a la que volver tras entrar (de ?next=). */
  next?: string | null;
  /* Aviso de una sola vez (de ?aviso=), p. ej. "enlace". */
  aviso?: string | null;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [sinConfirmar, setSinConfirmar] = useState(false);
  const [reenviado, setReenviado] = useState(false);
  const [reenviando, setReenviando] = useState(false);

  const configured = isSupabaseConfigured();

  /* El callback de Supabase (/auth/callback) redirige a la raíz con
     ?aviso=enlace cuando el enlace del correo caducó o ya se usó
     (antes era /login?aviso=enlace; /login ahora redirige a /).
     Sin este aviso el usuario caería en la bienvenida sin ninguna
     explicación. */
  useEffect(() => {
    if (aviso === "enlace") {
      /* Aviso de una sola vez al montar. El setState aquí es
         intencional: no hay render en cascada posterior, solo este
         mensaje inicial. */
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNotice(
        "Ese enlace ya no vale o ya se usó. Pide uno nuevo desde «Recuperar contraseña» y, si aún no confirmaste tu cuenta, reenvía la confirmación desde aquí.",
      );
    }
  }, [aviso]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const bloqueo = leerBloqueo();
    if (bloqueo.hasta > Date.now()) {
      const min = Math.ceil((bloqueo.hasta - Date.now()) / 60000);
      setNotice(
        `Demasiados intentos fallidos. Espera ${min} ${min === 1 ? "minuto" : "minutos"} e inténtalo de nuevo.`,
      );
      return;
    }
    if (!email.includes("@") || password.length < 6) {
      setNotice("Revisa tu correo y tu contraseña e inténtalo de nuevo.");
      return;
    }
    if (!configured) {
      setNotice(
        "No hay conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.",
      );
      return;
    }
    setBusy(true);
    setNotice("");
    setSinConfirmar(false);
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) {
      /* Correo sin confirmar: no es un intento fallido de
         contraseña, así que no suma al bloqueo temporal; solo
         muestra el mensaje claro y el botón de reenvío. */
      if (error.message.toLowerCase().includes("email not confirmed")) {
        setSinConfirmar(true);
        setNotice(friendlyError(error.message));
        return;
      }
      const b = leerBloqueo();
      const intentos = b.intentos + 1;
      guardarBloqueo({
        intentos,
        hasta: intentos >= MAX_INTENTOS ? Date.now() + BLOQUEO_MS : 0,
      });
      setNotice(
        intentos >= MAX_INTENTOS
          ? "Demasiados intentos fallidos. Espera 5 minutos e inténtalo de nuevo."
          : friendlyError(error.message),
      );
      return;
    }
    limpiarBloqueo();
    await logAuditEvent("login");
    /* Vuelta a donde iba: ?next=/ctf etc. Solo rutas internas. */
    const dest =
      next && next.startsWith("/") && !next.startsWith("//") ? next : "/perfil";
    router.push(dest);
    router.refresh();
  }

  async function reenviarConfirmacion() {
    if (!email.includes("@")) {
      setNotice("Escribe tu correo arriba para reenviar la confirmación.");
      return;
    }
    if (!configured) {
      setNotice(
        "No hay conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.",
      );
      return;
    }
    /* El resultado se ignora a propósito: el mensaje es el mismo
       exista o no la cuenta, para no revelar si el correo está
       registrado. Supabase solo devuelve error por correo inválido
       o por límite de envíos, nunca por "cuenta inexistente". */
    setReenviando(true);
    const supabase = createClient();
    await supabase.auth.resend({ type: "signup", email });
    setReenviando(false);
    await logAuditEvent("email_resend");
    setReenviado(true);
    setNotice("Te enviamos otro correo de confirmación. Revisa tu bandeja de entrada.");
  }

  return (
    <div className="auth-wrap">
      <Card>
        <h1>Iniciar sesión</h1>
        <p className="sub">Entra a tu cuenta de HackRadar.</p>
        {!configured ? (
          <p className="notice" role="status" style={{ marginTop: ".9rem" }}>
            No hay conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.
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
          <label htmlFor="password">Contraseña</label>
          <div style={{ display: "flex", gap: ".5rem" }}>
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="Tu contraseña"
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
          <div className="form-actions">
            <Button type="submit" variant="accent" disabled={busy}>
              {busy ? "Entrando…" : "Entrar"}
            </Button>
          </div>
        </form>
        {notice ? <p className="notice" role="status">{notice}</p> : null}
        {sinConfirmar && !reenviado ? (
          <div className="form-actions" style={{ marginTop: ".6rem" }}>
            <Button
              type="button"
              variant="ghost"
              size="small"
              disabled={reenviando}
              onClick={reenviarConfirmacion}
            >
              {reenviando ? "Reenviando…" : "Reenviar correo de confirmación"}
            </Button>
          </div>
        ) : null}
        <p className="hint" style={{ marginTop: "1rem" }}>
          ¿Olvidaste tu contraseña? <Link href="/recuperar">Recupérala aquí</Link>.
        </p>
        <details style={{ marginTop: "1rem" }}>
          <summary style={{ cursor: "pointer", fontSize: ".9rem", fontWeight: 600 }}>
            ¿Cómo se guardan mis datos?
          </summary>
          <p className="hint" style={{ margin: ".4rem 0 0" }}>
            Tu cuenta vive en el servidor de HackRadar. Tu contraseña nunca se guarda en texto
            plano y nadie del equipo puede verla. Puedes descargar una copia de tus datos o
            borrar tu cuenta en Políticas y legal.
          </p>
        </details>
        <p className="hint" style={{ marginTop: "1rem" }}>
          ¿Aún no tienes cuenta?{" "}
          <Link href="/registro">Crea una gratis</Link>. Al entrar aceptas los{" "}
          <Link href="/legal?doc=terminos">Términos de uso</Link> y el{" "}
          <Link href="/legal?doc=privacidad">Aviso de Privacidad</Link>.
        </p>
      </Card>
    </div>
  );
}
