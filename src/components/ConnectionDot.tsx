/* Punto de conexión en la cabecera (Fase 1).
   Un punto con tooltip (atributo title + aria-label) que enlaza a
   Ajustes → Servidor.
   - Sin proyecto Supabase configurado: punto hueco (sin conexión
     con el servidor: nada se guarda).
   - Configurado y con respuesta: punto sólido.
   - Configurado y SIN respuesta: es el único caso en que se expande,
     a una píldora de aviso que enlaza a Ajustes.
   La comprobación es un solo GET a /auth/v1/health con 10 s de
   tiempo límite, silencioso (sin errores en consola). Se usa
   `mode: "no-cors"`: /health es un endpoint para balanceadores y
   no envía cabeceras CORS, así que un fetch normal lo rechaza el
   navegador aunque el servidor esté arriba; con no-cors la
   respuesta es opaca pero resolver ya prueba que responde. Un
   fallo real de red sigue rechazando y marca "down". */

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { isSupabaseConfigured } from "@/components/localProfile";

type Status = "local" | "ok" | "down";

export function ConnectionDot() {
  const configured = isSupabaseConfigured();
  const [status, setStatus] = useState<Status>("local");

  useEffect(() => {
    if (!configured) {
      /* Estado inicial ya es "local": no hay nada que sincronizar. */
      return;
    }
    const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(
      /\/$/,
      "",
    );
    if (!url) {
      /* Imposible si configured es true; el estado ya es "local". */
      return;
    }
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    fetch(`${url}/auth/v1/health`, {
      mode: "no-cors",
      signal: ctrl.signal,
      cache: "no-store",
    })
      .then(() => {
        if (!cancelled) setStatus("ok");
      })
      .catch(() => {
        if (!cancelled) setStatus("down");
      })
      .finally(() => clearTimeout(timer));
    return () => {
      cancelled = true;
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [configured]);

  if (status === "down") {
    return (
      <Link
        href="/ajustes"
        className="conn-pill"
        title="El servidor configurado no responde. Toca para ver el estado en Ajustes."
      >
        <span className="conn-dot down" aria-hidden="true" />
        Sin conexión con el servidor
      </Link>
    );
  }

  return (
    <Link
      href="/ajustes"
      className="conn-dot-link"
      title={
        status === "ok"
          ? "Conectado al servidor. Toca para ver el estado en Ajustes."
          : "Sin conexión con el servidor: nada se guarda. Toca para ver el estado en Ajustes."
      }
      aria-label={
        status === "ok"
          ? "Conectado al servidor"
          : "Sin conexión con el servidor"
      }
    >
      <span className={`conn-dot${status === "ok" ? " ok" : ""}`} aria-hidden="true" />
    </Link>
  );
}
