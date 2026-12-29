/* AppShell: sidebar en PC, barra inferior en móvil, cabecera móvil.
   El tema (claro/oscuro) se guarda en localStorage ("hackradar-theme")
   y se aplica con data-theme en <html>; el script del layout lo lee
   antes de pintar para no parpadear. La insignia DEMO solo aparece
   con ?demo=1 (ver src/lib/demo-mode.tsx).
   Barra inferior móvil: Inicio · Aprender · + (crear) ·
   Mensajes · Perfil. El "+" abre la hoja de crear; "Más" ya no es
   una página: es un botón de la cabecera móvil que abre la hoja con
   el resto de secciones, agrupadas igual que el sidebar de PC.
   Sin sesión todavía: el pie del sidebar enlaza a Iniciar sesión y
   Registro; cuando exista auth de Supabase, ahí va el usuario actual.
   Respaldo de enlaces de correo: si la URL trae `?code=` o `?error=`
   en cualquier página, AppShell reenvía a /auth/callback (o al login
   con el aviso) para que ningún enlace de Supabase muera en el Inicio. */

"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { Avatar, Button, Card, DemoBadge } from "@/components/ui";
import { AdminInvitationPanel } from "@/components/AdminInvitationPanel";
import { BackendNotice } from "@/components/BackendNotice";
import { BottomSheet } from "@/components/BottomSheet";
import BrandLogo from "@/components/BrandLogo";
import { ConnectionDot } from "@/components/ConnectionDot";
import { useDemoMode } from "@/lib/demo-mode";
import { banUntilLabel, isBanActive } from "@/lib/moderation";
import { useServerProfile, useSessionUser } from "@/components/useSessionUser";
import { createClient } from "@/lib/supabase/client";
import { logAuditEvent } from "@/lib/audit";
import { isSupabaseConfigured, loginHref } from "@/components/localProfile";
import {
  BOTTOM_NAV_IDS,
  CREATE_ACTIONS,
  MORE_PAGE_IDS,
  NAV_GROUPS,
  sectionById,
} from "@/lib/nav";

function ThemeToggle() {
  /* Sin estado: el tema actual se lee del DOM solo al pulsar. El
     botón siempre dice "Cambiar tema" para no depender del render
     inicial (el tema lo fija el script anti-parpadeo del layout).
     En móvil solo se ve el icono (el texto se oculta por CSS) para
     que quepan el punto de conexión y el botón Más. */
  function toggle() {
    const current =
      document.documentElement.getAttribute("data-theme") ?? "light";
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("hackradar-theme", next);
    } catch {
      /* Sin almacenamiento local: el tema solo dura esta visita. */
    }
  }

  return (
    <button
      type="button"
      className="btn ghost small"
      onClick={toggle}
      aria-label="Cambiar entre modo claro y oscuro"
    >
      <Icon name="moon" size={16} />
      <span className="theme-toggle-text">Cambiar tema</span>
    </button>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isDemo = useDemoMode();
  const [sheet, setSheet] = useState<"create" | "more" | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const configured = isSupabaseConfigured();
  const { user } = useSessionUser();
  const { profile: serverProfile } = useServerProfile(user?.id ?? null);
  /* Moderación no aparece en la navegación de nadie (ni del equipo):
     el panel está oculto a propósito; se entra desde Ajustes. */
  const accountBanned =
    !isDemo && !!user && isBanActive(serverProfile?.banned_until);

  /* Cerrar sesión (misma lógica que Ajustes): se cierra la sesión y
     se vuelve a la bienvenida. Está en la tarjeta del usuario del
     sidebar (PC) y en la hoja "Más" (móvil), para no tener que entrar
     a Ajustes para salir. */
  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    await logAuditEvent("logout");
    try {
      await createClient().auth.signOut();
    } catch {
      /* Sin sesión que cerrar. */
    }
    router.push("/");
  }

  /* Respaldo de enlaces de correo (recuperación / confirmación).
     Si Supabase ignora el redirectTo (porque no está en su lista
     de Redirect URLs) usa la Site URL y el enlace aterriza en la
     raíz con `?code=...` sin sesión y sin pantalla de restablecer.
     En ese caso ningún enlace debe morir en el Inicio: en cuanto
     AppShell monta, si la URL trae `code` se reenvía al callback
     para canjearlo (con next=/restablecer) y si trae `error`
     (enlace caducado o ya usado) se va al login con el aviso.
     Sin bucle: tras el callback la URL ya no trae `code` y en
     /auth/callback no se redirige. */
  useEffect(() => {
    if (pathname === "/auth/callback") return;
    const code = searchParams.get("code");
    if (code) {
      router.replace(
        `/auth/callback?code=${encodeURIComponent(code)}&next=/restablecer`,
      );
      return;
    }
    if (searchParams.get("error")) {
      router.replace("/login?aviso=enlace");
    }
  }, [pathname, searchParams, router]);

  /* Gating de escritura: sin sesión y con proyecto configurado,
     Crear pide entrar y vuelve a la ruta actual. En demo o sin
     proyecto, Crear abre la hoja como siempre (modo local). */
  function openCreate() {
    if (!isDemo && configured && !user) {
      router.push(loginHref(pathname || "/"));
      return;
    }
    setSheet("create");
  }

  const sideName =
    serverProfile?.display_name ||
    String(user?.user_metadata?.name ?? user?.email ?? "");
  const sideHandle = serverProfile?.handle ?? String(user?.user_metadata?.handle ?? "");

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  const bottomLeft = BOTTOM_NAV_IDS.slice(0, 2).map((id) =>
    sectionById(id),
  );
  const bottomRight = BOTTOM_NAV_IDS.slice(2).map((id) => sectionById(id));

  const bottomLink = (s: NonNullable<ReturnType<typeof sectionById>>) => (
    <Link
      key={s.id}
      href={s.href}
      className={isActive(s.href) ? "active" : ""}
      aria-current={isActive(s.href) ? "page" : undefined}
    >
      <Icon name={s.icon} size={21} />
      {s.id === "perfil" ? "Perfil" : s.name}
    </Link>
  );

  /* [Bienvenida raíz 2026-12-09] En "/" sin sesión y sin demo la
     página es SOLO la bienvenida (Welcome): sin sidebar, sin barra
     inferior móvil y sin cabecera móvil. Se oculta también mientras
     la sesión se resuelve (user null): HomeGate muestra entonces un
     cargando neutro, así que nunca se ve el chrome parpadear. En el
     resto de páginas, en demo y con sesión, todo sigue igual. */
  const hideChromeOnRoot = pathname === "/" && !isDemo && !user;

  return (
    <div className="app">
      {hideChromeOnRoot ? null : (
      <aside className="sidebar">
        <Link href="/" className="brand">
          <BrandLogo className="brand-logo" />
          Hack<span className="dim">Radar</span>
        </Link>
        <p className="brandsub">La comunidad hacker de México</p>
        {/* En PC la cabecera móvil no existe, así que la insignia DEMO
            vive aquí; en el flujo normal nunca se muestra. */}
        {isDemo ? (
          <div style={{ marginTop: ".5rem" }}>
            <DemoBadge />
          </div>
        ) : null}

        <nav className="navlist" aria-label="Secciones">
          {NAV_GROUPS.map((group, gi) => (
            <div key={group.label}>
              <p
                className="navlist-label"
                style={gi > 0 ? { marginTop: "1.1rem" } : undefined}
              >
                {group.label}
              </p>
              {group.ids.map((id) => {
                const s = sectionById(id);
                if (!s) return null;
                return (
                  <Link
                    key={s.id}
                    href={s.href}
                    className={`navitem${isActive(s.href) ? " active" : ""}`}
                    aria-current={isActive(s.href) ? "page" : undefined}
                  >
                    <Icon name={s.icon} size={20} />
                    <span>{s.name}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Botón grande "Publicar" (estilo X): abre el composer. Sin
            sesión pide entrar primero (misma lógica que el "+" móvil). */}
        <button
          type="button"
          className="btn accent side-post"
          onClick={openCreate}
        >
          <Icon name="plus" size={20} />
          Publicar
        </button>

        <div className="side-foot">
          {/* En PC la cabecera móvil no existe: el tema y el punto de
              conexión viven aquí, en el pie del sidebar. */}
          <div className="side-tools">
            <ThemeToggle />
            <ConnectionDot />
          </div>
          {user ? (
            <>
              <Link href="/perfil" className="side-user">
                <Avatar
                  name={sideName || "?"}
                  photo={serverProfile?.avatar_url ?? ""}
                  color={serverProfile?.avatar_color ?? ""}
                />
                <span>
                  <b style={{ display: "block", fontSize: ".9rem" }}>
                    {sideName || "Mi perfil"}
                  </b>
                  <span style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
                    {sideHandle ? `@${sideHandle}` : (user.email ?? "Ver mi perfil")}
                  </span>
                </span>
              </Link>
              <button
                type="button"
                className="btn ghost small"
                style={{ width: "100%", justifyContent: "flex-start" }}
                onClick={logout}
                disabled={loggingOut}
              >
                <Icon name="logout" size={16} />
                {loggingOut ? "Cerrando sesión…" : "Cerrar sesión"}
              </button>
            </>
          ) : (
            <Link href="/login" className="side-user">
              <span className="avatar" aria-hidden="true">
                ?
              </span>
              <span>
                <b style={{ display: "block", fontSize: ".9rem" }}>Iniciar sesión</b>
                <span style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
                  o crea tu cuenta gratis
                </span>
              </span>
            </Link>
          )}
        </div>
      </aside>
      )}

      <main className="main">
        {hideChromeOnRoot ? null : (
        <div className="mobilehead">
          <div className="topbar">
            <Link href="/" className="brand">
              <BrandLogo className="brand-logo" />
              Hack<span className="dim">Radar</span>
            </Link>
            {isDemo ? <DemoBadge /> : null}
            <span className="spacer" />
            <ConnectionDot />
            <button
              type="button"
              className="btn ghost small topbar-more"
              onClick={() => setSheet("more")}
              aria-label="Más secciones"
            >
              <Icon name="more" size={20} />
            </button>
            <ThemeToggle />
          </div>
        </div>
        )}
        {/* Sin proyecto Supabase configurado, toda la app muestra el
            aviso honesto que ya existe: nada se guarda en el servidor.
            En demo no se muestra: los datos de ejemplo son intencionales.
            En la bienvenida de la raíz tampoco: el propio formulario
            de login ya avisa que no hay conexión con el servidor. */}
        {!isDemo && !configured && !hideChromeOnRoot ? (
          <div style={{ marginBottom: "1rem" }}>
            <BackendNotice />
          </div>
        ) : null}
        {accountBanned ? (
          <Card>
            <div style={{ maxWidth: "42rem" }}>
              <p className="tag accent">Cuenta suspendida</p>
              <h1 style={{ fontSize: "1.45rem", margin: ".8rem 0 .5rem" }}>
                Tu cuenta está suspendida {banUntilLabel(serverProfile?.banned_until)}
              </h1>
              <p style={{ color: "var(--ink2)", lineHeight: 1.6 }}>
                Mientras dure la suspensión no puedes publicar, comentar ni enviar mensajes.
                La restricción también se aplica en la base de datos, aunque uses otro cliente.
              </p>
              {serverProfile?.ban_reason ? (
                <p style={{ color: "var(--ink2)", lineHeight: 1.6 }}>
                  <b style={{ color: "var(--text)" }}>Motivo:</b> {serverProfile.ban_reason}
                </p>
              ) : null}
              <p className="hint">
                Si crees que fue un error, contacta al equipo de HackRadar por los canales oficiales de la plataforma.
              </p>
              <div className="form-actions">
                <Button variant="ghost" onClick={() => void logout()} disabled={loggingOut}>
                  {loggingOut ? "Cerrando sesión…" : "Cerrar sesión"}
                </Button>
              </div>
            </div>
          </Card>
        ) : (
          children
        )}
        {/* Panel temporal de invitación a admin/moderador (019): solo
            con sesión real, nunca en demo ni con la cuenta suspendida.
            El componente consulta su invitación pendiente y, si no hay
            (o la migración no está aplicada), no muestra nada. */}
        {!isDemo && configured && user && !accountBanned ? (
          <AdminInvitationPanel userId={user.id} />
        ) : null}
      </main>

      {hideChromeOnRoot ? null : (
      <nav className="bottombar" aria-label="Secciones principales">
        {bottomLeft.map((s) => (s ? bottomLink(s) : null))}
        <button
          type="button"
          className="create-btn"
          onClick={openCreate}
          aria-label="Crear"
          aria-haspopup="dialog"
        >
          <span className="create-fab" aria-hidden="true">
            <Icon name="plus" size={22} />
          </span>
          Crear
        </button>
        {bottomRight.map((s) => (s ? bottomLink(s) : null))}
      </nav>
      )}

      {sheet === "create" ? (
        <BottomSheet title="Crear" onClose={() => setSheet(null)}>
          <div className="sheet-list">
            {CREATE_ACTIONS.map((a) => (
              <Link
                key={a.id}
                href={a.href}
                className="navitem"
                onClick={() => setSheet(null)}
              >
                <Icon name={a.icon} size={20} />
                <span>{a.name}</span>
              </Link>
            ))}
          </div>
        </BottomSheet>
      ) : null}

      {sheet === "more" ? (
        <BottomSheet title="Más secciones" onClose={() => setSheet(null)}>
          {NAV_GROUPS.map((group) => {
            const secs = group.ids
              .filter((id) => MORE_PAGE_IDS.includes(id))
              .map((id) => sectionById(id))
              .filter((s): s is NonNullable<typeof s> => Boolean(s));
            if (!secs.length) return null;
            return (
              <div key={group.label}>
                <p
                  className="navlist-label"
                  style={{ marginTop: "1.1rem" }}
                >
                  {group.label}
                </p>
                <div className="sheet-list">
                  {secs.map((s) => (
                    <Link
                      key={s.id}
                      href={s.href}
                      className={`navitem${isActive(s.href) ? " active" : ""}`}
                      aria-current={isActive(s.href) ? "page" : undefined}
                      onClick={() => setSheet(null)}
                    >
                      <Icon name={s.icon} size={20} />
                      <span>{s.name}</span>
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
          {/* En móvil el sidebar no se ve (pantallas <1024 px), así que
              "Cerrar sesión" vive aquí, en la hoja "Más", sin entrar a
              Ajustes. En PC está en la tarjeta del usuario del sidebar. */}
          {user ? (
            <div
              style={{
                borderTop: "1px solid var(--border)",
                marginTop: "1.1rem",
                paddingTop: "0.9rem",
              }}
            >
              <button
                type="button"
                className="navitem"
                onClick={() => {
                  setSheet(null);
                  void logout();
                }}
                disabled={loggingOut}
              >
                <Icon name="logout" size={20} />
                <span>{loggingOut ? "Cerrando sesión…" : "Cerrar sesión"}</span>
              </button>
            </div>
          ) : null}
        </BottomSheet>
      ) : null}
    </div>
  );
}
