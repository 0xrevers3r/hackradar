/* Comunidades: lista + crear + unirse/dejar, y dentro de cada una
   su muro, sus miembros y su chat (pestañas Publicaciones / Chat /
   Miembros).
   Misma conducta que la app vieja (renderComunidades /
   renderCommunityDetail): crear te hace miembro; el chat es propio
   de la comunidad; las publicaciones del muro son solo de esa
   comunidad. En modo demo los cambios solo viven en memoria en esta
   visita. En modo servidor (Supabase configurado) la lista, el muro,
   los miembros y el chat leen y escriben en las tablas communities,
   community_members, community_posts y community_messages con el
   cliente del navegador; la lectura es pública y publicar, unirse o
   crear exigen sesión (redirigen a /login). Sin conexión con el
   servidor, crear avisa que nada se guarda.
   El chat es en vivo con Realtime (subscribeToCommunityChat): los
   mensajes nuevos llegan solos; el botón «Actualizar» queda como
   respaldo si la suscripción no entrega nada (por ejemplo, sin la
   migración 007_online.sql). */

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Avatar, Button, Card, EmptyState } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { OverflowMenu } from "@/components/OverflowMenu";
import { ReportButton } from "@/components/ReportButton";
import { Icon } from "@/components/Icon";
import { NoBackendNotice } from "@/components/NoBackendNotice";
import { CommunityCard } from "@/components/CommunityCard";
import { ProfileLink } from "@/components/ProfileLink";
import { createClient } from "@/lib/supabase/client";
import { removeFromStorageUrl } from "@/lib/storage";
import { subscribeToCommunityChat } from "@/lib/realtime";
import { isSupabaseConfigured } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import type { DemoCommunity, DemoData } from "@/lib/demo";
import { timeAgo } from "@/lib/demo";
import { plural } from "@/components/format";
import type {
  Community,
  CommunityMember,
  CommunityMessage,
  CommunityPost,
} from "@/lib/types";

export const COMM_TOPICS = [
  "Web",
  "Forense",
  "Cripto",
  "OSINT",
  "Redes",
  "Reversing",
  "Pwn",
  "Programación segura",
  "CTF",
  "General",
];

/* Vista interna de una comunidad: la misma forma en demo y en
   servidor, para que la interfaz no cambie entre modos. En servidor,
   cada publicación y cada mensaje llevan su autor real. */
interface WallPost {
  id: string;
  authorId?: string;
  text: string;
  img: string;
  ts: number;
  mine?: boolean;
  authorName?: string;
  authorHandle?: string;
}

interface ChatMessage {
  id: string;
  authorId?: string;
  text: string;
  ts: number;
  me: boolean;
  authorName?: string;
  authorHandle?: string;
}

interface CommunityVM {
  id: string;
  name: string;
  topic: string;
  desc: string;
  joined: boolean;
  ts: number;
  mine: boolean;
  posts: WallPost[];
  messages: ChatMessage[];
}

interface MemberVM {
  userId: string;
  handle: string;
  displayName: string;
  color: string;
  role: string;
  joinedAt: number;
}

interface ProfileMini {
  id: string;
  handle: string;
  display_name: string;
  avatar_color: string;
}

function uid(): string {
  return `cm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function toVM(c: DemoCommunity): CommunityVM {
  return {
    id: c.id,
    name: c.name,
    topic: c.topic,
    desc: c.desc,
    joined: c.joined,
    ts: c.ts,
    mine: !!c.mine,
    posts: c.posts.map((p) => ({ ...p })),
    messages: c.messages.map((m) => ({ ...m })),
  };
}

async function fetchProfiles(
  supabase: SupabaseClient,
  ids: string[],
): Promise<Map<string, ProfileMini>> {
  const map = new Map<string, ProfileMini>();
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return map;
  const { data } = await supabase
    .from("profiles_public")
    .select("id,handle,display_name,avatar_color")
    .in("id", unique);
  for (const row of (data ?? []) as ProfileMini[]) map.set(row.id, row);
  return map;
}

function roleLabel(role: string): string {
  if (role === "administrador") return "Administrador";
  if (role === "moderador") return "Moderador";
  return "Miembro";
}

export function ComunidadesContent({ demo }: { demo: DemoData | null }) {
  const router = useRouter();
  const { user } = useSessionUser();
  const isDemo = demo !== null;
  const configured = isSupabaseConfigured();
  const mode = isDemo ? "demo" : configured ? "server" : "local";

  const [communities, setCommunities] = useState<CommunityVM[]>(
    () => (demo?.communities ?? []).map(toVM),
  );
  const [members, setMembers] = useState<MemberVM[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<"posts" | "chat" | "members">("posts");
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [topic, setTopic] = useState(COMM_TOPICS[0]);
  const [desc, setDesc] = useState("");
  const [notice, setNotice] = useState("");
  const [postText, setPostText] = useState("");
  const [chatText, setChatText] = useState("");
  const [confirmDeleteCommunity, setConfirmDeleteCommunity] = useState(false);
  const [confirmDeletePost, setConfirmDeletePost] = useState<string | null>(null);
  const [loading, setLoading] = useState(mode === "server");
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [counts, setCounts] = useState(
    new Map<string, { posts: number; messages: number }>(),
  );
  const [myName, setMyName] = useState("");

  const selected = selectedId ? communities.find((c) => c.id === selectedId) : undefined;
  const author = demo?.profile;

  /* ------------------------- Carga (servidor) ------------------------- */  useEffect(() => {
    if (mode !== "server") return;
    let mounted = true;
    const supabase = createClient();
    (async () => {
      const { data, error } = await supabase
        .from("communities")
        .select("id,name,topic,description,created_by,is_public,created_at")
        .order("created_at", { ascending: false });
      if (!mounted) return;
      if (error || !data) {
        setNotice("No se pudieron cargar las comunidades. Inténtalo de nuevo.");
        setLoading(false);
        return;
      }
      const rows = data as Community[];
      const myIds = new Set<string>();
      if (user) {
        const [{ data: mine }, { data: me }] = await Promise.all([
          supabase
            .from("community_members")
            .select("community_id,role")
            .eq("user_id", user.id),
          supabase
            .from("profiles")
            .select("id,handle,display_name,avatar_color")
            .eq("id", user.id)
            .single(),
        ]);
        for (const m of (mine ?? []) as CommunityMember[]) {
          myIds.add(m.community_id);
        }
        const profile = me as ProfileMini | null;
        if (mounted && profile) {
          setMyName(profile.display_name || profile.handle || "");
        }
      }
      if (!mounted) return;
      const withCounts = await Promise.all(
        rows.map(async (row) => {
          const [postsRes, msgsRes] = await Promise.all([
            supabase
              .from("community_posts")
              .select("id", { count: "exact", head: true })
              .eq("community_id", row.id),
            supabase
              .from("community_messages")
              .select("id", { count: "exact", head: true })
              .eq("community_id", row.id),
          ]);
          const vm: CommunityVM = {
            id: row.id,
            name: row.name,
            topic: row.topic || "General",
            desc: row.description,
            joined: myIds.has(row.id),
            ts: Date.parse(row.created_at),
            mine: user ? row.created_by === user.id : false,
            posts: [],
            messages: [],
          };
          return { vm, posts: postsRes.count ?? 0, messages: msgsRes.count ?? 0 };
        }),
      );
      if (!mounted) return;
      // Los conteos viajan aparte: la tarjeta los lee de este mapa.
      setCounts(
        new Map(
          withCounts.map((w) => [w.vm.id, { posts: w.posts, messages: w.messages }]),
        ),
      );
      setCommunities(withCounts.map((w) => w.vm));
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
    // La lista se carga al entrar; la membresía se recarga al cambiar de sesión.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, user?.id]);

  /* Detalle (servidor): muro + chat + miembros de la comunidad abierta. */
  useEffect(() => {
    if (mode !== "server" || !selectedId) return;
    let mounted = true;
    const supabase = createClient();
    (async () => {
      const [postsRes, msgsRes, membersRes] = await Promise.all([
        supabase
          .from("community_posts")
          .select("id,community_id,author_id,body,image_url,created_at")
          .eq("community_id", selectedId)
          .order("created_at", { ascending: false })
          .limit(50),
        supabase
          .from("community_messages")
          .select("id,community_id,author_id,body,created_at")
          .eq("community_id", selectedId)
          .order("created_at", { ascending: true })
          .limit(100),
        supabase
          .from("community_members")
          .select("id,community_id,user_id,role,joined_at")
          .eq("community_id", selectedId)
          .order("joined_at", { ascending: true }),
      ]);
      if (!mounted) return;
      const posts = (postsRes.data ?? []) as CommunityPost[];
      const msgs = (msgsRes.data ?? []) as CommunityMessage[];
      const mems = (membersRes.data ?? []) as CommunityMember[];
      const profiles = await fetchProfiles(supabase, [
        ...posts.map((p) => p.author_id),
        ...msgs.map((m) => m.author_id),
        ...mems.map((m) => m.user_id),
      ]);
      if (!mounted) return;
      const me = user?.id ?? "";
      setCommunities((prev) =>
        prev.map((c) =>
          c.id === selectedId
            ? {
                ...c,
                posts: posts.map((p) => {
                  const pr = profiles.get(p.author_id);
                  return {
                    id: p.id,
                    authorId: p.author_id,
                    text: p.body,
                    img: p.image_url ?? "",
                    ts: Date.parse(p.created_at),
                    mine: p.author_id === me,
                    authorName: pr?.display_name ?? pr?.handle ?? "Miembro",
                    authorHandle: pr?.handle ?? "",
                  };
                }),
                messages: msgs.map((m) => {
                  const pr = profiles.get(m.author_id);
                  return {
                    id: m.id,
                    authorId: m.author_id,
                    text: m.body,
                    ts: Date.parse(m.created_at),
                    me: m.author_id === me,
                    authorName: pr?.display_name ?? pr?.handle ?? "Miembro",
                    authorHandle: pr?.handle ?? "",
                  };
                }),
              }
            : c,
        ),
      );
      setMembers(
        mems.map((m) => {
          const pr = profiles.get(m.user_id);
          return {
            userId: m.user_id,
            handle: pr?.handle ?? "",
            displayName: pr?.display_name ?? pr?.handle ?? "Miembro",
            color: pr?.avatar_color ?? "#3A4479",
            role: m.role,
            joinedAt: Date.parse(m.joined_at),
          };
        }),
      );
      setCounts((prev) => {
        const next = new Map(prev);
        next.set(selectedId, { posts: posts.length, messages: msgs.length });
        return next;
      });
      setDetailLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [mode, selectedId, user?.id]);

  /* Chat en vivo (servidor): los mensajes nuevos de la comunidad
     abierta llegan por Realtime. El mensaje propio ya se agregó al
     enviarlo, así que se ignora si su id ya está en la lista. */
  useEffect(() => {
    if (mode !== "server" || !selectedId) return;
    const me = user?.id ?? "";
    return subscribeToCommunityChat(selectedId, (raw) => {
      const msg = raw as {
        id?: unknown;
        body?: unknown;
        author_id?: unknown;
        created_at?: unknown;
        community_id?: unknown;
      };
      if (
        typeof msg.id !== "string" ||
        typeof msg.body !== "string" ||
        typeof msg.author_id !== "string" ||
        typeof msg.created_at !== "string" ||
        (typeof msg.community_id === "string" && msg.community_id !== selectedId)
      ) {
        return;
      }
      const incoming: ChatMessage = {
        id: msg.id,
        text: msg.body,
        ts: Date.parse(msg.created_at),
        me: msg.author_id === me,
        authorName: msg.author_id === me ? myName || "Tú" : undefined,
      };
      setCommunities((prev) =>
        prev.map((c) =>
          c.id === selectedId && !c.messages.some((m) => m.id === incoming.id)
            ? { ...c, messages: [...c.messages, incoming] }
            : c,
        ),
      );
      if (msg.author_id !== me) {
        void fetchProfiles(createClient(), [msg.author_id]).then((profiles) => {
          const pr = profiles.get(msg.author_id as string);
          if (!pr) return;
          setCommunities((prev) =>
            prev.map((c) =>
              c.id === selectedId
                ? {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === incoming.id
                        ? { ...m, authorName: pr.display_name ?? pr.handle ?? "Miembro", authorHandle: pr.handle ?? "" }
                        : m,
                    ),
                  }
                : c,
            ),
          );
        });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, selectedId, user?.id]);

  function openCommunity(id: string) {
    if (mode === "server") setDetailLoading(true);
    setSelectedId(id);
    setTab("posts");
    setNotice("");
    setMembers([]);
  }

  function requireLogin(): boolean {
    if (!user) {
      router.push("/login?next=/comunidades");
      return false;
    }
    return true;
  }

  async function createCommunity() {
    const n = name.trim();
    if (!n) {
      setNotice("La comunidad necesita nombre.");
      return;
    }
    if (mode === "local") {
      setNotice(
        "La comunidad no se guardó: No hay conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.",
      );
      return;
    }
    if (mode === "server") {
      if (!requireLogin()) return;
      setSaving(true);
      const supabase = createClient();
      const { data, error } = await supabase
        .from("communities")
        .insert({
          name: n,
          topic,
          description: desc.trim(),
          created_by: user!.id,
          is_public: true,
        })
        .select("id,name,topic,description,created_by,created_at")
        .single();
      if (error || !data) {
        setNotice("No se pudo crear la comunidad. Inténtalo de nuevo.");
        setSaving(false);
        return;
      }
      const row = data as Community;
      // El creador queda como miembro administrador.
      await supabase.from("community_members").insert({
        community_id: row.id,
        user_id: user!.id,
        role: "administrador",
      });
      const vm: CommunityVM = {
        id: row.id,
        name: row.name,
        topic: row.topic || "General",
        desc: row.description,
        joined: true,
        ts: Date.parse(row.created_at),
        mine: true,
        posts: [],
        messages: [],
      };
      setCommunities((prev) => [vm, ...prev]);
      setCounts((prev) => new Map(prev).set(row.id, { posts: 0, messages: 0 }));
      setName("");
      setDesc("");
      setFormOpen(false);
      setSaving(false);
      setNotice("Comunidad creada: ya eres miembro.");
      openCommunity(row.id);
      return;
    }
    const c: CommunityVM = {
      id: uid(),
      name: n,
      topic,
      desc: desc.trim(),
      joined: true,
      ts: Date.now(),
      posts: [],
      messages: [],
      mine: true,
    };
    setCommunities((prev) => [c, ...prev]);
    setName("");
    setDesc("");
    setFormOpen(false);
    setNotice("Comunidad creada: ya eres miembro (solo en esta demostración: no se guarda).");
    openCommunity(c.id);
  }

  async function toggleJoin(id: string) {
    if (mode === "server") {
      if (!requireLogin()) return;
      const target = communities.find((c) => c.id === id);
      if (!target) return;
      const supabase = createClient();
      if (target.joined) {
        const { error } = await supabase
          .from("community_members")
          .delete()
          .eq("community_id", id)
          .eq("user_id", user!.id);
        if (error) {
          setNotice("No se pudo dejar la comunidad. Inténtalo de nuevo.");
          return;
        }
      } else {
        const { error } = await supabase.from("community_members").insert({
          community_id: id,
          user_id: user!.id,
          role: "miembro",
        });
        if (error) {
          setNotice("No se pudo unirte a la comunidad. Inténtalo de nuevo.");
          return;
        }
      }
      setCommunities((prev) =>
        prev.map((c) => (c.id === id ? { ...c, joined: !c.joined } : c)),
      );
      return;
    }
    if (mode === "local") {
      setNotice(
        "Para unirte a una comunidad hace falta conexión con el servidor.",
      );
      return;
    }
    setCommunities((prev) =>
      prev.map((c) => (c.id === id ? { ...c, joined: !c.joined } : c)),
    );
  }

  async function deleteCommunity(id: string) {
    if (mode === "server") {
      if (!requireLogin()) return;
      const { error } = await createClient()
        .from("communities")
        .delete()
        .eq("id", id)
        .eq("created_by", user!.id);
      if (error) {
        setNotice("No se pudo eliminar la comunidad. Inténtalo de nuevo.");
        return;
      }
    }
    setCommunities((prev) => prev.filter((c) => c.id !== id));
    if (selectedId === id) setSelectedId(null);
    setNotice(
      mode === "demo"
        ? "Comunidad eliminada (solo en esta demostración: no se guarda)."
        : "Comunidad eliminada.",
    );
  }

  async function publishCommunityPost() {
    if (!selected) return;
    const t = postText.trim();
    if (!t) {
      setNotice("Escribe algo primero.");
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
      if (!selected.joined) {
        setNotice("Únete a la comunidad para publicar en su muro.");
        return;
      }
      setSaving(true);
      const { data, error } = await createClient()
        .from("community_posts")
        .insert({ community_id: selected.id, author_id: user!.id, body: t })
        .select("id,community_id,author_id,body,image_url,created_at")
        .single();
      setSaving(false);
      if (error || !data) {
        setNotice("No se pudo publicar. Inténtalo de nuevo.");
        return;
      }
      const row = data as CommunityPost;
      const post: WallPost = {
        id: row.id,
        authorId: row.author_id,
        text: row.body,
        img: row.image_url ?? "",
        ts: Date.parse(row.created_at),
        mine: true,
        authorName: myName || "Tú",
        authorHandle: "",
      };
      setCommunities((prev) =>
        prev.map((c) => (c.id === selected.id ? { ...c, posts: [post, ...c.posts] } : c)),
      );
      setCounts((prev) => {
        const next = new Map(prev);
        const cur = next.get(selected.id) ?? { posts: 0, messages: 0 };
        next.set(selected.id, { ...cur, posts: cur.posts + 1 });
        return next;
      });
      setPostText("");
      return;
    }
    const post: WallPost = { id: uid(), text: t, img: "", ts: Date.now(), mine: true };
    setCommunities((prev) =>
      prev.map((c) => (c.id === selected.id ? { ...c, posts: [post, ...c.posts] } : c)),
    );
    setPostText("");
  }

  async function deleteCommunityPost(pid: string) {
    if (!selected) return;
    if (mode === "server") {
      if (!requireLogin()) return;
      const imageUrl = selected.posts.find((p) => p.id === pid)?.img;
      const { error } = await createClient()
        .from("community_posts")
        .delete()
        .eq("id", pid)
        .eq("author_id", user!.id);
      if (error) {
        setNotice("No se pudo eliminar la publicación. Inténtalo de nuevo.");
        return;
      }
      void removeFromStorageUrl(imageUrl);
      setCounts((prev) => {
        const next = new Map(prev);
        const cur = next.get(selected.id) ?? { posts: 0, messages: 0 };
        next.set(selected.id, { ...cur, posts: Math.max(0, cur.posts - 1) });
        return next;
      });
    }
    setCommunities((prev) =>
      prev.map((c) =>
        c.id === selected.id ? { ...c, posts: c.posts.filter((p) => p.id !== pid) } : c,
      ),
    );
  }

  async function sendCommunityMsg() {
    if (!selected) return;
    const t = chatText.trim();
    if (!t) return;
    if (mode === "local") {
      setNotice(
        "El mensaje no se envió: No hay conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.",
      );
      return;
    }
    if (mode === "server") {
      if (!requireLogin()) return;
      if (!selected.joined) {
        setNotice("Únete a la comunidad para escribir en su chat.");
        return;
      }
      const { data, error } = await createClient()
        .from("community_messages")
        .insert({ community_id: selected.id, author_id: user!.id, body: t })
        .select("id,community_id,author_id,body,created_at")
        .single();
      if (error || !data) {
        setNotice("No se pudo enviar el mensaje. Inténtalo de nuevo.");
        return;
      }
      const row = data as CommunityMessage;
      const msg: ChatMessage = {
        id: row.id,
        authorId: row.author_id,
        text: row.body,
        ts: Date.parse(row.created_at),
        me: true,
      };
      setCommunities((prev) =>
        prev.map((c) =>
          c.id === selected.id ? { ...c, messages: [...c.messages, msg] } : c,
        ),
      );
      setCounts((prev) => {
        const next = new Map(prev);
        const cur = next.get(selected.id) ?? { posts: 0, messages: 0 };
        next.set(selected.id, { ...cur, messages: cur.messages + 1 });
        return next;
      });
      setChatText("");
      return;
    }
    const msg: ChatMessage = { id: uid(), text: t, ts: Date.now(), me: true };
    setCommunities((prev) =>
      prev.map((c) =>
        c.id === selected.id ? { ...c, messages: [...c.messages, msg] } : c,
      ),
    );
    setChatText("");
  }

  /** Recarga manual del chat (servidor): respaldo por si Realtime no
   *  entrega un mensaje (por ejemplo, sin la migración 007). */
  async function reloadChat() {
    if (mode !== "server" || !selected) return;
    const supabase = createClient();
    const { data } = await supabase
      .from("community_messages")
      .select("id,community_id,author_id,body,created_at")
      .eq("community_id", selected.id)
      .order("created_at", { ascending: true })
      .limit(100);
    if (!data) return;
    const msgs = data as CommunityMessage[];
    const profiles = await fetchProfiles(
      supabase,
      msgs.map((m) => m.author_id),
    );
    const me = user?.id ?? "";
    setCommunities((prev) =>
      prev.map((c) =>
        c.id === selected.id
          ? {
              ...c,
              messages: msgs.map((m) => {
                const pr = profiles.get(m.author_id);
                return {
                  id: m.id,
                  text: m.body,
                  ts: Date.parse(m.created_at),
                  me: m.author_id === me,
                  authorName: pr?.display_name ?? pr?.handle ?? "Miembro",
                };
              }),
            }
          : c,
      ),
    );
    setCounts((prev) => {
      const next = new Map(prev);
      const cur = next.get(selected.id) ?? { posts: 0, messages: 0 };
      next.set(selected.id, { ...cur, messages: msgs.length });
      return next;
    });
  }

  if (selected) {
    return (
      <div>
        <Card>
          <Button size="small" variant="ghost" onClick={() => setSelectedId(null)}>
            <Icon name="chevronLeft" size={16} /> Todas las comunidades
          </Button>
          <h2 style={{ fontSize: "1.3rem", marginTop: "0.7rem" }}>{selected.name}</h2>
          <div className="rowtags">
            <span className="tag">{selected.topic}</span>
            {selected.joined ? <span className="tag accent">Miembro</span> : null}
            {mode === "server" ? (
              <span className="tag">{plural(members.length, "miembro", "miembros")}</span>
            ) : null}
          </div>
          {selected.desc ? (
            <p style={{ color: "var(--muted)", fontSize: "0.93rem", margin: "0.55rem 0 0" }}>
              {selected.desc}
            </p>
          ) : null}
          <div className="form-actions">
            <Button size="small" variant="ghost" ariaPressed={selected.joined} onClick={() => toggleJoin(selected.id)}>
              {selected.joined ? "Dejar de ser miembro" : "Unirme a la comunidad"}
            </Button>
            {selected.mine ? (
              <OverflowMenu
                label={`Más acciones de ${selected.name}`}
                items={[
                  {
                    label: "Eliminar comunidad",
                    icon: "trash",
                    danger: true,
                    onClick: () => setConfirmDeleteCommunity(true),
                  },
                ]}
              />
            ) : null}
          </div>
          {confirmDeleteCommunity ? (
            <ConfirmDialog
              title={`¿Eliminar «${selected.name}»?`}
              text="La comunidad se borra con su muro y su chat, y no se puede deshacer."
              onConfirm={() => deleteCommunity(selected.id)}
              onClose={() => setConfirmDeleteCommunity(false)}
            />
          ) : null}
        </Card>

        <div className="chips" style={{ marginTop: "1rem" }} role="group" aria-label="Secciones de la comunidad">
          <Button
            size="small"
            variant={tab === "posts" ? "accent" : "ghost"}
            ariaPressed={tab === "posts"}
            onClick={() => setTab("posts")}
          >
            {plural(selected.posts.length, "publicación", "publicaciones")}
          </Button>
          <Button
            size="small"
            variant={tab === "chat" ? "accent" : "ghost"}
            ariaPressed={tab === "chat"}
            onClick={() => setTab("chat")}
          >
            Chat · {plural(selected.messages.length, "mensaje", "mensajes")}
          </Button>
          {mode === "server" ? (
            <Button
              size="small"
              variant={tab === "members" ? "accent" : "ghost"}
              onClick={() => setTab("members")}
            >
              {plural(members.length, "miembro", "miembros")}
            </Button>
          ) : null}
        </div>

        {tab === "posts" ? (
          <div>
            <Card>
              <label htmlFor="commPostText">Publicar en {selected.name}</label>
              <textarea
                id="commPostText"
                maxLength={1200}
                placeholder="Comparte algo con esta comunidad…"
                value={postText}
                onChange={(e) => setPostText(e.target.value)}
              />
              <div className="form-actions">
                <Button variant="accent" onClick={publishCommunityPost} disabled={saving}>
                  Publicar
                </Button>
                {mode === "server" && !selected.joined ? (
                  <span className="hint">Únete a la comunidad para publicar en su muro.</span>
                ) : null}
              </div>
              {notice ? <NoBackendNotice text={notice} /> : null}
            </Card>
            {detailLoading ? (
              <p className="hint" role="status">Cargando el muro…</p>
            ) : selected.posts.length ? (
              selected.posts.map((p) => (
                <Card key={p.id}>
                  <div style={{ display: "flex", gap: "0.6rem", alignItems: "center" }}>
                    <ProfileLink handle={p.authorHandle} ariaLabel={`Ver perfil de ${p.authorName ?? "miembro"}`}>
                      <Avatar
                        name={p.authorName ?? author?.name ?? "HackRadar"}
                        photo={p.authorHandle ? "" : author?.photo ?? ""}
                        color={author?.color ?? ""}
                      />
                    </ProfileLink>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <ProfileLink handle={p.authorHandle}>
                        <b style={{ fontSize: "0.95rem" }}>
                          {p.authorName ?? author?.name ?? "HackRadar"}
                          {p.authorHandle ? (
                            <span style={{ color: "var(--muted)", fontWeight: 500 }}>
                              {" "}
                              @{p.authorHandle}
                            </span>
                          ) : null}
                        </b>
                      </ProfileLink>
                      <div style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
                        {timeAgo(p.ts)}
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
                      <ReportButton target={{ targetType: "community_post", targetId: p.id, targetUserId: p.authorId, snapshot: p.text, targetLabel: p.authorHandle ? `@${p.authorHandle}` : p.authorName }} />
                    </div>
                  ) : null}
                  {p.img ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={p.img}
                      alt="Foto de la publicación"
                      style={{
                        marginTop: "0.6rem",
                        borderRadius: 8,
                        border: "1px solid var(--border)",
                        maxWidth: "100%",
                        display: "block",
                      }}
                    />
                  ) : null}
                </Card>
              ))
            ) : (
              <EmptyState
                icon="📭"
                title="Esta comunidad aún no tiene publicaciones"
                text="Sé la primera persona en publicar aquí: un recurso, una duda o un avance del tema."
                action={{
                  label: "Escribir la primera publicación",
                  onClick: () => document.getElementById("commPostText")?.focus(),
                }}
              />
            )}
            {confirmDeletePost ? (
              <ConfirmDialog
                title="¿Eliminar esta publicación?"
                text="La publicación se borra del muro de la comunidad y no se puede deshacer."
                onConfirm={() => deleteCommunityPost(confirmDeletePost)}
                onClose={() => setConfirmDeletePost(null)}
              />
            ) : null}
          </div>
        ) : tab === "chat" ? (
          <Card>
            <h3 style={{ fontSize: "1rem" }}>Chat de {selected.name}</h3>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.5rem",
                marginTop: "0.7rem",
                maxHeight: "24rem",
                overflowY: "auto",
              }}
            >
              {selected.messages.length ? (
                selected.messages.map((m) => (
                  <div
                    key={m.id}
                    style={{
                      alignSelf: m.me ? "flex-end" : "flex-start",
                      maxWidth: "85%",
                      background: m.me ? "var(--accent-soft)" : "var(--surface-2)",
                      border: "1px solid var(--border)",
                      borderRadius: 10,
                      padding: "0.5rem 0.7rem",
                    }}
                  >
                    {!m.me && m.authorName ? (
                      <ProfileLink handle={m.authorHandle}>
                        <b style={{ fontSize: "0.85rem" }}>
                          {m.authorName}
                          {m.authorHandle ? ` · @${m.authorHandle}` : ""}
                        </b>
                      </ProfileLink>
                    ) : null}
                    <div style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>
                    <span style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
                      {timeAgo(m.ts)}
                    </span>
                  </div>
                ))
              ) : (
                <EmptyState
                  icon="💬"
                  title="Sin mensajes todavía"
                  text="Escribe el primero en el chat de la comunidad."
                  action={{
                    label: "Escribir un mensaje",
                    onClick: () => document.querySelector<HTMLInputElement>('[aria-label="Mensaje para la comunidad"]')?.focus(),
                  }}
                />
              )}
            </div>
            <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.8rem" }}>
              <input
                type="text"
                placeholder="Mensaje para la comunidad…"
                maxLength={600}
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") sendCommunityMsg();
                }}
                aria-label="Mensaje para la comunidad"
              />
              <Button size="small" onClick={sendCommunityMsg}>
                <Icon name="send" size={16} /> Enviar
              </Button>
              {mode === "server" ? (
                <Button size="small" variant="ghost" onClick={reloadChat}>
                  Actualizar
                </Button>
              ) : null}
            </div>
            {notice ? <NoBackendNotice text={notice} /> : null}
          </Card>
        ) : (
          <Card>
            <h3 style={{ fontSize: "1rem" }}>
              Miembros · {plural(members.length, "miembro", "miembros")}
            </h3>
            {detailLoading ? (
              <p className="hint" role="status">Cargando miembros…</p>
            ) : members.length ? (
              members.map((m) => (
                <div
                  key={m.userId}
                  style={{
                    display: "flex",
                    gap: "0.6rem",
                    alignItems: "center",
                    padding: "0.5rem 0",
                    borderTop: "1px solid var(--border)",
                  }}
                >
                  <ProfileLink handle={m.handle} ariaLabel={`Ver perfil de ${m.displayName}`}>
                    <Avatar name={m.displayName} color={m.color} />
                  </ProfileLink>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <ProfileLink handle={m.handle}>
                      <b style={{ fontSize: "0.95rem" }}>{m.displayName}</b>
                      {m.handle ? (
                        <span style={{ color: "var(--muted)", fontSize: "0.9rem" }}>
                          {" "}
                          @{m.handle}
                        </span>
                      ) : null}
                    </ProfileLink>
                    <div style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>
                      Miembro desde {new Date(m.joinedAt).toLocaleDateString("es-MX")}
                    </div>
                  </div>
                  <span className="tag">{roleLabel(m.role)}</span>
                  <ReportButton label="Reportar cuenta" target={{ targetType: "user", targetId: m.userId, targetUserId: m.userId, snapshot: `Cuenta @${m.handle} (${m.displayName})`, targetLabel: `@${m.handle}` }} />
                </div>
              ))
            ) : (
              <p className="hint">Esta comunidad todavía no tiene miembros visibles.</p>
            )}
          </Card>
        )}
      </div>
    );
  }

  return (
    <div>
      <Card>
        <Button variant="accent" ariaExpanded={formOpen} onClick={() => setFormOpen((v) => !v)}>
          + Nueva comunidad
        </Button>
        {formOpen ? (
          <div style={{ marginTop: "0.9rem" }}>
            <label htmlFor="cmName">Nombre de la comunidad *</label>
            <input
              id="cmName"
              type="text"
              maxLength={60}
              placeholder="Ej. Forense MX"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <label htmlFor="cmTopic">Tema</label>
            <select id="cmTopic" value={topic} onChange={(e) => setTopic(e.target.value)}>
              {COMM_TOPICS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <label htmlFor="cmDesc">Descripción</label>
            <textarea
              id="cmDesc"
              maxLength={300}
              placeholder="De qué va, para quién es, qué se comparte…"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
            <div className="form-actions">
              <Button onClick={createCommunity} disabled={saving}>
                Crear comunidad
              </Button>
            </div>
            {notice ? <NoBackendNotice text={notice} /> : null}
          </div>
        ) : null}
      </Card>

      {loading ? (
        <p className="hint" role="status">Cargando comunidades…</p>
      ) : communities.length === 0 ? (
        <EmptyState
          icon="👥"
          title="Todavía no hay comunidades"
          text="Crea la primera comunidad por tema — Web, Forense, Cripto, OSINT… — y tendrá su propio muro de publicaciones y su propio chat, separados del muro general."
          action={{ label: "Crear la primera comunidad", onClick: () => setFormOpen(true) }}
          secondaryAction={{ label: "Explorar personas", href: mode === "demo" ? "/explorar?demo=1" : "/explorar" }}
        />
      ) : (
        <div className="card-grid">
          {communities.map((c) => {
            const count = counts.get(c.id) ?? {
              posts: c.posts.length,
              messages: c.messages.length,
            };
            return (
              <CommunityCard
                key={c.id}
                community={{
                  id: c.id,
                  name: c.name,
                  topic: c.topic,
                  desc: c.desc,
                  joined: c.joined,
                  mine: c.mine,
                  postsCount: count.posts,
                  messagesCount: count.messages,
                }}
                onOpen={openCommunity}
                onToggleJoin={toggleJoin}
                onDelete={deleteCommunity}
              />
            );
          })}
        </div>
      )}
      {!formOpen && notice ? <NoBackendNotice text={notice} /> : null}
    </div>
  );
}
