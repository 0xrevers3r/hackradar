/* Tarjeta de una página (estilo Facebook, como en la app vieja):
   iniciales sobre el color de portada, tipo, seguidores, publicaciones
   y descripción, con acciones para abrirla y seguirla.
   El modelo es el mismo en modo demo y en modo servidor: el
   componente padre (PaginasContent) convierte su fuente de datos a
   PageCardData. En servidor los seguidores son reales (page_follows)
   y las publicaciones son reales (posts con page_id): nunca se
   inventan. */

"use client";

import { Avatar, Button, Card } from "@/components/ui";
import { plural } from "@/components/format";

/** Datos mínimos que necesita la tarjeta, vengan de demo o de Supabase. */
export interface PageCardData {
  id: string;
  name: string;
  type: string;
  desc: string;
  following: boolean;
  followersCount: number;
  postCount: number;
  mine: boolean;
  /** Solo en demo: la tabla pages no tiene color de portada. */
  coverColor?: string;
}

export function PageCard({
  page,
  onOpen,
  onToggleFollow,
}: {
  page: PageCardData;
  onOpen: (id: string) => void;
  onToggleFollow: (id: string) => void;
}) {
  const coverColor = page.coverColor ?? "";
  return (
    <Card>
      {coverColor ? (
        <div
          aria-hidden="true"
          style={{
            height: 56,
            margin: "-1rem -1rem 0.8rem",
            borderRadius: "12px 12px 0 0",
            background: coverColor,
          }}
        />
      ) : null}
      <div style={{ display: "flex", gap: "0.7rem", alignItems: "flex-start" }}>
        <Avatar name={page.name} color={coverColor || undefined} size="lg" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3 style={{ fontSize: "1.08rem" }}>{page.name}</h3>
          <div className="rowtags">
            <span className="tag">{page.type}</span>
            <span className="tag">
              {plural(page.followersCount, "seguidor", "seguidores")}
            </span>
            <span className="tag">
              {plural(page.postCount, "publicación", "publicaciones")}
            </span>
          </div>
          {page.desc ? (
            <p style={{ color: "var(--muted)", fontSize: "0.93rem", margin: "0.5rem 0 0" }}>
              {page.desc}
            </p>
          ) : null}
        </div>
      </div>
      <div className="form-actions">
        <Button size="small" variant="accent" onClick={() => onOpen(page.id)}>
          Abrir página
        </Button>
        <Button size="small" variant="ghost" onClick={() => onToggleFollow(page.id)}>
          {page.following ? "Siguiendo" : "Seguir"}
        </Button>
      </div>
    </Card>
  );
}
