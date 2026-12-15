/* Tarjeta de publicación del muro. Recibe los datos demo (o, más
   adelante, una publicación de Supabase con la misma forma) y el
   perfil del autor.
   Barra de acciones (Fase 2): solo Reaccionar · Comentar · Repost ·
   Guardar visibles; Citar, Editar, Eliminar y Compartir viven en el
   menú "⋯" único (<OverflowMenu>, Fase 4) y eliminar pide
   confirmación en el diálogo único (<ConfirmDialog>). Las reacciones
   se eligen en un popover al tocar/mantener Reaccionar, no con
   botones permanentes.
   En modo demo todo es en memoria en esta visita; sin demo (Paginas,
   Perfil) las acciones que necesitan cuenta avisan y no se guardan.
   Los hilos (parentId) se dibujan anidados bajo su padre. */

"use client";

import { useEffect, useRef, useState } from "react";
import { Avatar, Button } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { OverflowMenu } from "@/components/OverflowMenu";
import { ReportButton } from "@/components/ReportButton";
import { ProfileLink } from "@/components/ProfileLink";
import { Icon } from "@/components/Icon";
import type { DemoPost } from "@/lib/demo";
import { timeAgo } from "@/lib/demo";
import { plural } from "@/components/format";

/* Reacciones disponibles en el popover. */
const REACTION_OPTIONS = ["👍", "💻", "👾", "🚩", "❤️"];

/* ------------------------- Modo en línea ------------------------- */
/* Cuando el muro corre contra Supabase, HomeContent pasa la misma
   publicación como DemoPost (para reposts, citas e hilos) y además
   estos manejadores: PostCard entonces delega cada acción en
   Supabase y se mantiene sincronizado con lo que devuelve el
   servidor. Sin ellos, el comportamiento es exactamente el de antes
   (demo / local, en memoria). Los manejadores devuelven false cuando
   la escritura falló, para revertir el cambio optimista. */

export interface OnlineComment {
  id: string;
  text: string;
  ts: number;
  authorId: string;
  authorName: string;
  authorHandle: string;
}

export interface OnlinePostHandlers {
  onToggleReaction: (emoji: string) => Promise<boolean>;
  onAddComment: (text: string) => Promise<boolean>;
  onToggleSave: () => Promise<boolean>;
  onToggleRepost: () => Promise<boolean>;
  onEditPost: (text: string) => Promise<boolean>;
}

function reactionSummary(reactions: Record<string, number>): string {
  return Object.entries(reactions)
    .map(([emoji, n]) => `${emoji} ${n}`)
    .join("  ");
}

export function PostCard({
  post,
  authorName,
  authorHandle,
  authorColor,
  authorPhoto = "",
  authorId,
  posts,
  onDelete,
  onQuote,
  canManage = true,
  online,
  onlineComments,
  repostedByMe: repostedByMeProp,
  onlineAuthors,
  readOnly = false,
}: {
  post: DemoPost;
  authorName: string;
  authorHandle: string;
  authorColor: string;
  authorPhoto?: string;
  /** Id real del autor para reportar la publicación/cuenta. */
  authorId?: string;
  /** Todas las publicaciones (para resolver reposts, citas e hilos). */
  posts: DemoPost[];
  /** Borrar esta publicación (solo la usa Inicio en modo demo). */
  onDelete?: (id: string) => void;
  /** Citar: prellena el compositor con el texto citado. */
  onQuote?: (text: string) => void;
  /** ¿El usuario actual puede editar/borrar esta publicación? Si no,
   *  el menú "⋯" solo ofrece Citar y Compartir (Fase 4). */
  canManage?: boolean;
  /** Manejadores en línea (Supabase). Sin ellos, todo es local/demo. */
  online?: OnlinePostHandlers;
  /** Comentarios reales con su autor (solo en línea). Sin ellos, los
   *  comentarios de la publicación solo se cuentan, como antes. */
  onlineComments?: OnlineComment[];
  /** ¿El usuario actual ya reposteó esta publicación? (solo en línea). */
  repostedByMe?: boolean;
  /** Autor real de cada publicación del hilo (solo en línea): las
   *  respuestas anidadas se firman con su propio autor, no con el
   *  del post padre. */
  onlineAuthors?: Record<string, { id: string; name: string; handle: string }>;
  /** Solo lectura: para perfiles públicos en línea, donde reaccionar o
   *  comentar sin manejadores del servidor fingiría un guardado. */
  readOnly?: boolean;
}) {
  const isOnline = !!online;
  const replies = posts.filter((p) => p.parentId === post.id);
  const reposted = post.repostOf
    ? posts.find((p) => p.id === post.repostOf)
    : undefined;
  const quoted = post.quoteOf
    ? posts.find((p) => p.id === post.quoteOf)
    : undefined;

  /* Estado local (demo, en memoria): reacciones, repost, guardado,
     edición, comentarios añadidos y menús. */
  const [myReactions, setMyReactions] = useState<string[]>(post.myReactions);
  const [reactionCounts, setReactionCounts] = useState(post.reactions);
  const [reactionsOpen, setReactionsOpen] = useState(false);
  const [repostedByMe, setRepostedByMe] = useState(repostedByMeProp ?? false);
  const [saved, setSaved] = useState(post.saved);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(post.text);
  const [text, setText] = useState(post.text);
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [extraComments, setExtraComments] = useState(post.comments);
  const [notice, setNotice] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);

  /* En línea, el servidor manda: cuando el padre recibe la fila nueva,
     la prop cambia y el estado local se resincroniza con ella.
     Ajuste de estado durante el render (patrón documentado de React
     para "prop que cambia -> estado local"), sin efecto. En demo no
     se toca nada. */
  const [syncedPost, setSyncedPost] = useState(post);
  if (isOnline && post !== syncedPost) {
    setSyncedPost(post);
    setMyReactions(post.myReactions);
    setReactionCounts(post.reactions);
    setSaved(post.saved);
    setRepostedByMe(repostedByMeProp ?? false);
    setExtraComments(post.comments);
    setText(post.text);
    setEditText(post.text);
  }

  /* Cerrar el popover de reacciones al tocar fuera. */
  useEffect(() => {
    if (!reactionsOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setReactionsOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [reactionsOpen]);

  const totalReactions = Object.values(reactionCounts).reduce((a, b) => a + b, 0);
  /* En línea los comentarios reales llegan por prop (con autor); en
     demo solo se cuentan los de la publicación. */
  const commentCount = onlineComments ? onlineComments.length : extraComments.length;

  async function toggleReaction(emoji: string) {
    const has = myReactions.includes(emoji);
    setMyReactions((prev) =>
      has ? prev.filter((r) => r !== emoji) : [...prev, emoji],
    );
    setReactionCounts((prev) => ({
      ...prev,
      [emoji]: Math.max(0, (prev[emoji] ?? 0) + (has ? -1 : 1)),
    }));
    if (!online) return;
    const ok = await online.onToggleReaction(emoji);
    if (!ok) {
      setMyReactions(post.myReactions);
      setReactionCounts(post.reactions);
      setNotice("No se pudo guardar la reacción. Inténtalo de nuevo.");
    }
  }

  async function addComment() {
    const t = commentDraft.trim();
    if (!t) return;
    setExtraComments((prev) => [
      ...prev,
      { id: `c-${Date.now()}`, text: t, ts: Date.now() },
    ]);
    setCommentDraft("");
    if (!online) return;
    const ok = await online.onAddComment(t);
    if (!ok) {
      setExtraComments(post.comments);
      setNotice("No se pudo publicar el comentario. Inténtalo de nuevo.");
    }
  }

  async function toggleRepost() {
    const next = !repostedByMe;
    setRepostedByMe(next);
    if (!online) return;
    const ok = await online.onToggleRepost();
    if (!ok) {
      setRepostedByMe(!next);
      setNotice(
        next
          ? "No se pudo repostear. Inténtalo de nuevo."
          : "No se pudo quitar el repost. Inténtalo de nuevo.",
      );
    }
  }

  async function toggleSave() {
    const next = !saved;
    setSaved(next);
    if (!online) return;
    const ok = await online.onToggleSave();
    if (!ok) {
      setSaved(!next);
      setNotice(
        next
          ? "No se pudo guardar. Inténtalo de nuevo."
          : "No se pudo quitar de guardados. Inténtalo de nuevo.",
      );
    }
  }

  async function sharePost() {
    const shareText = `Publicación en HackRadar de @${authorHandle}: «${text}»`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "HackRadar", text: shareText });
        return;
      } catch {
        /* El usuario canceló el diálogo: no es un error. */
      }
    }
    try {
      await navigator.clipboard.writeText(shareText);
      setNotice("Texto de la publicación copiado para compartir.");
    } catch {
      setNotice(shareText);
    }
  }

  async function saveEdit() {
    const t = editText.trim();
    if (!t) {
      setNotice("La publicación no puede quedar vacía.");
      return;
    }
    if (!online) {
      setText(t);
      setEditing(false);
      setNotice("Publicación editada (solo en esta demostración).");
      return;
    }
    const ok = await online.onEditPost(t);
    if (!ok) {
      setNotice("No se pudo editar la publicación. Inténtalo de nuevo.");
      return;
    }
    setText(t);
    setEditing(false);
    setNotice("Publicación editada.");
  }

  return (
    <article className="post">
      <div className="head">
        <ProfileLink
          handle={authorHandle}
          ariaLabel={`Ver perfil de ${authorName}`}
          style={{ flex: "none", lineHeight: 0 }}
        >
          <Avatar name={authorName} photo={authorPhoto} color={authorColor} size="sm" />
        </ProfileLink>
        <div className="who">
          <b>
            <ProfileLink handle={authorHandle}>{authorName}</ProfileLink>
          </b>
          <span>
            <ProfileLink handle={authorHandle}>@{authorHandle}</ProfileLink> · {timeAgo(post.ts)}
            {post.pageId ? " · en la página" : ""}
            {post.type === "corta" ? " · corta" : ""}
          </span>
        </div>
        <span className="tag" style={{ marginLeft: "auto" }}>
          {post.category}
        </span>
      </div>

      {post.repostOf ? (
        <p className="body-text" style={{ color: "var(--muted)", fontSize: ".88rem" }}>
          Compartió una publicación
        </p>
      ) : null}
      {reposted?.text ? <p className="body-text">{reposted.text}</p> : null}
      {editing ? (
        <div style={{ marginTop: ".4rem" }}>
          <textarea
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
            maxLength={1200}
            aria-label="Editar publicación"
          />
          <div className="form-actions">
            <Button
              size="small"
              variant="accent"
              onClick={saveEdit}
            >
              Guardar cambios
            </Button>
            <Button
              size="small"
              variant="ghost"
              onClick={() => {
                setEditText(text);
                setEditing(false);
              }}
            >
              Cancelar
            </Button>
          </div>
        </div>
      ) : (
        text ? <p className="body-text">{text}</p> : null
      )}

      {quoted ? (
        <div className="quote">
          <b>
            <ProfileLink handle={authorHandle}>@{authorHandle}</ProfileLink>
          </b>{" "}
          · {quoted.text}
        </div>
      ) : null}

      {post.img ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="post-img" src={post.img} alt="" />
      ) : null}

      <div className="meta">
        {totalReactions > 0 ? (
          <span className="counts">{reactionSummary(reactionCounts)}</span>
        ) : null}
        <span className="counts">
          {plural(commentCount, "comentario", "comentarios")}
        </span>
      </div>

      {/* Barra de acciones: 4 visibles + menú "⋯". En solo lectura
          queda únicamente Reportar, sin fingir guardados locales. */}
      {readOnly ? (
        !canManage ? (
          <div className="post-actions">
            <ReportButton
              target={{
                targetType: "post",
                targetId: post.id,
                targetUserId: authorId,
                snapshot: text || reposted?.text || "Publicación sin texto",
                targetLabel: authorHandle ? `@${authorHandle}` : authorName,
              }}
            />
          </div>
        ) : null
      ) : (
      <div className="post-actions" ref={menuRef}>
        {reactionsOpen ? (
          <div className="reaction-pop" role="group" aria-label="Elige una reacción">
            {REACTION_OPTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className={myReactions.includes(emoji) ? "picked" : ""}
                aria-pressed={myReactions.includes(emoji)}
                aria-label={`Reaccionar con ${emoji}`}
                onClick={() => toggleReaction(emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>
        ) : null}

        <button
          type="button"
          className={`action-btn${myReactions.length ? " active" : ""}`}
          /* Fase 5: el nombre accesible debe contener el texto visible
             (el número de reacciones cuando lo hay). */
          aria-label={
            totalReactions
              ? `Reaccionar a esta publicación · ${totalReactions} reacciones`
              : "Reaccionar a esta publicación"
          }
          aria-expanded={reactionsOpen}
          onClick={() => {
            setReactionsOpen((v) => !v);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setReactionsOpen(true);
          }}
        >
          <Icon name="heart" size={18} />
          <span className="count">{totalReactions || "Reaccionar"}</span>
        </button>

        <button
          type="button"
          className="action-btn"
          aria-label={
            commentCount
              ? `Comentar esta publicación · ${commentCount} comentarios`
              : "Comentar esta publicación"
          }
          aria-expanded={commentOpen}
          onClick={() => setCommentOpen((v) => !v)}
        >
          <Icon name="chat" size={18} />
          <span className="count">{commentCount || "Comentar"}</span>
        </button>

        <button
          type="button"
          className={`action-btn${repostedByMe ? " active" : ""}`}
          aria-label={
            repostedByMe
              ? "Reposteado · Repostear esta publicación"
              : "Repost · Repostear esta publicación"
          }
          aria-pressed={repostedByMe}
          onClick={() => void toggleRepost()}
        >
          <Icon name="share" size={18} />
          <span className="count">{repostedByMe ? "Reposteado" : "Repost"}</span>
        </button>

        <button
          type="button"
          className={`action-btn${saved ? " active" : ""}`}
          aria-label={saved ? "Guardado · Guardar esta publicación" : "Guardar esta publicación"}
          aria-pressed={saved}
          onClick={() => void toggleSave()}
        >
          <Icon name="bookmark" size={18} />
          <span className="count">{saved ? "Guardado" : "Guardar"}</span>
        </button>

        {!canManage ? (
          <ReportButton
            target={{
              targetType: "post",
              targetId: post.id,
              targetUserId: authorId,
              snapshot: text || reposted?.text || "Publicación sin texto",
              targetLabel: authorHandle ? `@${authorHandle}` : authorName,
            }}
          />
        ) : null}

        <span className="spacer" />

        <OverflowMenu
          label="Más acciones de la publicación"
          dropUp
          items={[
            {
              label: "Citar",
              icon: "edit",
              onClick: () => {
                if (onQuote) onQuote(text);
                else setNotice("Para citar, abre la publicación en Inicio.");
              },
            },
            ...(canManage
              ? [
                  {
                    label: "Editar",
                    icon: "edit",
                    onClick: () => setEditing(true),
                  },
                ]
              : []),
            {
              label: "Compartir",
              icon: "share",
              onClick: () => void sharePost(),
            },
            ...(canManage
              ? [
                  {
                    label: "Eliminar",
                    icon: "trash",
                    danger: true,
                    onClick: () => setConfirmDelete(true),
                  },
                ]
              : []),
          ]}
        />
      </div>
      )}

      {confirmDelete ? (
        <ConfirmDialog
          title="¿Eliminar esta publicación?"
          text="La publicación se borra y no se puede deshacer."
          onConfirm={() => {
            if (onDelete) onDelete(post.id);
            else setNotice("Eliminar llega con el backend.");
          }}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}

      {notice ? (
        <p className="notice" role="status">
          {notice}
        </p>
      ) : null}

      {commentOpen ? (
        <div className="post-comment-box">
          <input
            type="text"
            placeholder="Escribe un comentario…"
            maxLength={300}
            value={commentDraft}
            onChange={(e) => setCommentDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addComment();
            }}
            aria-label="Escribe un comentario"
          />
          <Button size="small" onClick={addComment}>
            Comentar
          </Button>
        </div>
      ) : null}

      {replies.map((r) => {
        const replyAuthor = onlineAuthors?.[r.id];
        return (
          <div key={r.id} className="reply">
            <p className="body-text" style={{ fontSize: ".92rem" }}>
              {r.text}
            </p>
            <span className="counts" style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
              <ProfileLink handle={replyAuthor?.handle ?? authorHandle}>
                @{replyAuthor?.handle ?? authorHandle}
              </ProfileLink>{" "}
              · {timeAgo(r.ts)}
            </span>
            <ReportButton
              target={{
                targetType: "post",
                targetId: r.id,
                targetUserId: replyAuthor?.id,
                snapshot: r.text,
                targetLabel: replyAuthor?.handle ? `@${replyAuthor.handle}` : undefined,
              }}
            />
          </div>
        );
      })}
      {onlineComments?.map((c) => (
        <div key={c.id} className="reply">
          <p className="body-text" style={{ fontSize: ".92rem" }}>
            {c.text}
          </p>
          <span className="counts" style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
            <ProfileLink handle={c.authorHandle}>@{c.authorHandle}</ProfileLink> ·{" "}
            {timeAgo(c.ts)}
          </span>
          <ReportButton
            target={{
              targetType: "comment",
              targetId: c.id,
              targetUserId: c.authorId,
              snapshot: c.text,
              targetLabel: c.authorHandle ? `@${c.authorHandle}` : c.authorName,
            }}
          />
        </div>
      ))}
      {extraComments.length > post.comments.length
        ? extraComments.slice(post.comments.length).map((c) => (
            <div key={c.id} className="reply">
              <p className="body-text" style={{ fontSize: ".92rem" }}>
                {c.text}
              </p>
              <span className="counts" style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
                Tú · {timeAgo(c.ts)}
              </span>
            </div>
          ))
        : null}
    </article>
  );
}
