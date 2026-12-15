/* Menú "⋯" único de la app (Fase 4). TODA acción secundaria o
   destructiva vive aquí: nunca un "Eliminar" plano ni una "×"
   suelta. Las destructivas se marcan con danger y SIEMPRE abren un
   <ConfirmDialog> antes de ejecutarse. Se cierra con Escape o al
   tocar fuera. En tarjetas abre hacia abajo; en la barra de acciones
   de una publicación abre hacia arriba (dropUp). */

"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";

export interface OverflowMenuItem {
  label: string;
  /** Nombre de icono de Icon.tsx (p. ej. "trash", "edit", "share"). */
  icon?: string;
  /** Acción destructiva: texto en rojo y siempre con confirmación. */
  danger?: boolean;
  onClick: () => void;
}

export function OverflowMenu({
  label,
  items,
  dropUp = false,
}: {
  /** Etiqueta accesible, p. ej. "Más acciones de la publicación". */
  label: string;
  items: OverflowMenuItem[];
  /** Abrir hacia arriba (barra de acciones de publicación). */
  dropUp?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open ]);

  if (items.length === 0) return null;

  return (
    <div ref={ref} style={{ position: "relative", flex: "none" }}>
      <button
        type="button"
        className="action-btn"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="more" size={18} />
      </button>
      {open ? (
        <div className={`overflow-menu${dropUp ? " up" : ""}`} role="menu">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={item.danger ? "danger" : ""}
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
            >
              {item.icon ? <Icon name={item.icon} size={16} /> : null}
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
