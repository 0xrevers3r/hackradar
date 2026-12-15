/* Tarjeta de un expediente: tipo, plataforma, dificultad y resumen.
   Los tipos raros (proyecto raro, zero-day, IA hackeada,
   investigación) llevan la marca "Rareza". Sin pasos de explotación. */

"use client";

import { fmtDate } from "@/components/format";
import type { DemoExpediente } from "@/lib/demo";

export const RARE_KINDS = [
  "Proyecto raro",
  "Zero-day",
  "IA hackeada",
  "Investigación",
];

export function ExpedienteCard({ exp }: { exp: DemoExpediente }) {
  const rare = RARE_KINDS.includes(exp.kind);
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
          <h3 style={{ fontSize: "1.05rem" }}>{exp.title}</h3>
          <div style={{ color: "var(--muted)", fontSize: ".82rem" }}>
            {exp.date ? fmtDate(exp.date) : "Sin fecha"}
            {exp.platform ? ` · ${exp.platform}` : ""}
          </div>
        </div>
      </div>
      <div className="rowtags">
        <span className={`tag${rare ? " accent" : ""}`}>{exp.kind}</span>
        <span className="tag">Dificultad {exp.difficulty}</span>
        {rare ? <span className="tag">Rareza</span> : null}
      </div>
      {exp.desc ? (
        <p
          style={{
            color: "var(--muted)",
            fontSize: ".93rem",
            margin: ".55rem 0 0",
            whiteSpace: "pre-wrap",
          }}
        >
          {exp.desc}
        </p>
      ) : null}
    </article>
  );
}
