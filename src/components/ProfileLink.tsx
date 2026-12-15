/* Enlace único al perfil público de una cuenta.
   Centraliza la ruta /perfil/[handle] para que autores, miembros,
   asistentes y resultados de búsqueda enlacen igual en toda la app.
   En demo conserva ?demo=1; sin un handle válido no inventa enlace. */

"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { useDemoMode } from "@/lib/demo-mode";

/** Handle sin @ y en minúsculas, o "" si no tiene forma de handle. */
export function normalizeProfileHandle(handle: string | null | undefined): string {
  const clean = (handle ?? "").trim().replace(/^@+/, "").toLowerCase();
  return /^[a-z0-9_]{2,50}$/.test(clean) ? clean : "";
}

export function profileHref(
  handle: string | null | undefined,
  demo = false,
): string | null {
  const clean = normalizeProfileHandle(handle);
  if (!clean) return null;
  return `/perfil/${encodeURIComponent(clean)}${demo ? "?demo=1" : ""}`;
}

export function ProfileLink({
  handle,
  children,
  className,
  style,
  ariaLabel,
}: {
  handle: string | null | undefined;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  ariaLabel?: string;
}) {
  const isDemo = useDemoMode();
  const href = profileHref(handle, isDemo);
  if (!href) {
    return (
      <span className={className} style={style}>
        {children}
      </span>
    );
  }
  return (
    <Link href={href} className={className} style={style} aria-label={ariaLabel}>
      {children}
    </Link>
  );
}
