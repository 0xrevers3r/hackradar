/* ============================================================================
   HackRadar — Proxy (Fase 6): CSP con nonce por petición.
   Next.js 16 renombró `middleware` a `proxy` (ver
   node_modules/next/dist/docs/app/api-reference/file-conventions/proxy.md)
   y su guía de CSP (app/guides/content-security-policy.md).

   Por qué nonce y no una CSP estática en next.config.ts: Next.js
   inyecta scripts en línea propios (datos RSC `self.__next_f`) y con
   `script-src 'self'` sin nonce el navegador los bloquea y la app no
   hidrata (página en blanco). Con nonce por petición, Next.js lee el
   nonce de la cabecera CSP de la petición y lo aplica solo a sus
   scripts/estilos y a los <Script> con la prop `nonce` (el layout
   lee `x-nonce` y se lo pasa al script de tema). Por eso el layout
   raíz usa `await connection()`: las páginas deben renderizarse de
   forma dinámica para que el nonce exista al renderizar.

   CSP (sin 'unsafe-inline' en scripts; en estilos es obligatorio
   porque React usa style={{...}} en línea — ver el comentario
   junto a style-src abajo):
   - script-src 'self' + nonce + 'strict-dynamic' (+ 'unsafe-eval'
     solo en desarrollo, que React necesita para depurar).
   - style-src 'self' + nonce + fonts.googleapis.com (Inter).
   - font-src: fonts.gstatic.com. img/media: self + data: + blob:
     (fotos locales y vistas previas). connect-src: Supabase.
   - frame-ancestors 'none', object-src 'none', base-uri 'self',
     form-action 'self', upgrade-insecure-requests.

   El resto de cabeceras (HSTS, nosniff, etc.) vive en next.config.ts.
   El matcher excluye _next/static, _next/image, api y favicon: la
   CSP solo importa en documentos HTML.
   ========================================================================== */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";

  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    /* style-src lleva 'unsafe-inline' a propósito: la app usa
       style={{...}} de React en casi todos los componentes y los
       nonces de CSP no cubren los atributos style (solo los
       elementos <style>). Los estilos no ejecutan código, así que
       el riesgo es bajo y es la práctica habitual. */
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`,
    "font-src 'self' https://fonts.gstatic.com",
    /* img/media incluyen el dominio de Supabase Storage: las fotos,
       avatares, banners y reels subidos se sirven desde
       https://<ref>.supabase.co y sin esto la CSP los bloqueaba
       (las <img> y <video> quedaban rotas en producción). */
    "img-src 'self' data: blob: https://*.supabase.co",
    "media-src 'self' data: blob: https://*.supabase.co",
    `connect-src 'self' https://*.supabase.co wss://*.supabase.co`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "upgrade-insecure-requests",
  ].join("; ");

  /* La CSP va también en la petición: Next.js la lee al renderizar
     y aplica el nonce a sus scripts y estilos en línea. */
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
