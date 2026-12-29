/* Feed vertical de Reels (9:16, scroll-snap, un reel por pantalla).
   Misma conducta que la app vieja (renderReels / reelHTML):
   - La insignia «Hecho con IA» siempre visible cuando aplica.
   - Like, comentarios y compartir superpuestos; título y autor abajo
     a la izquierda; categoría y vistas.
   - Las vistas se cuentan una sola vez por cuenta: un reel que ya se
     vio en esta sesión no suma otra vista (IntersectionObserver).
   - Subida: MP4/WebM/MOV hasta 13 MB, título, categoría, ¿Hecho con IA?
   En modo demo los likes, comentarios y subidas solo viven en memoria
   en esta visita. En modo servidor (Supabase configurado) la lista,
   las vistas y los likes leen y escriben en reels, reel_views
   (única por cuenta) y reel_likes con el cliente del navegador; la
   subida va a Storage (bucket reel-videos) con uploadToStorage y
   luego se inserta la fila en reels. La lectura es pública; dar
   like y subir exigen sesión (redirigen a /login). Los comentarios
   de reels todavía no están en línea: no hay tabla para ellos, así
   que en servidor el panel lo dice con honestidad. Sin conexión con
   el servidor, el formulario avisa que nada se guarda. */

"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar, Button, Card, EmptyState } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { NoBackendNotice } from "@/components/NoBackendNotice";
import { ReportButton } from "@/components/ReportButton";
import { ProfileLink } from "@/components/ProfileLink";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import { uploadToStorage } from "@/lib/storage";
import type { DemoComment, DemoData } from "@/lib/demo";
import { timeAgo } from "@/lib/demo";
import { plural } from "@/components/format";
import { validateVideoFile } from "@/lib/uploads";
import type { Reel } from "@/lib/types";

export const REEL_CATEGORIES = [
  "Ciberseguridad",
  "IA",
  "Hacking",
  "CTF",
  "Redes",
  "Forense",
];

const MAX_REEL_BYTES = 13 * 1024 * 1024;

/* Vista interna de un reel: la misma forma en demo y en servidor. */
interface ReelVM {
  id: string;
  title: string;
  category: string;
  ai: boolean;
  src: string;
  poster: string;
  dur: string;
  ts: number;
  views: number;
  likes: number;
  liked: boolean;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorColor: string;
  authorPhoto: string;
  /** Solo en demo: los comentarios de reels no tienen tabla en Supabase. */
  comments: DemoComment[];
}

function formatDur(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function uid(): string {
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function safeFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80) || "video.mp4";
}

export function ReelsFeed({ demo }: { demo: DemoData | null }) {
  const router = useRouter();
  const { user } = useSessionUser();
  const isDemo = demo !== null;
  const configured = isSupabaseConfigured();
  const mode = isDemo ? "demo" : configured ? "server" : "local";

  const [reels, setReels] = useState<ReelVM[]>(() =>
    (demo?.reels ?? []).map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      ai: r.ai,
      src: r.src,
      poster: r.poster,
      dur: r.dur,
      ts: r.ts,
      views: r.views,
      likes: r.likes,
      liked: r.liked,
      authorId: "",
      authorName: demo?.profile.name ?? "HackRadar",
      authorHandle: demo?.profile.handle ?? "",
      authorColor: demo?.profile.color ?? "#3A4479",
      authorPhoto: demo?.profile.photo ?? "",
      comments: r.comments,
    })),
  );
  const [filter, setFilter] = useState("Todas");
  const [formOpen, setFormOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState(REEL_CATEGORIES[0]);
  const [ai, setAi] = useState(false);
  const [fileName, setFileName] = useState("");
  const [fileNote, setFileNote] = useState("Sin video todavía. Vertical y corto funciona mejor.");
  const [previewUrl, setPreviewUrl] = useState("");
  const [notice, setNotice] = useState("");
  const [shareMsg, setShareMsg] = useState("");
  const [openComments, setOpenComments] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [muted, setMuted] = useState(true);
  const [loading, setLoading] = useState(mode === "server");
  const [saving, setSaving] = useState(false);
  const pendingRef = useRef<{ url: string; dur: number; file: File } | null>(null);
  const viewedRef = useRef<Set<string>>(new Set());
  const feedRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const shown = filter === "Todas" ? reels : reels.filter((r) => r.category === filter);

  /* ------------------------- Carga (servidor) ------------------------- */
  useEffect(() => {
    if (mode !== "server") return;
    let mounted = true;
    const supabase = createClient();
    (async () => {
      const { data, error } = await supabase
        .from("reels")
        .select("id,author_id,title,description,category,video_url,poster_url,duration_seconds,ai_generated,created_at")
        .order("created_at", { ascending: false })
        .limit(50);
      if (!mounted) return;
      if (error || !data) {
        setNotice("No se pudieron cargar los reels. Inténtalo de nuevo.");
        setLoading(false);
        return;
      }
      const rows = data as Reel[];
      const myLikes = new Set<string>();
      if (user) {
        const { data: likes } = await supabase
          .from("reel_likes")
          .select("reel_id")
          .eq("user_id", user.id);
        for (const l of (likes ?? []) as { reel_id: string }[]) myLikes.add(l.reel_id);
      }
      if (!mounted) return;
      const vms = await Promise.all(
        rows.map(async (row) => {
          const [viewsRes, likesRes] = await Promise.all([
            supabase
              .from("reel_views")
              .select("id", { count: "exact", head: true })
              .eq("reel_id", row.id),
            supabase
              .from("reel_likes")
              .select("id", { count: "exact", head: true })
              .eq("reel_id", row.id),
          ]);
          return {
            id: row.id,
            title: row.title,
            category: row.category || "General",
            ai: row.ai_generated,
            src: row.video_url,
            poster: row.poster_url ?? "",
            dur: row.duration_seconds != null ? formatDur(row.duration_seconds) : "",
            ts: Date.parse(row.created_at),
            views: viewsRes.count ?? 0,
            likes: likesRes.count ?? 0,
            liked: myLikes.has(row.id),
            authorId: "",
            authorName: "HackRadar",
            authorHandle: "",
            authorColor: "#3A4479",
            authorPhoto: "",
            comments: [] as DemoComment[],
            _authorId: row.author_id,
          };
        }),
      );
      if (!mounted) return;
      const { data: profiles } = await supabase
        .from("profiles_public")
        .select("id,handle,display_name,avatar_color,avatar_url")
        .in(
          "id",
          [...new Set(vms.map((v) => v._authorId))].filter(Boolean),
        );
      if (!mounted) return;
      const byId = new Map(
        ((profiles ?? []) as {
          id: string;
          handle: string;
          display_name: string;
          avatar_color: string;
          avatar_url: string | null;
        }[]).map((p) => [p.id, p]),
      );
      setReels(
        vms.map(({ _authorId, ...v }) => {
          const pr = byId.get(_authorId);
          return {
            ...v,
            authorId: _authorId,
            authorName: pr?.display_name ?? pr?.handle ?? "HackRadar",
            authorHandle: pr?.handle ?? "",
            authorColor: pr?.avatar_color ?? "#3A4479",
            authorPhoto: pr?.avatar_url ?? "",
          };
        }),
      );
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
    // La lista se carga al entrar; mis likes se recargan al cambiar de sesión.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, user?.id]);

  /* Vista única por cuenta (servidor): se registra al ver el reel y
     solo suma si el insert tuvo éxito (el UNIQUE impide duplicados). */
  async function recordView(id: string) {
    if (mode !== "server" || !user || viewedRef.current.has(id)) return;
    viewedRef.current.add(id);
    const { error } = await createClient().from("reel_views").insert({
      reel_id: id,
      viewer_id: user.id,
    });
    if (error) {
      // 23505 = ya estaba registrada: no es un error, solo no suma.
      if ((error as { code?: string }).code !== "23505") {
        viewedRef.current.delete(id);
      }
      return;
    }
    setReels((prev) => prev.map((r) => (r.id === id ? { ...r, views: r.views + 1 } : r)));
  }

  /* Vistas: un reel suma una vista la primera vez que ocupa más de la
     mitad de la pantalla en esta sesión; el video se reproduce y se
     pausa solo al entrar y salir de vista. El observador usa el propio
     contenedor con snap como raíz. */
  useEffect(() => {
    const root = feedRef.current;
    if (!root || !("IntersectionObserver" in window)) return;
    const arts = root.querySelectorAll<HTMLElement>("[data-reel]");
    const obs = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          const art = en.target as HTMLElement;
          const id = art.dataset.reel ?? "";
          const v = art.querySelector("video");
          if (en.intersectionRatio >= 0.55) {
            if (v) {
              const pr = v.play();
              if (pr && pr.catch) pr.catch(() => {});
            }
            if (id) {
              if (mode === "demo") {
                if (!viewedRef.current.has(id)) {
                  viewedRef.current.add(id);
                  setReels((prev) =>
                    prev.map((r) => (r.id === id ? { ...r, views: r.views + 1 } : r)),
                  );
                }
              } else {
                void recordView(id);
              }
            }
          } else if (v) {
            v.pause();
          }
        }
      },
      { root, threshold: [0, 0.55, 0.9] },
    );
    arts.forEach((a) => obs.observe(a));
    return () => obs.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.length, filter, mode, user?.id]);

  /* Validación real de video (Fase 6): tamaño + firma mágica de los
     primeros bytes + duración máxima de 90 s. No basta el tipo MIME
     ni la extensión: ambos se falsifican con un renombre. */
  async function onFileChosen(file: File | undefined) {
    setNotice("");
    if (!file) return;
    if (file.size > MAX_REEL_BYTES) {
      setNotice("El video pesa más de 13 MB. Recórtalo o comprímelo e inténtalo de nuevo.");
      return;
    }
    const url = URL.createObjectURL(file);
    const checked = await validateVideoFile(file, url);
    if (typeof checked === "string") {
      URL.revokeObjectURL(url);
      setNotice(checked);
      return;
    }
    pendingRef.current = { url, dur: Math.round(checked.duration || 0), file };
    setPreviewUrl(url);
    setFileName(file.name);
    setFileNote(
      `Video listo · ${formatDur(checked.duration || 0)} · ${(file.size / 1024 / 1024).toFixed(1)} MB`,
    );
  }

  function requireLogin(): boolean {
    if (!user) {
      router.push("/login?next=/reels");
      return false;
    }
    return true;
  }

  async function publishReel() {
    const t = title.trim();
    if (!pendingRef.current) {
      setNotice("Elige primero el video del reel.");
      return;
    }
    if (!t) {
      setNotice("Ponle un título al reel.");
      return;
    }
    if (mode === "local") {
      setNotice(
        "El reel no se guardó: No hay conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.",
      );
      return;
    }
    const pending = pendingRef.current;
    if (mode === "server") {
      if (!requireLogin()) return;
      setSaving(true);
      let videoUrl = "";
      try {
        videoUrl = await uploadToStorage(
          "reel-videos",
          `${user!.id}/${Date.now()}-${safeFileName(pending.file.name)}`,
          pending.file,
        );
      } catch {
        setNotice("No se pudo subir el video. Inténtalo de nuevo.");
        setSaving(false);
        return;
      }
      const { data, error } = await createClient()
        .from("reels")
        .insert({
          author_id: user!.id,
          title: t,
          description: "",
          category,
          video_url: videoUrl,
          poster_url: null,
          duration_seconds: pending.dur,
          ai_generated: ai,
        })
        .select("id,author_id,title,category,video_url,poster_url,duration_seconds,ai_generated,created_at")
        .single();
      setSaving(false);
      if (error || !data) {
        setNotice("El video se subió pero el reel no se guardó. Inténtalo de nuevo.");
        return;
      }
      const row = data as Reel;
      const reel: ReelVM = {
        id: row.id,
        title: row.title,
        category: row.category || "General",
        ai: row.ai_generated,
        src: row.video_url,
        poster: row.poster_url ?? "",
        dur: row.duration_seconds != null ? formatDur(row.duration_seconds) : "",
        ts: Date.parse(row.created_at),
        views: 0,
        likes: 0,
        liked: false,
        authorId: user?.id ?? "",
        authorName: "Tú",
        authorHandle: "",
        authorColor: "#3A4479",
        authorPhoto: "",
        comments: [],
      };
      setReels((prev) => [reel, ...prev]);
      pendingRef.current = null;
      setPreviewUrl("");
      setFileName("");
      setTitle("");
      setAi(false);
      setFileNote("Sin video todavía. Vertical y corto funciona mejor.");
      setFormOpen(false);
      setFilter("Todas");
      setNotice("Reel publicado.");
      return;
    }
    const reel: ReelVM = {
      id: uid(),
      title: t,
      category,
      ai,
      src: pending.url,
      poster: "",
      dur: formatDur(pending.dur),
      ts: Date.now(),
      views: 0,
      likes: 0,
      liked: false,
      authorId: "",
      authorName: demo?.profile.name ?? "HackRadar",
      authorHandle: demo?.profile.handle ?? "",
      authorColor: demo?.profile.color ?? "#3A4479",
      authorPhoto: demo?.profile.photo ?? "",
      comments: [],
    };
    setReels((prev) => [reel, ...prev]);
    pendingRef.current = null;
    setPreviewUrl("");
    setFileName("");
    setTitle("");
    setAi(false);
    setFileNote("Sin video todavía. Vertical y corto funciona mejor.");
    setFormOpen(false);
    setFilter("Todas");
    setNotice("Reel publicado (solo en esta demostración: no se guarda).");
  }

  async function toggleLike(id: string) {
    if (mode === "server") {
      if (!requireLogin()) return;
      const target = reels.find((r) => r.id === id);
      if (!target) return;
      const liked = !target.liked;
      setReels((prev) =>
        prev.map((r) =>
          r.id === id
            ? { ...r, liked, likes: Math.max(0, r.likes + (liked ? 1 : -1)) }
            : r,
        ),
      );
      const supabase = createClient();
      const { error } = liked
        ? await supabase.from("reel_likes").insert({ reel_id: id, user_id: user!.id })
        : await supabase.from("reel_likes").delete().eq("reel_id", id).eq("user_id", user!.id);
      if (error) {
        setReels((prev) =>
          prev.map((r) =>
            r.id === id
              ? { ...r, liked: !liked, likes: Math.max(0, r.likes + (liked ? -1 : 1)) }
              : r,
          ),
        );
        setNotice("No se pudo guardar el me gusta. Inténtalo de nuevo.");
      }
      return;
    }
    if (mode === "local") {
      setNotice(
        "Para dar me gusta hace falta conexión con el servidor.",
      );
      return;
    }
    setReels((prev) =>
      prev.map((r) =>
        r.id === id
          ? { ...r, liked: !r.liked, likes: Math.max(0, r.likes + (r.liked ? -1 : 1)) }
          : r,
      ),
    );
  }

  function addComment(id: string) {
    const t = commentDraft.trim();
    if (!t) return;
    if (mode === "server") {
      setNotice("Los comentarios de reels todavía no están en línea.");
      return;
    }
    if (mode === "local") {
      setNotice("Los comentarios de reels todavía no están en línea.");
      return;
    }
    setReels((prev) =>
      prev.map((r) =>
        r.id === id
          ? { ...r, comments: [...r.comments, { id: uid(), text: t, ts: Date.now() }] }
          : r,
      ),
    );
    setCommentDraft("");
  }

  async function shareReel(reel: ReelVM) {
    const text =
      `Reel en HackRadar: «${reel.title}» · ${reel.category}` +
      (reel.ai ? " · Hecho con IA" : "") +
      ` · ${plural(reel.views, "vista", "vistas")}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "HackRadar", text });
        return;
      } catch {
        /* El usuario canceló el diálogo: no es un error. */
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      setShareMsg("Texto del reel copiado para compartir.");
    } catch {
      setShareMsg(text);
    }
    window.setTimeout(() => setShareMsg(""), 4000);
  }

  return (
    /* reels-page: gancho solo para los ajustes responsive de móvil
       (filtros en una fila y tarjeta de subida compacta); sin cambios
       de lógica ni de datos. */
    <div className="reels-page">
      <Card>
        <Button variant="accent" ariaExpanded={formOpen} onClick={() => setFormOpen((v) => !v)}>
          <Icon name="film" size={17} /> {formOpen ? "Cerrar formulario" : "Subir un reel"}
        </Button>
        {formOpen ? (
          <div style={{ marginTop: "0.9rem" }}>
            <label>Video corto (vertical) *</label>
            <div className="form-actions" style={{ marginTop: 0 }}>
              <Button size="small" variant="ghost" onClick={() => fileRef.current?.click()}>
                <Icon name="video" size={16} /> Elegir video
              </Button>
              <input
                ref={fileRef}
                id="reelFileInput"
                aria-label="Elegir archivo de video para el reel"
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                style={{ display: "none" }}
                onChange={(e) => onFileChosen(e.target.files?.[0])}
              />
              <span className="hint">
                {fileName ? fileName : fileNote} · MP4, WebM o MOV, hasta 13 MB.
              </span>
            </div>
            {previewUrl ? (
              <video
                src={previewUrl}
                controls
                playsInline
                style={{
                  width: "100%",
                  maxHeight: "22rem",
                  borderRadius: 8,
                  background: "#000",
                  marginTop: "0.6rem",
                }}
              />
            ) : null}
            <label htmlFor="reelTitle">Título *</label>
            <input
              id="reelTitle"
              type="text"
              maxLength={120}
              placeholder="Ej. Un escaneo de red explicado en 20 segundos"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <label htmlFor="reelCategory">Categoría</label>
            <select
              id="reelCategory"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {REEL_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <label htmlFor="reelAI">¿Hecho con IA?</label>
            <select
              id="reelAI"
              value={ai ? "si" : "no"}
              onChange={(e) => setAi(e.target.value === "si")}
            >
              <option value="no">No, es grabación mía</option>
              <option value="si">Sí, hecho con IA</option>
            </select>
            <p className="hint">
              Si el video lo generó o lo editó una inteligencia artificial, márcalo: en el
              reel se verá la insignia «Hecho con IA» para que toda la comunidad lo sepa.
            </p>
            <div className="form-actions">
              <Button onClick={publishReel} disabled={saving}>
                Publicar reel
              </Button>
            </div>
            {notice ? <NoBackendNotice text={notice} /> : null}
          </div>
        ) : null}
      </Card>

      {loading ? (
        <p className="hint" role="status">Cargando reels…</p>
      ) : reels.length > 0 ? (
        <div className="chips" style={{ marginTop: "1rem" }} role="group" aria-label="Filtrar reels por categoría">
          {["Todas", ...REEL_CATEGORIES].map((c) => (
            <button
              key={c}
              type="button"
              className={`tag${filter === c ? " accent" : ""}`}
              onClick={() => setFilter(c)}
              aria-pressed={filter === c}
              style={{ cursor: "pointer", minHeight: "2.75rem" }}
            >
              {c}
            </button>
          ))}
        </div>
      ) : null}

      {shareMsg ? <p className="notice" role="status">{shareMsg}</p> : null}
      {!formOpen && notice ? <NoBackendNotice text={notice} /> : null}

      {loading ? null : shown.length === 0 ? (
        <EmptyState
          icon="🎬"
          title="Todavía no hay reels"
          text={
            filter === "Todas"
              ? "Sube el primero: un video corto vertical de ciberseguridad, IA, hacking, un CTF, redes o forense. Si lo hizo una IA, se marca con su insignia y la comunidad lo ve tal cual."
              : `No hay reels de ${filter} todavía. Prueba con otra categoría o sube el primero.`
          }
          action={
            filter === "Todas"
              ? { label: "Subir el primer reel", onClick: () => setFormOpen(true) }
              : { label: "Ver todas las categorías", onClick: () => setFilter("Todas") }
          }
          secondaryAction={
            filter === "Todas"
              ? { label: "Explorar personas", href: isDemo ? "/explorar?demo=1" : "/explorar" }
              : { label: `Subir uno de ${filter}`, onClick: () => setFormOpen(true) }
          }
        />
      ) : (
        /* Feed vertical con scroll-snap (Fase 2): el contenedor ocupa
           casi toda la pantalla y cada reel llena el contenedor; las
           acciones van superpuestas a la derecha y el título/autor
           abajo a la izquierda, respetando el área segura. */
        <div ref={feedRef} className="reels-feed">
          {shown.map((r) => {
            const commentsOpen = openComments === r.id;
            return (
              <article
                key={r.id}
                data-reel={r.id}
                className="reel-item"
                style={{
                  position: "relative",
                  overflow: "hidden",
                  background: "#000",
                  color: "#fff",
                }}
              >
                {r.src ? (
                  <video
                    src={r.src}
                    poster={r.poster || undefined}
                    loop
                    playsInline
                    muted={muted}
                    preload="metadata"
                    aria-label={`Reel: ${r.title}`}
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                    onClick={(e) => {
                      const v = e.currentTarget;
                      if (v.paused) {
                        const pr = v.play();
                        if (pr && pr.catch) pr.catch(() => {});
                      } else {
                        v.pause();
                      }
                    }}
                  />
                ) : r.poster ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={r.poster}
                    alt={`Portada del reel: ${r.title}`}
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                  />
                ) : (
                  <div
                    style={{
                      width: "100%",
                      height: "100%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "#a1a1aa",
                      fontSize: "0.9rem",
                    }}
                  >
                    Sin vista previa
                  </div>
                )}

                <div
                  style={{
                    position: "absolute",
                    top: "0.7rem",
                    left: "0.8rem",
                    right: "0.8rem",
                    display: "flex",
                    gap: "0.4rem",
                    zIndex: 3,
                  }}
                >
                  {r.ai ? (
                    <span className="ai-badge">
                      <Icon name="spark" size={13} /> Hecho con IA
                    </span>
                  ) : null}
                </div>

                <div
                  style={{
                    position: "absolute",
                    right: "0.6rem",
                    bottom: "1rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.8rem",
                    alignItems: "center",
                    zIndex: 3,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => toggleLike(r.id)}
                    aria-label={`Me gusta en este reel · ${r.likes} me gusta`}
                    aria-pressed={r.liked}
                    style={{
                      width: "3rem",
                      height: "3rem",
                      borderRadius: "50%",
                      border: 0,
                      background: r.liked ? "#fafafa" : "rgba(24,24,27,.72)",
                      color: r.liked ? "#09090b" : "#fff",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      minHeight: "3rem",
                      padding: 0,
                    }}
                  >
                    <Icon name="heart" size={22} />
                    <span style={{ fontSize: "0.8125rem", fontWeight: 700, lineHeight: 1.1 }}>
                      {r.likes}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpenComments(commentsOpen ? null : r.id)}
                    aria-label={`Comentarios del reel · ${r.comments.length} comentarios`}
                    style={{
                      width: "3rem",
                      height: "3rem",
                      borderRadius: "50%",
                      border: 0,
                      background: "rgba(24,24,27,.72)",
                      color: "#fff",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      minHeight: "3rem",
                      padding: 0,
                    }}
                  >
                    <Icon name="chat" size={22} />
                    <span style={{ fontSize: "0.8125rem", fontWeight: 700, lineHeight: 1.1 }}>
                      {r.comments.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => shareReel(r)}
                    aria-label="Compartir este reel"
                    style={{
                      width: "3rem",
                      height: "3rem",
                      borderRadius: "50%",
                      border: 0,
                      background: "rgba(24,24,27,.72)",
                      color: "#fff",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      minHeight: "3rem",
                      padding: 0,
                    }}
                  >
                    <Icon name="share" size={22} />
                    <span style={{ fontSize: "0.8125rem", fontWeight: 700, lineHeight: 1.1 }}>
                      Compartir
                    </span>
                  </button>
                  {r.src ? (
                    <button
                      type="button"
                      onClick={() => setMuted((m) => !m)}
                      aria-label={muted ? "Silencio: activar el sonido del reel" : "Sonido: silenciar el sonido del reel"}
                      style={{
                        width: "3rem",
                        height: "3rem",
                        borderRadius: "50%",
                        border: 0,
                        background: muted ? "rgba(24,24,27,.72)" : "#fafafa",
                        color: muted ? "#fff" : "#09090b",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        minHeight: "3rem",
                        padding: 0,
                      }}
                    >
                      <Icon name="video" size={22} />
                      <span style={{ fontSize: "0.8125rem", fontWeight: 700, lineHeight: 1.1 }}>
                        {muted ? "Silencio" : "Sonido"}
                      </span>
                    </button>
                  ) : null}
                </div>

                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    bottom: 0,
                    padding: "2.8rem 4.8rem 1rem 1rem",
                    background: "linear-gradient(transparent, rgba(0,0,0,.8))",
                  }}
                >
                  <div style={{ display: "flex", gap: "0.55rem", alignItems: "center" }}>
                    <ProfileLink handle={r.authorHandle} ariaLabel={`Ver perfil de ${r.authorName}`} style={{ color: "#fff" }}>
                      <Avatar
                        name={r.authorName}
                        photo={r.authorPhoto}
                        color={r.authorColor}
                        size="sm"
                      />
                    </ProfileLink>
                    <ProfileLink handle={r.authorHandle} style={{ color: "#fff", minWidth: 0 }}>
                      <b style={{ fontSize: "0.92rem", overflowWrap: "anywhere" }}>
                        {r.authorName}
                        {r.authorHandle ? ` · @${r.authorHandle}` : ""}
                      </b>
                    </ProfileLink>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: "1rem", lineHeight: 1.35, marginTop: "0.5rem" }}>
                    {r.title}
                  </div>
                  <div style={{ marginTop: "0.45rem" }}>
                    <ReportButton target={{ targetType: "reel", targetId: r.id, targetUserId: r.authorId, snapshot: r.title || "Reel sin título", targetLabel: r.authorHandle ? `@${r.authorHandle}` : r.authorName }} />
                  </div>
                  <div
                    style={{
                      fontSize: "0.8125rem",
                      color: "#d4d4d8",
                      marginTop: "0.3rem",
                      display: "flex",
                      gap: "0.45rem",
                      alignItems: "center",
                      flexWrap: "wrap",
                    }}
                  >
                    <span
                      style={{
                        background: "rgba(255,255,255,.18)",
                        color: "#fff",
                        borderRadius: 999,
                        padding: "0.16rem 0.55rem",
                        fontSize: "0.8125rem",
                        fontWeight: 700,
                      }}
                    >
                      {r.category}
                    </span>
                    <span style={{ display: "inline-flex", gap: "0.3rem", alignItems: "center" }}>
                      <Icon name="eye" size={15} /> {plural(r.views, "vista", "vistas")}
                    </span>
                    <span>{timeAgo(r.ts)}</span>
                    {r.dur ? <span>{r.dur}</span> : null}
                  </div>
                </div>

                {commentsOpen ? (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      zIndex: 5,
                      background: "var(--surface)",
                      color: "var(--text)",
                      display: "flex",
                      flexDirection: "column",
                      padding: "1rem",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                      <h3 style={{ fontSize: "1rem", flex: 1 }}>Comentarios · {r.title}</h3>
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => setOpenComments(null)}
                        aria-label="Cerrar comentarios"
                      >
                        <Icon name="x" size={18} />
                      </button>
                    </div>
                    <p className="hint" style={{ margin: "0.2rem 0 0" }}>
                      {r.category} · {plural(r.views, "vista", "vistas")}{r.ai ? " · Hecho con IA" : ""}
                    </p>
                    {mode === "server" ? (
                      <p className="hint" style={{ marginTop: "0.7rem" }}>
                        Los comentarios de reels todavía no están en línea.
                      </p>
                    ) : (
                      <>
                        <div style={{ flex: 1, overflowY: "auto", marginTop: "0.7rem" }}>
                          {r.comments.length ? (
                            r.comments.map((c) => (
                              <div key={c.id} style={{ padding: "0.5rem 0", borderTop: "1px solid var(--border)" }}>
                                <ProfileLink handle={r.authorHandle}>
                                  <b style={{ fontSize: "0.9rem" }}>{r.authorName}</b>
                                </ProfileLink>{" "}
                                <span className="hint">{timeAgo(c.ts)}</span>
                                <p style={{ margin: "0.2rem 0 0" }}>{c.text}</p>
                              </div>
                            ))
                          ) : (
                            <p className="hint">Este reel todavía no tiene comentarios. Escribe el primero.</p>
                          )}
                        </div>
                        <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.7rem" }}>
                          <input
                            type="text"
                            placeholder="Escribe un comentario…"
                            maxLength={300}
                            value={commentDraft}
                            onChange={(e) => setCommentDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") addComment(r.id);
                            }}
                            aria-label="Escribe un comentario"
                          />
                          <Button size="small" onClick={() => addComment(r.id)}>
                            Comentar
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
