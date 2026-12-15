import type { NextConfig } from "next";

/* Cabeceras de seguridad (Fase 6) — ver next/dist/docs
   app/api-reference/config/next-config-js/headers.md: `headers()`
   devuelve [{ source, headers }] y se aplica antes que el sistema
   de archivos, incluidos los archivos de /public.

   La Content-Security-Policy NO vive aquí: es por petición con nonce
   (ver src/proxy.ts). Una CSP estática con script-src 'self' rompería
   la app porque Next.js inyecta scripts en línea propios. Aquí van
   solo las cabeceras que no dependen de la petición. */

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          /* Sin COOP, una página maliciosa podría abrir HackRadar
             en una ventana y mantener una referencia a ella
             (cross-origin opener). `same-origin` lo impide sin
             romper nada: la app no abre popups de otros orígenes.
             No se añade COEP (`require-corp`): rompería las
             imágenes de Supabase Storage, que no envían cabeceras
             CORP. */
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
