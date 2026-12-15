/* Mi panel — agente frontend 3.
   Resumen personal de actividad (antes vivía como tarjeta dentro
   de /perfil; aquí es su propia ruta, /panel).
   - Con ?demo=1: los números del fundador (9 publicaciones, 100
     puntos CTF, 1 equipo, 1 hallazgo, 1 expediente, 340 puntos,
     3 referidos) y su actividad reciente.
   - Con sesión y proyecto Supabase: datos reales del usuario —
     sus publicaciones, XP derivada de `ctf_solves`, racha de
     `activity_days`, equipos, hallazgos, referidos y puntos de
     `profiles`. No hay tabla de expedientes en el servidor todavía:
     esa estadística solo aparece en demo.
   - Sin sesión y sin demo: estado vacío con enlace a entrar. */

"use client";

import { useEffect, useState } from "react";
import { Button, Card, EmptyState, SectionHeader } from "@/components/ui";
import { useServerProfile, useSessionUser } from "@/components/useSessionUser";
import { createClient } from "@/lib/supabase/client";
import {
  fetchServerProfileStats,
  isSupabaseConfigured,
  planIdToLabel,
  streakFromActivityDays,
  type ServerProfileStats,
} from "@/components/localProfile";
import type { DemoData } from "@/lib/demo";
import { timeAgo } from "@/lib/demo";
import { levelInfo, rankInfo } from "@/lib/ranks";
import { plural } from "@/components/format";

function Stat({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="stat">
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

export function PanelView({ demo }: { demo: DemoData | null }) {
  const { user, loading } = useSessionUser();
  const configured = isSupabaseConfigured();
  const { profile: serverProfile, loading: serverLoading } = useServerProfile(
    demo ? null : (user?.id ?? null),
  );
  const [stats, setStats] = useState<ServerProfileStats | null>(null);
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

  const ctfPoints = demo
    ? demo.ctfEvents.reduce(
        (sum, ev) =>
          sum + ev.challenges.filter((c) => c.solved).reduce((s, c) => s + c.pts, 0),
        0,
      )
    : 0;
  const writeups = demo ? demo.posts.filter((p) => p.type === "writeup").length : 0;
  const recentPosts = demo ? [...demo.posts].sort((a, b) => b.ts - a.ts).slice(0, 3) : [];

  const stillLoading = !demo && (loading || serverLoading || statsLoading);
  /* Rama del servidor: sesión + proyecto configurado. */
  const server = !demo && configured && !!user && !!serverProfile;
  const serverName =
    serverProfile?.display_name ||
    String(user?.user_metadata?.name ?? user?.email ?? "hacker");
  const serverXp = stats ? stats.xp : (serverProfile?.xp ?? 0);
  const serverStreak = streakFromActivityDays(stats?.activityDates ?? []);
  const serverWriteups = stats
    ? stats.posts.filter((p) => p.post_type === "writeup").length
    : 0;
  const serverRecent = stats ? stats.posts.slice(0, 3) : [];

  return (
    <>
      <SectionHeader
        title="Mi panel"
        desc="Tu resumen personal: actividad, puntos, referidos y tu progreso en HackRadar."
      />

      {stillLoading ? (
        <Card>
          <p role="status" style={{ margin: 0, color: "var(--muted)" }}>Cargando tu panel…</p>
        </Card>
      ) : demo ? (
        <>
          <Card>
            <div
              style={{
                display: "flex",
                gap: ".8rem",
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <div style={{ flex: 1, minWidth: "11rem" }}>
                <h3 style={{ fontSize: "1rem" }}>
                  {demo.profile.name} · Nivel {levelInfo(demo.xp).lvl}
                </h3>
                <p style={{ margin: ".25rem 0 0", color: "var(--ink2)", fontSize: ".9rem" }}>
                  {rankInfo(demo.xp).cur.name} · {demo.xp} XP · racha de {plural(demo.streak.count, "día", "días")} · plan {demo.profile.plan}
                </p>
              </div>
              <span
                className={`rank-badge${rankInfo(demo.xp).isTop ? " top" : ""}`}
              >
                {rankInfo(demo.xp).cur.name}
              </span>
            </div>
            <div className="stat-row" style={{ marginTop: ".75rem" }}>
              <Stat value={demo.posts.length} label="Publicaciones" />
              <Stat value={writeups} label="Writeups" />
              <Stat value={ctfPoints} label="Puntos CTF" />
              <Stat value={demo.teams.length} label="Equipos" />
            </div>
            <div className="stat-row" style={{ marginTop: ".5rem" }}>
              <Stat value={demo.cves.length} label="Hallazgos" />
              <Stat value={demo.expedientes.length} label="Expedientes" />
              <Stat value={demo.referrals} label="Referidos" />
              <Stat value={demo.points} label="Puntos" />
            </div>
            <p style={{ margin: ".8rem 0 0", fontSize: ".92rem", color: "var(--ink2)" }}>
              Tienes <b style={{ color: "var(--text)" }}>{plural(demo.points, "punto", "puntos")}</b>{" "}
              canjeables en Planes, <b style={{ color: "var(--text)" }}>{plural(demo.referralsPaid, "referido que pagó", "referidos que pagaron")}</b> y tu código de referido es{" "}
              <b className="mono" style={{ color: "var(--text)" }}>
                {demo.refCode}
              </b>
              .
            </p>
            <div className="form-actions">
              <Button href="/planes?demo=1" size="small">
                Ver Planes y canjes
              </Button>
              <Button href="/perfil?demo=1" size="small" variant="ghost">
                Ver mi perfil
              </Button>
            </div>
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Actividad reciente</h3>
            {recentPosts.length ? (
              recentPosts.map((p) => (
                <div
                  key={p.id}
                  style={{
                    borderTop: "1px solid var(--border)",
                    padding: ".6rem 0",
                    fontSize: ".92rem",
                  }}
                >
                  <p style={{ margin: 0 }}>
                    {p.text.length > 160 ? `${p.text.slice(0, 160)}…` : p.text || "Repost"}
                  </p>
                  <span style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
                    {timeAgo(p.ts)} · {p.category}
                  </span>
                </div>
              ))
            ) : (
              <p className="hint">Sin actividad reciente.</p>
            )}
            <div className="form-actions">
              <Button href="/?demo=1" size="small" variant="ghost">
                Ir al muro
              </Button>
              <Button href="/ctf?demo=1" size="small" variant="ghost">
                Resolver retos
              </Button>
            </div>
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Accesos rápidos</h3>
            <div className="form-actions">
              <Button href="/guardados?demo=1" size="small" variant="ghost">
                Guardados
              </Button>
              <Button href="/expedientes?demo=1" size="small" variant="ghost">
                Expedientes
              </Button>
              <Button href="/aprender?demo=1" size="small" variant="ghost">
                Aprender
              </Button>
              <Button href="/ajustes?demo=1" size="small" variant="ghost">
                Ajustes
              </Button>
            </div>
          </Card>
        </>
      ) : server ? (
        <>
          {stats?.error ? <p className="notice" role="status">{stats.error}</p> : null}
          <Card>
            <div
              style={{
                display: "flex",
                gap: ".8rem",
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <div style={{ flex: 1, minWidth: "11rem" }}>
                <h3 style={{ fontSize: "1rem" }}>
                  {serverName} · Nivel {levelInfo(serverXp).lvl}
                </h3>
                <p style={{ margin: ".25rem 0 0", color: "var(--ink2)", fontSize: ".9rem" }}>
                  {rankInfo(serverXp).cur.name} · {serverXp} XP · racha de{" "}
                  {plural(serverStreak.count, "día", "días")} · plan{" "}
                  {planIdToLabel(serverProfile?.plan ?? "free")}
                </p>
              </div>
              <span
                className={`rank-badge${rankInfo(serverXp).isTop ? " top" : ""}`}
              >
                {rankInfo(serverXp).cur.name}
              </span>
            </div>
            <div className="stat-row" style={{ marginTop: ".75rem" }}>
              <Stat value={stats?.posts.length ?? 0} label="Publicaciones" />
              <Stat value={serverWriteups} label="Writeups" />
              <Stat value={serverXp} label="Puntos CTF" />
              <Stat value={stats?.teamsCount ?? 0} label="Equipos" />
            </div>
            <div className="stat-row" style={{ marginTop: ".5rem" }}>
              <Stat value={stats?.findingsCount ?? 0} label="Hallazgos" />
              <Stat value={stats?.referrals ?? 0} label="Referidos" />
              <Stat value={serverProfile?.points ?? 0} label="Puntos" />
            </div>
            <p style={{ margin: ".8rem 0 0", fontSize: ".92rem", color: "var(--ink2)" }}>
              Tienes{" "}
              <b style={{ color: "var(--text)" }}>
                {plural(serverProfile?.points ?? 0, "punto", "puntos")}
              </b>{" "}
              canjeables en Planes,{" "}
              <b style={{ color: "var(--text)" }}>
                {plural(stats?.referralsPaid ?? 0, "referido que pagó", "referidos que pagaron")}
              </b>
              {serverProfile?.referral_code ? (
                <>
                  {" "}y tu código de referido es{" "}
                  <b className="mono" style={{ color: "var(--text)" }}>
                    {serverProfile.referral_code}
                  </b>
                </>
              ) : null}
              .
            </p>
            <div className="form-actions">
              <Button href="/planes" size="small">
                Ver Planes y canjes
              </Button>
              <Button href="/perfil" size="small" variant="ghost">
                Ver mi perfil
              </Button>
            </div>
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Actividad reciente</h3>
            {serverRecent.length ? (
              serverRecent.map((p) => (
                <div
                  key={p.id}
                  style={{
                    borderTop: "1px solid var(--border)",
                    padding: ".6rem 0",
                    fontSize: ".92rem",
                  }}
                >
                  <p style={{ margin: 0 }}>
                    {p.body.length > 160 ? `${p.body.slice(0, 160)}…` : p.body}
                  </p>
                  <span style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
                    {timeAgo(new Date(p.created_at).getTime())} · {p.category || "General"}
                  </span>
                </div>
              ))
            ) : (
              <p className="hint">Sin actividad reciente.</p>
            )}
            <div className="form-actions">
              <Button href="/" size="small" variant="ghost">
                Ir al muro
              </Button>
              <Button href="/ctf" size="small" variant="ghost">
                Resolver retos
              </Button>
            </div>
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Accesos rápidos</h3>
            <div className="form-actions">
              <Button href="/guardados" size="small" variant="ghost">
                Guardados
              </Button>
              <Button href="/expedientes" size="small" variant="ghost">
                Expedientes
              </Button>
              <Button href="/aprender" size="small" variant="ghost">
                Aprender
              </Button>
              <Button href="/ajustes" size="small" variant="ghost">
                Ajustes
              </Button>
            </div>
          </Card>
        </>
      ) : user ? (
        <>
          <Card>
            <h3 style={{ fontSize: "1rem" }}>
              Hola, {String(user.user_metadata?.name ?? user.email ?? "hacker")}
            </h3>
            <p style={{ margin: ".35rem 0 0", color: "var(--ink2)", fontSize: ".92rem" }}>
              Tu cuenta está lista, pero todavía no hay actividad registrada: los
              contadores se llenan cuando publiques, resuelvas retos o participes en
              la comunidad. La actividad real se guarda cuando el backend esté
              conectado.
            </p>
            <div className="stat-row" style={{ marginTop: ".75rem" }}>
              <Stat value={0} label="Publicaciones" />
              <Stat value={0} label="Writeups" />
              <Stat value={0} label="Puntos CTF" />
              <Stat value={0} label="Equipos" />
            </div>
            <div className="stat-row" style={{ marginTop: ".5rem" }}>
              <Stat value={0} label="Hallazgos" />
              <Stat value={0} label="Expedientes" />
              <Stat value={0} label="Referidos" />
              <Stat value={0} label="Puntos" />
            </div>
            <div className="form-actions">
              <Button href="/" size="small" variant="accent">
                Escribir mi primera publicación
              </Button>
              <Button href="/perfil" size="small" variant="ghost">
                Ver mi perfil
              </Button>
            </div>
          </Card>
        </>
      ) : (
        <EmptyState
          icon="📊"
          title="Aún no has iniciado sesión"
          text="Crea tu cuenta o inicia sesión para ver tu panel de actividad."
          action={{ label: "Iniciar sesión", href: "/login?next=/panel" }}
          secondaryAction={{ label: "Explorar la comunidad", href: "/explorar" }}
        />
      )}
    </>
  );
}
