/* Crear cuenta — registro en 2 pasos (Fase 3 del prompt de mejoras),
   conectado a Supabase Auth (signUp).
   Paso 1: correo + contraseña (con "mostrar contraseña") y casilla
   explícita de aceptar términos y aviso de privacidad.
   Paso 2: nombre, apodo y plan (tarjetas con precio); código de
   referido en un enlace plegable "¿Tienes un código?".
   Cada paso cabe sin scroll en un teléfono de 360×740: por eso el
   aviso de "todavía no conectado" aparece solo en el paso 1 (en el
   paso 2, si se intenta crear la cuenta sin conexión, el mismo aviso
   sale como mensaje de error) y los textos son cortos.
   El plan elegido se guarda en los datos de la cuenta; el plan
   inicial siempre es Free si no se elige otro. Si el proyecto
   Supabase aún no está configurado, el formulario lo dice claramente
   y NO finge que creó la cuenta. Si Supabase exige confirmar el
   correo, se avisa y no se finge la entrada. */

"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card } from "@/components/ui";
import AuthSplit from "@/components/AuthSplit";
import { Icon } from "@/components/Icon";
import { createClient } from "@/lib/supabase/client";
import { getAppUrl } from "@/lib/appUrl";
import { maskEmail } from "@/lib/maskEmail";
import { isSupabaseConfigured } from "@/components/localProfile";
import { USER_PLANS } from "@/components/PlanTable";
import {
  RESERVED_HANDLE_MESSAGE,
  isReservedHandle,
} from "@/lib/reservedHandles";

function friendlyError(message: string): string {
  /* Mensajes genéricos a propósito: no se revela si el correo ya
     está registrado (eso permite enumerar usuarios). */
  if (message.toLowerCase().includes("password")) {
    return "Usa una contraseña más segura, de al menos 8 caracteres.";
  }
  if (message.toLowerCase().includes("email")) {
    return "Revisa tu correo: no parece válido.";
  }
  return "No se pudo crear la cuenta. Revisa los datos e inténtalo de nuevo.";
}

export default function RegistroPage() {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [plan, setPlan] = useState("Free");
  const [refCode, setRefCode] = useState("");
  const [notice, setNotice] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const configured = isSupabaseConfigured();

  function nextStep(e: React.FormEvent) {
    e.preventDefault();
    if (!email.includes("@")) {
      setNotice("Escribe un correo válido.");
      return;
    }
    if (password.length < 8) {
      setNotice("Usa una contraseña de al menos 8 caracteres.");
      return;
    }
    if (password !== password2) {
      setNotice("Las contraseñas no coinciden.");
      return;
    }
    if (!accepted) {
      setNotice("Acepta los Términos de uso y el Aviso de Privacidad para crear tu cuenta.");
      return;
    }
    setNotice("");
    setStep(2);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) {
      setNotice("Escribe tu nombre.");
      return;
    }
    if (!/^[a-z0-9_]{3,20}$/i.test(handle.trim())) {
      setNotice("Tu apodo debe tener de 3 a 20 letras, números o guion bajo, sin espacios.");
      return;
    }
    /* Handles de la marca/equipo reservados (migración 016): la base
       los rechaza; aquí se avisa claro antes de crear la cuenta. */
    if (isReservedHandle(handle)) {
      setNotice(RESERVED_HANDLE_MESSAGE);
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
    const supabase = createClient();
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        /* El enlace de confirmación sale de getAppUrl(): en
           producción apunta a hackradarmx.vercel.app aunque
           NEXT_PUBLIC_APP_URL no esté definida; nunca localhost
           en producción. En local sigue siendo el origen local. */
        emailRedirectTo: `${getAppUrl()}/auth/callback?next=/perfil`,
        data: {
          name: name.trim(),
          handle: handle.trim(),
          plan,
          ref_code: refCode.trim() || null,
        },
      },
    });
    setBusy(false);
    if (error) {
      setNotice(friendlyError(error.message));
      return;
    }
    if (data.session) {
      router.push("/perfil");
      router.refresh();
      return;
    }
    /* Sin sesión inmediata: Supabase pidió confirmar el correo. */
    setDone(true);
  }

  if (done) {
    return (
      <AuthSplit>
        <div className="auth-wrap">
        <Card>
          <h1>¡Cuenta creada!</h1>
          <p className="sub">
            Te enviamos un correo a <b>{maskEmail(email)}</b> para confirmar tu cuenta. Sigue el enlace y
            luego inicia sesión.
          </p>
          <div className="form-actions">
            <Button href="/login" variant="accent">
              Ir a iniciar sesión
            </Button>
          </div>
          <p className="hint" style={{ marginTop: "1rem" }}>
            Si no ves el correo, revisa tu carpeta de spam.
          </p>
        </Card>
        </div>
      </AuthSplit>
    );
  }

  return (
    <AuthSplit>
      <div className="auth-wrap">
      <Card>
        <h1>Crear mi cuenta</h1>
        <p className="sub">
          {step === 1
            ? "Gratis, sin tarjeta. Paso 1 de 2."
            : "Tu nombre, tu apodo y tu plan. Paso 2 de 2."}
        </p>
        {step === 1 && !configured ? (
          <p className="notice" role="status" style={{ marginTop: ".9rem" }}>
            No hay conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.
          </p>
        ) : null}

        {step === 1 ? (
          <form onSubmit={nextStep}>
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
            <label htmlFor="password2">Repite tu contraseña</label>
            <input
              id="password2"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="Tu contraseña, otra vez"
              value={password2}
              onChange={(e) => setPassword2(e.target.value)}
              required
            />
            <label
              htmlFor="accept"
              style={{ display: "flex", gap: ".5rem", alignItems: "flex-start", marginTop: ".6rem" }}
            >
              <input
                id="accept"
                type="checkbox"
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
                /* Casilla de 24px (WCAG 2.2 AA): el width auto y el
                   minHeight 0 de antes anulaban la regla global y la
                   dejaban a 13px. */
                style={{ width: 24, height: 24, minHeight: 24, flex: "none", marginTop: ".15rem" }}
              />
              <span style={{ fontSize: ".88rem", fontWeight: 400 }}>
                Acepto los{" "}
                <Link href="/legal?doc=terminos" target="_blank" rel="noopener">
                  Términos de uso
                </Link>{" "}
                y el{" "}
                <Link href="/legal?doc=privacidad" target="_blank" rel="noopener">
                  Aviso de Privacidad
                </Link>{" "}
                de HackRadar.
              </span>
            </label>
            <div className="form-actions">
              <Button type="submit" variant="accent">
                Continuar
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={submit}>
            <label htmlFor="name">Nombre</label>
            <input
              id="name"
              type="text"
              autoComplete="name"
              placeholder="Jesús Juárez"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <label htmlFor="handle">Apodo</label>
            <input
              id="handle"
              type="text"
              autoComplete="username"
              placeholder="0xjuarez"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              required
            />
            <label>Tu plan inicial</label>
            <div
              role="radiogroup"
              aria-label="Plan inicial"
              style={{
                display: "grid",
                gap: ".5rem",
                gridTemplateColumns: "repeat(auto-fit, minmax(8.5rem, 1fr))",
              }}
            >
              {USER_PLANS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  role="radio"
                  aria-checked={plan === p.name}
                  onClick={() => setPlan(p.name)}
                  style={{
                    border: `2px solid ${plan === p.name ? "var(--text)" : "var(--border)"}`,
                    borderRadius: 10,
                    padding: ".45rem .5rem",
                    background: plan === p.name ? "var(--accent-soft)" : "var(--surface)",
                    color: "var(--text)",
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <b style={{ display: "block", fontSize: ".88rem" }}>{p.name}</b>
                  <span style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
                    {p.price} {p.per}
                  </span>
                </button>
              ))}
            </div>
            <p className="hint">El cobro real aún no está integrado.</p>
            <details style={{ marginTop: ".6rem" }}>
              <summary style={{ cursor: "pointer", fontSize: ".9rem", fontWeight: 600 }}>
                ¿Tienes un código de referido?
              </summary>
              <label htmlFor="refCode">Código de referido</label>
              <input
                id="refCode"
                type="text"
                placeholder="Ej. 0XJUAREZ"
                value={refCode}
                onChange={(e) => setRefCode(e.target.value)}
              />
              <p className="hint">
                Si un amigo te invitó, pega aquí su código: sus puntos se acreditan
                automáticamente cuando crees tu cuenta.
              </p>
            </details>
            <div className="form-actions">
              <Button type="button" variant="ghost" onClick={() => setStep(1)}>
                Volver
              </Button>
              <Button type="submit" variant="accent" disabled={busy}>
                {busy ? "Creando…" : "Crear mi cuenta"}
              </Button>
            </div>
          </form>
        )}

        {notice ? <p className="notice" role="status">{notice}</p> : null}
        {step === 1 ? (
          <details style={{ marginTop: ".6rem" }}>
            <summary style={{ cursor: "pointer", fontSize: ".9rem", fontWeight: 600 }}>
              ¿Cómo se guardan mis datos?
            </summary>
            <p className="hint" style={{ margin: ".4rem 0 0" }}>
              Tu cuenta vive en el servidor de HackRadar. Tu contraseña nunca se guarda en
              texto plano y nadie del equipo puede verla. Puedes descargar una copia de tus
              datos o borrar tu cuenta en Políticas y legal.
            </p>
          </details>
        ) : null}
        <p className="hint" style={{ marginTop: ".6rem" }}>
          ¿Ya tienes cuenta? <Link href="/login">Inicia sesión</Link>.
        </p>
      </Card>
      </div>
    </AuthSplit>
  );
}
