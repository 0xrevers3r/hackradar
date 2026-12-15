/* Layout raíz de HackRadar.
   - lang="es", título y descripción en español.
   - SIN next/font/google: en esta VM el proxy bloquea
     fonts.googleapis.com y el build fallaría. La fuente es Inter con
     la pila system-ui de respaldo (ver globals.css) y un <link>
     normal a Google Fonts (sin onLoad: el layout es un Server
     Component y no admite manejadores de eventos).
   - Script externo anti-parpadeo (public/theme-init.js): lee el
     tema guardado en localStorage ("hackradar-theme") o el
     preferido del sistema antes de pintar; el AppShell tiene el
     interruptor claro/oscuro. Es externo (no inline) para que la
     CSP pueda usar script-src 'self' sin 'unsafe-inline' (Fase 6).
   - El AppShell va dentro de <Suspense> porque useSearchParams()
     (modo ?demo=1) lo exige en render estático. */

import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import Script from "next/script";
import { connection } from "next/server";
import { headers } from "next/headers";
import { AppShell } from "@/components/AppShell";
import "./globals.css";

export const metadata: Metadata = {
  title: "HackRadar — La comunidad hacker de México",
  description:
    "Hackatones, CTF, salas de práctica, equipos y CVE colaborativo. La comunidad hacker de México.",
  /* Favicon: el logo oficial (public/hackradar-logo.jpg). Tiene
     preferencia sobre el favicon.ico de app/. */
  icons: {
    icon: "/hackradar-logo.jpg",
    apple: "/hackradar-logo.jpg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/* Fase 6: el layout lee el nonce por petición (headers()/connection()),
   lo que bloquea la navegación instantánea. `instant = false` lo
   permite explícitamente (ver route-segment-config/instant.md): el
   layout puede bloquear; las páginas bajo él siguen validándose. */
export const instant = false;

const THEME_SCRIPT_SRC = "/theme-init.js";

export default async function RootLayout({ children }: LayoutProps<"/">) {
  /* Render dinámico (Fase 6): el nonce de la CSP solo existe por
     petición (lo genera src/proxy.ts), así que el layout no puede
     prerenderizarse en estático. El nonce se lee de `x-nonce` y se
     pasa al script de tema para que la CSP lo permita. */
  await connection();
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="es" data-theme="light" suppressHydrationWarning>
      <head>
        {/* Google Fonts: hoja normal (sin onLoad: el layout es un
            Server Component y no admite manejadores de eventos).
            Si el proxy lo bloquea, la pila system-ui de globals.css
            toma el relevo sin romper nada. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap"
        />
        {/* Tema anti-parpadeo: archivo externo en public/theme-init.js
            (no inline) para que la CSP no necesite 'unsafe-inline'.
            beforeInteractive: se ejecuta antes de pintar. El nonce
            lo pone el proxy por petición (Fase 6). */}
        <Script src={THEME_SCRIPT_SRC} strategy="beforeInteractive" nonce={nonce} />
      </head>
      <body>
        <Suspense>
          <AppShell>{children}</AppShell>
        </Suspense>
      </body>
    </html>
  );
}
