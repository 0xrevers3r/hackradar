/* Contenido de Inicio. Recibe los datos demo ya resueltos por el
   Server Component (page.tsx) o null en el flujo normal.
   - Con demo: compositor compacto, tarjeta de resumen, riel de
     historias, tira de reels y muro con los posts demo.
   - Sin demo (flujo normal): bienvenida honesta + estado vacío del
     muro. Nada de datos ficticios: todo arranca vacío.
   El compositor en modo demo agrega la publicación solo en memoria
   (useState); en el flujo normal pide iniciar sesión. La publicación
   real con Supabase llega con el backend.
   Orden (Fase 2): el compositor va arriba del muro, compacto, para
   publicar sin hacer scroll en móvil; tipo y categoría solo aparecen
   al expandirlo. En PC, la columna derecha trae Tendencias, "A quién
   seguir" y próximos hackatones. */

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Avatar, Button, Card, EmptyState, SectionHeader } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { BackendNotice } from "@/components/BackendNotice";
import { PostCard, type OnlineComment, type OnlinePostHandlers } from "@/components/PostCard";
import { StoryViewer, storyAge } from "@/components/StoryViewer";
import { ProfileLink } from "@/components/ProfileLink";
import type { DemoData, DemoPost } from "@/lib/demo";
import { initialsOf } from "@/lib/demo";
import { levelInfo, rankInfo } from "@/lib/ranks";
import { colorForName, daysUntilLabel, fmtDate, plural } from "@/components/format";
import { checkImageDimensions, validateImageFile } from "@/lib/uploads";
import { STORAGE_BUCKETS, removeFromStorageUrl, uploadToStorage } from "@/lib/storage";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import { NextLearningStep } from "@/components/NextLearningStep";

const POST_CATEGORIES = [
  "General",
  "Ciberseguridad",
  "IA",
  "Hacking",
  "CTF",
  "Redes",
  "Forense",
];

function uid(): string {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ------------------------- Modo en línea ------------------------- */
/* Filas tal como las devuelve Supabase (migraciones 001/002). Los
   posts NO traen el perfil del autor en la misma consulta (el FK
   apunta a auth.users, no a profiles), así que los perfiles se leen
   aparte por id y se cruzan en memoria. Todo pasa por RLS con la
   anon key; la lectura de posts/comentarios/reacciones/perfiles es
   pública y la escritura exige sesión. */

interface ProfileRow {
  id: string;
  handle: string;
  display_name: string;
  avatar_color: string;
  avatar_url: string | null;
}

interface PostRow {
  id: string;
  author_id: string;
  body: string;
  post_type: string;
  category: string;
  image_url: string | null;
  parent_id: string | null;
  repost_of_id: string | null;
  quote_of_id: string | null;
  page_id: string | null;
  created_at: string;
}

interface CommentRow {
  id: string;
  post_id: string;
  author_id: string;
  body: string;
  created_at: string;
}

interface ReactionRow {
  post_id: string;
  user_id: string;
  emoji: string;
}

/** Publicación en línea con su autor, reacciones y comentarios. */
interface OnlinePost {
  id: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorColor: string;
  authorPhoto: string;
  text: string;
  ts: number;
  type: "post" | "corta" | "writeup";
  category: string;
  img: string;
  parentId: string | null;
  pageId: string | null;
  repostOf?: string;
  quoteOf?: string;
  reactions: Record<string, number>;
  myReactions: string[];
  saved: boolean;
  repostedByMe: boolean;
  comments: OnlineComment[];
}

interface FollowSuggestion {
  id: string;
  name: string;
  handle: string;
  color: string;
}

/** Hashtags reales (#etiquetas que la comunidad sí usó). */
export function extractHashtags(text: string): string[] {
  return text.match(/#[0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ_]+/g) ?? [];
}

/** La misma publicación en forma DemoPost, para reutilizar PostCard
 *  (reposts, citas e hilos) sin tocar su API. */
function toDemoPost(p: OnlinePost): DemoPost {
  return {
    id: p.id,
    text: p.text,
    ts: p.ts,
    type: p.type,
    category: p.category,
    reactions: p.reactions,
    myReactions: p.myReactions,
    img: p.img,
    saved: p.saved,
    collectionId: null,
    parentId: p.parentId,
    pageId: p.pageId,
    repostOf: p.repostOf,
    quoteOf: p.quoteOf,
    comments: p.comments.map((c) => ({ id: c.id, text: c.text, ts: c.ts })),
  };
}

function profileFallback(id: string): ProfileRow {
  return { id, handle: "", display_name: "Usuario", avatar_color: "#27272a", avatar_url: null };
}

/* Handle derivado del correo, igual que el trigger
   `handle_new_user` de 001_base.sql: solo a-z, 0-9 y _; mínimo 2
   caracteres y máximo 48 (deja margen para el sufijo _N). */
function handleFromEmail(email: string): string {
  let base = email.split("@")[0].toLowerCase().replace(/[^a-z0-9_]/g, "");
  if (!base) base = "usuario";
  if (base.length < 2) base = `${base}_`;
  return base.slice(0, 48);
}

/* Crea la fila propia en `profiles` cuando falta (cuenta creada
   antes del trigger `on_auth_user_created`, o trigger fallido).
   RLS (`profiles_insert_own` en 003_rls.sql) permite al usuario
   autenticado insertar su propia fila. El apodo elegido en el
   registro vive en `user_metadata.handle`; si ya está ocupado se
   reintenta con sufijo numérico, como hace el trigger. Devuelve
   la fila creada o null si no se pudo. */
async function ensureOwnProfile(
  supabase: SupabaseClient,
  userId: string,
  email: string,
  meta: Record<string, unknown>,
): Promise<ProfileRow | null> {
  const metaHandle =
    typeof meta.handle === "string" ? meta.handle.trim().toLowerCase() : "";
  const baseHandle = /^[a-z0-9_]{2,50}$/.test(metaHandle)
    ? metaHandle
    : handleFromEmail(email);
  const displayName = (
    typeof meta.name === "string" && meta.name.trim()
      ? meta.name.trim()
      : email.split("@")[0] || "Usuario"
  ).slice(0, 100);
  for (let intento = 0; intento < 6; intento++) {
    const handle = intento === 0 ? baseHandle : `${baseHandle}_${intento}`;
    const { data, error } = await supabase
      .from("profiles")
      .insert({ id: userId, handle, display_name: displayName })
      .select("id, handle, display_name, avatar_color, avatar_url")
      .single();
    if (!error && data) return data as unknown as ProfileRow;
    /* Otro usuario ya tiene ese apodo: reintentar con sufijo. */
    if (error?.code !== "23505") return null;
  }
  return null;
}

/* ------------------------- Tarjeta de resumen ------------------------- */
/* Compacta en móvil: una línea (XP · racha · nivel) + texto de racha con
   el número real de días. Si ya eres Súper Hacker, la barra se oculta:
   no tiene sentido mostrarla llena. El texto corto explica la única
   jerarquía: Estatus = rango según tu XP total; Nivel = avance en pasos
   cortos con esa misma XP. */
function SummaryCard({ demo }: { demo: DemoData }) {
  const rk = rankInfo(demo.xp);
  const lvl = levelInfo(demo.xp);
  const firstName = demo.profile.name.trim().split(/\s+/)[0];
  const activeToday =
    new Date(demo.streak.lastCheck).toISOString().slice(0, 10) ===
    new Date().toISOString().slice(0, 10);
  const streakText = activeToday
    ? `Racha de ${plural(demo.streak.count, "día", "días")} — hoy ya está activa.`
    : `Racha de ${plural(demo.streak.count, "día", "días")} — haz algo hoy para mantenerla.`;

  return (
    <Card>
      <div style={{ display: "flex", gap: ".8rem", alignItems: "center", flexWrap: "wrap" }}>
        {/* Fase 5: h2, no h3 — es el primer encabezado tras el h1 de la
            página; un h3 aquí rompía el orden de encabezados. */}
        <h2 style={{ fontSize: "1rem", flex: 1, minWidth: "8rem" }}>
          Hola de nuevo, {firstName}
        </h2>
        <span className={`rank-badge${rk.isTop ? " top" : ""}`}>{rk.cur.name}</span>
      </div>
      <p className="summary-line" style={{ marginTop: ".6rem" }}>
        <span>
          <b>{demo.xp.toLocaleString("es-MX")}</b> XP
        </span>
        <span className="sep" aria-hidden="true">
          ·
        </span>
        <span>
          <b>{plural(demo.streak.count, "día", "días")}</b> de racha
        </span>
        <span className="sep" aria-hidden="true">
          ·
        </span>
        <span>
          Nivel <b>{lvl.lvl}</b>
        </span>
      </p>
      <p className="summary-note">{streakText}</p>
      {rk.isTop ? (
        <p className="summary-note">
          Estatus máximo alcanzado: ya eres Súper Hacker. Sigue subiendo de
          nivel con tu XP.
        </p>
      ) : (
        <>
          <div className="xpbar" aria-label={`Progreso hacia ${rk.next?.name ?? ""}`}>
            <i style={{ width: `${rk.pct}%` }} />
          </div>
          <p className="summary-note">
            Te faltan {plural((rk.next?.xp ?? demo.xp) - demo.xp, "punto de XP", "puntos de XP")}{" "}
            para {rk.next?.name ?? ""}.
          </p>
        </>
      )}
      <p className="summary-explainer">
        Estatus: tu rango en la comunidad según tu XP total. Nivel: tu avance
        en pasos cortos con esa misma XP.
      </p>
      <div className="form-actions">
        <Button href="/ctf" size="small" variant="ghost">
          Resolver retos
        </Button>
        <Button href="/aprender" size="small" variant="ghost">
          Seguir aprendiendo
        </Button>
        <Button href="/perfil" size="small" variant="ghost">
          Ver mi progreso
        </Button>
      </div>
    </Card>
  );
}

/* ------------------------------ Historias ------------------------------ */
/* Avatar con color e iniciales propios del autor; el anillo solo se
   muestra si la historia no está vista (al verla se quita). El texto de
   la historia ya no va dentro del círculo: eso lo deformaba en elipse. */
function StoriesRail({ demo }: { demo: DemoData }) {
  const [stories, setStories] = useState(demo.stories);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const [viewIndex, setViewIndex] = useState<number | null>(null);
  if (!stories.length) return null;
  const author = demo.profile;
  const viewing = viewIndex !== null ? stories[viewIndex] : undefined;

  return (
    <>
      <div className="stories" aria-label="Historias">
        {stories.map((s, i) => (
          <button
            key={s.id}
            type="button"
            className={`story${seen.has(s.id) ? " seen" : ""}`}
            onClick={() => {
              setSeen((prev) => new Set(prev).add(s.id));
              setViewIndex(i);
            }}
            /* Fase 5: el nombre accesible debe contener el texto visible
               (iniciales + nombre) como una sola frase contigua. */
            aria-label={`Historia de ${initialsOf(author.name)} ${author.name.split(" ")[0]}, ${storyAge(s.ts)}`}
          >
            <span className="ring">
              {/* Fase 5: las iniciales son decorativas (aria-hidden): el
                  texto visible del botón es solo el nombre, y el
                  aria-label debe contenerlo. */}
              <span className="story-face" style={{ background: author.color }} aria-hidden="true">
                {initialsOf(author.name)}
              </span>
            </span>
            {/* Espacio explícito: sin él, el texto del botón se concatena
                como "JJJesús" y ningún aria-label natural lo contiene. */}
            {" "}
            <small>{author.name.split(" ")[0]}</small>
          </button>
        ))}
      </div>
      {viewing && viewIndex !== null ? (
        <StoryViewer
          story={viewing}
          authorName={author.name}
          onClose={() => setViewIndex(null)}
          onDelete={(id) => {
            setStories((prev) => prev.filter((s) => s.id !== id));
            setViewIndex(null);
          }}
          onPrev={() => setViewIndex((v) => (v !== null && v > 0 ? v - 1 : v))}
          onNext={() =>
            setViewIndex((v) => (v !== null && v < stories.length - 1 ? v + 1 : v))
          }
          hasPrev={viewIndex > 0}
          hasNext={viewIndex < stories.length - 1}
        />
      ) : null}
    </>
  );
}

/* --------------------------- Tira de reels --------------------------- */
/* Carrusel horizontal a todo el ancho de la columna (CSS: .reel-strip). */
function ReelsStrip({ demo }: { demo: DemoData }) {
  if (!demo.reels.length) return null;
  return (
    <div className="reel-strip" aria-label="Reels">
      {demo.reels.map((r) => (
        <Link key={r.id} href="/reels" className="reel-card">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={r.poster} alt="" />
          <span className="body">
            <b>{r.title}</b>
            <span>
              {r.dur} · {plural(r.views, "vista", "vistas")} ·{" "}
              {plural(r.likes, "me gusta", "me gusta")}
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
  );
}

/* ----------------------------- Compositor ----------------------------- */
/* Compacto arriba del muro: avatar + "¿Qué estás aprendiendo hoy?" +
   icono de foto. Al tocarlo se expande y ahí aparecen tipo, categoría,
   foto y el botón de publicar. */
function Composer({
  demo,
  seed,
  onPublish,
  onlinePublish,
  onlineAuthor,
}: {
  demo: DemoData | null;
  /** Cita nueva desde una publicación (n crece con cada cita, aunque
      el texto sea el mismo). */
  seed: { n: number; text: string } | null;
  onPublish: (post: DemoPost) => void;
  /** Publicar en Supabase (solo en línea). Devuelve false si falló. */
  onlinePublish?: (input: {
    text: string;
    type: "post" | "corta" | "writeup";
    category: string;
    img: string;
    imgFile?: File | null;
  }) => Promise<boolean>;
  /** Autor que se muestra cuando no hay demo (sesión en línea). */
  onlineAuthor?: { name: string; photo: string; color: string } | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState("");
  const [appliedSeed, setAppliedSeed] = useState(0);

  /* Cita desde una publicación: prellena el compositor y lo expande.
     Ajuste de estado durante el render (patrón documentado de React
     para "prop que cambia -> estado local"), sin efecto. */
  if (seed && seed.n !== appliedSeed) {
    setAppliedSeed(seed.n);
    setText(seed.text);
    setExpanded(true);
  }
  const [type, setType] = useState<"post" | "corta" | "writeup">("post");
  const [category, setCategory] = useState("General");
  const [notice, setNotice] = useState("");
  const [imgUrl, setImgUrl] = useState("");
  const [imgName, setImgName] = useState("");
  /* El archivo original: la vista previa usa el data URL, pero al
     publicar en línea la foto se sube a Storage (no como data URL). */
  const [imgFile, setImgFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const max = type === "corta" ? 280 : 1200;

  /* Validación real de imagen (Fase 6): tamaño + firma mágica de
     los primeros bytes + dimensiones máximas. No basta el tipo MIME:
     se falsifica con un renombre. */
  async function onPhotoChosen(file: File | undefined) {
    if (!file) return;
    const headError = await validateImageFile(file);
    if (headError) {
      setNotice(headError);
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result ?? "");
      const dims = await checkImageDimensions(dataUrl);
      if (typeof dims === "string") {
        setNotice(dims);
        return;
      }
      setImgUrl(dataUrl);
      setImgName(file.name);
      setImgFile(file);
      setNotice("");
    };
    reader.readAsDataURL(file);
  }

  async function publish() {
    const t = text.trim();
    if (!t) {
      setNotice("Escribe algo primero.");
      return;
    }
    if (!demo) {
      if (onlinePublish) {
        const ok = await onlinePublish({ text: t, type, category, img: imgUrl, imgFile });
        if (ok) {
          setText("");
          setImgUrl("");
          setImgName("");
          setImgFile(null);
          setExpanded(false);
          setNotice("Publicación creada.");
        } else {
          setNotice("No se pudo publicar. Inténtalo de nuevo.");
        }
        return;
      }
      setNotice("Para publicar necesitas una cuenta. Crea una en Registro o inicia sesión.");
      return;
    }
    // Modo demo: la publicación solo vive en memoria en esta visita.
    onPublish({
      id: uid(),
      text: t,
      ts: Date.now(),
      type,
      category,
      reactions: {},
      myReactions: [],
      img: imgUrl,
      saved: false,
      collectionId: null,
      parentId: null,
      pageId: null,
      comments: [],
    });
    setText("");
    setImgUrl("");
    setImgName("");
    setImgFile(null);
    setExpanded(false);
    setNotice("Publicación creada (solo en esta demostración).");
  }

  if (!expanded) {
    return (
      <div className="composer-collapsed">
        <Avatar
          name={onlineAuthor?.name ?? demo?.profile.name ?? "Tú"}
          photo={onlineAuthor?.photo ?? demo?.profile.photo ?? ""}
          color={
            onlineAuthor?.color ??
            demo?.profile.color ??
            colorForName(demo?.profile.name ?? "Tú")
          }
          size="sm"
        />
        <button
          type="button"
          className="composer-prompt"
          onClick={() => setExpanded(true)}
        >
          ¿Qué estás aprendiendo hoy?
        </button>
        <button
          type="button"
          className="composer-icon-btn"
          onClick={() => setExpanded(true)}
          aria-label="Escribir una publicación con foto"
        >
          <Icon name="image" size={20} />
        </button>
      </div>
    );
  }

  return (
    <Card className="composer-expanded">
      <label htmlFor="postText">Publicar algo</label>
      <textarea
        id="postText"
        placeholder="¿Qué estás aprendiendo hoy? Comparte un avance, una duda o un recurso… Si es writeup: resumen, reconocimiento, el momento clave y la lección."
        maxLength={max}
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoFocus
      />
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <span className="charcount">
          {text.length}/{max}
        </span>
      </div>
      <label htmlFor="postType">Tipo de contenido</label>
      <select
        id="postType"
        value={type}
        onChange={(e) => setType(e.target.value as "post" | "corta" | "writeup")}
      >
        <option value="post">Publicación</option>
        <option value="corta">Publicación corta (estilo X) · 280 caracteres</option>
        <option value="writeup">Writeup</option>
      </select>
      <label htmlFor="postCategory">Categoría</label>
      <select
        id="postCategory"
        value={category}
        onChange={(e) => setCategory(e.target.value)}
      >
        {POST_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <div className="form-actions">
        <Button variant="ghost" size="small" onClick={() => fileRef.current?.click()}>
          <Icon name="image" size={16} /> Agregar foto
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => onPhotoChosen(e.target.files?.[0])}
          aria-label="Elegir foto para la publicación"
        />
        {imgName ? <span className="hint">{imgName}</span> : null}
        {imgUrl ? (
          <Button
            size="small"
            variant="ghost"
            onClick={() => {
              setImgUrl("");
              setImgName("");
            }}
          >
            Quitar foto
          </Button>
        ) : null}
      </div>
      {imgUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imgUrl} alt="Foto de tu publicación" className="composer-photo-preview" />
      ) : null}
      <div className="form-actions">
        <Button variant="accent" onClick={publish}>
          Publicar
        </Button>
        <Button variant="ghost" onClick={() => setExpanded(false)}>
          Cerrar
        </Button>
        <span className="hint">
          La publicación corta admite 280 caracteres. Publicar no da puntos: los
          puntos y el XP se ganan en CTF, resolviendo retos y publicando problemas.
        </span>
      </div>
      {notice ? <p className="notice" role="status">{notice}</p> : null}
    </Card>
  );
}

/* ------------------------- Columna derecha (PC) ------------------------- */
/* Tendencias, "A quién seguir" y próximos hackatones. En línea, el
   bloque de hackatones se carga de Supabase (migración 013) y marca
   la asistencia del usuario; en demo usa los hackatones demo. */
interface HomeAsideOnline {
  posts: OnlinePost[];
  suggestions: FollowSuggestion[];
  followingIds: Set<string>;
  followBusy: string | null;
  loggedIn: boolean;
  onToggleFollow: (id: string) => void;
  /** Próximos hackatones con mi asistencia (migración 013). */
  hackathons: AsideHackathon[];
}

/** Hackatón próximo para la columna derecha (con mi asistencia). */
interface AsideHackathon {
  id: string;
  name: string;
  /** "2026-12-12" o "" si no tiene fecha. */
  date: string;
  place: string;
  myStatus: "asistire" | "interesa" | null;
  remind: boolean;
  /** "Hoy" / "Mañana" / "Faltan N días" / null. */
  daysLabel: string | null;
}

function HomeAside({
  demo,
  online,
}: {
  demo: DemoData | null;
  online?: HomeAsideOnline | null;
}) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState("");
  const trends = demo
    ? Object.entries(
        demo.posts.reduce<Record<string, number>>((acc, p) => {
          acc[p.category] = (acc[p.category] ?? 0) + 1;
          return acc;
        }, {}),
      )
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
    : online
      ? [...online.posts
          .flatMap((p) => extractHashtags(p.text))
          .reduce<Map<string, number>>((acc, h) => {
            const k = h.toLowerCase();
            acc.set(k, (acc.get(k) ?? 0) + 1);
            return acc;
          }, new Map())
          .entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
      : [];
  /* Temas por categoría (solo en línea): las tendencias son los
     #hashtags reales; las categorías se muestran aparte. */
  const onlineTopics = online
    ? Object.entries(
        online.posts.reduce<Record<string, number>>((acc, p) => {
          if (p.category) acc[p.category] = (acc[p.category] ?? 0) + 1;
          return acc;
        }, {}),
      )
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
    : [];
  const followSuggestions = demo
    ? [
        {
          name: demo.conversations[0]?.name ?? "",
          handle: demo.conversations[0]?.handle ? `@${demo.conversations[0].handle}` : "",
          href: demo.conversations[0]?.handle
            ? `/perfil/${demo.conversations[0].handle}?demo=1`
            : "/mensajes?demo=1",
          desc: "Te escribió hace poco",
        },
        {
          name: demo.pages[0]?.name ?? "",
          handle: "Página",
          href: "/paginas?demo=1",
          desc: demo.pages[0]?.desc ?? "",
        },
      ].filter((s) => s.name)
    : [];
  const hackathons = demo?.hackathons ?? [];

  return (
    <aside className="home-aside" aria-label="Recomendaciones">
      {/* Buscador (estilo X): arriba de la columna derecha; lleva a
          /explorar con la consulta (?q=). */}
      <form
        className="rail-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          const q = searchQuery.trim();
          router.push(q ? `/explorar?q=${encodeURIComponent(q)}` : "/explorar");
        }}
      >
        <Icon name="search" size={18} />
        <input
          type="search"
          placeholder="Buscar en HackRadar"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label="Buscar en HackRadar"
        />
      </form>
      <Card>
        <h3 style={{ fontSize: "1rem" }}>Tendencias</h3>
        {trends.length ? (
          <div className="aside-list">
            {trends.map(([cat, n]) => (
              <div key={cat}>
                <Link href="/explorar">{cat}</Link>
                <p>{plural(n, "publicación", "publicaciones")}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="hint" style={{ margin: ".5rem 0 0" }}>
            Todavía no hay tendencias: cuando la comunidad publique, aquí verás
            los temas más comentados.
          </p>
        )}
        {onlineTopics.length ? (
          <div className="aside-list" style={{ marginTop: ".6rem" }}>
            <p style={{ fontSize: ".85rem", fontWeight: 600, margin: 0 }}>Temas</p>
            {onlineTopics.map(([cat, n]) => (
              <div key={cat}>
                <Link href="/explorar">{cat}</Link>
                <p>{plural(n, "publicación", "publicaciones")}</p>
              </div>
            ))}
          </div>
        ) : null}
      </Card>

      <Card>
        <h3 style={{ fontSize: "1rem" }}>A quién seguir</h3>
        {online ? (
          online.suggestions.length ? (
            <div className="aside-list">
              {online.suggestions.map((s) => {
                const following = online.followingIds.has(s.id);
                return (
                  <div key={s.id}>
                    <ProfileLink handle={s.handle} ariaLabel={`Ver perfil de ${s.name}`}>
                      {s.name}{" "}
                      <span style={{ color: "var(--muted)" }}>@{s.handle}</span>
                    </ProfileLink>
                    <p>
                      <Button
                        size="small"
                        variant={following ? "ghost" : "accent"}
                        disabled={online.followBusy === s.id}
                        ariaPressed={following}
                        onClick={() => online.onToggleFollow(s.id)}
                      >
                        {following ? "Siguiendo" : "Seguir"}
                      </Button>
                    </p>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="hint" style={{ margin: ".5rem 0 0" }}>
              Todavía no hay sugerencias. Cuando haya más gente en la comunidad,
              aparecerán aquí.
            </p>
          )
        ) : followSuggestions.length ? (
          <div className="aside-list">
            {followSuggestions.map((s) => (
              <div key={s.name}>
                <Link href={s.href}>
                  {s.name} {s.handle ? <span style={{ color: "var(--muted)" }}>{s.handle}</span> : null}
                </Link>
                <p>{s.desc}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="hint" style={{ margin: ".5rem 0 0" }}>
            Todavía no hay sugerencias. Cuando haya más gente en la comunidad,
            aparecerán aquí.
          </p>
        )}
      </Card>

      <Card>
        <h3 style={{ fontSize: "1rem" }}>Próximos hackatones</h3>
        {online ? (
          online.hackathons.length ? (
            <div className="aside-list">
              {online.hackathons.map((h) => (
                <div key={h.id}>
                  <Link href="/hackatones">{h.name}</Link>
                  <p>
                    {h.date ? fmtDate(h.date) : "Fecha por definir"}
                    {h.place ? ` · ${h.place}` : ""}
                    {h.daysLabel ? ` · ${h.daysLabel}` : ""}
                  </p>
                  {h.myStatus ? (
                    <p>
                      <span className="tag accent">
                        {h.myStatus === "asistire" ? "Asistirás" : "Te interesa"}
                      </span>
                      {h.remind ? (
                        <span className="tag">Recordatorio</span>
                      ) : null}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <p className="hint" style={{ margin: ".5rem 0 0" }}>
              Todavía no hay hackatones publicados. Cuando se anuncie uno, lo
              verás aquí.
            </p>
          )
        ) : hackathons.length ? (
          <div className="aside-list">
            {hackathons.map((h) => (
              <div key={h.id}>
                <Link href="/hackatones">{h.name}</Link>
                <p>
                  {fmtDate(h.date)}
                  {h.place ? ` · ${h.place}` : ""}
                </p>
                {h.joined ? (
                  <p>
                    <span className="tag accent">Asistirás</span>
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <p className="hint" style={{ margin: ".5rem 0 0" }}>
            Todavía no hay hackatones publicados. Cuando se anuncie uno, lo
            verás aquí.
          </p>
        )}
      </Card>
    </aside>
  );
}

export function HomeContent({ demo }: { demo: DemoData | null }) {
  /* Publicaciones de esta visita (demo): las nuevas van arriba y las
     eliminadas se ocultan. En el flujo normal no hay muro todavía. */
  const [extraPosts, setExtraPosts] = useState<DemoPost[]>([]);
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [quoteSeed, setQuoteSeed] = useState<{ n: number; text: string } | null>(null);

  const basePosts = demo ? demo.posts : [];
  const posts = [...extraPosts, ...basePosts].filter((p) => !deletedIds.has(p.id));
  const topLevel = posts.filter((p) => !p.parentId);

  /* ------------------------- Modo en línea ------------------------- */
  const configured = isSupabaseConfigured();
  const { user, loading: sessionLoading } = useSessionUser();
  const router = useRouter();
  const onlineMode = configured && !demo;
  const [onlinePosts, setOnlinePosts] = useState<OnlinePost[]>([]);
  const [onlineLoading, setOnlineLoading] = useState(false);
  const [onlineError, setOnlineError] = useState("");
  const [feedTab, setFeedTab] = useState<"para-ti" | "siguiendo">("para-ti");
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [suggestions, setSuggestions] = useState<FollowSuggestion[]>([]);
  const [asideHackathons, setAsideHackathons] = useState<AsideHackathon[]>(
    [],
  );
  const [myProfile, setMyProfile] = useState<{
    name: string;
    handle: string;
    color: string;
    photo: string;
  } | null>(null);
  const [followBusy, setFollowBusy] = useState<string | null>(null);

  /* Carga del muro: posts con autor, comentarios, reacciones,
     guardados y follows. La lectura es pública; sin sesión solo
     faltan los datos propios (mis reacciones, guardados, follows). */
  useEffect(() => {
    if (!onlineMode) return;
    let cancelled = false;
    const supabase = createClient();
    const userId = user?.id ?? null;
    const userEmail = user?.email ?? "";
    const userMeta = (user?.user_metadata ?? {}) as Record<string, unknown>;
    (async () => {
      setOnlineLoading(true);
      setOnlineError("");
      const { data: postRows, error: postsError } = await supabase
        .from("posts")
        .select("id, author_id, body, post_type, category, image_url, parent_id, repost_of_id, quote_of_id, page_id, created_at")
        .order("created_at", { ascending: false })
        .limit(60);
      if (cancelled) return;
      if (postsError || !postRows) {
        setOnlineError("No se pudo cargar el muro. Revisa tu conexión e inténtalo de nuevo.");
        setOnlineLoading(false);
        return;
      }
      const rows = postRows as unknown as PostRow[];
      const postIds = rows.map((r) => r.id);
      const [{ data: commentRows }, { data: reactionRows }] = await Promise.all([
        postIds.length
          ? supabase.from("comments").select("id, post_id, author_id, body, created_at").in("post_id", postIds).order("created_at", { ascending: true })
          : Promise.resolve({ data: [] as CommentRow[] }),
        postIds.length
          ? supabase.from("reactions").select("post_id, user_id, emoji").in("post_id", postIds)
          : Promise.resolve({ data: [] as ReactionRow[] }),
      ]);
      if (cancelled) return;
      const comments = (commentRows ?? []) as unknown as CommentRow[];
      const reactions = (reactionRows ?? []) as unknown as ReactionRow[];
      const authorIds = [...new Set([...rows.map((r) => r.author_id), ...comments.map((c) => c.author_id)])];
      const { data: profileRows } = authorIds.length
        ? await supabase.from("profiles_public").select("id, handle, display_name, avatar_color, avatar_url").in("id", authorIds)
        : { data: [] as ProfileRow[] };
      if (cancelled) return;
      const profiles = new Map<string, ProfileRow>();
      ((profileRows ?? []) as unknown as ProfileRow[]).forEach((p) => profiles.set(p.id, p));
      const profileOf = (id: string) => profiles.get(id) ?? profileFallback(id);

      let savedIds = new Set<string>();
      let myFollows = new Set<string>();
      let myReposts = new Set<string>();
      if (userId) {
        const [{ data: savedRows }, { data: followRows }, { data: repostRows }] = await Promise.all([
          supabase.from("saved_posts").select("post_id").eq("user_id", userId).not("post_id", "is", null),
          supabase.from("follows").select("following_id").eq("follower_id", userId),
          supabase.from("posts").select("repost_of_id").eq("author_id", userId).not("repost_of_id", "is", null),
        ]);
        if (cancelled) return;
        savedIds = new Set(((savedRows ?? []) as { post_id: string }[]).map((r) => r.post_id));
        myFollows = new Set(((followRows ?? []) as { following_id: string }[]).map((r) => r.following_id));
        myReposts = new Set(((repostRows ?? []) as { repost_of_id: string }[]).map((r) => r.repost_of_id));
      }

      const byPost = new Map<string, OnlineComment[]>();
      comments.forEach((c) => {
        const a = profileOf(c.author_id);
        const list = byPost.get(c.post_id) ?? [];
        list.push({
          id: c.id,
          text: c.body,
          ts: Date.parse(c.created_at),
          authorId: c.author_id,
          authorName: a.display_name || a.handle,
          authorHandle: a.handle,
        });
        byPost.set(c.post_id, list);
      });
      const countsByPost = new Map<string, Record<string, number>>();
      const mineByPost = new Map<string, string[]>();
      reactions.forEach((r) => {
        const counts = countsByPost.get(r.post_id) ?? {};
        counts[r.emoji] = (counts[r.emoji] ?? 0) + 1;
        countsByPost.set(r.post_id, counts);
        if (userId && r.user_id === userId) {
          const mine = mineByPost.get(r.post_id) ?? [];
          mine.push(r.emoji);
          mineByPost.set(r.post_id, mine);
        }
      });
      const mapped: OnlinePost[] = rows.map((r) => {
        const a = profileOf(r.author_id);
        return {
          id: r.id,
          authorId: r.author_id,
          authorName: a.display_name || a.handle,
          authorHandle: a.handle,
          authorColor: a.avatar_color || "#27272a",
          authorPhoto: a.avatar_url ?? "",
          text: r.body,
          ts: Date.parse(r.created_at),
          type: (r.post_type === "corta" || r.post_type === "writeup" ? r.post_type : "post") as OnlinePost["type"],
          category: r.category,
          img: r.image_url ?? "",
          parentId: r.parent_id,
          pageId: r.page_id,
          repostOf: r.repost_of_id ?? undefined,
          quoteOf: r.quote_of_id ?? undefined,
          reactions: countsByPost.get(r.id) ?? {},
          myReactions: mineByPost.get(r.id) ?? [],
          saved: savedIds.has(r.id),
          repostedByMe: myReposts.has(r.id),
          comments: byPost.get(r.id) ?? [],
        };
      });
      setOnlinePosts(mapped);
      setFollowingIds(myFollows);

      /* Sugerencias: perfiles recientes que no soy yo. */
      const { data: suggRows } = await supabase
        .from("profiles_public")
        .select("id, handle, display_name, avatar_color, avatar_url, visibility")
        .order("created_at", { ascending: false })
        .limit(10);
      if (cancelled) return;
      setSuggestions(
        ((suggRows ?? []) as unknown as (ProfileRow & { visibility?: string })[])
          .filter((p) => p.id !== userId && p.visibility !== "private")
          .slice(0, 5)
          .map((p) => ({
            id: p.id,
            name: p.display_name || p.handle,
            handle: p.handle,
            color: p.avatar_color || "#27272a",
          })),
      );
      if (userId) {
        /* Perfil propio directo: no depende del mapa de autores del
           muro. Con el muro vacío el usuario no es autor de nada y el
           mapa no lo trae; sin esta consulta el saludo caía en
           "Crea tu cuenta". */
        let mine = profiles.get(userId) ?? null;
        if (!mine) {
          const { data: ownRow } = await supabase
            .from("profiles")
            .select("id, handle, display_name, avatar_color, avatar_url")
            .eq("id", userId)
            .maybeSingle();
          if (cancelled) return;
          mine = (ownRow as unknown as ProfileRow | null) ?? null;
        }
        if (!mine) {
          /* Fila ausente: la crea el propio usuario (ver
             ensureOwnProfile). Si tampoco se pudo, el saludo usa
             los datos de la sesión; no se rompe nada. */
          mine = await ensureOwnProfile(supabase, userId, userEmail, userMeta);
          if (cancelled) return;
        }
        if (mine) {
          setMyProfile({
            name: mine.display_name || mine.handle,
            handle: mine.handle,
            color: mine.avatar_color || "#27272a",
            photo: mine.avatar_url ?? "",
          });
        }
      }
      setOnlineLoading(false);
    })().catch(() => {
      if (!cancelled) {
        setOnlineError("No se pudo cargar el muro. Revisa tu conexión e inténtalo de nuevo.");
        setOnlineLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [onlineMode, user?.id, user?.email, user?.user_metadata]);

  /* Columna derecha: próximos hackatones con mi asistencia
     (migración 013). Si la 013 aún no está aplicada, la lectura de
     asistencia falla y se muestran los hackatones sin marca: Inicio
     no se rompe por eso. */
  useEffect(() => {
    if (!onlineMode) return;
    let cancelled = false;
    const supabase = createClient();
    (async () => {
      try {
        const { data: hackData, error: hackError } = await supabase
          .from("hackathons")
          .select("id,title,starts_at,location")
          .order("starts_at", { ascending: true, nullsFirst: false })
          .limit(10);
        if (hackError || cancelled) return;
        const rows = (hackData ?? []) as {
          id: string;
          title: string;
          starts_at: string | null;
          location: string;
        }[];
        const upcoming = rows
          .filter((h) => !h.starts_at || daysUntilLabel(h.starts_at) !== null)
          .slice(0, 5);
        const byId = new Map<
          string,
          { status: "asistire" | "interesa"; remind: boolean }
        >();
        if (user?.id && upcoming.length > 0) {
          const { data: attData } = await supabase
            .from("hackathon_attendance")
            .select("hackathon_id,status,remind")
            .eq("user_id", user.id)
            .in(
              "hackathon_id",
              upcoming.map((h) => h.id),
            );
          if (cancelled) return;
          for (const r of (attData ?? []) as {
            hackathon_id: string;
            status: string;
            remind: boolean;
          }[]) {
            if (r.status === "asistire" || r.status === "interesa") {
              byId.set(r.hackathon_id, {
                status: r.status,
                remind: !!r.remind,
              });
            }
          }
        }
        if (cancelled) return;
        setAsideHackathons(
          upcoming.map((h) => ({
            id: h.id,
            name: h.title,
            date: h.starts_at ? h.starts_at.slice(0, 10) : "",
            place: h.location,
            myStatus: byId.get(h.id)?.status ?? null,
            remind: byId.get(h.id)?.remind ?? false,
            daysLabel: daysUntilLabel(h.starts_at),
          })),
        );
      } catch {
        /* Sin hackatones en la columna: no se rompe Inicio. */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onlineMode, user?.id]);

  /* Escritura sin sesión: a /login con vuelta a Inicio. */
  function requireAuth(): boolean {
    if (user) return true;
    router.push("/login?next=/");
    return false;
  }

  async function publishOnline(input: {
    text: string;
    type: "post" | "corta" | "writeup";
    category: string;
    img: string;
    imgFile?: File | null;
  }): Promise<boolean> {
    if (!requireAuth() || !user) return false;
    /* La foto se sube a Storage (bucket post-images) y se guarda su
       URL pública; nunca se guarda el data URL en la base. */
    let imageUrl: string | null = null;
    if (input.imgFile) {
      try {
        const safeName = input.imgFile.name.replace(/[^A-Za-z0-9._-]/g, "-");
        imageUrl = await uploadToStorage(
          STORAGE_BUCKETS.POST_IMAGES,
          `${user.id}/${Date.now()}-${safeName}`,
          input.imgFile,
        );
      } catch {
        return false;
      }
    }
    const { data, error } = await createClient()
      .from("posts")
      .insert({
        author_id: user.id,
        body: input.text,
        post_type: input.type,
        category: input.category,
        image_url: imageUrl,
      })
      .select("id, created_at")
      .single();
    if (error || !data) return false;
    const row = data as { id: string; created_at: string };
    const me = myProfile ?? { name: "Tú", handle: "", color: "#27272a", photo: "" };
    setOnlinePosts((prev) => [
      {
        id: row.id,
        authorId: user.id,
        authorName: me.name,
        authorHandle: me.handle,
        authorColor: me.color,
        authorPhoto: me.photo,
        text: input.text,
        ts: Date.parse(row.created_at),
        type: input.type,
        category: input.category,
        img: imageUrl ?? "",
        parentId: null,
        pageId: null,
        reactions: {},
        myReactions: [],
        saved: false,
        repostedByMe: false,
        comments: [],
      },
      ...prev,
    ]);
    return true;
  }

  function handlersFor(p: OnlinePost): OnlinePostHandlers {
    return {
      onToggleReaction: async (emoji) => {
        if (!requireAuth() || !user) return false;
        const supabase = createClient();
        const has = p.myReactions.includes(emoji);
        if (has) {
          const { error } = await supabase
            .from("reactions")
            .delete()
            .eq("post_id", p.id)
            .eq("user_id", user.id)
            .eq("emoji", emoji);
          if (error) return false;
        } else {
          const { error } = await supabase
            .from("reactions")
            .insert({ post_id: p.id, user_id: user.id, emoji });
          if (error) return false;
        }
        setOnlinePosts((prev) =>
          prev.map((x) =>
            x.id === p.id
              ? {
                  ...x,
                  myReactions: has
                    ? x.myReactions.filter((r) => r !== emoji)
                    : [...x.myReactions, emoji],
                  reactions: {
                    ...x.reactions,
                    [emoji]: Math.max(0, (x.reactions[emoji] ?? 0) + (has ? -1 : 1)),
                  },
                }
              : x,
          ),
        );
        return true;
      },
      onAddComment: async (text) => {
        if (!requireAuth() || !user) return false;
        const { data, error } = await createClient()
          .from("comments")
          .insert({ post_id: p.id, author_id: user.id, body: text })
          .select("id, created_at")
          .single();
        if (error || !data) return false;
        const row = data as { id: string; created_at: string };
        const me = myProfile ?? { name: "Tú", handle: "" };
        setOnlinePosts((prev) =>
          prev.map((x) =>
            x.id === p.id
              ? {
                  ...x,
                  comments: [
                    ...x.comments,
                    {
                      id: row.id,
                      authorId: user.id,
                      text,
                      ts: Date.parse(row.created_at),
                      authorName: me.name,
                      authorHandle: me.handle,
                    },
                  ],
                }
              : x,
          ),
        );
        return true;
      },
      onToggleSave: async () => {
        if (!requireAuth() || !user) return false;
        const supabase = createClient();
        if (p.saved) {
          const { error } = await supabase
            .from("saved_posts")
            .delete()
            .eq("user_id", user.id)
            .eq("post_id", p.id);
          if (error) return false;
        } else {
          const { error } = await supabase
            .from("saved_posts")
            .insert({ user_id: user.id, post_id: p.id, collection_id: null });
          if (error) return false;
        }
        setOnlinePosts((prev) =>
          prev.map((x) => (x.id === p.id ? { ...x, saved: !x.saved } : x)),
        );
        return true;
      },
      onToggleRepost: async () => {
        if (!requireAuth() || !user) return false;
        const supabase = createClient();
        if (p.repostedByMe) {
          const { error } = await supabase
            .from("posts")
            .delete()
            .eq("author_id", user.id)
            .eq("repost_of_id", p.id);
          if (error) return false;
          setOnlinePosts((prev) =>
            prev
              .filter((x) => !(x.authorId === user.id && x.repostOf === p.id))
              .map((x) => (x.id === p.id ? { ...x, repostedByMe: false } : x)),
          );
        } else {
          const { data, error } = await supabase
            .from("posts")
            .insert({ author_id: user.id, body: "", post_type: "post", category: "", repost_of_id: p.id })
            .select("id, created_at")
            .single();
          if (error || !data) return false;
          const row = data as { id: string; created_at: string };
          const me = myProfile ?? { name: "Tú", handle: "", color: "#27272a", photo: "" };
          setOnlinePosts((prev) => {
            const withFlag = prev.map((x) =>
              x.id === p.id ? { ...x, repostedByMe: true } : x,
            );
            return [
              {
                id: row.id,
                authorId: user.id,
                authorName: me.name,
                authorHandle: me.handle,
                authorColor: me.color,
                authorPhoto: me.photo,
                text: "",
                ts: Date.parse(row.created_at),
                type: "post" as const,
                category: "",
                img: "",
                parentId: null,
                pageId: null,
                repostOf: p.id,
                reactions: {},
                myReactions: [],
                saved: false,
                repostedByMe: false,
                comments: [],
              },
              ...withFlag,
            ];
          });
        }
        return true;
      },
      onEditPost: async (text) => {
        if (!requireAuth() || !user) return false;
        const { error } = await createClient()
          .from("posts")
          .update({ body: text })
          .eq("id", p.id)
          .eq("author_id", user.id);
        if (error) return false;
        setOnlinePosts((prev) =>
          prev.map((x) => (x.id === p.id ? { ...x, text } : x)),
        );
        return true;
      },
    };
  }

  async function deleteOnlinePost(id: string): Promise<void> {
    if (!requireAuth() || !user) return;
    const imageUrl = onlinePosts.find((x) => x.id === id)?.img;
    const { error } = await createClient()
      .from("posts")
      .delete()
      .eq("id", id)
      .eq("author_id", user.id);
    if (error) {
      setOnlineError("No se pudo eliminar la publicación. Inténtalo de nuevo.");
      return;
    }
    /* La foto también se borra de Storage: si no, seguiría
       accesible por su URL pública (A6). */
    void removeFromStorageUrl(imageUrl);
    /* En la base, borrar el post borra en cascada sus respuestas y
       reposts; aquí se quitan igual. */
    setOnlinePosts((prev) =>
      prev.filter(
        (x) => x.id !== id && x.parentId !== id && x.repostOf !== id && x.quoteOf !== id,
      ),
    );
  }

  async function toggleFollowOnline(id: string): Promise<void> {
    if (!requireAuth() || !user) return;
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
      if (!error) {
        setFollowingIds((prev) => new Set(prev).add(id));
      }
    }
    setFollowBusy(null);
  }

  const onlineDemoPosts = useMemo(() => onlinePosts.map(toDemoPost), [onlinePosts]);
  const onlineAuthors = useMemo(() => {
    const map: Record<string, { id: string; name: string; handle: string }> = {};
    onlinePosts.forEach((p) => {
      map[p.id] = { id: p.authorId, name: p.authorName, handle: p.authorHandle };
    });
    return map;
  }, [onlinePosts]);
  const onlineTopLevel = useMemo(() => {
    const list = feedTab === "siguiendo"
      ? onlinePosts.filter((p) => followingIds.has(p.authorId))
      : onlinePosts;
    return list.filter((p) => !p.parentId);
  }, [onlinePosts, feedTab, followingIds]);

  /* Saludo: depende de la sesión, no de `myProfile`. Si la fila de
     `profiles` falta, el nombre sale de los metadatos de Auth
     (nombre del registro) o de la parte local del correo. */
  const sessionMeta = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const sessionName =
    typeof sessionMeta.name === "string" && sessionMeta.name.trim()
      ? sessionMeta.name.trim()
      : (user?.email?.split("@")[0] ?? "");
  const greetName =
    (myProfile?.name ?? sessionName).trim().split(/\s+/)[0] || "hacker";

  /* Pestañas del muro (estilo X: arriba del todo, texto con subrayado
     en la activa; en PC quedan fijas al hacer scroll). Solo en línea
     y sin demo; en demo el muro usa las etiquetas de seguidos. */
  const feedTabs = onlineMode ? (
    <div className="feed-tabs" role="group" aria-label="Filtrar el muro">
      <button
        type="button"
        aria-pressed={feedTab === "para-ti"}
        className={`feed-tab${feedTab === "para-ti" ? " active" : ""}`}
        onClick={() => setFeedTab("para-ti")}
      >
        Para ti
      </button>
      <button
        type="button"
        aria-pressed={feedTab === "siguiendo"}
        className={`feed-tab${feedTab === "siguiendo" ? " active" : ""}`}
        onClick={() => setFeedTab("siguiendo")}
      >
        Siguiendo
      </button>
    </div>
  ) : null;

  return (
    <>
      <SectionHeader
        title="Inicio"
        desc="El muro de tu comunidad: publica avances, dudas y writeups, reacciona y comenta."
      />

      {!demo && !configured ? <BackendNotice /> : null}

      <div className="home-layout">
        <div className="home-feed">
          {feedTabs}
          {/* Orden del muro (estructura X): pestañas, compositor,
              tarjeta de saludo, muro o estado vacío. La tarjeta de
              saludo depende solo de la sesión (`user`), no de
              `myProfile`: con el muro vacío el perfil propio no
              estaba en el mapa de autores y el saludo caía en
              "Crea tu cuenta". */}
          <Composer
            demo={demo}
            seed={quoteSeed}
            onPublish={(post) => setExtraPosts((prev) => [post, ...prev])}
            onlinePublish={onlineMode ? publishOnline : undefined}
            onlineAuthor={onlineMode ? myProfile : undefined}
          />

          {!demo ? (
            <nav className="chips" aria-label="Atajos de Inicio" style={{ margin: ".7rem 0" }}>
              <Button href="/historias" size="small" variant="ghost">Historias</Button>
              <Button href="/reels" size="small" variant="ghost">Reels</Button>
              <Button href="/explorar" size="small" variant="ghost">Explorar personas</Button>
            </nav>
          ) : null}

          {demo ? (
            <SummaryCard demo={demo} />
          ) : onlineMode && sessionLoading ? (
            <Card>
              <p className="hint" role="status">Cargando tu perfil…</p>
            </Card>
          ) : onlineMode && user ? (
            <Card>
              <div style={{ display: "flex", gap: ".8rem", alignItems: "center", flexWrap: "wrap" }}>
                <h2 style={{ fontSize: "1rem", flex: 1, minWidth: "8rem" }}>
                  Hola de nuevo, {greetName}
                </h2>
                {myProfile?.handle ? (
                  <span className="tag">@{myProfile.handle}</span>
                ) : null}
              </div>
              {myProfile ? null : (
                <p style={{ margin: ".35rem 0 0", color: "var(--ink2)", fontSize: ".92rem" }}>
                  Completa tu perfil para que tu nombre y apodo aparezcan
                  en la comunidad.
                </p>
              )}
              <div className="form-actions">
                <Button href="/perfil" size="small" variant="ghost">
                  Ver mi perfil
                </Button>
                <Button href="/ctf" size="small" variant="ghost">
                  Resolver retos
                </Button>
              </div>
            </Card>
          ) : (
            <Card>
              <h3 style={{ fontSize: "1rem" }}>Bienvenido a HackRadar</h3>
              <p style={{ margin: ".35rem 0 0", color: "var(--ink2)", fontSize: ".92rem" }}>
                La comunidad hacker de México: hackatones, CTF, salas de práctica,
                equipos y CVE colaborativo. Crea tu cuenta para publicar, seguir
                gente y guardar tu progreso.
              </p>
              <div className="form-actions">
                <Button href="/registro" variant="accent" size="small">
                  Crear mi cuenta
                </Button>
                <Button href="/login" size="small" variant="ghost">
                  Ya tengo cuenta
                </Button>
              </div>
            </Card>
          )}

          <NextLearningStep />

          {demo ? <StoriesRail demo={demo} /> : null}
          {demo ? <ReelsStrip demo={demo} /> : null}

          {demo ? (
            <>
              <div className="rowtags">
                <span className="tag">Siguiendo</span>
                {demo.following.map((f) => (
                  <ProfileLink key={f} handle={f} className="tag">
                    {f}
                  </ProfileLink>
                ))}
              </div>
              <Card>
                {topLevel.map((p) => (
                  <PostCard
                    key={p.id}
                    post={p}
                    authorName={demo.profile.name}
                    authorHandle={demo.profile.handle}
                    authorColor={demo.profile.color}
                    authorPhoto={demo.profile.photo}
                    posts={posts}
                    onDelete={(id) =>
                      setDeletedIds((prev) => new Set(prev).add(id))
                    }
                    onQuote={(text) =>
                      setQuoteSeed((prev) => ({
                        n: (prev?.n ?? 0) + 1,
                        text: `«${text}»\n`,
                      }))
                    }
                  />
                ))}
              </Card>
            </>
          ) : onlineMode ? (
            <>
              {onlineError ? <p className="notice" role="status">{onlineError}</p> : null}
              {onlineLoading || sessionLoading ? (
                <p className="hint" role="status" style={{ marginTop: "1rem" }}>Cargando publicaciones…</p>
              ) : feedTab === "siguiendo" && !user ? (
                <EmptyState
                  icon="📭"
                  title="Inicia sesión para ver a quién sigues"
                  text="La pestaña Siguiendo muestra solo lo que publican las personas que sigues. Inicia sesión para verla."
                  action={{ label: "Iniciar sesión", href: "/login?next=/" }}
                />
              ) : onlineTopLevel.length ? (
                <Card>
                  {onlineTopLevel.map((p) => (
                    <PostCard
                      key={p.id}
                      post={onlineDemoPosts.find((d) => d.id === p.id) ?? toDemoPost(p)}
                      authorName={p.authorName}
                      authorHandle={p.authorHandle}
                      authorColor={p.authorColor}
                      authorPhoto={p.authorPhoto}
                      authorId={p.authorId}
                      posts={onlineDemoPosts}
                      online={handlersFor(p)}
                      onlineComments={p.comments}
                      onlineAuthors={onlineAuthors}
                      repostedByMe={p.repostedByMe}
                      canManage={user?.id === p.authorId}
                      onDelete={(id) => void deleteOnlinePost(id)}
                      onQuote={(text) =>
                        setQuoteSeed((prev) => ({
                          n: (prev?.n ?? 0) + 1,
                          text: `«${text}»\n`,
                        }))
                      }
                    />
                  ))}
                </Card>
              ) : (
                <EmptyState
                  icon="📭"
                  title={
                    feedTab === "siguiendo"
                      ? "Nada de tus seguidos todavía"
                      : "Tu muro está vacío"
                  }
                  text={
                    feedTab === "siguiendo"
                      ? "Las personas que sigues aún no publican nada, o todavía no sigues a nadie. Explora la comunidad y sigue a quien te interese."
                      : "Aquí aparecerán tus publicaciones y las de tu comunidad. Escribe la primera: preséntate, cuenta qué estás aprendiendo o comparte un writeup corto."
                  }
                  action={
                    feedTab === "siguiendo"
                      ? { label: "Explorar personas", href: "/explorar" }
                      : user
                        ? { label: "Explorar personas", href: "/explorar" }
                        : { label: "Crear mi cuenta", href: "/registro" }
                  }
                  secondaryAction={
                    feedTab === "siguiendo"
                      ? { label: "Ver Para ti", onClick: () => setFeedTab("para-ti") }
                      : user
                        ? { label: "Resolver un reto CTF", href: "/ctf" }
                        : { label: "Explorar la comunidad", href: "/explorar" }
                  }
                />
              )}
            </>
          ) : (
            <EmptyState
              icon="📭"
              title="Tu muro está vacío"
              text="Aquí aparecerán tus publicaciones y las de tu comunidad. Escribe la primera: preséntate, cuenta qué estás aprendiendo o comparte un writeup corto."
              action={{ label: "Crear mi cuenta", href: "/registro" }}
            />
          )}
        </div>

        <HomeAside
          demo={demo}
          online={
            onlineMode
              ? {
                  posts: onlinePosts,
                  suggestions,
                  followingIds,
                  followBusy,
                  loggedIn: !!user,
                  onToggleFollow: (id) => void toggleFollowOnline(id),
                  hackathons: asideHackathons,
                }
              : undefined
          }
        />
      </div>
    </>
  );
}
