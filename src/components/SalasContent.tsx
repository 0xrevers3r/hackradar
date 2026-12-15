/* Salas de reuniones: crear salas (con enlace de reunión y
   opción privada gratis para cualquier cuenta), chat y agenda.
   - Demo (?demo=1) o sin conexión: todo en memoria en esta
     visita; nada se guarda en el servidor.
   - Servidor: las salas se leen de la tabla `rooms` (RLS: públicas
     para todos, privadas solo su creador) y el chat de cada sala
     va en vivo con Realtime (RoomCard). Sin sesión, se redirige
     a /login. El enlace de reunión no tiene columna en `rooms`:
     en servidor el formulario no lo pide.
   No hay videollamada dentro de la app: el enlace es a una reunión
   externa. */

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, EmptyState, SectionHeader } from "@/components/ui";
import { BackendNotice } from "@/components/BackendNotice";
import { RoomCard } from "@/components/RoomCard";
import { isSupabaseConfigured } from "@/components/localProfile";
import { createClient } from "@/lib/supabase/client";
import type { DemoData, DemoRoom } from "@/lib/demo";
import type { Room } from "@/lib/types";

export function SalasContent({ demo }: { demo: DemoData | null }) {
  const configured = isSupabaseConfigured();
  if (demo) return <SalasLocal demo={demo} />;
  if (!configured) return <SalasLocal demo={null} />;
  return <SalasServidor />;
}

/* ---------------- Demo / local: comportamiento original ------------- */

function SalasLocal({ demo }: { demo: DemoData | null }) {
  const [rooms, setRooms] = useState<DemoRoom[]>(demo?.rooms ?? []);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [link, setLink] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [notice, setNotice] = useState("");

  function createRoom() {
    const n = name.trim();
    if (!n) {
      setNotice("La sala necesita nombre.");
      return;
    }
    const room: DemoRoom = {
      id: `local-${Date.now()}`,
      name: n,
      private: isPrivate,
      ts: Date.now(),
      messages: [],
      tasks: [],
      mine: true,
    };
    setRooms((prev) => [room, ...prev]);
    setName("");
    setLink("");
    setIsPrivate(false);
    setShowForm(false);
    setNotice(
      demo !== null
        ? "Sala creada (solo en esta demostración: no se guarda)."
        : "Sala creada solo en esta pantalla: sin conexión con el servidor se pierde al recargar.",
    );
  }

  function sendMessage(roomId: string, text: string) {
    setRooms((prev) =>
      prev.map((r) =>
        r.id === roomId
          ? {
              ...r,
              messages: [
                ...r.messages,
                { id: `local-${Date.now()}`, text, ts: Date.now(), me: true },
              ],
            }
          : r,
      ),
    );
  }

  function toggleTask(roomId: string, taskId: string) {
    setRooms((prev) =>
      prev.map((r) =>
        r.id === roomId
          ? {
              ...r,
              tasks: r.tasks.map((t) =>
                t.id === taskId ? { ...t, done: !t.done } : t,
              ),
            }
          : r,
      ),
    );
  }

  function addTask(roomId: string, text: string) {
    setRooms((prev) =>
      prev.map((r) =>
        r.id === roomId
          ? {
              ...r,
              tasks: [
                ...r.tasks,
                { id: `local-${Date.now()}`, text, done: false },
              ],
            }
          : r,
      ),
    );
  }

  function deleteRoom(roomId: string) {
    setRooms((prev) => prev.filter((r) => r.id !== roomId));
    setNotice(
      demo !== null
        ? "Sala eliminada (solo en esta demostración)."
        : "Sala eliminada solo en esta pantalla.",
    );
  }

  return (
    <>
      <SectionHeader
        title="Salas de reuniones"
        desc="Chat y agenda de pendientes de cada equipo, en un solo lugar."
        actions={
          <Button variant="accent" ariaExpanded={showForm} onClick={() => setShowForm((v) => !v)}>
            + Nueva sala
          </Button>
        }
      />
      <BackendNotice />
      {notice ? <div className="notice" role="status">{notice}</div> : null}

      {showForm ? (
        <div className="card">
          <label htmlFor="rName">Nombre de la sala *</label>
          <input
            id="rName"
            type="text"
            maxLength={60}
            placeholder="Ej. Sala del equipo — preparación CTF"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <label htmlFor="rLink">Enlace de reunión</label>
          <input
            id="rLink"
            type="url"
            maxLength={300}
            placeholder="https://meet.google.com/…"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <label
            style={{
              display: "flex",
              gap: ".5rem",
              alignItems: "center",
              fontWeight: 600,
            }}
          >
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
              style={{ width: "1.5rem", height: "1.5rem" }}
            />
            Sala privada <span className="tag">Gratis</span>
          </label>
          <p className="hint">
            Las salas privadas son gratis, como todo HackRadar para
            usuarios: solo su creador y quienes escriben en ella ven su
            chat. <a href="/planes">Ver planes y apoyo</a>
          </p>
          <div className="form-actions">
            <Button onClick={createRoom}>Crear sala</Button>
          </div>
        </div>
      ) : null}

      {rooms.length === 0 ? (
        <EmptyState
          icon="💬"
          title="No hay salas todavía"
          text="Una sala reúne el chat de tu equipo y su agenda de pendientes. Crea la primera para coordinar tu próximo proyecto o competencia."
          action={{ label: "Crear la primera sala", onClick: () => setShowForm(true) }}
          secondaryAction={{ label: "Buscar equipo", href: "/equipos" }}
        />
      ) : (
        <div className="card-grid">
          {rooms.map((r) => (
            <RoomCard
              key={r.id}
              room={r}
              onSendMessage={sendMessage}
              onToggleTask={toggleTask}
              onAddTask={addTask}
              onDelete={deleteRoom}
            />
          ))}
        </div>
      )}
    </>
  );
}

/* ------------------------- Modo servidor --------------------------- */

function SalasServidor() {
  const router = useRouter();
  const [myId, setMyId] = useState<string | null>(null);
  const [myHandle, setMyHandle] = useState("");
  const [myDisplayName, setMyDisplayName] = useState("");
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let alive = true;
    const supabase = createClient();
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!alive) return;
      if (!user) {
        router.push("/login");
        return;
      }
      setMyId(user.id);
      const { data: profile } = await supabase
        .from("profiles")
        .select("handle,display_name")
        .eq("id", user.id)
        .maybeSingle();
      if (alive && profile) {
        setMyHandle(profile.handle ?? "");
        setMyDisplayName(profile.display_name ?? profile.handle ?? "");
      }
      const { data, error } = await supabase
        .from("rooms")
        .select("id,name,description,created_by,is_public,created_at,updated_at")
        .order("created_at", { ascending: false });
      if (!alive) return;
      setLoading(false);
      if (error) {
        setLoadError("No se pudieron cargar las salas.");
        return;
      }
      setRooms((data ?? []) as Room[]);
    })();
    return () => {
      alive = false;
    };
  }, [router]);

  async function createRoom() {
    if (!myId) return;
    const n = name.trim();
    if (!n) {
      setNotice("La sala necesita nombre.");
      return;
    }
    setCreating(true);
    setNotice("");
    const supabase = createClient();
    const { data, error } = await supabase
      .from("rooms")
      .insert({
        name: n.slice(0, 120),
        description: "",
        created_by: myId,
        is_public: !isPrivate,
      })
      .select("id,name,description,created_by,is_public,created_at,updated_at")
      .single();
    setCreating(false);
    if (error || !data) {
      setNotice("No se pudo crear la sala. Inténtalo de nuevo.");
      return;
    }
    setRooms((prev) => [data as Room, ...(prev as Room[])]);
    setName("");
    setIsPrivate(false);
    setShowForm(false);
  }

  async function deleteRoom(roomId: string) {
    const supabase = createClient();
    const { error } = await supabase
      .from("rooms")
      .delete()
      .eq("id", roomId)
      .eq("created_by", myId ?? "");
    if (error) {
      setNotice("No se pudo eliminar la sala. Inténtalo de nuevo.");
      return;
    }
    setRooms((prev) => prev.filter((r) => r.id !== roomId));
    setNotice("Sala eliminada.");
  }

  return (
    <>
      <SectionHeader
        title="Salas de reuniones"
        desc="Chat y agenda de pendientes de cada equipo, en un solo lugar."
        actions={
          <Button variant="accent" ariaExpanded={showForm} onClick={() => setShowForm((v) => !v)}>
            + Nueva sala
          </Button>
        }
      />
      {notice ? <div className="notice" role="status">{notice}</div> : null}

      {showForm ? (
        <div className="card">
          <label htmlFor="rName">Nombre de la sala *</label>
          <input
            id="rName"
            type="text"
            maxLength={60}
            placeholder="Ej. Sala del equipo — preparación CTF"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void createRoom();
            }}
          />
          <label
            style={{
              display: "flex",
              gap: ".5rem",
              alignItems: "center",
              fontWeight: 600,
            }}
          >
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
              style={{ width: "1.5rem", height: "1.5rem" }}
            />
            Sala privada <span className="tag">Gratis</span>
          </label>
          <p className="hint">
            Las salas privadas son gratis, como todo HackRadar para
            usuarios: solo su creador y quienes escriben en ella ven su
            chat. <a href="/planes">Ver planes y apoyo</a>
          </p>
          <div className="form-actions">
            <Button onClick={() => void createRoom()} disabled={creating}>
              {creating ? "Creando…" : "Crear sala"}
            </Button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <p className="hint" role="status">Cargando salas…</p>
      ) : loadError ? (
        <div className="notice" role="status">{loadError}</div>
      ) : rooms.length === 0 ? (
        <EmptyState
          icon="💬"
          title="No hay salas todavía"
          text="Una sala reúne el chat de tu equipo y su agenda de pendientes. Crea la primera para coordinar tu próximo proyecto o competencia."
          action={{ label: "Crear la primera sala", onClick: () => setShowForm(true) }}
          secondaryAction={{ label: "Buscar equipo", href: "/equipos" }}
        />
      ) : (
        <div className="card-grid">
          {rooms.map((r) => {
            /* RoomCard recibe la sala en su formato de siempre; en
               modo servidor el chat lo carga él mismo de Supabase. */
            const demoRoom: DemoRoom = {
              id: r.id,
              name: r.name,
              private: !r.is_public,
              ts: Date.parse(r.created_at),
              messages: [],
              tasks: [],
              mine: myId !== null && r.created_by === myId,
            };
            return (
              <RoomCard
                key={r.id}
                room={demoRoom}
                onDelete={deleteRoom}
                server={
                  myId
                    ? {
                        roomId: r.id,
                        myId,
                        myHandle,
                        myDisplayName,
                      }
                    : null
                }
              />
            );
          })}
        </div>
      )}
    </>
  );
}
