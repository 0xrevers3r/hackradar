/* Perfil público de otra cuenta (/perfil/[handle]).
   - En línea lee solo columnas públicas de `profiles` y datos reales
     de publicaciones, follows, reels, CTF, actividad y asistencia.
     Nunca pide correo ni columnas privadas de moderación: del baneo
     solo se consulta `banned_until` para no mostrar el contenido como
     si nada; el motivo jamás se pide ni se muestra aquí.
   - `visibility = private` deja solo la identidad básica. El valor
     `companies` es el ajuste existente de visibilidad ante empresas,
     no un perfil privado para la comunidad.
   - En demo usa perfiles coherentes de demoProfiles.ts. */

"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Avatar, Button, Card, EmptyState } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { NotFoundView } from "@/components/NotFoundView";
import { PostCard } from "@/components/PostCard";
import { ProfileBanner } from "@/components/ProfileBanner";
import { ReportButton } from "@/components/ReportButton";
import {
  isSupabaseConfigured,
  loginHref,
  planIdToLabel,
} from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import { plural } from "@/components/format";
import { timeAgo, type DemoData, type DemoPost } from "@/lib/demo";
import {
  getDemoPublicProfile,
  type DemoPublicAchievement,
  type DemoPublicHackathon,
} from "@/lib/demoProfiles";
import { levelInfo, rankInfo } from "@/lib/ranks";
import { createClient } from "@/lib/supabase/client";
import type { Post } from "@/lib/types";

interface PublicReel {
  id: string;
  title: string;
  category: string;
  ai: boolean;
  poster: string;
  dur: string;
  ts: number;
  views: number;
  likes: number;
}

interface PublicProfileData {
  id: string;
  handle: string;
  name: string;
  bio: string;
  headline: string;
  city: string;
  school: string;
  team: string;
  skills: string[];
  accountType: string;
  status: string;
  statusMsg: string;
  planLabel: string;
  color: string;
  photo: string;
  banner: string;
  bannerColor: string;
  visibility: "public" | "companies" | "private";
  founderRank: string | null;
  xp: number | null;
  streak: number | null;
  joinedLabel: string;
  postsCount: number;
  followers: number;
  followingCount: number;
  ctfSolves: number | null;
  reelsCount: number;
  upcomingHackathons: number;
  followingByMe: boolean;
  suspended: boolean;
  posts: DemoPost[];
  reels: PublicReel[];
  hackathons: DemoPublicHackathon[];
  achievements: DemoPublicAchievement[];
  partialError: string;
}

interface ProfileRow {
  id: string;
  handle: string;
  display_name: string;
  bio: string;
  avatar_color: string;
  avatar_url: string | null;
  headline: string;
  city: string;
  school: string;
  team: string;
  skills: unknown;
  availability: string;
  availability_message: string;
  status: string;
  cover_color: string;
  account_type: string;
  visibility: string;
  founder_rank: string | null;
  plan: string;
  banner_url: string | null;
  created_at: string;
  banned_until?: string | null;
}

type Tab = "posts" | "reels" | "logros";

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  personal: "Personal",
  empresa: "Empresa",
  escuela: "Escuela",
  comunidad: "Comunidad",
};

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function normalizeSkills(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && !!item.trim());
}

function joinedLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("es-MX", { month: "long", year: "numeric" });
}

function dateLabel(iso: string | null): string {
  if (!iso) return "Fecha por definir";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Fecha por definir";
  return date.toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || seconds === undefined) return "";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function serverPostToDemo(post: Post): DemoPost {
  return {
    id: post.id,
    text: post.body,
    ts: new Date(post.created_at).getTime(),
    type: post.post_type,
    category: post.category || "General",
    reactions: {},
    myReactions: [],
    img: post.image_url ?? "",
    saved: false,
    collectionId: null,
    parentId: post.parent_id,
    pageId: post.page_id,
    repostOf: post.repost_of_id ?? undefined,
    quoteOf: post.quote_of_id ?? undefined,
    comments: [],
  };
}

function demoToPublic(demo: DemoData, handle: string): PublicProfileData | null {
  const profile = getDemoPublicProfile(demo, handle);
  if (!profile) return null;
  return {
    id: profile.id,
    handle: profile.handle,
    name: profile.name,
    bio: profile.bio,
    headline: profile.headline,
    city: profile.city,
    school: profile.school,
    team: profile.team,
    skills: profile.skills,
    accountType: profile.accountType,
    status: profile.status,
    statusMsg: profile.statusMsg,
    planLabel: profile.planLabel,
    color: profile.color,
    photo: profile.photo,
    banner: profile.banner,
    bannerColor: profile.bannerColor,
    visibility: profile.visibility,
    founderRank: profile.founderRank,
    xp: profile.xp,
    streak: profile.streak,
    joinedLabel: profile.joinedLabel,
    postsCount: profile.posts.filter((post) => !post.parentId).length,
    followers: profile.followers,
    followingCount: profile.following,
    ctfSolves: profile.ctfSolves,
    reelsCount: profile.reels.length,
    upcomingHackathons: profile.hackathons.filter(
      (hackathon) => hackathon.status === "asistire",
    ).length,
    followingByMe: profile.followingByMe,
    suspended: !!profile.suspended,
    posts: profile.posts,
    reels: profile.reels.map((reel) => ({
      id: reel.id,
      title: reel.title,
      category: reel.category,
      ai: reel.ai,
      poster: reel.poster,
      dur: reel.dur,
      ts: reel.ts,
      views: reel.views,
      likes: reel.likes,
    })),
    hackathons: profile.hackathons,
    achievements: profile.achievements,
    partialError: "",
  };
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="stat">
      <b>{value.toLocaleString("es-MX")}</b>
      <span>{label}</span>
    </div>
  );
}

export function PublicProfileView({
  handle,
  demo,
}: {
  handle: string;
  demo: DemoData | null;
}) {
  const router = useRouter();
  const configured = isSupabaseConfigured();
  const { user, loading: sessionLoading } = useSessionUser();
  const demoData = useMemo(
    () => (demo ? demoToPublic(demo, handle) : null),
    [demo, handle],
  );
  const [data, setData] = useState<PublicProfileData | null>(demoData);
  const [loading, setLoading] = useState(!demo && configured);
  const [notFound, setNotFound] = useState(!!demo && !demoData);
  const [error, setError] = useState(
    !demo && !configured
      ? "No hay conexión con el servidor para cargar este perfil. Revisa tu conexión e inténtalo de nuevo."
      : "",
  );
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<Tab>("posts");
  const [following, setFollowing] = useState(demoData?.followingByMe ?? false);
  const [followers, setFollowers] = useState(demoData?.followers ?? 0);
  const [followBusy, setFollowBusy] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const isOwn = !!data && (demo ? data.handle === demo.profile.handle : user?.id === data.id);

  useEffect(() => {
    if (!isOwn) return;
    router.replace(demo ? "/perfil?demo=1" : "/perfil");
  }, [demo, isOwn, router]);

  useEffect(() => {
    if (demo) return;
    if (!configured || sessionLoading) return;

    let alive = true;

    (async () => {
      const supabase = createClient();
      const baseColumns =
        "id,handle,display_name,bio,avatar_color,avatar_url,headline,city,school,team,skills,availability,availability_message,status,cover_color,account_type,visibility,founder_rank,plan,banner_url,created_at";
      const pattern = escapeLike(handle.toLowerCase());
      let profileResult = await supabase
        .from("profiles")
        .select(`${baseColumns},banned_until`)
        .ilike("handle", pattern)
        .maybeSingle();
      /* Antes de la migración 015 no existe banned_until. */
      if (profileResult.error) {
        profileResult = await supabase
          .from("profiles")
          .select(baseColumns)
          .ilike("handle", pattern)
          .maybeSingle();
      }
      if (!alive) return;
      if (profileResult.error) {
        setError("No se pudo cargar el perfil. Revisa tu conexión e inténtalo de nuevo.");
        setLoading(false);
        return;
      }
      const profile = profileResult.data as unknown as ProfileRow | null;
      if (!profile) {
        setNotFound(true);
        setLoading(false);
        return;
      }

      const suspended =
        profile.banned_until === "infinity" ||
        (!!profile.banned_until && Date.parse(profile.banned_until) > Date.now());
      const visibility =
        profile.visibility === "private" || profile.visibility === "companies"
          ? profile.visibility
          : "public";
      const own = user?.id === profile.id;
      const canSeeContent = !suspended && (visibility !== "private" || own);
      const partial: string[] = [];

      let followingByMe = false;
      if (user && !own) {
        const { data: followRow, error: followError } = await supabase
          .from("follows")
          .select("id")
          .eq("follower_id", user.id)
          .eq("following_id", profile.id)
          .maybeSingle();
        if (followError) partial.push("tu seguimiento");
        else followingByMe = !!followRow;
      }

      let posts: DemoPost[] = [];
      let postsCount = 0;
      let followersCount = 0;
      let followingCount = 0;
      let reels: PublicReel[] = [];
      let reelsCount = 0;
      let hackathons: DemoPublicHackathon[] = [];
      const achievements: DemoPublicAchievement[] = [];

      if (canSeeContent) {
        const [
          postsResult,
          postsCountResult,
          followersResult,
          followingResult,
          reelsResult,
          reelsCountResult,
          attendanceResult,
        ] = await Promise.all([
          supabase
            .from("posts")
            .select(
              "id,author_id,body,post_type,category,image_url,parent_id,repost_of_id,quote_of_id,page_id,created_at,updated_at",
            )
            .eq("author_id", profile.id)
            .order("created_at", { ascending: false })
            .limit(100),
          supabase
            .from("posts")
            .select("id", { count: "exact", head: true })
            .eq("author_id", profile.id)
            .is("parent_id", null),
          supabase
            .from("follows")
            .select("id", { count: "exact", head: true })
            .eq("following_id", profile.id),
          supabase
            .from("follows")
            .select("id", { count: "exact", head: true })
            .eq("follower_id", profile.id),
          supabase
            .from("reels")
            .select(
              "id,title,category,poster_url,duration_seconds,ai_generated,created_at",
            )
            .eq("author_id", profile.id)
            .order("created_at", { ascending: false })
            .limit(24),
          supabase
            .from("reels")
            .select("id", { count: "exact", head: true })
            .eq("author_id", profile.id),
          supabase
            .from("hackathon_attendance")
            .select("hackathon_id,status")
            .eq("user_id", profile.id),
        ]);
        if (!alive) return;

        if (postsResult.error) partial.push("las publicaciones");
        else posts = ((postsResult.data ?? []) as unknown as Post[]).map(serverPostToDemo);

        if (postsCountResult.error) partial.push("el conteo de publicaciones");
        else postsCount = postsCountResult.count ?? posts.filter((post) => !post.parentId).length;

        if (followersResult.error) partial.push("los seguidores");
        else followersCount = followersResult.count ?? 0;

        if (followingResult.error) partial.push("a quién sigue");
        else followingCount = followingResult.count ?? 0;

        if (reelsCountResult.error) partial.push("el conteo de reels");
        else reelsCount = reelsCountResult.count ?? 0;

        if (reelsResult.error) {
          partial.push("los reels");
        } else {
          const reelRows = (reelsResult.data ?? []) as {
            id: string;
            title: string;
            category: string;
            poster_url: string | null;
            duration_seconds: number | null;
            ai_generated: boolean;
            created_at: string;
          }[];
          reels = await Promise.all(
            reelRows.map(async (reel) => {
              const [viewsResult, likesResult] = await Promise.all([
                supabase
                  .from("reel_views")
                  .select("id", { count: "exact", head: true })
                  .eq("reel_id", reel.id),
                supabase
                  .from("reel_likes")
                  .select("id", { count: "exact", head: true })
                  .eq("reel_id", reel.id),
              ]);
              return {
                id: reel.id,
                title: reel.title || "Reel sin título",
                category: reel.category || "General",
                ai: reel.ai_generated,
                poster: reel.poster_url ?? "",
                dur: formatDuration(reel.duration_seconds),
                ts: Date.parse(reel.created_at),
                views: viewsResult.count ?? 0,
                likes: likesResult.count ?? 0,
              };
            }),
          );
          if (!alive) return;
        }

        if (attendanceResult.error) {
          /* La 013 puede no estar aplicada todavía: no se inventa asistencia. */
          partial.push("la asistencia a hackatones");
        } else {
          const attendance = (attendanceResult.data ?? []) as {
            hackathon_id: string;
            status: "asistire" | "interesa";
          }[];
          if (attendance.length > 0) {
            const { data: hackathonRows, error: hackathonsError } = await supabase
              .from("hackathons")
              .select("id,title,starts_at")
              .in(
                "id",
                attendance.map((row) => row.hackathon_id),
              );
            if (!alive) return;
            if (hackathonsError) {
              partial.push("los hackatones próximos");
            } else {
              const byId = new Map(
                (
                  (hackathonRows ?? []) as {
                    id: string;
                    title: string;
                    starts_at: string | null;
                  }[]
                ).map((hackathon) => [hackathon.id, hackathon]),
              );
              const now = Date.now();
              hackathons = attendance
                .map((row) => {
                  const hackathon = byId.get(row.hackathon_id);
                  if (!hackathon) return null;
                  const starts = hackathon.starts_at
                    ? Date.parse(hackathon.starts_at)
                    : null;
                  if (starts !== null && starts < now - 86400000) return null;
                  return {
                    id: hackathon.id,
                    title: hackathon.title,
                    dateLabel: dateLabel(hackathon.starts_at),
                    place: "",
                    status: row.status,
                    starts: starts ?? Number.MAX_SAFE_INTEGER,
                  };
                })
                .filter(
                  (
                    item,
                  ): item is DemoPublicHackathon & { starts: number } => item !== null,
                )
                .sort((a, b) => a.starts - b.starts)
                .map((hackathon) => ({
                    id: hackathon.id,
                    title: hackathon.title,
                    dateLabel: hackathon.dateLabel,
                    place: hackathon.place,
                    status: hackathon.status,
                  }));
            }
          }
        }
      }

      if (!alive) return;
      const next: PublicProfileData = {
        id: profile.id,
        handle: profile.handle,
        name: profile.display_name || profile.handle,
        bio: profile.bio,
        headline: profile.headline,
        city: profile.city,
        school: profile.school,
        team: profile.team,
        skills: normalizeSkills(profile.skills),
        accountType: ACCOUNT_TYPE_LABELS[profile.account_type] ?? "Personal",
        status: profile.availability || profile.status || "Disponible",
        statusMsg: profile.availability_message,
        planLabel: planIdToLabel(profile.plan),
        color: profile.avatar_color,
        photo: profile.avatar_url ?? "",
        banner: profile.banner_url ?? "",
        bannerColor: profile.cover_color,
        visibility,
        founderRank: profile.founder_rank,
        /* XP, racha y soluciones CTF de otra cuenta no son legibles
           con la RLS actual (ctf_solves/activity_days son solo del
           dueño) y profiles.xp/streak_days no se mantienen: se
           omiten en vez de mostrar ceros falsos. */
        xp: null,
        streak: null,
        joinedLabel: joinedLabel(profile.created_at),
        postsCount,
        followers: followersCount,
        followingCount,
        ctfSolves: null,
        reelsCount,
        upcomingHackathons: hackathons.filter(
          (hackathon) => hackathon.status === "asistire",
        ).length,
        followingByMe,
        suspended,
        posts,
        reels,
        hackathons,
        achievements,
        partialError: partial.length
          ? `Algunos datos no se pudieron cargar (${partial.join(", ")}). El resto del perfil sí es real.`
          : "",
      };
      setData(next);
      setFollowing(next.followingByMe);
      setFollowers(next.followers);
      setLoading(false);
    })().catch(() => {
      if (!alive) return;
      setError("No se pudo cargar el perfil. Revisa tu conexión e inténtalo de nuevo.");
      setLoading(false);
    });

    return () => {
      alive = false;
    };
  }, [configured, demo, handle, reloadNonce, sessionLoading, user]);

  async function toggleFollow() {
    if (!data || followBusy || isOwn) return;
    const next = !following;
    if (demo) {
      setFollowing(next);
      setFollowers((count) => Math.max(0, count + (next ? 1 : -1)));
      setNotice(
        next
          ? `Ahora sigues a @${data.handle} en esta demostración.`
          : `Dejaste de seguir a @${data.handle} en esta demostración.`,
      );
      return;
    }
    if (!user) {
      router.push(loginHref(`/perfil/${data.handle}`));
      return;
    }
    setFollowBusy(true);
    setNotice("");
    setFollowing(next);
    setFollowers((count) => Math.max(0, count + (next ? 1 : -1)));
    const supabase = createClient();
    const result = next
      ? await supabase
          .from("follows")
          .insert({ follower_id: user.id, following_id: data.id })
      : await supabase
          .from("follows")
          .delete()
          .eq("follower_id", user.id)
          .eq("following_id", data.id);
    setFollowBusy(false);
    if (result.error) {
      setFollowing(!next);
      setFollowers((count) => Math.max(0, count + (next ? -1 : 1)));
      setNotice("No se pudo actualizar el seguimiento. Inténtalo de nuevo.");
      return;
    }
    setNotice(next ? `Ahora sigues a @${data.handle}.` : `Dejaste de seguir a @${data.handle}.`);
  }

  const [messageBusy, setMessageBusy] = useState(false);

  async function openMessage() {
    if (!data || messageBusy) return;
    if (demo) {
      router.push("/mensajes?demo=1");
      return;
    }
    if (!user) {
      router.push(loginHref(`/perfil/${data.handle}`));
      return;
    }
    setMessageBusy(true);
    setNotice("");
    const { error } = await createClient().rpc("create_dm", {
      p_other_id: data.id,
    });
    setMessageBusy(false);
    if (error) {
      setNotice(
        `No se pudo abrir la conversación desde aquí. Entra a Mensajes y usa «+ Nueva» con @${data.handle}.`,
      );
      return;
    }
    router.push("/mensajes");
  }

  async function shareProfile() {
    if (!data) return;
    const url = `${window.location.origin}/perfil/${data.handle}${demo ? "?demo=1" : ""}`;
    const text = `Perfil de @${data.handle} en HackRadar`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "HackRadar", text, url });
        return;
      } catch {
        /* Cancelar el diálogo no es un error. */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Enlace del perfil copiado.");
    } catch {
      setNotice(url);
    }
  }

  if (notFound) return <NotFoundView />;

  if (loading && !data) {
    return (
      <Card>
        <p className="hint" role="status" style={{ margin: 0 }}>
          Cargando perfil…
        </p>
        <div aria-hidden="true" style={{ display: "grid", gap: ".7rem", marginTop: "1rem" }}>
          <div style={{ height: 120, borderRadius: 12, background: "var(--surface-2)" }} />
          <div style={{ height: 18, width: "55%", borderRadius: 999, background: "var(--surface-2)" }} />
          <div style={{ height: 14, width: "80%", borderRadius: 999, background: "var(--surface-2)" }} />
        </div>
      </Card>
    );
  }

  if (error && !data) {
    return (
      <EmptyState
        icon="👤"
        title="No se pudo cargar este perfil"
        text={error}
        action={{
          label: "Intentar de nuevo",
          onClick: () => {
            setLoading(true);
            setError("");
            setNotFound(false);
            setReloadNonce((n) => n + 1);
          },
        }}
        secondaryAction={{ label: "Explorar personas", href: "/explorar" }}
      />
    );
  }

  if (!data) return <NotFoundView />;

  if (isOwn) {
    return (
      <Card>
        <h1 style={{ fontSize: "1.25rem" }}>Este es tu perfil</h1>
        <p style={{ color: "var(--ink2)" }}>
          Te llevamos a Mi perfil, donde puedes ver cómo queda y editarlo desde Ajustes.
        </p>
        <Button href={demo ? "/perfil?demo=1" : "/perfil"} variant="accent">
          Ir a mi perfil
        </Button>
      </Card>
    );
  }

  if (data.suspended) {
    return (
      <>
        <p style={{ margin: "0 0 .8rem" }}>
          <Link href={demo ? "/explorar?demo=1" : "/explorar"}>← Explorar personas</Link>
        </p>
        <Card>
          <h1 style={{ fontSize: "1.25rem" }}>Cuenta no disponible</h1>
          <p style={{ color: "var(--muted)", overflowWrap: "anywhere" }}>@{data.handle}</p>
          <p className="notice" role="status">
            <b>Cuenta suspendida.</b> Su contenido no se muestra mientras la
            suspensión esté activa.
          </p>
          <Button href={demo ? "/explorar?demo=1" : "/explorar"} variant="ghost">
            Explorar personas
          </Button>
        </Card>
      </>
    );
  }

  const rank = data.xp === null ? null : rankInfo(data.xp);
  const level = data.xp === null ? null : levelInfo(data.xp);
  const isPrivate = data.visibility === "private";
  const topLevelPosts = data.posts.filter((post) => !post.parentId);
  const exploreHref = demo ? "/explorar?demo=1" : "/explorar";
  const reelsHref = demo ? "/reels?demo=1" : "/reels";

  return (
    <>
      <p style={{ margin: "0 0 .8rem" }}>
        <Link href={exploreHref}>← Explorar personas</Link>
      </p>

      <Card>
        <ProfileBanner photo={data.banner} color={data.bannerColor} design="rejilla" />
        <div
          style={{
            marginTop: "-2rem",
            padding: "0 .35rem",
            position: "relative",
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: ".8rem",
            flexWrap: "wrap",
          }}
        >
          <Avatar name={data.name} photo={data.photo} color={data.color} size="lg" />
          {!data.suspended ? (
            <div className="form-actions" style={{ margin: 0 }}>
              <Button
                variant={following ? "ghost" : "accent"}
                onClick={() => void toggleFollow()}
                disabled={followBusy}
                ariaPressed={following}
              >
                {followBusy ? "Guardando…" : following ? "Dejar de seguir" : "Seguir"}
              </Button>
              <Button variant="ghost" disabled={messageBusy} onClick={() => void openMessage()}>
                <Icon name="chat" size={16} /> {messageBusy ? "Abriendo…" : "Enviar mensaje"}
              </Button>
            </div>
          ) : null}
        </div>

        <div style={{ marginTop: ".65rem", minWidth: 0 }}>
          <h1 style={{ fontSize: "1.45rem", overflowWrap: "anywhere" }}>{data.name}</h1>
          {data.headline ? (
            <p style={{ margin: ".25rem 0 0", color: "var(--ink2)", overflowWrap: "anywhere" }}>
              {data.headline}
            </p>
          ) : null}
          <p style={{ margin: ".25rem 0 0", color: "var(--muted)", overflowWrap: "anywhere" }}>
            @{data.handle}
            {!isPrivate ? ` · Plan ${data.planLabel}${level ? ` · Nivel ${level.lvl}` : ""}` : ""}
            {data.accountType !== "Personal" ? ` · ${data.accountType}` : ""}
            {data.joinedLabel ? ` · En HackRadar desde ${data.joinedLabel}` : ""}
          </p>
        </div>

        {isPrivate ? (
          <div className="notice" role="status" style={{ marginTop: "1rem" }}>
            <b>Perfil privado.</b> Solo se muestra su identidad básica; sus publicaciones,
            estadísticas y detalles no son públicos.
          </div>
        ) : (
          <>
            {rank || data.founderRank || data.streak !== null || data.visibility === "companies" ? (
              <div className="chips" style={{ marginTop: ".8rem" }}>
                {rank ? (
                  <span className={`rank-badge${rank.isTop ? " top" : ""}`}>{rank.cur.name}</span>
                ) : null}
                {data.founderRank ? <span className="tag accent">{data.founderRank}</span> : null}
                {data.streak !== null ? (
                  <span className="tag">
                    <Icon name="flame" size={14} /> Racha de {plural(data.streak, "día", "días")}
                  </span>
                ) : null}
                {data.visibility === "companies" ? (
                  <span className="tag">Visible para empresas</span>
                ) : null}
              </div>
            ) : null}

            <div
              style={{
                marginTop: ".7rem",
                display: "flex",
                alignItems: "center",
                gap: ".45rem",
                flexWrap: "wrap",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  background: "var(--blue)",
                  flex: "none",
                }}
              />
              <b style={{ fontSize: ".92rem" }}>{data.status}</b>
              {data.statusMsg ? (
                <span style={{ color: "var(--ink2)", fontSize: ".92rem" }}>— {data.statusMsg}</span>
              ) : null}
            </div>

            {data.bio ? (
              <p style={{ color: "var(--ink2)", margin: ".8rem 0 0", overflowWrap: "anywhere" }}>
                {data.bio}
              </p>
            ) : null}

            {data.team || data.city || data.school || data.skills.length > 0 ? (
              <div
                style={{
                  marginTop: ".85rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: ".4rem",
                  fontSize: ".92rem",
                  color: "var(--ink2)",
                }}
              >
                {data.team ? (
                  <span style={{ display: "flex", gap: ".45rem", alignItems: "center" }}>
                    <Icon name="users" size={16} /> Equipo: {data.team}
                  </span>
                ) : null}
                {data.city ? (
                  <span style={{ display: "flex", gap: ".45rem", alignItems: "center" }}>
                    <Icon name="pin" size={16} /> {data.city}
                  </span>
                ) : null}
                {data.school ? (
                  <span style={{ display: "flex", gap: ".45rem", alignItems: "center" }}>
                    <Icon name="school" size={16} /> {data.school}
                  </span>
                ) : null}
                {data.skills.length > 0 ? (
                  <span style={{ display: "flex", gap: ".45rem", alignItems: "flex-start" }}>
                    <span style={{ flex: "none", marginTop: 2 }}>
                      <Icon name="zap" size={16} />
                    </span>
                    <span className="chips">
                      {data.skills.map((skill) => (
                        <span key={skill} className="tag">
                          {skill}
                        </span>
                      ))}
                    </span>
                  </span>
                ) : null}
              </div>
            ) : null}

            {rank && data.xp !== null ? (
              <>
                <p style={{ fontSize: ".9rem", fontWeight: 600, margin: "1rem 0 0" }}>
                  {rank.cur.name} · {data.xp.toLocaleString("es-MX")} XP
                  {rank.next ? ` · faltan ${rank.next.xp - data.xp} XP para ${rank.next.name}` : " · estatus máximo"}
                </p>
                <div
                  className="xpbar"
                  role="progressbar"
                  aria-label={`Progreso de rango de ${data.name}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={rank.pct}
                >
                  <i style={{ width: `${rank.pct}%` }} />
                </div>
              </>
            ) : null}
          </>
        )}

        <div className="form-actions" style={{ marginTop: "1rem" }}>
          <Button size="small" variant="ghost" onClick={() => void shareProfile()}>
            <Icon name="share" size={15} /> Compartir perfil
          </Button>
          <ReportButton
            label="Reportar cuenta"
            small={false}
            target={{
              targetType: "user",
              targetId: data.id,
              targetUserId: data.id,
              snapshot: `Cuenta @${data.handle} (${data.name})`,
              targetLabel: `@${data.handle}`,
            }}
          />
        </div>
        {notice ? (
          <p className="notice" role="status">
            {notice}
          </p>
        ) : null}
        {data.partialError ? (
          <p className="notice" role="status">
            {data.partialError}
          </p>
        ) : null}
      </Card>

      {!data.suspended && !isPrivate ? (
        <>
          <Card>
            <h2 style={{ fontSize: "1rem", marginBottom: ".75rem" }}>Actividad en HackRadar</h2>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(7.25rem, 1fr))",
                gap: ".5rem",
              }}
            >
              <Stat value={data.postsCount} label="Publicaciones" />
              <Stat value={followers} label="Seguidores" />
              <Stat value={data.followingCount} label="Siguiendo" />
              {data.ctfSolves !== null ? (
                <Stat value={data.ctfSolves} label="Retos CTF" />
              ) : null}
              <Stat value={data.reelsCount} label="Reels" />
              <Stat value={data.upcomingHackathons} label="Hackatones próximos" />
            </div>
          </Card>

          <Card>
            <div
              className="chips"
              role="group"
              aria-label="Contenido del perfil"
              style={{ marginBottom: ".8rem" }}
            >
              {(
                [
                  ["posts", `Publicaciones (${topLevelPosts.length})`],
                  ["reels", `Reels (${data.reels.length})`],
                  ["logros", `Logros (${data.achievements.length + data.hackathons.length + (data.founderRank ? 1 : 0)})`],
                ] as [Tab, string][]
              ).map(([id, label]) => (
                <Button
                  key={id}
                  size="small"
                  variant={tab === id ? "accent" : "ghost"}
                  ariaPressed={tab === id}
                  onClick={() => setTab(id)}
                >
                  {label}
                </Button>
              ))}
            </div>

            {tab === "posts" ? (
              topLevelPosts.length > 0 ? (
                topLevelPosts.map((post) => (
                  <PostCard
                    key={post.id}
                    post={post}
                    authorName={data.name}
                    authorHandle={data.handle}
                    authorColor={data.color}
                    authorPhoto={data.photo}
                    authorId={data.id}
                    posts={data.posts}
                    canManage={false}
                    readOnly={!demo}
                  />
                ))
              ) : (
                <EmptyState
                  icon="📝"
                  title="Todavía no publica nada"
                  text={`Cuando @${data.handle} publique en Inicio, sus publicaciones aparecerán aquí.`}
                  action={{ label: "Explorar personas", href: exploreHref }}
                  secondaryAction={{ label: "Ir a Inicio", href: demo ? "/?demo=1" : "/" }}
                />
              )
            ) : null}

            {tab === "reels" ? (
              data.reels.length > 0 ? (
                <div className="reel-strip" aria-label={`Reels de ${data.name}`}>
                  {data.reels.map((reel) => (
                    <Link key={reel.id} href={reelsHref} className="reel-card">
                      {reel.poster ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={reel.poster} alt={`Portada del reel: ${reel.title}`} />
                      ) : (
                        <span
                          aria-hidden="true"
                          style={{
                            display: "flex",
                            minHeight: "8rem",
                            alignItems: "center",
                            justifyContent: "center",
                            background: "var(--surface-2)",
                            color: "var(--muted)",
                          }}
                        >
                          Sin portada
                        </span>
                      )}
                      <span className="body">
                        <b>{reel.title}</b>
                        <span>
                          {reel.category}
                          {reel.dur ? ` · ${reel.dur}` : ""} · {plural(reel.views, "vista", "vistas")} ·{" "}
                          {plural(reel.likes, "me gusta", "me gusta")} · {timeAgo(reel.ts)}
                        </span>
                        <br />
                        {reel.ai ? (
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
                  title="Sin reels todavía"
                  text={`Cuando @${data.handle} suba un reel, aparecerá aquí.`}
                  action={{ label: "Ver Reels", href: reelsHref }}
                />
              )
            ) : null}

            {tab === "logros" ? (
              data.achievements.length > 0 || data.hackathons.length > 0 || data.founderRank ? (
                <div style={{ display: "grid", gap: "1rem" }}>
                  {data.founderRank ? (
                    <div>
                      <h3 style={{ fontSize: "1rem" }}>Rango fundador</h3>
                      <p style={{ color: "var(--ink2)", margin: ".35rem 0 0" }}>
                        <span className="tag accent">{data.founderRank}</span>
                      </p>
                    </div>
                  ) : null}
                  {data.achievements.length > 0 ? (
                    <div>
                      <h3 style={{ fontSize: "1rem" }}>Retos CTF resueltos</h3>
                      {data.achievements.map((achievement) => (
                        <div
                          key={achievement.id}
                          style={{
                            display: "flex",
                            gap: ".6rem",
                            alignItems: "flex-start",
                            padding: ".6rem 0",
                            borderTop: "1px solid var(--border)",
                          }}
                        >
                          <Icon name="award" size={18} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <b style={{ overflowWrap: "anywhere" }}>{achievement.title}</b>
                            <div style={{ color: "var(--muted)", fontSize: ".88rem" }}>
                              {achievement.detail} · {achievement.dateLabel}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {data.hackathons.length > 0 ? (
                    <div>
                      <h3 style={{ fontSize: "1rem" }}>Hackatones próximos</h3>
                      {data.hackathons.map((hackathon) => (
                        <div
                          key={`${hackathon.id}-${hackathon.status}`}
                          style={{
                            display: "flex",
                            gap: ".6rem",
                            alignItems: "center",
                            flexWrap: "wrap",
                            padding: ".6rem 0",
                            borderTop: "1px solid var(--border)",
                          }}
                        >
                          <div style={{ flex: 1, minWidth: "10rem" }}>
                            <b>{hackathon.title}</b>
                            <div style={{ color: "var(--muted)", fontSize: ".88rem" }}>
                              {hackathon.dateLabel}
                              {hackathon.place ? ` · ${hackathon.place}` : ""}
                            </div>
                          </div>
                          <span className={`tag${hackathon.status === "asistire" ? " accent" : ""}`}>
                            {hackathon.status === "asistire" ? "Asistirá" : "Le interesa"}
                          </span>
                        </div>
                      ))}
                      <div className="form-actions">
                        <Button size="small" variant="ghost" href={demo ? "/hackatones?demo=1" : "/hackatones"}>
                          Ver hackatones
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : (
                <EmptyState
                  icon="🏆"
                  title="Sin logros públicos todavía"
                  text="El rango fundador y los hackatones próximos aparecerán aquí cuando existan."
                  action={{ label: "Ver CTF", href: demo ? "/ctf?demo=1" : "/ctf" }}
                  secondaryAction={{
                    label: "Ver hackatones",
                    href: demo ? "/hackatones?demo=1" : "/hackatones",
                  }}
                />
              )
            ) : null}
          </Card>
        </>
      ) : null}
    </>
  );
}
