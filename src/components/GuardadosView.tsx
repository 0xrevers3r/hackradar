/* Vista de /guardados — agente frontend 3.
   Colecciones con nombre y publicaciones guardadas, con mover y
   quitar. Con ?demo=1: las 2 colecciones del fundador ("Para leer
   luego" con 1 guardado, "CTF" vacía) y el resto sin colección.
   Sin demo: estado vacío honesto. Los cambios en demo viven solo en
   memoria; en línea la persistencia está en las tablas `collections`
   y `saved_posts` de Supabase. */

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card, EmptyState, SectionHeader } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { OverflowMenu } from "@/components/OverflowMenu";
import { BackendNotice } from "@/components/BackendNotice";
import { Icon } from "@/components/Icon";
import { ProfileLink } from "@/components/ProfileLink";
import { timeAgo, type DemoData } from "@/lib/demo";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";

interface Collection {
  id: string;
  name: string;
}

interface SavedPost {
  id: string;
  text: string;
  img: string;
  ts: number;
  type: string;
  collectionId: string | null;
}

/* ------------------------- Modo en línea ------------------------- */
/* Colecciones y guardados en Supabase (tablas collections y
   saved_posts, RLS: solo las del usuario). Borrar una colección
   primero suelta sus guardados (collection_id a null): la FK tiene
   ON DELETE CASCADE y, sin ese paso, borrar la colección borraría
   también los guardados. Sin sesión se muestra el estado vacío con
   enlace a iniciar sesión; la lectura de guardados es solo propia. */

interface OnlineSaved extends SavedPost {
  rowId: string;
  authorHandle: string;
}

function GuardadosOnline() {
  const { user, loading: sessionLoading } = useSessionUser();
  const [collections, setCollections] = useState<Collection[]>([]);
  const [saved, setSaved] = useState<OnlineSaved[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const supabase = createClient();
    (async () => {
      setLoading(true);
      setError("");
      const [{ data: colRows }, { data: savedRows }] = await Promise.all([
        supabase.from("collections").select("id, name").eq("owner_id", user.id).order("created_at", { ascending: true }),
        supabase.from("saved_posts").select("id, collection_id, post_id").eq("user_id", user.id).not("post_id", "is", null).order("saved_at", { ascending: false }),
      ]);
      if (cancelled) return;
      const cols = ((colRows ?? []) as Collection[]);
      const rows = ((savedRows ?? []) as { id: string; collection_id: string | null; post_id: string }[]);
      const postIds = rows.map((r) => r.post_id);
      const { data: postRows } = postIds.length
        ? await supabase.from("posts").select("id, body, image_url, post_type, author_id, created_at").in("id", postIds)
        : { data: [] as { id: string; body: string; image_url: string | null; post_type: string; author_id: string; created_at: string }[] };
      if (cancelled) return;
      const posts = new Map(
        (((postRows ?? []) as { id: string; body: string; image_url: string | null; post_type: string; author_id: string; created_at: string }[])).map((p) => [p.id, p]),
      );
      const authorIds = [...new Set([...posts.values()].map((p) => p.author_id))];
      const { data: profileRows } = authorIds.length
        ? await supabase.from("profiles_public").select("id, handle").in("id", authorIds)
        : { data: [] as { id: string; handle: string }[] };
      if (cancelled) return;
      const handles = new Map(
        (((profileRows ?? []) as { id: string; handle: string }[])).map((p) => [p.id, p.handle]),
      );
      setCollections(cols);
      setSaved(
        rows
          .map((r) => {
            const p = posts.get(r.post_id);
            if (!p) return null;
            return {
              rowId: r.id,
              id: p.id,
              text: p.body,
              img: p.image_url ?? "",
              ts: Date.parse(p.created_at),
              type: p.post_type,
              collectionId: r.collection_id,
              authorHandle: handles.get(p.author_id) ?? "",
            } satisfies OnlineSaved;
          })
          .filter((x): x is OnlineSaved => x !== null),
      );
      setLoading(false);
    })().catch(() => {
      if (!cancelled) {
        setError("No se pudieron cargar tus guardados. Inténtalo de nuevo.");
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  async function createCollection() {
    if (!user) return;
    const name = newName.trim();
    if (!name) {
      setNotice("Ponle nombre a la colección.");
      return;
    }
    const { data, error: err } = await createClient()
      .from("collections")
      .insert({ owner_id: user.id, name })
      .select("id, name")
      .single();
    if (err || !data) {
      setNotice("No se pudo crear la colección. Puede que ya exista una con ese nombre.");
      return;
    }
    const row = data as Collection;
    setCollections((prev) => [...prev, row]);
    setNewName("");
    setShowForm(false);
    setNotice(`Colección creada: ${name}.`);
  }

  async function deleteCollection(id: string) {
    if (!user) return;
    const supabase = createClient();
    /* Soltar primero los guardados para no borrarlos en cascada. */
    const { error: relErr } = await supabase
      .from("saved_posts")
      .update({ collection_id: null })
      .eq("user_id", user.id)
      .eq("collection_id", id);
    if (relErr) {
      setNotice("No se pudo eliminar la colección. Inténtalo de nuevo.");
      return;
    }
    const { error: delErr } = await supabase
      .from("collections")
      .delete()
      .eq("id", id);
    if (delErr) {
      setNotice("No se pudo eliminar la colección. Inténtalo de nuevo.");
      return;
    }
    setSaved((prev) => prev.map((p) => (p.collectionId === id ? { ...p, collectionId: null } : p)));
    setCollections((prev) => prev.filter((c) => c.id !== id));
    setNotice("Colección eliminada: sus publicaciones quedaron guardadas sin colección.");
  }

  async function movePost(rowId: string, collectionId: string | null) {
    if (!user) return;
    const { error: err } = await createClient()
      .from("saved_posts")
      .update({ collection_id: collectionId })
      .eq("id", rowId)
      .eq("user_id", user.id);
    if (err) {
      setNotice("No se pudo mover la publicación. Inténtalo de nuevo.");
      return;
    }
    setSaved((prev) => prev.map((p) => (p.rowId === rowId ? { ...p, collectionId } : p)));
  }

  async function unsavePost(rowId: string) {
    if (!user) return;
    const { error: err } = await createClient()
      .from("saved_posts")
      .delete()
      .eq("id", rowId)
      .eq("user_id", user.id);
    if (err) {
      setNotice("No se pudo quitar de guardados. Inténtalo de nuevo.");
      return;
    }
    setSaved((prev) => prev.filter((p) => p.rowId !== rowId));
    setNotice("Publicación quitada de guardados.");
  }

  const buckets: { id: string | null; name: string }[] = [
    { id: null, name: "Sin colección" },
    ...collections,
  ];

  /* Sin sesión, `loading` nunca se apaga (el efecto no corre): se
     deriva, para no poner setState en el efecto. */
  if (sessionLoading || (user !== null && loading)) {
    return (
      <>
        <SectionHeader
          title="Guardados"
          desc="Tus publicaciones guardadas, organizadas en colecciones."
        />
        <p className="hint" role="status">Cargando guardados…</p>
      </>
    );
  }

  if (!user) {
    return (
      <>
        <SectionHeader
          title="Guardados"
          desc="Tus publicaciones guardadas, organizadas en colecciones."
        />
        <EmptyState
          icon="🔖"
          title="Nada guardado todavía"
          text="Guarda publicaciones desde el muro y aparecerán aquí, en tus colecciones. Crea tu cuenta o inicia sesión para empezar."
          action={{ label: "Iniciar sesión", href: "/login?next=/guardados" }}
        />
      </>
    );
  }

  return (
    <>
      <SectionHeader
        title="Guardados"
        desc="Tus publicaciones guardadas, organizadas en colecciones."
      />
      {error ? <p className="notice" role="status">{error}</p> : null}
      <Card>
        <Button variant="accent" ariaExpanded={showForm} onClick={() => setShowForm((v) => !v)}>
          <Icon name="plus" size={16} /> Nueva colección
        </Button>
        {showForm ? (
          <div style={{ marginTop: ".8rem" }}>
            <label htmlFor="colName">Nombre de la colección *</label>
            <input
              id="colName"
              type="text"
              maxLength={40}
              placeholder="Ej. Writeups de web, Recursos de forense…"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <div className="form-actions">
              <Button onClick={() => void createCollection()}>Crear colección</Button>
            </div>
          </div>
        ) : null}
        {notice ? <p className="notice" role="status">{notice}</p> : null}
      </Card>

      {saved.length === 0 && collections.length === 0 ? (
        <EmptyState
          icon="🔖"
          title="Nada guardado todavía"
          text="En cualquier publicación de tu muro toca «Guardar» y quedará aquí, a salvo del paso del muro, para cuando la necesites."
        />
      ) : (
        buckets.map((b) => {
          const items = saved.filter((p) => (p.collectionId ?? null) === b.id);
          if (b.id === null && items.length === 0 && collections.length > 0) return null;
          return (
            <Card key={b.id ?? "none"}>
              <div
                style={{
                  display: "flex",
                  gap: ".6rem",
                  alignItems: "center",
                  flexWrap: "wrap",
                }}
              >
                <h3 style={{ fontSize: "1rem", flex: 1 }}>
                  <span style={{ display: "inline-flex", verticalAlign: "-3px", marginRight: ".35rem" }}>
                    <Icon name="folder" size={17} />
                  </span>
                  {b.name}
                </h3>
                <span className="tag">
                  {items.length} guardada{items.length === 1 ? "" : "s"}
                </span>
                {b.id ? (
                  <OverflowMenu
                    label={`Más acciones de la colección ${b.name}`}
                    items={[
                      {
                        label: "Eliminar colección",
                        icon: "trash",
                        danger: true,
                        onClick: () => setConfirmDelete(b.id as string),
                      },
                    ]}
                  />
                ) : null}
              </div>
              {items.length ? (
                items.map((p) => (
                  <div
                    key={p.rowId}
                    style={{
                      borderTop: "1px solid var(--border)",
                      padding: ".7rem 0 0",
                      marginTop: ".7rem",
                    }}
                  >
                    <p style={{ margin: 0, fontSize: ".95rem" }}>
                      {p.text.length > 260 ? `${p.text.slice(0, 260)}…` : p.text}
                    </p>
                    {p.img ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.img}
                        alt="Foto de la publicación guardada"
                        style={{
                          maxHeight: "12rem",
                          borderRadius: 8,
                          border: "1px solid var(--border)",
                          marginTop: ".5rem",
                          maxWidth: "100%",
                        }}
                      />
                    ) : null}
                    <div style={{ fontSize: "0.8125rem", color: "var(--ink3)", marginTop: ".3rem" }}>
                      {p.authorHandle ? (
                        <ProfileLink handle={p.authorHandle}>@{p.authorHandle}</ProfileLink>
                      ) : (
                        "Autor no disponible"
                      )}{" "}
                      · {timeAgo(p.ts)}
                      {p.type === "writeup" ? " · Writeup" : ""}
                    </div>
                    <div className="form-actions" style={{ marginTop: ".5rem" }}>
                      <label htmlFor={`move-${p.rowId}`} style={{ margin: 0, fontSize: ".85rem" }}>
                        Mover a:
                      </label>
                      <select
                        id={`move-${p.rowId}`}
                        value={p.collectionId ?? ""}
                        onChange={(e) => void movePost(p.rowId, e.target.value || null)}
                        style={{ width: "auto", minWidth: "9rem" }}
                      >
                        <option value="">Sin colección</option>
                        {collections.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <Button size="small" variant="ghost" onClick={() => void unsavePost(p.rowId)}>
                        Quitar de guardados
                      </Button>
                      <Button size="small" variant="ghost" href="/?demo=1">
                        Ver en el muro
                      </Button>
                    </div>
                  </div>
                ))
              ) : (
                <p className="hint">
                  Esta colección está vacía. Guarda una publicación desde{" "}
                  <Link href="/">Inicio</Link> y elige esta colección para llenarla.
                </p>
              )}
            </Card>
          );
        })
      )}
      {confirmDelete ? (
        <ConfirmDialog
          title="¿Eliminar esta colección?"
          text="La colección se borra, pero sus publicaciones quedan guardadas sin colección."
          onConfirm={() => {
            void deleteCollection(confirmDelete);
            setConfirmDelete(null);
          }}
          onClose={() => setConfirmDelete(null)}
        />
      ) : null}
    </>
  );
}

export function GuardadosView({ demo }: { demo: DemoData | null }) {
  const [collections, setCollections] = useState<Collection[]>(() =>
    demo ? demo.collections.map((c) => ({ id: c.id, name: c.name })) : [],
  );
  const [saved, setSaved] = useState<SavedPost[]>(() =>
    demo
      ? demo.posts
          .filter((p) => p.saved)
          .map((p) => ({
            id: p.id,
            text: p.text,
            img: p.img,
            ts: p.ts,
            type: p.type,
            collectionId: p.collectionId,
          }))
      : [],
  );
  const [newName, setNewName] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  /* En línea (Supabase configurado, sin demo): colecciones y
     guardados reales. */
  const configured = isSupabaseConfigured();
  if (configured && !demo) return <GuardadosOnline />;

  function createCollection() {
    const name = newName.trim();
    if (!name) {
      setNotice("Ponle nombre a la colección.");
      return;
    }
    setCollections((prev) => [...prev, { id: `col-${Date.now()}`, name }]);
    setNewName("");
    setShowForm(false);
    setNotice(`Colección creada: ${name} (solo en esta demostración).`);
  }

  function deleteCollection(id: string) {
    setSaved((prev) => prev.map((p) => (p.collectionId === id ? { ...p, collectionId: null } : p)));
    setCollections((prev) => prev.filter((c) => c.id !== id));
    setNotice("Colección eliminada: sus publicaciones quedaron guardadas sin colección.");
  }

  function movePost(postId: string, collectionId: string | null) {
    setSaved((prev) => prev.map((p) => (p.id === postId ? { ...p, collectionId } : p)));
  }

  function unsavePost(postId: string) {
    setSaved((prev) => prev.filter((p) => p.id !== postId));
    setNotice("Publicación quitada de guardados (solo en esta demostración).");
  }

  const buckets: { id: string | null; name: string }[] = [
    { id: null, name: "Sin colección" },
    ...collections,
  ];

  return (
    <>
      <SectionHeader
        title="Guardados"
        desc="Tus publicaciones guardadas, organizadas en colecciones."
      />

      {!demo ? (
        <>
          <BackendNotice />
          <EmptyState
            icon="🔖"
            title="Nada guardado todavía"
            text="Guarda publicaciones desde el muro y aparecerán aquí, en tus colecciones. Crea tu cuenta o inicia sesión para empezar."
            action={{ label: "Iniciar sesión", href: "/login" }}
          />
        </>
      ) : (
        <>
          <Card>
            <Button
              variant="accent"
              onClick={() => setShowForm((v) => !v)}
            >
              <Icon name="plus" size={16} /> Nueva colección
            </Button>
            {showForm ? (
              <div style={{ marginTop: ".8rem" }}>
                <label htmlFor="colName">Nombre de la colección *</label>
                <input
                  id="colName"
                  type="text"
                  maxLength={40}
                  placeholder="Ej. Writeups de web, Recursos de forense…"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
                <div className="form-actions">
                  <Button onClick={createCollection}>Crear colección</Button>
                </div>
              </div>
            ) : null}
            {notice ? <p className="notice" role="status">{notice}</p> : null}
          </Card>

          {saved.length === 0 && collections.length === 0 ? (
            <EmptyState
              icon="🔖"
              title="Nada guardado todavía"
              text="En cualquier publicación de tu muro toca «Guardar» y elige una colección: quedará aquí, a salvo del paso del muro, para cuando la necesites."
              action={{ label: "Ir a Inicio", href: "/?demo=1" }}
              secondaryAction={{ label: "Explorar personas", href: "/explorar?demo=1" }}
            />
          ) : (
            buckets.map((b) => {
              const items = saved.filter((p) => (p.collectionId ?? null) === b.id);
              if (b.id === null && items.length === 0 && collections.length > 0) return null;
              return (
                <Card key={b.id ?? "none"}>
                  <div
                    style={{
                      display: "flex",
                      gap: ".6rem",
                      alignItems: "center",
                      flexWrap: "wrap",
                    }}
                  >
                    <h3 style={{ fontSize: "1rem", flex: 1 }}>
                      <span style={{ display: "inline-flex", verticalAlign: "-3px", marginRight: ".35rem" }}>
                        <Icon name="folder" size={17} />
                      </span>
                      {b.name}
                    </h3>
                    <span className="tag">
                      {items.length} guardada{items.length === 1 ? "" : "s"}
                    </span>
                    {b.id ? (
                      <OverflowMenu
                        label={`Más acciones de la colección ${b.name}`}
                        items={[
                          {
                            label: "Eliminar colección",
                            icon: "trash",
                            danger: true,
                            onClick: () => setConfirmDelete(b.id as string),
                          },
                        ]}
                      />
                    ) : null}
                  </div>
                  {items.length ? (
                    items.map((p) => (
                      <div
                        key={p.id}
                        style={{
                          borderTop: "1px solid var(--border)",
                          padding: ".7rem 0 0",
                          marginTop: ".7rem",
                        }}
                      >
                        <p style={{ margin: 0, fontSize: ".95rem" }}>
                          {p.text.length > 260 ? `${p.text.slice(0, 260)}…` : p.text}
                        </p>
                        {p.img ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={p.img}
                            alt="Foto de la publicación guardada"
                            style={{
                              maxHeight: "12rem",
                              borderRadius: 8,
                              border: "1px solid var(--border)",
                              marginTop: ".5rem",
                              maxWidth: "100%",
                            }}
                          />
                        ) : null}
                        <div style={{ fontSize: "0.8125rem", color: "var(--ink3)", marginTop: ".3rem" }}>
                          <ProfileLink handle={demo?.profile.handle}>@{demo?.profile.handle}</ProfileLink>{" "}
                          · {timeAgo(p.ts)}
                          {p.type === "writeup" ? " · Writeup" : ""}
                        </div>
                        <div className="form-actions" style={{ marginTop: ".5rem" }}>
                          <label htmlFor={`move-${p.id}`} style={{ margin: 0, fontSize: ".85rem" }}>
                            Mover a:
                          </label>
                          <select
                            id={`move-${p.id}`}
                            value={p.collectionId ?? ""}
                            onChange={(e) => movePost(p.id, e.target.value || null)}
                            style={{ width: "auto", minWidth: "9rem" }}
                          >
                            <option value="">Sin colección</option>
                            {collections.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          <Button size="small" variant="ghost" onClick={() => unsavePost(p.id)}>
                            Quitar de guardados
                          </Button>
                          <Button size="small" variant="ghost" href="/">
                            Ver en el muro
                          </Button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="hint">
                      Esta colección está vacía. Guarda una publicación desde{" "}
                      <Link href="/?demo=1">Inicio</Link> y elige esta colección para llenarla.
                    </p>
                  )}
                </Card>
              );
            })
          )}
          {confirmDelete ? (
            <ConfirmDialog
              title="¿Eliminar esta colección?"
              text="La colección se borra, pero sus publicaciones quedan guardadas sin colección."
              onConfirm={() => deleteCollection(confirmDelete)}
              onClose={() => setConfirmDelete(null)}
            />
          ) : null}
        </>
      )}
    </>
  );
}
