/* Explorar: buscador de personas, publicaciones, comunidades, páginas
   y reels; Tendencias con #hashtags reales y Temas del momento por
   categoría. Misma conducta que la app vieja (su vista "Descubrir",
   hoy "Explorar"): 
   - Las tendencias se calculan SOLO de publicaciones reales (las
     #etiquetas que la comunidad sí usó) y los temas de la actividad
     real; nada de tendencias falsas.
   - Tocar una etiqueta o un tema busca eso.
   - Las personas son las cuentas de este dispositivo, a quienes se
     sigue y los miembros de los equipos (en demo: el fundador, @fati
     y DevSecurityMX seguidos, y el equipo 0xReversers).
   Sin demo todo arranca vacío, con frases honestas. */

"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar, Button, Card, EmptyState } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { BackendNotice } from "@/components/BackendNotice";
import { ReportButton } from "@/components/ReportButton";
import { ProfileLink } from "@/components/ProfileLink";
import { getDemoPublicProfiles } from "@/lib/demoProfiles";
import type { DemoData } from "@/lib/demo";
import { timeAgo } from "@/lib/demo";
import { plural } from "@/components/format";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import { extractHashtags } from "@/components/HomeContent";

interface PersonRow {
  name: string;
  sub: string;
  handle?: string;
}

function hashtagCounts(demo: DemoData | null): { tag: string; n: number }[] {
  if (!demo) return [];
  const map = new Map<string, number>();
  const scan = (text: string) => {
    const m = text.match(/#[0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ_]+/g) ?? [];
    for (const h of m) {
      const k = h.toLowerCase();
      map.set(k, (map.get(k) ?? 0) + 1);
    }
  };
  demo.posts.forEach((p) => scan(p.text));
  demo.reels.forEach((r) => scan(r.title));
  demo.communities.forEach((c) => c.posts.forEach((p) => scan(p.text)));
  return [...map.entries()]
    .map(([tag, n]) => ({ tag, n }))
    .sort((a, b) => b.n - a.n);
}

function categoryCounts(demo: DemoData | null): { cat: string; n: number }[] {
  if (!demo) return [];
  const map = new Map<string, number>();
  demo.posts.forEach((p) => {
    if (p.category) map.set(p.category, (map.get(p.category) ?? 0) + 1);
  });
  demo.reels.forEach((r) => map.set(r.category, (map.get(r.category) ?? 0) + 1));
  return [...map.entries()]
    .map(([cat, n]) => ({ cat, n }))
    .sort((a, b) => b.n - a.n);
}

/* ------------------------- Modo en línea ------------------------- */
/* Tendencias con #hashtags reales de los posts de Supabase, búsqueda
   de personas (profiles) y publicaciones (posts) en el servidor, y
   seguir/dejar de seguir con la tabla follows. Sin sesión la lectura
   sigue siendo pública; seguir redirige a /login. */

interface OnlinePerson {
  id: string;
  name: string;
  handle: string;
  color: string;
}

interface OnlinePostHit {
  id: string;
  authorId: string;
  text: string;
  ts: number;
  authorHandle: string;
  authorName: string;
}

/** Escapa los comodines de LIKE para que la búsqueda sea literal. */
function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

function ExplorarOnline({ initialQuery }: { initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery ?? "");
  const q = query.trim().toLowerCase();
  const { user } = useSessionUser();
  const router = useRouter();
  const [tags, setTags] = useState<{ tag: string; n: number }[]>([]);
  const [topics, setTopics] = useState<{ cat: string; n: number }[]>([]);
  const [people, setPeople] = useState<OnlinePerson[]>([]);
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [followBusy, setFollowBusy] = useState<string | null>(null);
  const [postHits, setPostHits] = useState<OnlinePostHit[]>([]);
  const [peopleHits, setPeopleHits] = useState<OnlinePerson[]>([]);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState("");

  /* Tendencias y personas: una sola carga al entrar. */
  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    (async () => {
      const { data: postRows } = await supabase
        .from("posts")
        .select("body, category")
        .order("created_at", { ascending: false })
        .limit(100);
      if (cancelled) return;
      const tagMap = new Map<string, number>();
      const catMap = new Map<string, number>();
      (((postRows ?? []) as { body: string; category: string }[])).forEach((p) => {
        extractHashtags(p.body).forEach((h) => {
          const k = h.toLowerCase();
          tagMap.set(k, (tagMap.get(k) ?? 0) + 1);
        });
        if (p.category) catMap.set(p.category, (catMap.get(p.category) ?? 0) + 1);
      });
      setTags([...tagMap.entries()].map(([tag, n]) => ({ tag, n })).sort((a, b) => b.n - a.n));
      setTopics([...catMap.entries()].map(([cat, n]) => ({ cat, n })).sort((a, b) => b.n - a.n));

      const { data: profileRows } = await supabase
        .from("profiles_public")
        .select("id, handle, display_name, avatar_color, visibility")
        .order("created_at", { ascending: false })
        .limit(50);
      if (cancelled) return;
      setPeople(
        (((profileRows ?? []) as { id: string; handle: string; display_name: string; avatar_color: string; visibility?: string }[]))
          .filter((p) => p.id !== user?.id && p.visibility !== "private")
          .map((p) => ({
            id: p.id,
            name: p.display_name || p.handle,
            handle: p.handle,
            color: p.avatar_color || "#27272a",
          })),
      );
      if (user) {
        const { data: followRows } = await supabase
          .from("follows")
          .select("following_id")
          .eq("follower_id", user.id);
        if (!cancelled) {
          setFollowingIds(
            new Set((((followRows ?? []) as { following_id: string }[])).map((r) => r.following_id)),
          );
        }
      }
    })().catch(() => {
      if (!cancelled) setNotice("No se pudieron cargar las tendencias. Inténtalo de nuevo.");
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Búsqueda en el servidor (con pausa de 300 ms mientras escribes). */
  useEffect(() => {
    if (!q) return;
    const timer = setTimeout(() => {
      setSearching(true);
      const supabase = createClient();
      const like = `%${escapeLike(q)}%`;
      (async () => {
        const [{ data: postRows }, { data: profileRows }] = await Promise.all([
          supabase
            .from("posts")
            .select("id, body, author_id, created_at")
            .ilike("body", like)
            .order("created_at", { ascending: false })
            .limit(20),
          supabase
            .from("profiles_public")
            .select("id, handle, display_name, avatar_color")
            .or(`handle.ilike.${like},display_name.ilike.${like}`)
            .limit(20),
        ]);
        const posts = ((postRows ?? []) as { id: string; body: string; author_id: string; created_at: string }[]);
        const authorIds = [...new Set(posts.map((p) => p.author_id))];
        const { data: authorRows } = authorIds.length
          ? await supabase.from("profiles_public").select("id, handle, display_name").in("id", authorIds)
          : { data: [] as { id: string; handle: string; display_name: string }[] };
        const authors = new Map(
          (((authorRows ?? []) as { id: string; handle: string; display_name: string }[])).map((a) => [a.id, a]),
        );
        setPostHits(
          posts.map((p) => ({
            id: p.id,
            authorId: p.author_id,
            text: p.body,
            ts: Date.parse(p.created_at),
            authorHandle: authors.get(p.author_id)?.handle ?? "",
            authorName: authors.get(p.author_id)?.display_name ?? "Usuario",
          })),
        );
        setPeopleHits(
          (((profileRows ?? []) as { id: string; handle: string; display_name: string; avatar_color: string }[]))
            .filter((p) => p.id !== user?.id)
            .map((p) => ({
              id: p.id,
              name: p.display_name || p.handle,
              handle: p.handle,
              color: p.avatar_color || "#27272a",
            })),
        );
        setSearching(false);
      })().catch(() => setSearching(false));
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  async function toggleFollow(id: string) {
    if (!user) {
      router.push("/login?next=/explorar");
      return;
    }
    if (followBusy) return;
    setFollowBusy(id);
    const supabase = createClient();
    const following = followingIds.has(id);
    if (following) {
      const { error } = await supabase
        .from("follows")
        .delete()
        .eq("follower_id", user.id)
        .eq("following_id", id);
      if (!error) {
        setFollowingIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    } else {
      const { error } = await supabase
        .from("follows")
        .insert({ follower_id: user.id, following_id: id });
      if (!error) setFollowingIds((prev) => new Set(prev).add(id));
    }
    setFollowBusy(null);
  }

  function personRow(r: OnlinePerson) {
    const following = followingIds.has(r.id);
    return (
      <div
        key={r.id}
        style={{ display: "flex", gap: "0.7rem", alignItems: "center", padding: "0.6rem 0", borderTop: "1px solid var(--border)" }}
      >
        <ProfileLink handle={r.handle} ariaLabel={`Ver perfil de ${r.name}`}>
          <Avatar name={r.name} color={r.color} />
        </ProfileLink>
        <div style={{ flex: 1, minWidth: 0 }}>
          <ProfileLink handle={r.handle}>
            <b style={{ fontSize: "0.95rem" }}>{r.name}</b>
          </ProfileLink>
          <div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
            <ProfileLink handle={r.handle}>@{r.handle}</ProfileLink>
          </div>
        </div>
        <ReportButton
          label="Reportar cuenta"
          target={{
            targetType: "user",
            targetId: r.id,
            targetUserId: r.id,
            snapshot: `Cuenta @${r.handle} (${r.name})`,
            targetLabel: `@${r.handle}`,
          }}
        />
        <Button
          size="small"
          variant={following ? "ghost" : "accent"}
          disabled={followBusy === r.id}
          ariaPressed={following}
          onClick={() => void toggleFollow(r.id)}
        >
          {following ? "Siguiendo" : "Seguir"}
        </Button>
      </div>
    );
  }

  return (
    <div>
      <Card>
        <label htmlFor="discoverSearch">Buscar en HackRadar</label>
        <input
          id="discoverSearch"
          type="search"
          placeholder="Personas, publicaciones, #etiquetas…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <p className="hint">
          Busca entre las cuentas de la comunidad y sus publicaciones. Las
          tendencias salen de las #etiquetas que la comunidad sí usó.
        </p>
      </Card>
      {notice ? <p className="notice" role="status">{notice}</p> : null}

      {q ? (
        <div aria-live="polite">
          <Card>
            <h3 style={{ fontSize: "1rem" }}>
              Personas · {searching ? "…" : peopleHits.length}
            </h3>
            {peopleHits.length ? (
              peopleHits.map(personRow)
            ) : searching ? (
              <p className="hint" role="status">Buscando…</p>
            ) : (
              <p className="hint">Nadie coincide con «{query.trim()}».</p>
            )}
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>
              Publicaciones · {searching ? "…" : postHits.length}
            </h3>
            {postHits.length ? (
              postHits.map((h) => (
                <div
                  key={h.id}
                  style={{ display: "flex", gap: "0.7rem", alignItems: "flex-start", padding: "0.6rem 0", borderTop: "1px solid var(--border)" }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: "0.92rem" }}>
                      {h.text.length > 220 ? `${h.text.slice(0, 220)}…` : h.text}
                    </div>
                    <div style={{ fontSize: "0.8125rem", color: "var(--muted)", marginTop: "0.2rem" }}>
                      {h.authorHandle ? (
                        <ProfileLink handle={h.authorHandle}>@{h.authorHandle}</ProfileLink>
                      ) : (
                        h.authorName
                      )}{" "}
                      · {timeAgo(h.ts)}
                    </div>
                  </div>
                  <ReportButton target={{ targetType: "post", targetId: h.id, targetUserId: h.authorId, snapshot: h.text, targetLabel: h.authorHandle ? `@${h.authorHandle}` : h.authorName }} />
                  <Button size="small" variant="ghost" href="/">
                    Abrir
                  </Button>
                </div>
              ))
            ) : searching ? (
              <p className="hint" role="status">Buscando…</p>
            ) : (
              <p className="hint">Ninguna publicación contiene «{query.trim()}».</p>
            )}
          </Card>
        </div>
      ) : (
        <div>
          <Card>
            <h3 style={{ fontSize: "1rem", display: "flex", gap: "0.4rem", alignItems: "center" }}>
              <Icon name="flame" size={17} /> Tendencias
            </h3>
            {tags.length ? (
              <div>
                <p style={{ fontSize: "0.85rem", fontWeight: 600, margin: "0.6rem 0 0" }}>
                  Etiquetas del momento
                </p>
                <div className="chips" style={{ marginTop: "0.4rem" }}>
                  {tags.slice(0, 10).map((t) => (
                    <button
                      key={t.tag}
                      type="button"
                      className="tag"
                      onClick={() => setQuery(t.tag)}
                      style={{ cursor: "pointer", minHeight: "2.75rem" }}
                    >
                      {t.tag} · {t.n}
                    </button>
                  ))}
                </div>
                <p className="hint">
                  Son las #etiquetas más usadas en las publicaciones reales de
                  la comunidad. Toca una para ver esas publicaciones.
                </p>
              </div>
            ) : (
              <p className="hint" style={{ margin: "0.4rem 0 0" }}>
                Todavía no hay etiquetas en tendencia: aparecerán solas cuando
                las publicaciones usen #etiquetas.
              </p>
            )}
            {topics.length ? (
              <div>
                <p style={{ fontSize: "0.85rem", fontWeight: 600, margin: "0.6rem 0 0" }}>
                  Temas del momento
                </p>
                <div className="chips" style={{ marginTop: "0.4rem" }}>
                  {topics.slice(0, 7).map((t) => (
                    <button
                      key={t.cat}
                      type="button"
                      className="tag"
                      onClick={() => setQuery(t.cat)}
                      style={{ cursor: "pointer", minHeight: "2.75rem" }}
                    >
                      {t.cat} · {t.n}
                    </button>
                  ))}
                </div>
                <p className="hint">
                  Los temas con más publicaciones ahora mismo. Toca uno para
                  buscarlo.
                </p>
              </div>
            ) : null}
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Personas</h3>
            {people.length ? (
              people.map(personRow)
            ) : (
              <div>
                <p className="hint">
                  Por ahora solo estás tú: aquí aparecerán las demás cuentas de
                  la comunidad.
                </p>
                <div className="form-actions">
                  <Button size="small" href="/">Publicar en Inicio</Button>
                  <Button size="small" variant="ghost" href="/comunidades">Ver comunidades</Button>
                </div>
              </div>
            )}
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Comunidades</h3>
            <p className="hint" style={{ margin: "0.4rem 0 0.7rem" }}>
              Las comunidades se exploran desde su propia sección.
            </p>
            <Button size="small" href="/comunidades">
              Ir a Comunidades
            </Button>
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Páginas</h3>
            <p className="hint" style={{ margin: "0.4rem 0 0.7rem" }}>
              Las páginas de empresas y organizaciones se exploran desde su
              propia sección.
            </p>
            <Button size="small" href="/paginas">
              Ir a Páginas
            </Button>
          </Card>
        </div>
      )}
    </div>
  );
}

export function ExplorarContent({
  demo,
  initialQuery,
}: {
  demo: DemoData | null;
  /* Consulta inicial (?q=): la pone el buscador de la columna derecha
     del Inicio; al entrar, la búsqueda arranca sola con ese texto. */
  initialQuery?: string;
}) {
  const [query, setQuery] = useState(initialQuery ?? "");
  const q = query.trim().toLowerCase();

  const people: PersonRow[] = useMemo(() => {
    if (!demo) return [];
    const rows: PersonRow[] = [];
    const seen = new Set<string>();
    const add = (name: string, sub: string, handle?: string) => {
      const key = (handle || `${name}|${sub}`).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      rows.push({ name, sub, handle });
    };
    getDemoPublicProfiles(demo)
      .filter((profile) => !profile.suspended && profile.visibility !== "private")
      .forEach((profile) =>
        add(
          profile.name,
          profile.handle === demo.profile.handle
            ? `@${profile.handle} · Tu cuenta`
            : `@${profile.handle} · ${profile.headline}`,
          profile.handle,
        ),
      );
    demo.following.forEach((f) => {
      if (f.startsWith("@")) add(f.slice(1), "Lo sigues desde Inicio", f.slice(1));
    });
    demo.teams.forEach((t) =>
      t.members.forEach((m) => add(m.name, `${m.role} · Equipo ${t.name}`)),
    );
    return rows;
  }, [demo]);

  const postHits = useMemo(() => {
    if (!demo || !q) return [];
    const hits: { text: string; ts: number; where: string; href: string; authorHandle?: string }[] = [];
    demo.posts.forEach((p) => {
      if (p.text && p.text.toLowerCase().includes(q)) {
        hits.push({
          text: p.text,
          ts: p.ts,
          where: p.pageId ? "Publicación de página" : "Tu muro",
          href: p.pageId ? "/paginas?demo=1" : "/?demo=1",
          authorHandle: p.pageId ? undefined : demo.profile.handle,
        });
      }
    });
    demo.communities.forEach((c) =>
      c.posts.forEach((p) => {
        if (p.text.toLowerCase().includes(q)) {
          hits.push({ text: p.text, ts: p.ts, where: `Comunidad ${c.name}`, href: "/comunidades?demo=1", authorHandle: demo.profile.handle });
        }
      }),
    );
    return hits.sort((a, b) => b.ts - a.ts);
  }, [demo, q]);

  const peopleHits = q ? people.filter((r) => `${r.name} ${r.sub}`.toLowerCase().includes(q)) : [];
  const commHits = q
    ? (demo?.communities ?? []).filter((c) =>
        `${c.name} ${c.topic} ${c.desc}`.toLowerCase().includes(q),
      )
    : [];
  const pageHits = q
    ? (demo?.pages ?? []).filter((p) =>
        `${p.name} ${p.type} ${p.desc}`.toLowerCase().includes(q),
      )
    : [];
  const reelHits = q
    ? (demo?.reels ?? []).filter((r) => `${r.title} ${r.category}`.toLowerCase().includes(q))
    : [];

  const tags = useMemo(() => hashtagCounts(demo), [demo]);
  const temas = useMemo(() => categoryCounts(demo), [demo]);

  /* En línea (Supabase configurado, sin demo): tendencias reales,
     búsqueda en el servidor y follows. */
  const configured = isSupabaseConfigured();
  if (configured && !demo) return <ExplorarOnline initialQuery={initialQuery} />;

  return (
    <div>
      {!demo && !configured ? <BackendNotice /> : null}
      <Card>
        <label htmlFor="discoverSearch">Buscar en HackRadar</label>
        <input
          id="discoverSearch"
          type="search"
          placeholder="Personas, publicaciones, comunidades, #etiquetas…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <p className="hint">
          Busca entre las cuentas de este dispositivo, a quienes sigues, tus equipos, tus
          publicaciones, las de tus comunidades y las comunidades por nombre o tema.
        </p>
      </Card>

      {q ? (
        <div aria-live="polite">
          <Card>
            <h3 style={{ fontSize: "1rem" }}>Personas · {peopleHits.length}</h3>
            {peopleHits.length ? (
              peopleHits.map((r) => (
                <div key={r.name} style={{ display: "flex", gap: "0.7rem", alignItems: "center", padding: "0.6rem 0", borderTop: "1px solid var(--border)" }}>
                  <ProfileLink handle={r.handle} ariaLabel={`Ver perfil de ${r.name}`}>
                    <Avatar name={r.name} />
                  </ProfileLink>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <ProfileLink handle={r.handle}>
                      <b style={{ fontSize: "0.95rem" }}>{r.name}</b>
                    </ProfileLink>
                    <div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>{r.sub}</div>
                  </div>
                </div>
              ))
            ) : (
              <p className="hint">
                Nadie coincide con «{query.trim()}» entre las cuentas de este dispositivo, tus
                seguidos y tus equipos.
              </p>
            )}
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Publicaciones · {postHits.length}</h3>
            {postHits.length ? (
              postHits.map((h, i) => (
                <div key={`${h.ts}-${i}`} style={{ display: "flex", gap: "0.7rem", alignItems: "flex-start", padding: "0.6rem 0", borderTop: "1px solid var(--border)" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: "0.92rem" }}>
                      {h.text.length > 220 ? `${h.text.slice(0, 220)}…` : h.text}
                    </div>
                    <div style={{ fontSize: "0.8125rem", color: "var(--muted)", marginTop: "0.2rem" }}>
                      {h.where}
                      {h.authorHandle ? (
                        <>
                          {" · "}
                          <ProfileLink handle={h.authorHandle}>@{h.authorHandle}</ProfileLink>
                        </>
                      ) : null}{" "}
                      · {timeAgo(h.ts)}
                    </div>
                  </div>
                  <Button size="small" variant="ghost" href={h.href}>
                    Abrir
                  </Button>
                </div>
              ))
            ) : (
              <p className="hint">
                Ninguna publicación tuya ni de tus comunidades contiene «{query.trim()}».
              </p>
            )}
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Reels · {reelHits.length}</h3>
            {reelHits.length ? (
              reelHits.map((r) => (
                <div key={r.id} style={{ display: "flex", gap: "0.7rem", alignItems: "center", padding: "0.6rem 0", borderTop: "1px solid var(--border)" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ fontSize: "0.95rem" }}>{r.title}</b>{" "}
                    <span className="tag">{r.category}</span>
                    {r.ai ? (
                      <span className="ai-badge">
                        <Icon name="spark" size={12} /> Hecho con IA
                      </span>
                    ) : null}
                    <div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
                      {plural(r.views, "vista", "vistas")} · {timeAgo(r.ts)}
                    </div>
                  </div>
                  <Button size="small" variant="ghost" href="/reels">
                    Ver
                  </Button>
                </div>
              ))
            ) : (
              <p className="hint">Ningún reel coincide con «{query.trim()}».</p>
            )}
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Comunidades · {commHits.length}</h3>
            {commHits.length ? (
              commHits.map((c) => (
                <div key={c.id} style={{ display: "flex", gap: "0.7rem", alignItems: "center", padding: "0.6rem 0", borderTop: "1px solid var(--border)" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ fontSize: "0.95rem" }}>{c.name}</b>{" "}
                    <span className="tag">{c.topic}</span>
                    {c.joined ? <span className="tag accent">Miembro</span> : null}
                    <div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
                      {plural(c.posts.length, "publicación", "publicaciones")} · {plural(c.messages.length, "mensaje", "mensajes")}
                    </div>
                  </div>
                  <Button size="small" variant="ghost" href="/comunidades">
                    Entrar
                  </Button>
                </div>
              ))
            ) : (
              <p className="hint">Ninguna comunidad coincide con «{query.trim()}».</p>
            )}
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Páginas · {pageHits.length}</h3>
            {pageHits.length ? (
              pageHits.map((p) => (
                <div key={p.id} style={{ display: "flex", gap: "0.7rem", alignItems: "center", padding: "0.6rem 0", borderTop: "1px solid var(--border)" }}>
                  <Avatar name={p.name} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ fontSize: "0.95rem" }}>{p.name}</b>{" "}
                    <span className="tag">{p.type}</span>
                    <div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
                      {plural(p.following ? 1 : 0, "seguidor", "seguidores")}
                    </div>
                  </div>
                  <Button size="small" variant="ghost" href="/paginas">
                    Abrir
                  </Button>
                </div>
              ))
            ) : (
              <p className="hint">Ninguna página coincide con «{query.trim()}».</p>
            )}
          </Card>
        </div>
      ) : (
        <div>
          <Card>
            <h3 style={{ fontSize: "1rem", display: "flex", gap: "0.4rem", alignItems: "center" }}>
              <Icon name="flame" size={17} /> Tendencias
            </h3>
            {tags.length ? (
              <div>
                <p style={{ fontSize: "0.85rem", fontWeight: 600, margin: "0.6rem 0 0" }}>
                  Etiquetas del momento
                </p>
                <div className="chips" style={{ marginTop: "0.4rem" }}>
                  {tags.slice(0, 10).map((t) => (
                    <button
                      key={t.tag}
                      type="button"
                      className="tag"
                      onClick={() => setQuery(t.tag)}
                      style={{ cursor: "pointer", minHeight: "2.75rem" }}
                    >
                      {t.tag} · {t.n}
                    </button>
                  ))}
                </div>
                <p className="hint">
                  Son las #etiquetas más usadas en las publicaciones reales de tu muro, de tus
                  comunidades y en los títulos de tus reels. Toca una para ver esas publicaciones.
                </p>
              </div>
            ) : (
              <p className="hint" style={{ margin: "0.4rem 0 0" }}>
                Todavía no hay etiquetas en tendencia: aparecerán solas cuando tus publicaciones
                y las de tus comunidades usen #etiquetas.
              </p>
            )}
            {temas.length ? (
              <div>
                <p style={{ fontSize: "0.85rem", fontWeight: 600, margin: "0.6rem 0 0" }}>
                  Temas del momento
                </p>
                <div className="chips" style={{ marginTop: "0.4rem" }}>
                  {temas.slice(0, 7).map((t) => (
                    <button
                      key={t.cat}
                      type="button"
                      className="tag"
                      onClick={() => setQuery(t.cat)}
                      style={{ cursor: "pointer", minHeight: "2.75rem" }}
                    >
                      {t.cat} · {t.n}
                    </button>
                  ))}
                </div>
                <p className="hint">
                  Los temas con más publicaciones y reels ahora mismo, contados de tu actividad
                  real. Toca uno para buscarlo.
                </p>
              </div>
            ) : null}
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Comunidades</h3>
            {demo?.communities.length ? (
              demo.communities.map((c) => (
                <div key={c.id} style={{ display: "flex", gap: "0.7rem", alignItems: "center", padding: "0.6rem 0", borderTop: "1px solid var(--border)" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ fontSize: "0.95rem" }}>{c.name}</b>{" "}
                    <span className="tag">{c.topic}</span>
                    {c.joined ? <span className="tag accent">Miembro</span> : null}
                    <div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
                      {plural(c.posts.length, "publicación", "publicaciones")} · {plural(c.messages.length, "mensaje", "mensajes")} de chat
                    </div>
                  </div>
                  <Button size="small" variant="ghost" href="/comunidades">
                    Entrar
                  </Button>
                </div>
              ))
            ) : (
              <div>
                <p className="hint" style={{ margin: "0.4rem 0 0.7rem" }}>
                  Aún no creas ninguna comunidad. Cuando existan, aparecerán aquí para
                  descubrirlas.
                </p>
                <Button size="small" href="/comunidades">
                  Ir a Comunidades
                </Button>
              </div>
            )}
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Páginas</h3>
            {demo?.pages.length ? (
              demo.pages.map((p) => (
                <div key={p.id} style={{ display: "flex", gap: "0.7rem", alignItems: "center", padding: "0.6rem 0", borderTop: "1px solid var(--border)" }}>
                  <Avatar name={p.name} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ fontSize: "0.95rem" }}>{p.name}</b>{" "}
                    <span className="tag">{p.type}</span>
                    <div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
                      {plural(p.following ? 1 : 0, "seguidor", "seguidores")} ·{" "}
                      {plural((demo?.posts ?? []).filter((x) => x.pageId === p.id).length, "publicación", "publicaciones")}
                    </div>
                  </div>
                  <Button size="small" variant="ghost" href="/paginas">
                    Abrir
                  </Button>
                </div>
              ))
            ) : (
              <div>
                <p className="hint" style={{ margin: "0.4rem 0 0.7rem" }}>
                  Aún no hay páginas de empresas u organizaciones. Crea la primera en la sección
                  Páginas.
                </p>
                <Button size="small" href="/paginas">
                  Ir a Páginas
                </Button>
              </div>
            )}
          </Card>

          <Card>
            <h3 style={{ fontSize: "1rem" }}>Personas</h3>
            {people.length ? (
              people.map((r) => (
                <div key={r.name} style={{ display: "flex", gap: "0.7rem", alignItems: "center", padding: "0.6rem 0", borderTop: "1px solid var(--border)" }}>
                  <ProfileLink handle={r.handle} ariaLabel={`Ver perfil de ${r.name}`}>
                    <Avatar name={r.name} />
                  </ProfileLink>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <ProfileLink handle={r.handle}>
                      <b style={{ fontSize: "0.95rem" }}>{r.name}</b>
                    </ProfileLink>
                    <div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>{r.sub}</div>
                  </div>
                </div>
              ))
            ) : (
              <p className="hint">
                Por ahora solo estás tú: aquí aparecerán las demás cuentas de este dispositivo,
                las personas que sigas y los miembros de tus equipos.
              </p>
            )}
          </Card>

          {!demo ? (
            <EmptyState
              icon="🧭"
              title="Nada que explorar todavía"
              text="Cuando haya publicaciones y tendencias en la comunidad, aparecerán aquí."
              action={{ label: "Ir a Inicio", href: "/" }}
              secondaryAction={{ label: "Ver comunidades", href: "/comunidades" }}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
