/* Páginas: lista + crear + muro propio de cada página.
   Misma conducta que la app vieja (renderPaginas / renderPageDetail):
   - Crear página: nombre, tipo, descripción y color de portada.
   - Seguir / dejar de seguir; la página publica a su nombre y sus
     publicaciones aparecen en el muro general (aquí, en su muro).
   - Sin seguidores inventados: empiezan en cero.
   En modo demo los cambios solo viven en memoria en esta visita.
   En modo servidor (Supabase configurado) las páginas, los
   seguidores y el muro leen y escriben en pages, page_follows y
   posts (con page_id) con el cliente del navegador; la lectura es
   pública y crear, seguir o publicar exigen sesión (redirigen a
   /login). El color de portada solo existe en demo: la tabla pages
   no tiene esa columna. Sin conexión con el servidor, crear una
   avisa que nada se guarda. */

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar, Button, Card, EmptyState } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { OverflowMenu } from "@/components/OverflowMenu";
import { Icon } from "@/components/Icon";
import { NoBackendNotice } from "@/components/NoBackendNotice";
import { PageCard } from "@/components/PageCard";
import { PostCard } from "@/components/PostCard";
import { ReportButton } from "@/components/ReportButton";
import { ProfileLink } from "@/components/ProfileLink";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import type { DemoData, DemoPost } from "@/lib/demo";
import { timeAgo } from "@/lib/demo";
import { plural } from "@/components/format";
import type { Page, PageFollow, Post } from "@/lib/types";

export const PAGE_TYPES = ["Empresa", "Organización", "Comunidad", "Educación", "Proyecto", "Otro"];

const COVER_COLORS = [
  { value: "", name: "Sin color" },
  { value: "#0C0F14", name: "Marino" },
  { value: "#3A4479", name: "Índigo" },
  { value: "#27272a", name: "Zinc oscuro" },
  { value: "#1d4ed8", name: "Azul" },
  { value: "#0e7490", name: "Turquesa" },
  { value: "#b91c1c", name: "Rojo oscuro" },
  { value: "#be185d", name: "Rosa oscuro" },
];

const POST_CATEGORIES = ["General", "Ciberseguridad", "IA", "Hacking", "CTF", "Redes", "Forense"];

/* Vista interna de una página: la misma forma en demo y en servidor. */
interface PageVM {
  id: string;
  name: string;
  type: string;
  desc: string;
  following: boolean;
  ts: number;
  mine: boolean;
  followersCount: number;
  postCount: number;
  /** Solo en demo: la tabla pages no tiene color de portada. */
  coverColor?: string;
}

/** Publicación del muro de una página en modo servidor. */
interface ServerPagePost {
  id: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  text: string;
  ts: number;
  mine: boolean;
}

function uid(): string {
  return `pg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Tipo del formulario (demo) → tipo de la tabla pages. */
function toDbType(type: string): string {
  if (type === "Empresa") return "empresa";
  if (type === "Educación") return "escuela";
  if (type === "Comunidad") return "comunidad";
  return "personal";
}

/** Tipo de la tabla pages → etiqueta del formulario. */
function toLabelType(type: string): string {
  if (type === "empresa") return "Empresa";
  if (type === "escuela") return "Educación";
  if (type === "comunidad") return "Comunidad";
  return "Personal";
}

function now(): number {
  return Date.now();
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length >= 2 ? slug.slice(0, 80) : "";
}

export function PaginasContent({ demo }: { demo: DemoData | null }) {
  const router = useRouter();
  const { user } = useSessionUser();
  const isDemo = demo !== null;
  const configured = isSupabaseConfigured();
  const mode = isDemo ? "demo" : configured ? "server" : "local";

  const [pages, setPages] = useState<PageVM[]>(() =>
    (demo?.pages ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      type: p.type,
      desc: p.desc,
      following: p.following,
      ts: p.ts,
      mine: !!p.mine,
      followersCount: p.following ? 1 : 0,
      postCount: (demo?.posts ?? []).filter((x) => x.pageId === p.id).length,
    })),
  );
  const [posts, setPosts] = useState<DemoPost[]>(demo?.posts ?? []);
  const [serverPosts, setServerPosts] = useState<ServerPagePost[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState(PAGE_TYPES[0]);
  const [desc, setDesc] = useState("");
  const [coverColor, setCoverColor] = useState("");
  const [notice, setNotice] = useState("");
  const [postText, setPostText] = useState("");
  const [postCategory, setPostCategory] = useState("General");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDeletePost, setConfirmDeletePost] = useState<string | null>(null);
  const [loading, setLoading] = useState(mode === "server");
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const selected = selectedId ? pages.find((p) => p.id === selectedId) : undefined;
  const pagePosts = selected
    ? posts.filter((p) => p.pageId === selected.id && !p.parentId).sort((a, b) => b.ts - a.ts)
    : [];

  /* ------------------------- Carga (servidor) ------------------------- */
  useEffect(() => {
    if (mode !== "server") return;
    let mounted = true;
    const supabase = createClient();
    (async () => {
      const { data, error } = await supabase
        .from("pages")
        .select("id,owner_id,name,slug,type,description,avatar_url,banner_url,created_at")
        .order("created_at", { ascending: false });
      if (!mounted) return;
      if (error || !data) {
        setNotice("No se pudieron cargar las páginas. Inténtalo de nuevo.");
        setLoading(false);
        return;
      }
      const rows = data as Page[];
      const myFollows = new Set<string>();
      if (user) {
        const { data: follows } = await supabase
          .from("page_follows")
          .select("page_id")
          .eq("user_id", user.id);
        for (const f of (follows ?? []) as PageFollow[]) myFollows.add(f.page_id);
      }
      if (!mounted) return;
      const vms = await Promise.all(
        rows.map(async (row) => {
          const [followersRes, postsRes] = await Promise.all([
            supabase
              .from("page_follows")
              .select("id", { count: "exact", head: true })
              .eq("page_id", row.id),
            supabase
              .from("posts")
              .select("id", { count: "exact", head: true })
              .eq("page_id", row.id),
          ]);
          return {
            vm: {
              id: row.id,
              name: row.name,
              type: toLabelType(row.type),
              desc: row.description,
              following: myFollows.has(row.id),
              ts: Date.parse(row.created_at),
              mine: user ? row.owner_id === user.id : false,
              followersCount: followersRes.count ?? 0,
              postCount: postsRes.count ?? 0,
            } as PageVM,
          };
        }),
      );
      if (!mounted) return;
      setPages(vms.map((w) => w.vm));
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
    // La lista se carga al entrar; los seguimientos se recargan al cambiar de sesión.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, user?.id]);

  /* Muro de la página abierta (servidor). */
  useEffect(() => {
    if (mode !== "server" || !selectedId) return;
    let mounted = true;
    const supabase = createClient();
    (async () => {
      const { data } = await supabase
        .from("posts")
        .select("id,author_id,body,post_type,category,page_id,created_at")
        .eq("page_id", selectedId)
        .is("parent_id", null)
        .order("created_at", { ascending: false })
        .limit(50);
      if (!mounted) return;
      const rows = (data ?? []) as Post[];
      const authorIds = [...new Set(rows.map((p) => p.author_id))];
      const { data: authorRows } = authorIds.length
        ? await supabase
            .from("profiles_public")
            .select("id,handle,display_name")
            .in("id", authorIds)
        : { data: [] as { id: string; handle: string; display_name: string }[] };
      if (!mounted) return;
      const authors = new Map(
        ((authorRows ?? []) as { id: string; handle: string; display_name: string }[]).map(
          (a) => [a.id, a],
        ),
      );
      const me = user?.id ?? "";
      setServerPosts(
        rows.map((p) => ({
          id: p.id,
          authorId: p.author_id,
          authorName: authors.get(p.author_id)?.display_name ?? "",
          authorHandle: authors.get(p.author_id)?.handle ?? "",
          text: p.body,
          ts: Date.parse(p.created_at),
          mine: p.author_id === me,
        })),
      );
      setDetailLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [mode, selectedId, user?.id]);

  function openPage(id: string) {
    if (mode === "server") {
      setDetailLoading(true);
      setServerPosts([]);
    }
    setSelectedId(id);
  }

  function requireLogin(): boolean {
    if (!user) {
      router.push("/login?next=/paginas");
      return false;
    }
    return true;
  }

  async function createPage() {
    const n = name.trim();
    if (!n) {
      setNotice("La página necesita nombre.");
      return;
    }
    if (mode === "local") {
      setNotice(
        "La página no se guardó: No hay conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.",
      );
      return;
    }
    if (mode === "server") {
      if (!requireLogin()) return;
      setSaving(true);
      const supabase = createClient();
      const base = slugify(n) || `pagina-${Date.now().toString(36)}`;
      let created: Page | null = null;
      let lastError: string | null = null;
      for (let attempt = 0; attempt < 3 && !created; attempt++) {
        const slug = attempt === 0 ? base : `${base}-${attempt + 1}`;
        const { data, error } = await supabase
          .from("pages")
          .insert({
            owner_id: user!.id,
            name: n,
            slug,
            type: toDbType(type),
            description: desc.trim(),
          })
          .select("id,owner_id,name,slug,type,description,created_at")
          .single();
        if (!error && data) {
          created = data as Page;
        } else {
          lastError = error?.message ?? "Error al crear la página.";
        }
      }
      setSaving(false);
      if (!created) {
        setNotice(`No se pudo crear la página. ${lastError ?? "Inténtalo de nuevo."}`);
        return;
      }
      const vm: PageVM = {
        id: created.id,
        name: created.name,
        type: toLabelType(created.type),
        desc: created.description,
        following: false,
        ts: Date.parse(created.created_at),
        mine: true,
        followersCount: 0,
        postCount: 0,
      };
      setPages((prev) => [vm, ...prev]);
      setName("");
      setDesc("");
      setCoverColor("");
      setFormOpen(false);
      setNotice("Página creada.");
      setDetailLoading(true);
      setSelectedId(vm.id);
      return;
    }
    const page: PageVM = {
      id: uid(),
      name: n,
      type,
      desc: desc.trim(),
      following: false,
      ts: now(),
      coverColor,
      mine: true,
      followersCount: 0,
      postCount: 0,
    };
    setPages((prev) => [page, ...prev]);
    setName("");
    setDesc("");
    setCoverColor("");
    setFormOpen(false);
    setNotice("Página creada (solo en esta demostración: no se guarda).");
    setSelectedId(page.id);
  }

  async function toggleFollow(id: string) {
    if (mode === "server") {
      if (!requireLogin()) return;
      const target = pages.find((p) => p.id === id);
      if (!target) return;
      const supabase = createClient();
      if (target.following) {
        const { error } = await supabase
          .from("page_follows")
          .delete()
          .eq("page_id", id)
          .eq("user_id", user!.id);
        if (error) {
          setNotice("No se pudo dejar de seguir la página. Inténtalo de nuevo.");
          return;
        }
      } else {
        const { error } = await supabase.from("page_follows").insert({
          page_id: id,
          user_id: user!.id,
        });
        if (error) {
          setNotice("No se pudo seguir la página. Inténtalo de nuevo.");
          return;
        }
      }
      setPages((prev) =>
        prev.map((p) =>
          p.id === id
            ? {
                ...p,
                following: !p.following,
                followersCount: Math.max(0, p.followersCount + (p.following ? -1 : 1)),
              }
            : p,
        ),
      );
      return;
    }
    if (mode === "local") {
      setNotice(
        "Para seguir una página hace falta conexión con el servidor.",
      );
      return;
    }
    setPages((prev) =>
      prev.map((p) =>
        p.id === id
          ? {
              ...p,
              following: !p.following,
              followersCount: Math.max(0, p.followersCount + (p.following ? -1 : 1)),
            }
          : p,
      ),
    );
  }

  async function deletePage(id: string) {
    if (mode === "server") {
      if (!requireLogin()) return;
      const { error } = await createClient()
        .from("pages")
        .delete()
        .eq("id", id)
        .eq("owner_id", user!.id);
      if (error) {
        setNotice("No se pudo eliminar la página. Inténtalo de nuevo.");
        return;
      }
    }
    setPages((prev) => prev.filter((p) => p.id !== id));
    setPosts((prev) => prev.filter((p) => p.pageId !== id));
    if (selectedId === id) setSelectedId(null);
    setNotice(
      isDemo ? "Página eliminada solo en esta pantalla." : "Página eliminada.",
    );
  }

  async function publishPagePost() {
    if (!selected) return;
    const t = postText.trim();
    if (!t) {
      setNotice("Escribe la publicación de la página primero.");
      return;
    }
    if (mode === "local") {
      setNotice(
        "La publicación no se guardó: No hay conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.",
      );
      return;
    }
    if (mode === "server") {
      if (!requireLogin()) return;
      setSaving(true);
      const { data, error } = await createClient()
        .from("posts")
        .insert({
          author_id: user!.id,
          body: t,
          post_type: "post",
          category: postCategory,
          page_id: selected.id,
        })
        .select("id,author_id,body,created_at")
        .single();
      setSaving(false);
      if (error || !data) {
        setNotice("No se pudo publicar en la página. Inténtalo de nuevo.");
        return;
      }
      const row = data as Post;
      setServerPosts((prev) => [
        { id: row.id, authorId: row.author_id, authorName: "", authorHandle: "", text: row.body, ts: Date.parse(row.created_at), mine: true },
        ...prev,
      ]);
      setPages((prev) =>
        prev.map((p) => (p.id === selected.id ? { ...p, postCount: p.postCount + 1 } : p)),
      );
      setPostText("");
      setNotice("Publicado en la página.");
      return;
    }
    const post: DemoPost = {
      id: uid(),
      text: t,
      ts: now(),
      type: "post",
      category: postCategory,
      reactions: {},
      myReactions: [],
      img: "",
      saved: false,
      collectionId: null,
      parentId: null,
      pageId: selected.id,
      comments: [],
    };
    setPosts((prev) => [post, ...prev]);
    setPostText("");
    setNotice("Publicado en la página (solo en esta demostración: no se guarda).");
  }

  async function deletePagePost(pid: string) {
    if (!selected) return;
    if (mode === "server") {
      if (!requireLogin()) return;
      const { error } = await createClient()
        .from("posts")
        .delete()
        .eq("id", pid)
        .eq("author_id", user!.id);
      if (error) {
        setNotice("No se pudo eliminar la publicación. Inténtalo de nuevo.");
        return;
      }
      setServerPosts((prev) => prev.filter((p) => p.id !== pid));
      setPages((prev) =>
        prev.map((p) =>
          p.id === selected.id ? { ...p, postCount: Math.max(0, p.postCount - 1) } : p,
        ),
      );
      return;
    }
    setPosts((prev) => prev.filter((p) => p.id !== pid));
  }

  if (selected) {
    return (
      <div>
        <Card>
          <Button size="small" variant="ghost" onClick={() => setSelectedId(null)}>
            <Icon name="chevronLeft" size={16} /> Todas las páginas
          </Button>
          {selected.coverColor ? (
            <div
              aria-hidden="true"
              style={{
                height: 72,
                margin: "0.8rem -1rem 0",
                background: selected.coverColor,
              }}
            />
          ) : null}
          <div style={{ display: "flex", gap: "0.8rem", alignItems: "center", marginTop: "0.8rem" }}>
            <Avatar name={selected.name} color={selected.coverColor || undefined} size="lg" />
            <div style={{ minWidth: 0 }}>
              <h2 style={{ fontSize: "1.3rem" }}>{selected.name}</h2>
              <div className="rowtags">
                <span className="tag">{selected.type}</span>
                <span className="tag">
                  {plural(selected.followersCount, "seguidor", "seguidores")}
                </span>
              </div>
            </div>
          </div>
          {selected.desc ? (
            <p style={{ color: "var(--muted)", fontSize: "0.93rem", margin: "0.6rem 0 0" }}>
              {selected.desc}
            </p>
          ) : null}
          <div className="form-actions">
            <Button
              size="small"
              variant={selected.following ? "ghost" : "accent"}
              ariaPressed={selected.following}
              onClick={() => toggleFollow(selected.id)}
            >
              {selected.following ? "Siguiendo · Dejar de seguir" : "Seguir página"}
            </Button>
            {selected.mine ? (
              <OverflowMenu
                label={`Más acciones de ${selected.name}`}
                items={[
                  {
                    label: "Eliminar página",
                    icon: "trash",
                    danger: true,
                    onClick: () => setConfirmDelete(true),
                  },
                ]}
              />
            ) : null}
          </div>
          {confirmDelete ? (
            <ConfirmDialog
              title={`¿Eliminar la página «${selected.name}»?`}
              text="La página se borra con sus publicaciones, y no se puede deshacer."
              onConfirm={() => deletePage(selected.id)}
              onClose={() => setConfirmDelete(false)}
            />
          ) : null}
        </Card>

        {selected.mine ? (
          <Card>
            <label htmlFor="pgPostText">Publicar como {selected.name}</label>
            <textarea
              id="pgPostText"
              maxLength={1200}
              placeholder="Anuncios, recursos, avances de la página…"
              value={postText}
              onChange={(e) => setPostText(e.target.value)}
            />
            <label htmlFor="pgPostCategory">Categoría</label>
            <select
              id="pgPostCategory"
              value={postCategory}
              onChange={(e) => setPostCategory(e.target.value)}
            >
              {POST_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <div className="form-actions">
              <Button variant="accent" onClick={publishPagePost} disabled={saving}>
                Publicar en la página
              </Button>
              <span className="hint">
                Sale con el nombre de la página; quien sigue la página la ve en su pestaña
                «Siguiendo».
              </span>
            </div>
            {notice ? <NoBackendNotice text={notice} /> : null}
          </Card>
        ) : null}

        {mode === "server" ? (
          detailLoading ? (
            <p className="hint" role="status">Cargando el muro de la página…</p>
          ) : serverPosts.length ? (
            serverPosts.map((p) => (
              <Card key={p.id}>
                <div style={{ display: "flex", gap: "0.6rem", alignItems: "center" }}>
                  <Avatar name={selected.name} color={selected.coverColor || undefined} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ fontSize: "0.95rem" }}>{selected.name}</b>
                    <div style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
                      {timeAgo(p.ts)}
                      {p.authorHandle ? (
                        <>
                          {" · Publicado por "}
                          <ProfileLink handle={p.authorHandle}>
                            {p.authorName ? `${p.authorName} (@${p.authorHandle})` : `@${p.authorHandle}`}
                          </ProfileLink>
                        </>
                      ) : null}
                    </div>
                  </div>
                  {p.mine ? (
                    <OverflowMenu
                      label="Más acciones de la publicación"
                      items={[
                        {
                          label: "Eliminar publicación",
                          icon: "trash",
                          danger: true,
                          onClick: () => setConfirmDeletePost(p.id),
                        },
                      ]}
                    />
                  ) : null}
                </div>
                <p style={{ margin: "0.6rem 0 0", whiteSpace: "pre-wrap" }}>{p.text}</p>
                {!p.mine ? (
                  <div className="form-actions">
                    <ReportButton target={{ targetType: "post", targetId: p.id, targetUserId: p.authorId, snapshot: p.text, targetLabel: p.authorHandle ? `@${p.authorHandle}` : selected.name }} />
                  </div>
                ) : null}
              </Card>
            ))
          ) : (
            <EmptyState
              icon="📭"
              title="Esta página aún no publica"
              text={
                selected.mine
                  ? "Escribe la primera publicación de la página con el formulario de arriba: un anuncio, un recurso o una novedad."
                  : "Esta página aún no tiene publicaciones. Cuando el dueño publique algo, aparecerá aquí."
              }
              action={
                selected.mine
                  ? {
                      label: "Escribir la primera publicación",
                      onClick: () => document.getElementById("pgPostText")?.focus(),
                    }
                  : { label: "Explorar personas", href: isDemo ? "/explorar?demo=1" : "/explorar" }
              }
              secondaryAction={{ label: "Ir a Inicio", href: isDemo ? "/?demo=1" : "/" }}
            />
          )
        ) : pagePosts.length ? (
          <Card>
            {pagePosts.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                authorName={selected.name}
                authorHandle=""
                authorColor={selected.coverColor || demo?.profile.color || ""}
                posts={posts}
                canManage={!!selected.mine}
              />
            ))}
          </Card>
        ) : (
          <EmptyState
            icon="📭"
            title="Esta página aún no publica"
            text={
              selected.mine
                ? "Escribe la primera publicación de la página con el formulario de arriba: un anuncio, un recurso o una novedad."
                : "Esta página aún no tiene publicaciones. Cuando el dueño publique algo, aparecerá aquí."
            }
          />
        )}
        {confirmDeletePost ? (
          <ConfirmDialog
            title="¿Eliminar esta publicación?"
            text="La publicación se borra del muro de la página y no se puede deshacer."
            onConfirm={() => deletePagePost(confirmDeletePost)}
            onClose={() => setConfirmDeletePost(null)}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div>
      <Card>
        <Button variant="accent" ariaExpanded={formOpen} onClick={() => setFormOpen((v) => !v)}>
          + Crear una página
        </Button>
        {formOpen ? (
          <div style={{ marginTop: "0.9rem" }}>
            <label htmlFor="pgName">Nombre de la página *</label>
            <input
              id="pgName"
              type="text"
              maxLength={60}
              placeholder="Ej. DevSecurityMX, Club de CTF UTH…"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <label htmlFor="pgType">Tipo</label>
            <select id="pgType" value={type} onChange={(e) => setType(e.target.value)}>
              {PAGE_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <label htmlFor="pgDesc">Descripción</label>
            <textarea
              id="pgDesc"
              maxLength={300}
              placeholder="Qué es, qué publica, para quién…"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
            {isDemo ? (
              <>
                <label>Color de portada</label>
                <div className="chips" role="group" aria-label="Color de portada">
                  {COVER_COLORS.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      className={`tag${coverColor === c.value ? " accent" : ""}`}
                      onClick={() => setCoverColor(c.value)}
                      aria-pressed={coverColor === c.value}
                      style={{ cursor: "pointer", minHeight: "2.75rem" }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          display: "inline-block",
                          width: 12,
                          height: 12,
                          borderRadius: "50%",
                          background: c.value || "var(--surface-2)",
                          border: "1px solid var(--border-2)",
                        }}
                      />
                      {c.name}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            <div className="form-actions">
              <Button onClick={createPage} disabled={saving}>
                Crear página
              </Button>
            </div>
            {notice ? <NoBackendNotice text={notice} /> : null}
          </div>
        ) : null}
      </Card>

      {loading ? (
        <p className="hint" role="status">Cargando páginas…</p>
      ) : pages.length === 0 ? (
        <EmptyState
          icon="🏢"
          title="Todavía no hay páginas"
          text="Crea la primera página para tu empresa, escuela, comunidad u organización: tendrá seguidores y su propio muro de publicaciones."
          action={{ label: "Crear una página", onClick: () => setFormOpen(true) }}
          secondaryAction={{ label: "Ver comunidades", href: isDemo ? "/comunidades?demo=1" : "/comunidades" }}
        />
      ) : (
        <div className="card-grid">
          {pages.map((p) => (
            <PageCard
              key={p.id}
              page={{
                id: p.id,
                name: p.name,
                type: p.type,
                desc: p.desc,
                following: p.following,
                followersCount: p.followersCount,
                postCount: p.postCount,
                mine: p.mine,
                coverColor: p.coverColor,
              }}
              onOpen={openPage}
              onToggleFollow={toggleFollow}
            />
          ))}
        </div>
      )}
      {!formOpen && notice ? <NoBackendNotice text={notice} /> : null}
    </div>
  );
}
