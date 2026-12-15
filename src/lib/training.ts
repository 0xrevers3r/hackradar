/* =====================================================================
   TrainingHub en línea: cursos, lecciones y terminal con validación
   en servidor (migración 009_training.sql).
   =====================================================================
   - El contenido (cursos y lecciones) se lee de Supabase: la tabla
     `training_courses` y la vista `training_lessons_public`. La vista
     NO trae los comandos esperados: solo `total_steps` y las `hints`
     de cada paso. En modo servidor, el cliente nunca ve la respuesta.
     Los laboratorios de ejemplo (demo/local) viven en
     `src/lib/training-demo.ts` y solo se cargan con import dinámico
     fuera del modo servidor: el bundle de producción del modo
     servidor no los incluye.
   - El progreso NO se escribe desde aquí: cada comando se envía a
     POST /api/training/command, que valida en el servidor con la
     función `submit_training_command()` y solo entonces registra el
     avance y la racha. Un intento de escribir directo en
     `training_progress` falla por RLS.
   - El perfil de aprendizaje (nivel + objetivos) sí se escribe desde
     el cliente: no es progreso verificable y su política RLS solo
     permite lo propio.
   - La racha se lee de `activity_days` (igual que Perfil/Panel) y se
     calcula con `streakFromActivityDays()`: estudiar NO da XP, la
     racha es solo actividad verificada.
   ===================================================================== */

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

export type TrainingLevel = "Principiante" | "Intermedio" | "Avanzado";
export type TrainingGoal = "linux" | "web" | "forense" | "certificaciones";

export const TRAINING_GOALS: { id: TrainingGoal; label: string }[] = [
  { id: "linux", label: "Linux y terminal" },
  { id: "web", label: "Seguridad web y CTF" },
  { id: "forense", label: "Forense y análisis" },
  { id: "certificaciones", label: "Certificaciones" },
];

/** Nivel en base de datos ('principiante') → etiqueta de la UI. */
export function levelDbToLabel(value: string | null): TrainingLevel | null {
  switch (value) {
    case "principiante":
      return "Principiante";
    case "intermedio":
      return "Intermedio";
    case "avanzado":
      return "Avanzado";
    default:
      return null;
  }
}

/** Etiqueta de la UI → nivel en base de datos. */
export function levelLabelToDb(value: TrainingLevel): string {
  switch (value) {
    case "Principiante":
      return "principiante";
    case "Intermedio":
      return "intermedio";
    case "Avanzado":
      return "avanzado";
  }
}

/** Fecha de hoy en America/Mexico_City (AAAA-MM-DD), sin backdating:
 *  siempre es el día actual en ese huso horario. */
export function todayMexicoCity(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export interface TrainingCveReport {
  id: string;
  title: string;
  summary: string;
  impact: string;
  remediation: string;
  source: string;
}

export interface TrainingCourse {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  level: string;
  duration_minutes: number;
  objective: string;
  plan_required: string;
  order_index: number;
}

export interface TrainingLesson {
  id: string;
  course_id: string;
  slug: string;
  title: string;
  category: string;
  objective: string;
  level: string;
  duration_minutes: number;
  order_index: number;
  /** Número de comandos del reto. Los comandos en sí no se exponen. */
  total_steps: number;
  /** Una pista por paso (no revela el comando). */
  hints: (string | null)[];
  cve_report: TrainingCveReport | null;
}

export interface TrainingProgressRow {
  lesson_id: string;
  steps_completed: number;
  status: string;
  completed_at: string | null;
}

export interface TrainingProfileRow {
  level: string | null;
  goals: string[];
}

/** Resultado de POST /api/training/command. */
export interface TrainingCommandResult {
  accepted: boolean;
  completed: boolean;
  stepsCompleted: number;
  totalSteps: number;
  /** Salida del paso, solo cuando el comando fue aceptado. */
  output: string | null;
}

function isValidCveReport(value: unknown): value is TrainingCveReport {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  /* `source` debe ser un enlace https: de la ficha oficial. Sin esto,
     una lección sembrada con `source: "data:text/html,..."` o
     `javascript:...` se renderizaría como enlace clicable en el
     informe del laboratorio . */
  return (
    typeof r.id === "string" &&
    typeof r.title === "string" &&
    typeof r.summary === "string" &&
    typeof r.impact === "string" &&
    typeof r.remediation === "string" &&
    typeof r.source === "string" &&
    /^https:\/\//.test(r.source)
  );
}

function mapLesson(row: Record<string, unknown>): TrainingLesson | null {
  if (
    typeof row.id !== "string" ||
    typeof row.course_id !== "string" ||
    typeof row.slug !== "string" ||
    typeof row.title !== "string" ||
    typeof row.category !== "string" ||
    typeof row.objective !== "string" ||
    typeof row.level !== "string" ||
    typeof row.duration_minutes !== "number" ||
    typeof row.order_index !== "number" ||
    typeof row.total_steps !== "number"
  ) {
    return null;
  }
  const hints = Array.isArray(row.hints)
    ? row.hints.map((h) => (typeof h === "string" ? h : null))
    : [];
  return {
    id: row.id,
    course_id: row.course_id,
    slug: row.slug,
    title: row.title,
    category: row.category,
    objective: row.objective,
    level: row.level,
    duration_minutes: row.duration_minutes,
    order_index: row.order_index,
    total_steps: row.total_steps,
    hints,
    cve_report: isValidCveReport(row.cve_report) ? row.cve_report : null,
  };
}

/** Cursos publicados, en orden. Lanza un Error en español si falla. */
export async function loadTrainingCourses(
  supabase: SupabaseClient,
): Promise<TrainingCourse[]> {
  const { data, error } = await supabase
    .from("training_courses")
    .select(
      "id,slug,title,description,category,level,duration_minutes,objective,plan_required,order_index",
    )
    .order("order_index");
  if (error) {
    throw new Error("No se pudieron cargar los cursos del servidor.");
  }
  return (data ?? []) as TrainingCourse[];
}

/** Lecciones (vista pública, sin comandos esperados), en orden por
 *  curso y luego por lección. Lanza un Error en español si falla. */
export async function loadTrainingLessons(
  supabase: SupabaseClient,
): Promise<TrainingLesson[]> {
  const { data, error } = await supabase
    .from("training_lessons_public")
    .select(
      "id,course_id,slug,title,category,objective,level,duration_minutes,order_index,total_steps,hints,cve_report",
    )
    .order("course_id")
    .order("order_index");
  if (error) {
    throw new Error("No se pudieron cargar las lecciones del servidor.");
  }
  const lessons = (data as Record<string, unknown>[])
    .map(mapLesson)
    .filter((l): l is TrainingLesson => l !== null);
  return lessons;
}

/** Progreso del usuario (pasos completados por lección). */
export async function loadTrainingProgress(
  supabase: SupabaseClient,
  userId: string,
): Promise<Record<string, TrainingProgressRow>> {
  const { data, error } = await supabase
    .from("training_progress")
    .select("lesson_id,steps_completed,status,completed_at")
    .eq("user_id", userId);
  if (error) {
    throw new Error("No se pudo cargar tu progreso.");
  }
  const out: Record<string, TrainingProgressRow> = {};
  for (const row of (data ?? []) as TrainingProgressRow[]) {
    out[row.lesson_id] = row;
  }
  return out;
}

/** Perfil de aprendizaje del usuario (nivel + objetivos). */
export async function loadTrainingProfile(
  supabase: SupabaseClient,
  userId: string,
): Promise<TrainingProfileRow | null> {
  const { data, error } = await supabase
    .from("training_profiles")
    .select("level,goals")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return null;
  if (!data) return null;
  const row = data as { level: unknown; goals: unknown };
  return {
    level: typeof row.level === "string" ? row.level : null,
    goals: Array.isArray(row.goals)
      ? row.goals.filter((g): g is string => typeof g === "string")
      : [],
  };
}

/** Guarda el perfil de aprendizaje (nivel + objetivos). Solo lo propio. */
export async function saveTrainingProfile(
  supabase: SupabaseClient,
  userId: string,
  level: TrainingLevel,
  goals: TrainingGoal[],
): Promise<void> {
  const { error } = await supabase.from("training_profiles").upsert({
    user_id: userId,
    level: levelLabelToDb(level),
    goals,
  });
  if (error) {
    throw new Error("No se pudo guardar tu ruta. Inténtalo de nuevo.");
  }
}

/** Días con actividad del usuario (para calcular la racha). */
export async function loadTrainingActivityDates(
  supabase: SupabaseClient,
  userId: string,
): Promise<string[]> {
  const { data, error } = await supabase
    .from("activity_days")
    .select("activity_date")
    .eq("user_id", userId)
    .order("activity_date", { ascending: false })
    .limit(400);
  if (error) {
    throw new Error("No se pudo cargar tu racha.");
  }
  return ((data ?? []) as { activity_date: unknown }[])
    .map((d) => d.activity_date)
    .filter((d): d is string => typeof d === "string");
}

/** Mensaje en español para cada error que devuelve la API. */
function commandErrorMessage(error: string, required?: string): string {
  switch (error) {
    case "not_authenticated":
      return "Inicia sesión para practicar en la terminal.";
    case "bad_request":
      return "Comando inválido.";
    case "not_found":
      return "Esa lección ya no existe en el servidor.";
    case "plan_required":
      return `Esta lección necesita el plan ${required ?? "de pago"}. Puedes ver los planes en /planes.`;
    case "locked":
      return "Completa la lección anterior para desbloquear esta.";
    case "rate_limited":
      return "Demasiados intentos. Espera un minuto e inténtalo de nuevo.";
    case "already_completed":
      return "Esta lección ya está completada.";
    default:
      return "No se pudo validar el comando. Inténtalo de nuevo.";
  }
}

/**
 * Envía un comando a la terminal del curso. La validación la hace el
 * servidor (`submit_training_command()`); el cliente nunca decide si
 * el paso se completó. Lanza un Error en español si el servidor
 * rechaza la petición (sin sesión, lección bloqueada, límite de
 * intentos, fallo de red). Un comando incorrecto NO lanza: devuelve
 * `{ accepted: false }` y la UI muestra el mensaje genérico.
 */
export async function submitTrainingCommand(
  lessonId: string,
  command: string,
): Promise<TrainingCommandResult> {
  let response: Response;
  try {
    response = await fetch("/api/training/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lessonId, command }),
    });
  } catch {
    throw new Error(
      "Sin conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.",
    );
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const result = body as Record<string, unknown> | null;
  if (!response.ok || !result) {
    const code =
      typeof result?.error === "string" ? result.error : "server_error";
    const required =
      typeof result?.required === "string" ? result.required : undefined;
    throw new Error(commandErrorMessage(code, required));
  }
  if (typeof result.error === "string") {
    throw new Error(
      commandErrorMessage(
        result.error,
        typeof result.required === "string" ? result.required : undefined,
      ),
    );
  }
  return {
    accepted: result.accepted === true,
    completed: result.completed === true,
    stepsCompleted:
      typeof result.stepsCompleted === "number" ? result.stepsCompleted : 0,
    totalSteps:
      typeof result.totalSteps === "number" ? result.totalSteps : 0,
    output: typeof result.output === "string" ? result.output : null,
  };
}

/** Cliente del navegador para las lecturas de TrainingHub. */
export function getTrainingClient(): SupabaseClient {
  return createClient();
}
