/* Visor de una historia de 24 h (texto/foto/color de fondo).
   Muestra cuánto publicó hace, la cuenta regresiva hasta que
   desaparece y permite borrarla o pasar a la anterior/siguiente.
   Si la historia ya venció, avisa que desapareció en vez de
   mostrarla. */

"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Icon } from "@/components/Icon";
import { ReportButton, type ReportTarget } from "@/components/ReportButton";
import { ProfileLink } from "@/components/ProfileLink";
import type { DemoStory } from "@/lib/demo";

export const STORY_TTL_MS = 24 * 3600 * 1000;

export function storyAge(ts: number): string {
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return "ahora";
  if (m < 60) return `hace ${m} min`;
  return `hace ${Math.floor(m / 60)} h`;
}

export function storyLeft(ts: number): string {
  const ms = STORY_TTL_MS - (Date.now() - ts);
  if (ms <= 0) return "ya desapareció";
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  if (h >= 1) return `desaparece en ${h} h${m ? ` ${m} min` : ""}`;
  return `desaparece en ${Math.max(1, m)} min`;
}

export function isStoryActive(ts: number): boolean {
  return Date.now() - ts < STORY_TTL_MS;
}

export function StoryViewer({
  story,
  authorName,
  authorHandle,
  canDelete = true,
  reportTarget,
  onClose,
  onDelete,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
}: {
  story: DemoStory;
  authorName: string;
  authorHandle?: string;
  /** ¿El usuario actual puede borrar esta historia? Solo su autor. */
  canDelete?: boolean;
  reportTarget?: ReportTarget;
  onClose: () => void;
  onDelete: (id: string) => void;
  onPrev: () => void;
  onNext: () => void;
  hasPrev: boolean;
  hasNext: boolean;
}) {
  /* La cuenta regresiva se actualiza sola cada 30 segundos. Las
     etiquetas se calculan en el efecto (no en el render) para no
     llamar a Date.now() durante el render. */
  const [labels, setLabels] = useState({ age: "", left: "", expired: false });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    const refresh = () =>
      setLabels({
        age: storyAge(story.ts),
        left: storyLeft(story.ts),
        expired: !isStoryActive(story.ts),
      });
    refresh();
    const t = window.setInterval(refresh, 30000);
    return () => window.clearInterval(t);
  }, [story.ts]);

  const expired = labels.expired;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Historia de ${authorName}`}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        background: "rgba(0,0,0,.85)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1rem",
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 420,
          background: "var(--surface)",
          color: "var(--text)",
          borderRadius: 12,
          padding: "1rem",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <p className="hint" style={{ margin: 0 }}>
          <ProfileLink handle={authorHandle}>
            {canDelete ? "Tu historia" : authorName}
            {authorHandle ? ` · @${authorHandle}` : ""}
          </ProfileLink>{" "}
          · {labels.age} · {labels.left}
        </p>
        {expired ? (
          <p style={{ marginTop: "0.8rem" }}>Esa historia ya desapareció.</p>
        ) : (
          <div>
            {story.img ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={story.img}
                alt={`Foto de la historia de ${authorName}`}
                style={{
                  width: "100%",
                  borderRadius: 8,
                  marginTop: "0.6rem",
                  display: "block",
                }}
              />
            ) : null}
            {story.text ? (
              <div
                style={{
                  borderRadius: 8,
                  minHeight: "13rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  textAlign: "center",
                  padding: "1.3rem",
                  marginTop: "0.4rem",
                  background: story.img ? "var(--surface-2)" : story.bg || "#27272a",
                }}
              >
                <p
                  style={{
                    color: story.img ? "var(--text)" : "#fff",
                    fontSize: "1.05rem",
                    lineHeight: 1.55,
                    whiteSpace: "pre-wrap",
                    margin: 0,
                    fontWeight: 600,
                  }}
                >
                  {story.text}
                </p>
              </div>
            ) : null}
          </div>
        )}
        <div
          style={{
            display: "flex",
            gap: "0.5rem",
            flexWrap: "wrap",
            alignItems: "center",
            marginTop: "0.9rem",
          }}
        >
          <Button size="small" variant="ghost" onClick={onPrev} disabled={!hasPrev}>
            <Icon name="chevronLeft" size={16} /> Anterior
          </Button>
          <Button size="small" variant="ghost" onClick={onNext} disabled={!hasNext}>
            Siguiente
          </Button>
          <span style={{ flex: 1 }} />
          {!expired && reportTarget ? <ReportButton target={reportTarget} /> : null}
          {!expired && canDelete ? (
            <Button size="small" variant="ghost" onClick={() => setConfirmDelete(true)}>
              <Icon name="trash" size={16} /> Eliminar historia
            </Button>
          ) : null}
          <button ref={closeRef} type="button" className="btn accent small" onClick={onClose}>
            Cerrar
          </button>
        </div>
        {confirmDelete ? (
          <ConfirmDialog
            title="¿Eliminar esta historia?"
            text="La historia desaparece y no se puede deshacer."
            onConfirm={() => onDelete(story.id)}
            onClose={() => setConfirmDelete(false)}
          />
        ) : null}
      </div>
    </div>
  );
}
