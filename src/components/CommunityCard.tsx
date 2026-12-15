/* Tarjeta de una comunidad: nombre, tema, insignia de miembro,
   publicaciones y mensajes del chat, con acciones para entrar y
   unirse o dejar de ser miembro. Fase 4: el borrado solo lo ve quien
   creó la comunidad, en el menú "⋯" único y con confirmación.
   El modelo es el mismo en modo demo y en modo servidor: el
   componente padre (ComunidadesContent) convierte su fuente de
   datos a CommunityCardData; los conteos en servidor son reales
   (community_posts / community_messages), nunca inventados. */

"use client";

import { useState } from "react";
import { Button, Card } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { OverflowMenu } from "@/components/OverflowMenu";
import { plural } from "@/components/format";

/** Datos mínimos que necesita la tarjeta, vengan de demo o de Supabase. */
export interface CommunityCardData {
  id: string;
  name: string;
  topic: string;
  desc: string;
  joined: boolean;
  mine: boolean;
  postsCount: number;
  messagesCount: number;
}

export function CommunityCard({
  community,
  onOpen,
  onToggleJoin,
  onDelete,
}: {
  community: CommunityCardData;
  onOpen: (id: string) => void;
  onToggleJoin: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mine = !!community.mine;

  return (
    <Card>
      <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", alignItems: "flex-start" }}>
        <div style={{ flex: 1, minWidth: "12rem" }}>
          <h3 style={{ fontSize: "1.08rem" }}>{community.name}</h3>
          <div className="rowtags">
            <span className="tag">{community.topic}</span>
            {community.joined ? <span className="tag accent">Miembro</span> : null}
            <span className="tag">
              {plural(community.postsCount, "publicación", "publicaciones")}
            </span>
            <span className="tag">
              {plural(community.messagesCount, "mensaje", "mensajes")}
            </span>
          </div>
        </div>
        {mine ? (
          <OverflowMenu
            label={`Más acciones de ${community.name}`}
            items={[
              {
                label: "Eliminar comunidad",
                icon: "trash",
                danger: true,
                onClick: () => setConfirmDelete(true),
              },
            ]}
          />
        ) : null}
      </div>
      {community.desc ? (
        <p style={{ color: "var(--muted)", fontSize: "0.93rem", margin: "0.5rem 0 0" }}>
          {community.desc}
        </p>
      ) : null}
      <div className="form-actions">
        <Button size="small" variant="accent" onClick={() => onOpen(community.id)}>
          Entrar a la comunidad
        </Button>
        <Button size="small" variant="ghost" onClick={() => onToggleJoin(community.id)}>
          {community.joined ? "Dejar de ser miembro" : "Unirme"}
        </Button>
      </div>
      {confirmDelete ? (
        <ConfirmDialog
          title={`¿Eliminar «${community.name}»?`}
          text="La comunidad se borra con su muro y su chat, y no se puede deshacer."
          onConfirm={() => onDelete(community.id)}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
    </Card>
  );
}
