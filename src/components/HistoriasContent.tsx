/* Historias: riel y visor de historias de 24 h (texto/foto/color).
   Misma conducta que la app vieja (storiesHTML / openStoryForm /
   viewStory / deleteStory):
   - Solo se muestran las activas (menos de 24 h); las vencidas se
     borran solas y no aparecen en el riel.
   - Publicar: texto corto (máx. 280), foto opcional o color de fondo.
   - El visor muestra la cuenta regresiva y permite borrarla.
   En modo demo los cambios solo viven en memoria en esta visita.
   En modo servidor (Supabase configurado) las historias leen y
   escriben en la tabla stories con el cliente del navegador: se
   filtran por expires_at (creación + 24 h, también en RLS) y la
   foto, si la lleva, se sube a Storage (bucket post-images) con
   uploadToStorage. La lectura es pública; publicar y borrar exigen
   sesión (redirigen a /login) y borrar solo lo permite el autor.
   Sin conexión con el servidor, publicar avisa que nada se guarda. */

"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, EmptyState } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { NoBackendNotice } from "@/components/NoBackendNotice";
import { StoryViewer, isStoryActive, storyAge } from "@/components/StoryViewer";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import { removeFromStorageUrl, uploadToStorage } from "@/lib/storage";
import type { DemoData } from "@/lib/demo";
import { initialsOf } from "@/lib/demo";
import { validateImageFile, checkImageDimensions } from "@/lib/uploads";
import type { Story } from "@/lib/types";

const STORY_BGS = [
  { value: "#3A4479", name: "Índigo" },
  { value: "#27272a", name: "Zinc oscuro" },
  { value: "#1e3a5f", name: "Azul oscuro" },
  { value: "#0C0F14", name: "Marino" },
  { value: "#0e7490", name: "Turquesa" },
  { value: "#be185d", name: "Rosa oscuro" },
];

/* Vista interna de una historia: la misma forma en demo y en servidor. */
interface StoryVM {
  id: string;
  text: string;
  bg: string;
  img: string;
  ts: number;
  authorId: string;
  authorHandle: string;
  authorName: string;
  authorColor: string;
  mine: boolean;
}

function uid(): string {
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function safeFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80) || "foto.jpg";
}

export function HistoriasContent({ demo }: { demo: DemoData | null }) {
  const router = useRouter();
  const { user } = useSessionUser();
  const isDemo = demo !== null;
  const configured = isSupabaseConfigured();
  const mode = isDemo ? "demo" : configured ? "server" : "local";

  const [stories, setStories] = useState<StoryVM[]>(() =>
    (demo?.stories ?? []).map((s) => ({
      id: s.id,
      text: s.text,
      bg: s.bg,
      img: s.img,
      ts: s.ts,
      authorId: "",
      authorHandle: demo?.profile.handle ?? "",
      authorName: demo?.profile.name ?? "Tú",
      authorColor: demo?.profile.color ?? "#3A4479",
      mine: true,
    })),
  );
  const [viewIndex, setViewIndex] = useState<number | null>(null);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const [formOpen, setFormOpen] = useState(false);
  const [text, setText] = useState("");
  const [bg, setBg] = useState(STORY_BGS[0].value);
  const [imgUrl, setImgUrl] = useState("");
  const [imgName, setImgName] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(mode === "server");
  const [saving, setSaving] = useState(false);
  const pendingFileRef = useRef<File | null>(null);
  const photoRef = useRef<HTMLInputElement | null>(null);

  const active = stories.filter((s) => isStoryActive(s.ts));
  const author = demo?.profile.name ?? "Tú";
  const viewing = viewIndex !== null ? active[viewIndex] : undefined;

  /* ------------------------- Carga (servidor) ------------------------- */
  useEffect(() => {
    if (mode !== "server") return;
    let mounted = true;
    const supabase = createClient();
    (async () => {
      // RLS ya oculta las vencidas a quien no es autor; el filtro
      // por expires_at deja el riel solo con historias activas.
      const { data, error } = await supabase
        .from("stories")
        .select("id,author_id,body,bg_color,image_url,created_at,expires_at")
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(100);
      if (!mounted) return;
      if (error || !data) {
        setNotice("No se pudieron cargar las historias. Inténtalo de nuevo.");
        setLoading(false);
        return;
      }
      const rows = (data as Story[]).filter((s) => isStoryActive(Date.parse(s.created_at)));
      const { data: profiles } = await supabase
        .from("profiles_public")
        .select("id,handle,display_name,avatar_color")
        .in(
          "id",
          [...new Set(rows.map((r) => r.author_id))].filter(Boolean),
        );
      if (!mounted) return;
      const byId = new Map(
        ((profiles ?? []) as {
          id: string;
          handle: string;
          display_name: string;
          avatar_color: string;
        }[]).map((p) => [p.id, p]),
      );
      const me = user?.id ?? "";
      setStories(
        rows.map((s) => {
          const pr = byId.get(s.author_id);
          return {
            id: s.id,
            text: s.body,
            bg: s.bg_color,
            img: s.image_url ?? "",
            ts: Date.parse(s.created_at),
            authorId: s.author_id,
            authorHandle: pr?.handle ?? "",
            authorName: pr?.display_name ?? pr?.handle ?? "Miembro",
            authorColor: pr?.avatar_color ?? "#3A4479",
            mine: s.author_id === me,
          };
        }),
      );
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
    // El riel se carga al entrar; «mine» se recalcula al cambiar de sesión.
  }, [mode, user?.id]);

  /* Validación real de imagen (Fase 6): tamaño + firma mágica +
     dimensiones máximas (4.000 px por lado). Antes solo se
     comprobaban tamaño y firma: una imagen gigante se subía igual. */
  async function onPhotoChosen(file: File | undefined) {
    if (!file) return;
    const headError = await validateImageFile(file);
    if (headError) {
      setNotice(headError);
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const dims = await checkImageDimensions(objectUrl);
    if (typeof dims === "string") {
      URL.revokeObjectURL(objectUrl);
      setNotice(dims);
      return;
    }
    pendingFileRef.current = file;
    setImgUrl(objectUrl);
    setImgName(file.name);
    setNotice("");
  }

  function requireLogin(): boolean {
    if (!user) {
      router.push("/login?next=/historias");
      return false;
    }
    return true;
  }

  async function publishStory() {
    const t = text.trim();
    if (!t && !imgUrl) {
      setNotice("Escribe algo o agrega una foto.");
      return;
    }
    if (mode === "local") {
      setNotice(
        "La historia no se guardó: No hay conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.",
      );
      return;
    }
    if (mode === "server") {
      if (!requireLogin()) return;
      setSaving(true);
      let imageUrl: string | null = null;
      if (pendingFileRef.current) {
        try {
          imageUrl = await uploadToStorage(
            "post-images",
            `${user!.id}/${Date.now()}-${safeFileName(pendingFileRef.current.name)}`,
            pendingFileRef.current,
          );
        } catch {
          setNotice("No se pudo subir la foto. Inténtalo de nuevo.");
          setSaving(false);
          return;
        }
      }
      const { data, error } = await createClient()
        .from("stories")
        .insert({
          author_id: user!.id,
          body: t,
          bg_color: bg,
          image_url: imageUrl,
        })
        .select("id,author_id,body,bg_color,image_url,created_at,expires_at")
        .single();
      setSaving(false);
      if (error || !data) {
        setNotice("No se pudo publicar la historia. Inténtalo de nuevo.");
        return;
      }
      const row = data as Story;
      const story: StoryVM = {
        id: row.id,
        text: row.body,
        bg: row.bg_color,
        img: row.image_url ?? "",
        ts: Date.parse(row.created_at),
        authorId: row.author_id,
        authorHandle: "",
        authorName: "Tú",
        authorColor: "#3A4479",
        mine: true,
      };
      setStories((prev) => [story, ...prev]);
      setText("");
      setImgUrl("");
      setImgName("");
      pendingFileRef.current = null;
      setBg(STORY_BGS[0].value);
      setFormOpen(false);
      setNotice("Historia publicada: desaparece en 24 horas.");
      return;
    }
    const story: StoryVM = {
      id: uid(),
      text: t,
      bg,
      img: imgUrl,
      ts: Date.now(),
      authorId: "",
      authorHandle: "",
      authorName: author,
      authorColor: demo?.profile.color ?? "#3A4479",
      mine: true,
    };
    setStories((prev) => [story, ...prev]);
    setText("");
    setImgUrl("");
    setImgName("");
    pendingFileRef.current = null;
    setBg(STORY_BGS[0].value);
    setFormOpen(false);
    setNotice("Historia publicada: desaparece en 24 horas (solo en esta demostración: no se guarda).");
  }

  async function deleteStory(id: string) {
    if (mode === "server") {
      if (!requireLogin()) return;
      const imageUrl = stories.find((s) => s.id === id)?.img;
      const { error } = await createClient()
        .from("stories")
        .delete()
        .eq("id", id)
        .eq("author_id", user!.id);
      if (error) {
        setNotice("No se pudo eliminar la historia. Inténtalo de nuevo.");
        return;
      }
      void removeFromStorageUrl(imageUrl);
    }
    setStories((prev) => prev.filter((s) => s.id !== id));
    setViewIndex(null);
  }

  return (
    <div>
      <Card>
        <div style={{ display: "flex", gap: "0.6rem", alignItems: "center" }}>
          <h3 style={{ fontSize: "1rem", flex: 1, display: "flex", gap: "0.4rem", alignItems: "center" }}>
            <Icon name="clock" size={17} /> Historias
          </h3>
          <span className="tag">Duran 24 h</span>
        </div>
        <div className="stories" aria-label="Historias activas">
          <button type="button" className="story" onClick={() => setFormOpen((v) => !v)}>
            <span
              className="ring"
              style={{
                borderStyle: "dashed",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--muted)",
              }}
            >
              <Icon name="plus" size={22} />
            </span>
            <small>Tu historia</small>
          </button>
          {loading ? (
            <span className="hint" role="status">Cargando historias…</span>
          ) : (
            active.map((s, i) => (
              <button
                key={s.id}
                type="button"
                className={`story${seen.has(s.id) ? " seen" : ""}`}
                onClick={() => {
                  setSeen((prev) => new Set(prev).add(s.id));
                  setViewIndex(i);
                }}
                aria-label={`Ver historia de ${s.authorName} publicada ${storyAge(s.ts)}`}
              >
                <span className="ring">
                  {/* Avatar con las iniciales del autor y su color: el
                      texto de la historia ya no va dentro del círculo
                      (lo deformaba). */}
                  <span className="story-face" style={{ background: s.authorColor }}>
                    {initialsOf(s.authorName)}
                  </span>
                </span>
                <small>{storyAge(s.ts)}</small>
              </button>
            ))
          )}
        </div>
      </Card>

      {formOpen ? (
        <Card>
          <p className="hint" style={{ margin: "0 0 0.4rem" }}>
            Historias · desaparece en 24 h
          </p>
          <h2 style={{ fontSize: "1.2rem" }}>Tu historia de hoy</h2>
          <p style={{ color: "var(--muted)", fontSize: "0.92rem" }}>
            Un texto corto, una foto o las dos cosas. Se ve en el riel de historias de Inicio y
            se borra sola a las 24 horas.
          </p>
          <label htmlFor="storyText">Texto de la historia</label>
          <textarea
            id="storyText"
            maxLength={280}
            placeholder="Ej. Hoy cayó el reto de forense del CTF"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <span className="charcount">
            {text.length}/280 caracteres
          </span>
          <label>Color de fondo (si no lleva foto)</label>
          <div className="chips" role="group" aria-label="Color de fondo de la historia">
            {STORY_BGS.map((c) => (
              <button
                key={c.value}
                type="button"
                className={`tag${bg === c.value ? " accent" : ""}`}
                onClick={() => setBg(c.value)}
                aria-pressed={bg === c.value}
                aria-label={`Fondo de historia: ${c.name}`}
                style={{ cursor: "pointer", minHeight: "2.75rem" }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    display: "inline-block",
                    width: 12,
                    height: 12,
                    borderRadius: "50%",
                    background: c.value,
                    border: "1px solid var(--border-2)",
                  }}
                />
                {c.name}
              </button>
            ))}
          </div>
          <div className="form-actions">
            <Button size="small" variant="ghost" onClick={() => photoRef.current?.click()}>
              <Icon name="image" size={16} /> Agregar foto
            </Button>
            <input
              ref={photoRef}
              id="storyImgInput"
              aria-label="Elegir foto para tu historia"
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(e) => onPhotoChosen(e.target.files?.[0])}
            />
            {imgName ? <span className="hint">{imgName}</span> : null}
            {imgUrl ? (
              <Button size="small" variant="ghost" onClick={() => { setImgUrl(""); setImgName(""); pendingFileRef.current = null; }}>
                Quitar foto
              </Button>
            ) : null}
          </div>
          {imgUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imgUrl}
              alt="Foto de tu historia"
              style={{
                marginTop: "0.6rem",
                borderRadius: 8,
                border: "1px solid var(--border)",
                maxWidth: "100%",
                display: "block",
              }}
            />
          ) : null}
          <div className="form-actions">
            <Button variant="ghost" onClick={() => setFormOpen(false)}>
              Cancelar
            </Button>
            <Button variant="accent" onClick={publishStory} disabled={saving}>
              Publicar historia
            </Button>
          </div>
          {notice ? <NoBackendNotice text={notice} /> : null}
        </Card>
      ) : null}

      {!formOpen && notice ? <NoBackendNotice text={notice} /> : null}

      {active.length === 0 && !formOpen && !loading ? (
        <EmptyState
          icon="⏰"
          title="Sin historias activas"
          text="Las historias duran 24 horas y luego se borran solas. Publica la primera: un avance, una foto de tu laboratorio o el reto del día."
          action={{ label: "Publicar mi historia", onClick: () => setFormOpen(true) }}
          secondaryAction={{ label: "Ir a Inicio", href: isDemo ? "/?demo=1" : "/" }}
        />
      ) : null}

      {viewing && viewIndex !== null ? (
        <StoryViewer
          story={viewing}
          authorName={viewing.authorName}
          authorHandle={viewing.authorHandle}
          canDelete={viewing.mine}
          reportTarget={viewing.mine ? undefined : { targetType: "story", targetId: viewing.id, targetUserId: viewing.authorId, snapshot: viewing.text || "Historia con foto", targetLabel: viewing.authorHandle ? `@${viewing.authorHandle}` : viewing.authorName }}
          onClose={() => setViewIndex(null)}
          onDelete={deleteStory}
          onPrev={() => setViewIndex((i) => (i !== null && i > 0 ? i - 1 : i))}
          onNext={() => setViewIndex((i) => (i !== null && i < active.length - 1 ? i + 1 : i))}
          hasPrev={viewIndex > 0}
          hasNext={viewIndex < active.length - 1}
        />
      ) : null}
    </div>
  );
}
