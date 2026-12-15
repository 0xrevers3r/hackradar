/* Botón y diálogo reutilizable para reportar contenido o cuentas.
   En línea guarda el reporte en `reports` con una copia del texto
   reportado (snapshot), para que moderación pueda investigarlo
   aunque el contenido se borre. En demo todo queda en memoria. */

"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { isSupabaseConfigured, loginHref } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import { useDemoMode } from "@/lib/demo-mode";
import { REPORT_REASONS, isUuid } from "@/lib/moderation";
import { createClient } from "@/lib/supabase/client";
import type { ReportReason, ReportTargetType } from "@/lib/types";

export interface ReportTarget {
  targetType: ReportTargetType;
  targetId: string;
  targetUserId?: string | null;
  snapshot: string;
  /** Texto breve para el encabezado, p. ej. "@usuario". */
  targetLabel?: string;
}

export function ReportButton({
  target,
  label = "Reportar",
  small = true,
  variant = "ghost",
}: {
  target: ReportTarget;
  label?: string;
  small?: boolean;
  variant?: "default" | "accent" | "ghost" | "danger";
}) {
  const router = useRouter();
  const pathname = usePathname();
  const isDemo = useDemoMode();
  const configured = isSupabaseConfigured();
  const { user } = useSessionUser();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason>("spam");
  const [details, setDetails] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [done, setDone] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    panelRef.current?.querySelector("select")?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, saving]);

  if (user && target.targetUserId && user.id === target.targetUserId) {
    return null;
  }

  function start() {
    if (!isDemo && configured && !user) {
      router.push(loginHref(pathname || "/"));
      return;
    }
    setNotice("");
    setDone(false);
    setOpen(true);
  }

  async function submit() {
    if (saving) return;
    setNotice("");
    setSaving(true);
    try {
      if (isDemo) {
        setDone(true);
        setNotice("Reporte registrado en esta demostración. Moderación lo revisaría en la cola.");
        return;
      }
      if (!configured || !user) {
        setNotice("Necesitas iniciar sesión para reportar.");
        return;
      }
      if (!isUuid(target.targetId) || !isUuid(target.targetUserId)) {
        setNotice("No se pudo identificar la cuenta reportada. Recarga la página e inténtalo de nuevo.");
        return;
      }
      const { error } = await createClient().from("reports").insert({
        reporter_id: user.id,
        target_type: target.targetType,
        target_id: target.targetId,
        target_user_id: target.targetUserId,
        reason,
        details: details.trim().slice(0, 1000),
        content_snapshot: target.snapshot.trim().slice(0, 4000),
      });
      if (error) {
        if (error.code === "23505") {
          setNotice("Ya tienes un reporte abierto sobre este contenido. Moderación ya lo tiene en la cola.");
        } else if (/límite de reportes/i.test(error.message)) {
          setNotice("Alcanzaste el límite de 10 reportes por hora. Inténtalo más tarde.");
        } else if (/banned|suspendid/i.test(error.message)) {
          setNotice("Tu cuenta está suspendida y no puede enviar reportes ahora.");
        } else if (/reports|schema cache|does not exist/i.test(error.message)) {
          setNotice("La moderación todavía no está activa en el servidor. Falta aplicar la migración 015.");
        } else {
          setNotice("No se pudo enviar el reporte. Revisa tu conexión e inténtalo de nuevo.");
        }
        return;
      }
      setDone(true);
      setNotice("Reporte enviado. El equipo de moderación lo revisará; la cuenta reportada no verá quién lo envió.");
    } catch {
      setNotice("No se pudo enviar el reporte. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        size={small ? "small" : "default"}
        variant={variant}
        onClick={start}
        ariaLabel={target.targetLabel ? `${label}: ${target.targetLabel}` : label}
      >
        <Icon name="flag" size={15} /> {label}
      </Button>
      {open ? (
        <div
          className="dialog-overlay"
          onClick={() => {
            if (!saving) setOpen(false);
          }}
        >
          <div
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Reportar contenido"
            ref={panelRef}
            onClick={(e) => e.stopPropagation()}
            style={{ width: "min(34rem, 100%)" }}
          >
            <h2>Reportar{target.targetLabel ? `: ${target.targetLabel}` : ""}</h2>
            <p>
              Cuéntanos qué pasa. Guardaremos una copia del contenido para
              investigarlo aunque se borre.
            </p>
            {target.snapshot.trim() ? (
              <div
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  padding: ".7rem .8rem",
                  background: "var(--surface-2)",
                  fontSize: ".92rem",
                  whiteSpace: "pre-wrap",
                  overflowWrap: "anywhere",
                  maxHeight: "8rem",
                  overflowY: "auto",
                }}
              >
                {target.snapshot.trim().slice(0, 1000)}
              </div>
            ) : null}
            <label htmlFor={`report-reason-${target.targetId}`} style={{ marginTop: ".9rem" }}>
              Motivo
            </label>
            <select
              id={`report-reason-${target.targetId}`}
              value={reason}
              onChange={(e) => setReason(e.target.value as ReportReason)}
              disabled={saving || done}
            >
              {REPORT_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            <label htmlFor={`report-details-${target.targetId}`} style={{ marginTop: ".8rem" }}>
              Detalles para moderación (opcional)
            </label>
            <textarea
              id={`report-details-${target.targetId}`}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              maxLength={1000}
              rows={4}
              placeholder="Qué ocurrió, cuándo y cualquier contexto útil…"
              disabled={saving || done}
            />
            {notice ? (
              <p className="notice" role="status" style={{ marginTop: ".8rem" }}>
                {notice}
              </p>
            ) : null}
            <div className="dialog-actions" style={{ flexWrap: "wrap" }}>
              <Button
                size="small"
                variant="ghost"
                onClick={() => setOpen(false)}
                disabled={saving}
              >
                {done ? "Cerrar" : "Cancelar"}
              </Button>
              {!done ? (
                <Button size="small" variant="danger" onClick={() => void submit()} disabled={saving}>
                  {saving ? "Enviando…" : "Enviar reporte"}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
