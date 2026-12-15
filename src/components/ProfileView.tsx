/* Vista de /perfil — agente frontend 3.
   - Con ?demo=1: el perfil del fundador, con el banner HACKRADAR, sus
     9 publicaciones, 3 historias destacadas y 2 reels; los cambios
     que se hagan en Ajustes en modo demo se aplican encima (solo en
     memoria en esta visita).
   - Con sesión y proyecto Supabase: el perfil se lee de la tabla
     `profiles` (su autor es Auth) y sus publicaciones, XP (derivada
     de `ctf_solves`) y racha (de `activity_days`) del servidor. El
     diseño del banner es la única excepción: no tiene columna en el
     servidor y se lee de este navegador.
   - Sin sesión y sin demo: estado vacío honesto con enlace a entrar. */

"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button, Card, EmptyState, SectionHeader } from "@/components/ui";
import { PostCard } from "@/components/PostCard";
import { Icon } from "@/components/Icon";
import { ProfileHeader, type ProfileViewModel } from "@/components/ProfileHeader";
import { useServerProfile, useSessionUser } from "@/components/useSessionUser";
import { createClient } from "@/lib/supabase/client";
import {
  EMPTY_LOCAL_PROFILE,
  fetchServerProfileStats,
  isSupabaseConfigured,
  loadLocalProfile,
  profileToLocal,
  streakFromActivityDays,
  type LocalProfile,
  type ServerProfileStats,
} from "@/components/localProfile";
import type { DemoData, DemoPost } from "@/lib/demo";
import type { Post, Profile } from "@/lib/types";
import { plural } from "@/components/format";
import { timeAgo } from "@/lib/demo";

type Tab = "posts" | "fotos" | "videos";

function demoViewModel(demo: DemoData, local: Partial<LocalProfile>): ProfileViewModel {
  const p = demo.profile;
  return {
    name: local.name ?? p.name,
    handle: local.handle ?? p.handle,
    bio: local.bio ?? p.bio,
    headline: local.headline ?? "",
    team: local.team ?? "",
    city: local.city ?? "",
    school: local.school ?? "",
    skills: local.skills ?? [],
    accountType: local.accountType ?? "Personal",
    status: local.status ?? p.status,
    statusMsg: local.statusMsg ?? p.statusMsg,
    plan: local.plan ?? p.plan,
    color: local.color ?? p.color,
    photo: local.photo ?? p.photo,
    banner: local.banner ?? p.banner,
    bannerColor: local.bannerColor ?? p.bannerColor,
    bannerDesign: local.bannerDesign ?? "rejilla",
    visibleToCompanies: local.visibleToCompanies ?? false,
    xp: demo.xp,
    points: demo.points,
    streakCount: demo.streak.count,
    streakDays: demo.streak.days,
    /* Igual que la semilla demo: registro n.º 1 y
       primer pagador n.º 1 → Pionero e Impulsor conseguidos. */
    userNumber: demo.userNumber,
    paidNumber: 1,
    signupPaidNumber: null,
    paidAtSignup: false,
    founderRank: null,
    referrals: demo.referrals,
    referralsPaid: demo.referralsPaid,
    secretUnlocked: false,
    secretPublic: local.secretPublic ?? false,
  };
}

function sessionViewModel(
  user: { email?: string; user_metadata?: Record<string, unknown> },
  local: Partial<LocalProfile>,
): ProfileViewModel {
  const meta = user.user_metadata ?? {};
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    ...EMPTY_LOCAL_PROFILE,
    name: local.name ?? str(meta.name) ?? "",
    handle: local.handle ?? str(meta.handle) ?? "",
    bio: local.bio ?? "",
    plan: local.plan ?? str(meta.plan) ?? "Free",
    color: local.color ?? "",
    photo: local.photo ?? "",
    banner: local.banner ?? "",
    bannerColor: local.bannerColor ?? "",
    bannerDesign: local.bannerDesign ?? "rejilla",
    status: local.status ?? "Disponible",
    statusMsg: local.statusMsg ?? "",
    skills: local.skills ?? [],
    visibleToCompanies: local.visibleToCompanies ?? false,
    secretPublic: local.secretPublic ?? false,
    xp: 0,
    points: 0,
    streakCount: 0,
    streakDays: [],
    userNumber: null,
    paidNumber: null,
    signupPaidNumber: null,
    paidAtSignup: false,
    founderRank: null,
    referrals: 0,
    referralsPaid: 0,
    secretUnlocked: false,
  };
}

/** Perfil del servidor (`profiles` + estadísticas reales). El diseño
 *  del banner no tiene columna en el servidor: sigue siendo el
 *  guardado en este navegador (ver `localProfile.ts`). */
function serverViewModel(
  p: Profile,
  stats: ServerProfileStats | null,
  local: Partial<LocalProfile>,
): ProfileViewModel {
  const base = profileToLocal(p);
  const streak = streakFromActivityDays(stats?.activityDates ?? []);
  return {
    ...EMPTY_LOCAL_PROFILE,
    ...base,
    bannerDesign: local.bannerDesign ?? "rejilla",
    xp: stats ? stats.xp : p.xp,
    points: p.points,
    streakCount: streak.count,
    streakDays: streak.days,
    /* No hay número de registro en la tabla: solo el rango asignado. */
    userNumber: null,
    paidNumber: null,
    signupPaidNumber: null,
    paidAtSignup: false,
    founderRank: p.founder_rank,
    referrals: stats?.referrals ?? 0,
    referralsPaid: stats?.referralsPaid ?? 0,
    secretUnlocked: false,
  };
}

/** Fila de `posts` → forma que entiende PostCard (misma forma que
 *  las publicaciones demo). Sin reacciones ni comentarios cargados:
 *  PostCard los muestra en cero hasta que el muro los lea. */
function serverPostToDemo(p: Post): DemoPost {
  return {
    id: p.id,
    text: p.body,
    ts: new Date(p.created_at).getTime(),
    type: p.post_type,
    category: p.category,
    reactions: {},
    myReactions: [],
    img: p.image_url ?? "",
    saved: false,
    collectionId: null,
    parentId: p.parent_id,
    pageId: p.page_id,
    repostOf: p.repost_of_id ?? undefined,
    quoteOf: p.quote_of_id ?? undefined,
    comments: [],
  };
}

export function ProfileView({ demo }: { demo: DemoData | null }) {
  const { user, loading } = useSessionUser();
  const configured = isSupabaseConfigured();
  const { profile: serverProfile, loading: serverLoading } = useServerProfile(
    demo ? null : (user?.id ?? null),
  );
  const [stats, setStats] = useState<ServerProfileStats | null>(null);
  const [serverReels, setServerReels] = useState<
    { id: string; title: string; poster: string; dur: string; views: number; likes: number; ai: boolean }[]
  >([]);
  const [statsLoading, setStatsLoading] = useState(false);
  /* Al cambiar de cuenta, demo o proyecto, las estadísticas anteriores
     no valen: se descartan durante el render, no en un efecto. */
  const statsKey = demo ? "demo" : !configured ? "local" : (user?.id ?? "anon");
  const [prevStatsKey, setPrevStatsKey] = useState(statsKey);
  if (prevStatsKey !== statsKey) {
    setPrevStatsKey(statsKey);
    setStats(null);
    setStatsLoading(statsKey !== "demo" && statsKey !== "local" && statsKey !== "anon");
  }

  /* Estadísticas reales (posts, XP, racha, equipos, hallazgos,
     referidos) cuando hay sesión y proyecto. */
  useEffect(() => {
    if (demo || !configured || !user) return;
    let alive = true;
    fetchServerProfileStats(createClient(), user.id)
      .then((s) => {
        if (alive) {
          setStats(s);
          setStatsLoading(false);
        }
      })
      .catch(() => {
        if (alive) {
          setStats(null);
          setStatsLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [demo, configured, user]);

  /* Reels propios reales para la pestaña Videos (antes siempre 0
     en línea aunque la cuenta hubiera publicado). */
  useEffect(() => {
    if (demo || !configured || !user) return;
    let alive = true;
    const supabase = createClient();
    (async () => {
      const { data, error } = await supabase
        .from("reels")
        .select("id,title,poster_url,duration_seconds,ai_generated,created_at")
        .eq("author_id", user.id)
        .order("created_at", { ascending: false })
        .limit(24);
      if (!alive || error) return;
      const rows = (data ?? []) as {
        id: string;
        title: string;
        poster_url: string | null;
        duration_seconds: number | null;
        ai_generated: boolean;
      }[];
      const loaded = await Promise.all(
        rows.map(async (reel) => {
          const [viewsResult, likesResult] = await Promise.all([
            supabase.from("reel_views").select("id", { count: "exact", head: true }).eq("reel_id", reel.id),
            supabase.from("reel_likes").select("id", { count: "exact", head: true }).eq("reel_id", reel.id),
          ]);
          const seconds = reel.duration_seconds ?? 0;
          return {
            id: reel.id,
            title: reel.title || "Reel sin título",
            poster: reel.poster_url ?? "",
            dur: seconds ? `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}` : "",
            views: viewsResult.count ?? 0,
            likes: likesResult.count ?? 0,
            ai: reel.ai_generated,
          };
        }),
      );
      if (alive) setServerReels(loaded);
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [demo, configured, user]);

  /* Personalización guardada en este navegador (inicialización
     perezosa: leer localStorage en el render inicial, sin efectos).
     En modo servidor solo aporta el diseño del banner; el resto del
     perfil viene de `profiles`. */
  const [local] = useState<Partial<LocalProfile>>(() => loadLocalProfile());
  const [tab, setTab] = useState<Tab>("posts");

  const vm = useMemo<ProfileViewModel | null>(() => {
    if (demo) return demoViewModel(demo, local);
    if (user && serverProfile) return serverViewModel(serverProfile, stats, local);
    if (user) return sessionViewModel(user, local);
    return null;
  }, [demo, user, serverProfile, stats, local]);

  const posts: DemoPost[] = demo
    ? demo.posts
    : stats
      ? stats.posts.map(serverPostToDemo)
      : [];
  const topLevel = posts.filter((p) => !p.parentId);
  const photos = posts.filter((p) => p.img);
  const reels = demo ? demo.reels : serverReels;

  const stillLoading = !demo && (loading || serverLoading || statsLoading);

  return (
    <>
      <SectionHeader
        title="Mi perfil"
        desc="Así te ves en la comunidad: tu identidad, tu rango y tu racha. Todo lo que se edita — nombre, foto, color, bio y tu cuenta — vive en Ajustes."
        actions={
          <>
            <Button href={demo ? "/panel?demo=1" : "/panel"} size="small" variant="ghost">
              Ver mi panel
            </Button>
            <Button href={demo ? "/ajustes?demo=1" : "/ajustes"} size="small">
              Personalizar en Ajustes
            </Button>
          </>
        }
      />

      {!demo && stats?.error ? <p className="notice" role="status">{stats.error}</p> : null}

      {stillLoading ? (
        <Card>
          <p role="status" style={{ margin: 0, color: "var(--muted)" }}>Cargando tu perfil…</p>
        </Card>
      ) : vm ? (
        <>
          <ProfileHeader vm={vm} />

          {demo && demo.stories.length > 0 ? (
            <Card>
              <h3 style={{ fontSize: "1rem" }}>Historias destacadas</h3>
              <div className="stories" aria-label="Historias destacadas">
                {demo.stories.map((s) => (
                  <span key={s.id} className="story">
                    <span className="ring">
                      <span style={{ background: s.bg }}>{s.text}</span>
                    </span>
                    <small>{timeAgo(s.ts)}</small>
                  </span>
                ))}
              </div>
            </Card>
          ) : null}

          <Card>
            <div
              role="group"
              aria-label="Contenido del perfil"
              style={{ display: "flex", gap: ".5rem", flexWrap: "wrap", marginBottom: ".5rem" }}
            >
              {(
                [
                  ["posts", `Publicaciones (${topLevel.length})`],
                  ["fotos", `Fotos (${photos.length})`],
                  ["videos", `Videos (${reels.length})`],
                ] as [Tab, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={tab === id}
                  className={`btn small${tab === id ? " accent" : ""}`}
                  onClick={() => setTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === "posts" ? (
              topLevel.length > 0 ? (
                topLevel.map((p) => (
                  <PostCard
                    key={p.id}
                    post={p}
                    authorName={vm.name}
                    authorHandle={vm.handle}
                    authorColor={vm.color}
                    authorPhoto={vm.photo}
                    posts={posts}
                    canManage={!!demo}
                    readOnly={!demo}
                  />
                ))
              ) : (
                <EmptyState
                  icon="📝"
                  title="Todavía no publicas nada"
                  text="Tus publicaciones aparecerán aquí cuando escribas la primera en Inicio."
                  action={{ label: "Ir a Inicio", href: demo ? "/?demo=1" : "/" }}
                />
              )
            ) : null}

            {tab === "fotos" ? (
              photos.length > 0 ? (
                <div
                  style={{
                    display: "grid",
                    gap: ".6rem",
                    gridTemplateColumns: "repeat(auto-fill, minmax(9rem, 1fr))",
                  }}
                >
                  {photos.map((p) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={p.id}
                      src={p.img}
                      alt={p.text.trim() ? `Foto de tu publicación: ${p.text.trim().slice(0, 120)}` : "Foto de tu publicación"}
                      style={{
                        width: "100%",
                        aspectRatio: "4 / 3",
                        objectFit: "cover",
                        borderRadius: 8,
                        border: "1px solid var(--border)",
                      }}
                    />
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon="🖼️"
                  title="Sin fotos todavía"
                  text="Cuando publiques con foto, aparecerá aquí."
                  action={{ label: "Publicar con foto en Inicio", href: demo ? "/?demo=1" : "/" }}
                />
              )
            ) : null}

            {tab === "videos" ? (
              reels.length > 0 ? (
                <div className="reel-strip" aria-label="Videos del perfil">
                  {reels.map((r) => (
                    <Link key={r.id} href={demo ? "/reels?demo=1" : "/reels"} className="reel-card">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={r.poster} alt={`Portada del reel: ${r.title}`} />
                      <span className="body">
                        <b>{r.title}</b>
                        <span>
                          {r.dur} · {plural(r.views, "vista", "vistas")} · {plural(r.likes, "me gusta", "me gusta")}
                        </span>
                        <br />
                        {r.ai ? (
                          <span className="ai-badge">
                            <Icon name="spark" size={12} /> Hecho con IA
                          </span>
                        ) : null}
                      </span>
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon="🎬"
                  title="Sin videos todavía"
                  text="Tus reels aparecerán aquí cuando publiques el primero."
                  action={{ label: "Subir un reel", href: demo ? "/reels?demo=1" : "/reels" }}
                  secondaryAction={{ label: "Explorar personas", href: demo ? "/explorar?demo=1" : "/explorar" }}
                />
              )
            ) : null}
          </Card>
        </>
      ) : (
        <EmptyState
          icon="👤"
          title="Aún no has iniciado sesión"
          text="Crea tu cuenta o inicia sesión para ver tu perfil y tu progreso."
          action={{ label: "Iniciar sesión", href: "/login?next=/perfil" }}
          secondaryAction={{ label: "Explorar la comunidad", href: "/explorar" }}
        />
      )}
    </>
  );
}
