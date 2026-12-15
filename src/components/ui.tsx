/* Componentes base compartidos. Reglas de uso (ver README.md):
   - <Card> para cualquier bloque con borde; <Card flat> para el tono
     secundario (var(--surface-2)).
   - <Button> con variant="accent" solo para la acción principal de una
     vista; "ghost" para acciones secundarias; size="small" en listas.
   - <EmptyState> para TODOS los estados vacíos: nunca inventar datos
     de relleno en el flujo normal.
   - <SectionHeader> abre cada página de sección.
   - <DemoBadge> solo se muestra cuando ?demo=1 está activo.
   - <Avatar> muestra foto si la hay; si no, iniciales sobre el color
     del perfil. */

import Link from "next/link";
import type { ReactNode } from "react";
import { initialsOf } from "@/lib/demo";
import { isSafeImageUrl } from "@/lib/safeUrl";

/* ------------------------------ Card ------------------------------ */

export function Card({
  children,
  flat = false,
  className = "",
}: {
  children: ReactNode;
  flat?: boolean;
  className?: string;
}) {
  return (
    <div className={`card${flat ? " flat" : ""}${className ? ` ${className}` : ""}`}>
      {children}
    </div>
  );
}

/* ----------------------------- Button ----------------------------- */

type ButtonProps = {
  children: ReactNode;
  variant?: "default" | "accent" | "ghost" | "danger";
  size?: "default" | "small";
  href?: string;
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: () => void;
  /** Nombre accesible (Fase 5): se reenvía al <button>/<a> real. Sin
      esto, el aria-label que se pasa a <Button> se perdía en silencio
      (lo detectó Lighthouse en Registro: botón sin nombre). */
  ariaLabel?: string;
  /** Estado de un botón interruptor (filtros, pestañas visuales). */
  ariaPressed?: boolean;
  /** Estado de un botón que abre/cierra una zona. */
  ariaExpanded?: boolean;
};

export function Button({
  children,
  variant = "default",
  size = "default",
  href,
  type = "button",
  disabled,
  onClick,
  ariaLabel,
  ariaPressed,
  ariaExpanded,
}: ButtonProps) {
  const cls = `btn${variant === "accent" ? " accent" : variant === "ghost" ? " ghost" : variant === "danger" ? " danger" : ""}${
    size === "small" ? " small" : ""
  }`;
  if (href) {
    return (
      <Link href={href} className={cls} aria-label={ariaLabel}>
        {children}
      </Link>
    );
  }
  return (
    <button
      type={type}
      className={cls}
      disabled={disabled}
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      aria-expanded={ariaExpanded}
    >
      {children}
    </button>
  );
}

/* --------------------------- EmptyState --------------------------- */

export function EmptyState({
  icon = "📭",
  title,
  text,
  action,
  secondaryAction,
}: {
  /** Emoji grande (la app vieja usa emoji aquí; no es icono de UI). */
  icon?: string;
  title: string;
  text: string;
  /** Acción opcional: { label, href } o { label, onClick }. */
  action?: { label: string; href?: string; onClick?: () => void };
  /** Segunda salida opcional, para no dejar el estado vacío en callejón. */
  secondaryAction?: { label: string; href?: string; onClick?: () => void };
}) {
  return (
    <div className="empty">
      <span className="big" aria-hidden="true">
        {icon}
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action || secondaryAction ? (
        <div className="empty-actions">
          {action ? (
            <Button href={action.href} onClick={action.onClick} variant="accent">
              {action.label}
            </Button>
          ) : null}
          {secondaryAction ? (
            <Button
              href={secondaryAction.href}
              onClick={secondaryAction.onClick}
              variant="ghost"
            >
              {secondaryAction.label}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* --------------------- Avisos y carga accesibles --------------------- */

/** Aviso que también se anuncia a lector de pantalla. */
export function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="notice" role="status">
      {children}
    </p>
  );
}

/** Texto de carga anunciado sin mover el foco. */
export function LoadingHint({ text = "Cargando…" }: { text?: string }) {
  return (
    <p className="hint" role="status">
      {text}
    </p>
  );
}

/* -------------------------- SectionHeader -------------------------- */

export function SectionHeader({
  title,
  desc,
  actions,
}: {
  title: string;
  desc: string;
  actions?: ReactNode;
}) {
  return (
    <div className="sec-head">
      <div>
        <h1>{title}</h1>
        <p>{desc}</p>
      </div>
      {actions ? <div className="actions">{actions}</div> : null}
    </div>
  );
}

/* ---------------------------- DemoBadge ---------------------------- */

/** Insignia DEMO visible. Renderizar solo cuando ?demo=1 está activo
 *  (el AppShell ya lo hace); nunca en el flujo normal. */
export function DemoBadge() {
  return (
    <span className="demo-badge" title="Modo de demostración: datos de ejemplo, no reales">
      DEMO
    </span>
  );
}

/* ----------------------------- Avatar ----------------------------- */

export function Avatar({
  name,
  photo = "",
  color = "",
  size = "default",
}: {
  name: string;
  photo?: string;
  color?: string;
  size?: "sm" | "default" | "lg";
}) {
  const cls = `avatar${size === "sm" ? " sm" : size === "lg" ? " lg" : ""}`;
  /* La foto viene de `profiles.avatar_url`, columna que el propio
     usuario puede actualizar por llamada directa. Solo se acepta una
     imagen del Storage de Supabase, `data:image/` o `blob:`; si no,
     se muestran las iniciales (la CSP ya bloquearía otros orígenes,
     pero aquí ni se pide). */
  const safePhoto = photo && isSafeImageUrl(photo) ? photo : "";
  const style =
    !safePhoto && color ? { background: color, color: "#fff" } : undefined;
  return (
    <span className={cls} style={style} aria-hidden="true">
      {safePhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={safePhoto} alt="" />
      ) : (
        initialsOf(name)
      )}
    </span>
  );
}
