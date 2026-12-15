/* Tarjeta de un hallazgo del tablero CVE: título, producto, severidad,
   estado de la divulgación y crédito. SIN PoC ni pasos de explotación:
   el tablero nunca los muestra ni los pide. Fase 4: cambiar el estado
   y borrar el hallazgo solo los ve quien lo reportó (o un admin en
   línea). En línea los estados y severidades son los de la BD
   (`cve_findings`); en demo se mantienen las etiquetas de antes. */

"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { OverflowMenu } from "@/components/OverflowMenu";
import type { CveSeverity, CveStatus } from "@/lib/types";
import { ProfileLink } from "@/components/ProfileLink";

/** Etiquetas demo (se mantienen tal cual en ?demo=1). */
export const SEVERITIES = ["Crítica", "Alta", "Media", "Baja"];
export const CVE_STATUS = [
  "Reportado al fabricante",
  "Confirmado",
  "Corregido",
  "Publicado",
];

/** Severidades de la BD con su etiqueta en español. */
export const SEVERITY_OPTIONS: { value: CveSeverity; label: string }[] = [
  { value: "critica", label: "Crítica" },
  { value: "alta", label: "Alta" },
  { value: "media", label: "Media" },
  { value: "baja", label: "Baja" },
];

/** Estados de la BD con su etiqueta en español. */
export const STATUS_OPTIONS: { value: CveStatus; label: string }[] = [
  { value: "en_revision", label: "En revisión" },
  { value: "confirmado", label: "Confirmado" },
  { value: "publicado", label: "Publicado" },
  { value: "descartado", label: "Descartado" },
];

export function severityLabel(value: CveSeverity): string {
  return SEVERITY_OPTIONS.find((s) => s.value === value)?.label ?? value;
}

export function statusLabel(value: CveStatus): string {
  return STATUS_OPTIONS.find((s) => s.value === value)?.label ?? value;
}

export interface CveView {
  id: string;
  title: string;
  description: string;
  severityValue: string;
  severityLabel: string;
  statusValue: string;
  statusLabel: string;
  /** Producto y versión afectados (vendor en la BD). */
  vendor: string;
  cwe: string;
  /** Crédito: handle del reportero (en línea) o texto libre (demo). */
  reporterLabel: string;
  /** "12 dic 2026". */
  dateLabel: string;
  /** Yo lo reporté. */
  mine: boolean;
  /** Puedo borrarlo (reportero o admin). */
  canModerate: boolean;
  /** Puedo cambiar el estado (solo admin en línea; en demo, el
      reportero). Si no viene, vale lo mismo que `canModerate`. */
  canChangeStatus?: boolean;
}

/* Severidad en zinc/azul/rojo: Crítica = rojo, Alta =
   texto (zinc oscuro), Media = azul, Baja = texto apagado. */
export function severityColor(sev: string): string {
  if (sev === "Crítica" || sev === "critica") return "var(--red)";
  if (sev === "Alta" || sev === "alta") return "var(--text)";
  if (sev === "Media" || sev === "media") return "var(--blue)";
  return "var(--muted)";
}

export function CveCard({
  cve,
  statusOptions,
  onStatusChange,
  onDelete,
}: {
  cve: CveView;
  /** Opciones del selector de estado ({ value, label }). */
  statusOptions: { value: string; label: string }[];
  onStatusChange: (id: string, status: string) => void;
  /** Borrar el hallazgo (solo su reportero o un admin lo ve). */
  onDelete?: (id: string) => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  /* Borrar: el reportero (o un admin en línea). Cambiar el estado:
     solo un admin en línea (el trigger de la BD lo impone:
     un reportero que se auto-publicara saltaría la revisión). */
  const canModerate = !!cve.canModerate;
  const canChangeStatus = cve.canChangeStatus ?? canModerate;

  return (
    <article className="card">
      <div
        style={{
          display: "flex",
          gap: ".6rem",
          flexWrap: "wrap",
          alignItems: "flex-start",
        }}
      >
        <div style={{ flex: 1, minWidth: "12rem" }}>
          <h3 style={{ fontSize: "1.05rem" }}>{cve.title}</h3>
          <div style={{ color: "var(--muted)", fontSize: ".82rem" }}>
            {cve.vendor || "Producto sin especificar"} · {cve.dateLabel}
          </div>
        </div>
        {canModerate ? (
          <OverflowMenu
            label={`Más acciones de ${cve.title}`}
            items={[
              {
                label: "Eliminar hallazgo",
                icon: "trash",
                danger: true,
                onClick: () => setConfirmDelete(true),
              },
            ]}
          />
        ) : null}
      </div>
      <div className="rowtags">
        <span className="tag" style={{ color: severityColor(cve.severityValue) }}>
          {cve.severityLabel}
        </span>
        <span className="tag accent">{cve.statusLabel}</span>
        {cve.cwe ? <span className="tag">{cve.cwe}</span> : null}
        {cve.reporterLabel ? (
          <span className="tag">Crédito: <ProfileLink handle={cve.reporterLabel}>{cve.reporterLabel}</ProfileLink></span>
        ) : null}
      </div>
      {cve.description ? (
        <p
          style={{
            color: "var(--muted)",
            fontSize: ".93rem",
            margin: ".55rem 0 0",
          }}
        >
          {cve.description}
        </p>
      ) : null}
      {canChangeStatus ? (
        <>
          <label htmlFor={`cve-status-${cve.id}`}>Actualizar estado</label>
          <select
            id={`cve-status-${cve.id}`}
            value={cve.statusValue}
            onChange={(e) => onStatusChange(cve.id, e.target.value)}
          >
            {statusOptions.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </>
      ) : null}
      {confirmDelete ? (
        <ConfirmDialog
          title={`¿Eliminar el hallazgo «${cve.title}»?`}
          text="El hallazgo se borra del tablero, y no se puede deshacer."
          onConfirm={() => {
            if (onDelete) onDelete(cve.id);
          }}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
    </article>
  );
}
