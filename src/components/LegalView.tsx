/* Vista de /legal — agente frontend 3.
   Resumen en 5 tarjetas cortas (una por documento, con un solo dato
   clave cada una) y el texto completo en acordeones (Fase 3 del
   prompt de mejoras), con datos reales y fecha de versión
   2026-11-24. Controles: descargar mis datos en JSON, cambiar la
   elección de cookies, borrar cuenta y datos. */

"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card, SectionHeader } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Icon } from "@/components/Icon";
import {
  LEGAL_DOCS,
  LEGAL_UPDATED,
  LEGAL_VERSION,
  LegalAccordion,
} from "@/components/LegalAccordion";
import { useDemoMode } from "@/lib/demo-mode";
import { useServerProfile, useSessionUser } from "@/components/useSessionUser";
import { createClient } from "@/lib/supabase/client";
import {
  clearLocalProfile,
  loadCookieConsent,
  loadLocalProfile,
  profileToLocal,
  saveCookieConsent,
  type CookieChoice,
} from "@/components/localProfile";
import { getDemoData } from "@/lib/demo";

const SUMMARY_DOCS = ["privacidad", "cookies", "seguridad", "terminos", "divulgacion", "normas"];

export function LegalView({ initialDoc }: { initialDoc: string | null }) {
  const router = useRouter();
  const isDemo = useDemoMode();
  const { user } = useSessionUser();
  /* Perfil del servidor para la copia de datos: la exportación
     incluye la cuenta en línea, no solo lo de este navegador. */
  const { profile: serverProfile } = useServerProfile(
    isDemo ? null : (user?.id ?? null),
  );
  const [openId, setOpenId] = useState<string | null>(() =>
    initialDoc && LEGAL_DOCS.some((d) => d.id === initialDoc) ? initialDoc : null,
  );
  /* Elección de cookies guardada (inicialización perezosa). */
  const [cookie, setCookie] = useState<CookieChoice | null>(() => loadCookieConsent());
  const [notice, setNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const consentLabel = cookie
    ? cookie === "all"
      ? "Aceptar todo"
      : "Solo esenciales"
    : "Sin elegir todavía";

  function openDoc(id: string) {
    setOpenId(id);
    window.requestAnimationFrame(() => {
      const section = document.getElementById(`doc-${id}`);
      section?.scrollIntoView({ behavior: "smooth", block: "start" });
      section?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    });
  }

  function chooseCookie(v: CookieChoice) {
    saveCookieConsent(v);
    setCookie(v);
    setNotice(
      v === "all"
        ? "Cookies aceptadas. Gracias."
        : "Solo se usará lo esencial para que la app funcione.",
    );
  }

  function resetCookie() {
    saveCookieConsent(null);
    setCookie(null);
    setNotice("Tu elección de cookies se reinició: elige de nuevo cuando quieras.");
  }

  function downloadMyData() {
    try {
      const demo = isDemo ? getDemoData() : null;
      const payload = {
        exportado: "HackRadar · copia de tus datos",
        fecha: new Date().toISOString(),
        versionPoliticas: LEGAL_VERSION,
        cuenta: user
          ? {
              nombre: user.user_metadata?.name ?? "",
              correo: user.email ?? "",
              handle: user.user_metadata?.handle ?? "",
            }
          : demo
            ? {
                nombre: demo.profile.name,
                correo: "demo@hackradar.mx",
                handle: demo.profile.handle,
                numeroRegistro: demo.userNumber,
                plan: demo.profile.plan,
                xp: demo.xp,
                puntos: demo.points,
                rachaDias: demo.streak.count,
              }
            : null,
        /* Perfil de la cuenta en el servidor (si hay sesión) y, aparte,
           la copia de trabajo de este navegador (diseño del banner). */
        perfil: serverProfile ? profileToLocal(serverProfile) : null,
        perfilNavegador: loadLocalProfile(),
        eleccionCookies: cookie,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "hackradar-mis-datos.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      setNotice("Tu copia se descargó en JSON.");
    } catch {
      setNotice("No se pudo generar la copia.");
    }
  }

  async function deleteAccount() {
    clearLocalProfile();
    saveCookieConsent(null);
    try {
      await createClient().auth.signOut();
    } catch {
      /* Sin sesión que cerrar. */
    }
    router.push("/");
  }

  return (
    <>
      <SectionHeader
        title="Políticas y legal"
        desc="Privacidad, cookies, seguridad, términos y divulgación responsable de HackRadar web y app. Todo vigente, en un solo lugar."
      />

      <Card>
        <div style={{ display: "flex", gap: ".8rem", alignItems: "flex-start", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: "14rem" }}>
            <h3 style={{ fontSize: "1rem" }}>HackRadar · DevSecurityMX</h3>
            <p className="legal-meta" style={{ margin: ".35rem 0 0", fontSize: ".88rem", color: "var(--muted)" }}>
              Responsable: DevSecurityMX, Puebla, México · devsecuritymx@gmail.com · +52 221 306 0290
              <br />
              Versión vigente: <b style={{ color: "var(--text)" }}>{LEGAL_VERSION}</b> · Última
              actualización: <b style={{ color: "var(--text)" }}>{LEGAL_UPDATED}</b> · Aplica a la{" "}
              <b style={{ color: "var(--text)" }}>web y a la app Android</b> por igual.
              <br />
              Tu elección de cookies: <b style={{ color: "var(--text)" }}>{consentLabel}</b>
            </p>
          </div>
          <span className="tag accent">
            <Icon name="shield" size={14} /> Políticas actualizadas
          </span>
        </div>
        <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap", marginTop: ".8rem" }}>
          <Button size="small" variant={cookie === "all" ? "accent" : "ghost"} ariaPressed={cookie === "all"} onClick={() => chooseCookie("all")}>
            Aceptar todo
          </Button>
          <Button size="small" variant={cookie === "essential" ? "accent" : "ghost"} ariaPressed={cookie === "essential"} onClick={() => chooseCookie("essential")}>
            Solo esenciales
          </Button>
          <Button size="small" variant="ghost" onClick={resetCookie}>
            Reiniciar mi elección
          </Button>
        </div>
        {notice ? <p className="notice" role="status">{notice}</p> : null}
      </Card>

      <div
        style={{
          display: "grid",
          gap: ".7rem",
          gridTemplateColumns: "repeat(auto-fit, minmax(15rem, 1fr))",
          marginTop: "1rem",
        }}
      >
        {LEGAL_DOCS.filter((d) => SUMMARY_DOCS.includes(d.id)).map((doc) => (
          <div
            key={doc.id}
            style={{
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: ".85rem",
              background: "var(--surface)",
              display: "flex",
              flexDirection: "column",
              gap: ".4rem",
            }}
          >
            <h3 style={{ fontSize: ".95rem", margin: 0 }}>{doc.name}</h3>
            <p style={{ margin: 0, fontSize: ".88rem", color: "var(--ink2)", flex: 1 }}>
              {doc.summary}
            </p>
            <p style={{ margin: 0, fontSize: ".82rem", color: "var(--muted)" }}>
              <b>Dato clave:</b> {doc.keyFact}
            </p>
            <div>
              <Button size="small" variant="ghost" onClick={() => openDoc(doc.id)}>
                Leer completo
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div style={{ marginTop: "1rem" }}>
        <LegalAccordion docs={LEGAL_DOCS} openId={openId} onOpen={setOpenId} />
      </div>

      <Card>
        <h3 style={{ fontSize: "1rem" }}>Tus datos, bajo tu control</h3>
        <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 0", lineHeight: 1.6 }}>
          Descarga una copia en JSON de los datos de tu cuenta cuando quieras. Para borrar tu
          cuenta del servidor (perfil, publicaciones, comentarios, mensajes y demás datos), usa{" "}
          <b style={{ color: "var(--text)" }}>«Eliminar mi cuenta» en Ajustes → Mi cuenta</b>:
          es definitivo e irreversible. Para cualquier otra solicitud de derechos ARCO, escribe a{" "}
          <b style={{ color: "var(--text)" }}>devsecuritymx@gmail.com</b>.
        </p>
        <div className="form-actions">
          <Button size="small" onClick={downloadMyData}>
            <Icon name="download" size={16} /> Descargar copia de mis datos (JSON)
          </Button>
          <Button size="small" variant="ghost" href="/ajustes">
            Ir a Ajustes y mi cuenta
          </Button>
          {confirmDelete ? (
            <ConfirmDialog
              title="¿Borrar tu cuenta y tus datos?"
              text="Borrar aquí elimina solo lo de este navegador. Para borrar tu cuenta del servidor, usa «Eliminar mi cuenta» en Ajustes → Mi cuenta. Descarga tu copia antes si quieres conservarla."
              confirmLabel="Sí, borrar todo"
              onConfirm={deleteAccount}
              onClose={() => setConfirmDelete(false)}
            />
          ) : (
            <Button size="small" variant="ghost" onClick={() => setConfirmDelete(true)}>
              <Icon name="trash" size={16} /> Borrar mi cuenta y datos de este navegador
            </Button>
          )}
        </div>
        <p className="hint">
          Borrar aquí elimina solo lo de este navegador; tu cuenta del servidor se elimina desde
          Ajustes → Mi cuenta. Descarga tu copia antes si quieres conservarla.
        </p>
        {notice ? <p className="notice" aria-hidden="true">{notice}</p> : null}
      </Card>

      <Card>
        <h3 style={{ fontSize: "1rem" }}>Contacto legal, privacidad y seguridad</h3>
        <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 0", lineHeight: 1.65 }}>
          Privacidad y derechos ARCO, seguridad y divulgación responsable:{" "}
          <a href="mailto:devsecuritymx@gmail.com">devsecuritymx@gmail.com</a> · WhatsApp/teléfono{" "}
          <a href="tel:+522213060290">+52 221 306 0290</a> ·{" "}
          <a href="https://www.devsecuritymx.com" target="_blank" rel="noopener">
            www.devsecuritymx.com
          </a>
          <br />
          <span style={{ color: "var(--ink3)" }}>
            Para reportes de seguridad usa el asunto «Seguridad HackRadar». No envíes contraseñas
            ni datos sensibles por correo.
          </span>
        </p>
        <p className="hint" style={{ marginTop: ".6rem" }}>
          ¿Quieres crear tu cuenta?{" "}
          <Link href="/registro">Regístrate gratis</Link> — al hacerlo aceptas los Términos de
          uso y el Aviso de Privacidad.
        </p>
      </Card>

    </>
  );
}
