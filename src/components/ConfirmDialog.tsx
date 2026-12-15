/* Diálogo de confirmación único de la app (Fase 4). TODA acción
   destructiva pasa por aquí: nada se borra sin que el usuario
   confirme. Se cierra con Escape, tocando el fondo o Cancelar. El
   foco cae en Cancelar (la opción segura) al abrirse. */

"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui";

export function ConfirmDialog({
  title,
  text,
  confirmLabel = "Sí, eliminar",
  onConfirm,
  onClose,
}: {
  title: string;
  /** Explica qué se borra y que no se puede deshacer. */
  text: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    /* El foco cae en Cancelar (primer botón, la opción segura). */
    panelRef.current?.querySelector("button")?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  return (
    <div className="dialog-overlay" onClick={onClose}>
      <div
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{title}</h2>
        <p>{text}</p>
        <div className="dialog-actions">
          <Button size="small" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            size="small"
            variant="danger"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
