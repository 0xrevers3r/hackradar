/* =====================================================================
   HackRadar — Notas (estilo Instagram, migración 020): texto corto
   de máximo 60 caracteres que caduca a las 24 h y solo ven los
   mutuos (yo sigo a la persona y la persona me sigue).
   La visibilidad y la caducidad las manda la base (RLS + trigger);
   aquí solo se lee/escribe con el cliente del navegador. Si la
   migración 020 aún no está aplicada, la lectura devuelve error y
   la interfaz oculta la fila de notas sin romper Mensajes.
   ===================================================================== */

import { createClient } from "@/lib/supabase/client";

/** Nota lista para pintar (con el perfil de su dueño). */
export interface NoteView {
  userId: string;
  name: string;
  handle: string;
  body: string;
  createdAt: number;
  mine: boolean;
}

export const NOTE_MAX_LENGTH = 60;

interface NoteRow {
  user_id: string;
  body: string;
  created_at: string;
  expires_at: string;
}

/**
 * Lee las notas visibles (la mía y las de mis mutuos, sin caducar;
 * la RLS de la 020 ya filtra). Devuelve null si la tabla aún no
 * existe (migración sin aplicar) o la lectura falla: la interfaz
 * oculta la fila en ese caso.
 */
export async function fetchNotes(myId: string): Promise<NoteView[] | null> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("notes")
    .select("user_id,body,created_at,expires_at")
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false });
  if (error) {
    console.warn("[Notas] No se pudieron cargar.", error.code, error.message);
    return null;
  }
  const rows = (data ?? []) as NoteRow[];
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.map((r) => r.user_id))];
  const { data: profiles } = await supabase
    .from("profiles_public")
    .select("id,handle,display_name")
    .in("id", ids);
  const byId = new Map(
    ((profiles ?? []) as {
      id: string;
      handle: string;
      display_name: string;
    }[]).map((p) => [p.id, p]),
  );
  return rows.map((r) => {
    const p = byId.get(r.user_id);
    return {
      userId: r.user_id,
      name: p?.display_name || p?.handle || "Usuario",
      handle: p?.handle ? `@${p.handle}` : "",
      body: r.body,
      createdAt: Date.parse(r.created_at),
      mine: r.user_id === myId,
    };
  });
}

/** Crea o reemplaza mi nota (una activa por persona). */
export async function saveMyNote(
  myId: string,
  body: string,
): Promise<{ error: string | null }> {
  const text = body.trim().slice(0, NOTE_MAX_LENGTH);
  if (!text) return { error: "Escribe algo primero." };
  const supabase = createClient();
  const { error } = await supabase
    .from("notes")
    .upsert({ user_id: myId, body: text }, { onConflict: "user_id" });
  if (error) {
    console.warn("[Notas] No se pudo guardar.", error.code, error.message);
    if (/cuenta suspendida/i.test(error.message ?? "")) {
      return { error: "Tu cuenta está suspendida: no puedes publicar notas." };
    }
    return {
      error:
        "No se pudo guardar la nota. Revisa tu conexión e inténtalo de nuevo.",
    };
  }
  return { error: null };
}

/** Borra mi nota. */
export async function deleteMyNote(
  myId: string,
): Promise<{ error: string | null }> {
  const supabase = createClient();
  const { error } = await supabase
    .from("notes")
    .delete()
    .eq("user_id", myId);
  if (error) {
    console.warn("[Notas] No se pudo borrar.", error.code, error.message);
    return {
      error:
        "No se pudo borrar la nota. Revisa tu conexión e inténtalo de nuevo.",
    };
  }
  return { error: null };
}

/** Notas de ejemplo para el modo demo (solo en memoria). */
export function demoNotes(): NoteView[] {
  const now = Date.now();
  return [
    {
      userId: "demo-fati",
      name: "Fati",
      handle: "@fati",
      body: "¿Quién va al CTF del sábado?",
      createdAt: now - 40 * 60_000,
      mine: false,
    },
    {
      userId: "demo-equipoctf",
      name: "Equipo CTF",
      handle: "@equipoctf",
      body: "Practicando web hoy a las 8",
      createdAt: now - 2 * 3_600_000,
      mine: false,
    },
  ];
}
