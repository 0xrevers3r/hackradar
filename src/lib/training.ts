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

export type TrainingLevel = "Principiante" | "Intermedio" | "Avanzado" | "Experto";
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
    case "experto":
      return "Experto";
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
    case "Experto":
      return "experto";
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
  /* Caso (migración 028); vacío en lecciones clásicas. */
  context: string;
  scenario: string;
  requirements: string;
  topic: string;
  evidence: TrainingEvidenceFile[];
  sources: TrainingSource[];
  suggested_commands: string[];
  badge_slug: string | null;
  tasks: TrainingCaseTask[];
  course_slug: string;
  course_order: number;
}

export interface TrainingCaseTask {
  id: string;
  type: "opcion" | "orden" | "informe";
  title: string;
  prompt: string;
  options: { id: string; label: string }[];
}
export interface TrainingEvidenceFile { name: string; body: string }
export interface TrainingSource { name: string; url: string }
export interface TrainingBadge {
  slug: string; name: string; description: string; icon: string;
  level: string | null; awarded_at: string | null;
}
export interface TrainingCaseClosure {
  explanation: string; mitigation: string; sources: TrainingSource[];
  badge_slug: string | null;
}

export interface TrainingProgressRow {
  lesson_id: string;
  steps_completed: number;
  status: string;
  completed_at: string | null;
  updated_at?: string | null;
  last_task_at?: string | null;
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
    context: typeof row.context === "string" ? row.context : "",
    scenario: typeof row.scenario === "string" ? row.scenario : "",
    requirements: typeof row.requirements === "string" ? row.requirements : "",
    topic: typeof row.topic === "string" ? row.topic : "",
    evidence: Array.isArray(row.evidence)
      ? (row.evidence as Record<string, unknown>[])
          .filter((e) => typeof e.name === "string" && typeof e.body === "string")
          .map((e) => ({ name: e.name as string, body: e.body as string }))
      : [],
    sources: Array.isArray(row.sources)
      ? (row.sources as Record<string, unknown>[])
          .filter((e) => typeof e.name === "string" && typeof e.url === "string" && /^https:\/\//.test(e.url as string))
          .map((e) => ({ name: e.name as string, url: e.url as string }))
      : [],
    suggested_commands: Array.isArray(row.suggested_commands)
      ? row.suggested_commands.filter((c): c is string => typeof c === "string")
      : [],
    badge_slug: typeof row.badge_slug === "string" ? row.badge_slug : null,
    tasks: Array.isArray(row.tasks_public)
      ? (row.tasks_public as Record<string, unknown>[])
          .filter((t) => typeof t.id === "string" && typeof t.prompt === "string")
          .map((t) => ({
            id: t.id as string,
            type: (t.type === "orden" || t.type === "informe" ? t.type : "opcion") as TrainingCaseTask["type"],
            title: typeof t.title === "string" ? t.title : "",
            prompt: t.prompt as string,
            options: Array.isArray(t.options)
              ? (t.options as Record<string, unknown>[])
                  .filter((o) => typeof o.id === "string" && typeof o.label === "string")
                  .map((o) => ({ id: o.id as string, label: o.label as string }))
              : [],
          }))
      : [],
    course_slug: typeof row.course_slug === "string" ? row.course_slug : "",
    course_order: typeof row.course_order === "number" ? row.course_order : 0,
  };
}

/** Cursos publicados, en orden. Lanza un Error en español si falla. */
export async function loadTrainingCourses(
  supabase: SupabaseClient,
): Promise<TrainingCourse[]> {
  const { data, error } = await supabase
    .from("training_courses")
    .select(
      "id,slug,title,description,category,level,duration_minutes,objective,order_index",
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
      "id,course_id,slug,title,category,objective,level,duration_minutes,order_index,total_steps,hints,cve_report,context,scenario,requirements,topic,evidence,sources,suggested_commands,badge_slug,tasks_public,course_slug,course_order",
    )
    .order("course_order")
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
    .select("lesson_id,steps_completed,status,completed_at,updated_at,last_task_at")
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
function commandErrorMessage(error: string): string {
  switch (error) {
    case "not_authenticated":
      return "Inicia sesión para practicar en la terminal.";
    case "bad_request":
      return "Comando inválido.";
    case "not_found":
      return "Esa lección ya no existe en el servidor.";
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
    throw new Error(commandErrorMessage(code));
  }
  if (typeof result.error === "string") {
    throw new Error(commandErrorMessage(result.error));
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


async function caseApi(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch("/api/training/case", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error("Sin conexión con el servidor. Revisa tu conexión e inténtalo de nuevo.");
  }
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !body || typeof body.error === "string") {
    const code = typeof body?.error === "string" ? body.error : "server_error";
    const messages: Record<string, string> = {
      not_authenticated: "Inicia sesión para practicar el caso.",
      no_hints: "Este nivel no tiene pistas.",
      no_more_hints: "Ya no quedan pistas para este paso.",
      not_completed: "Completa el caso para ver la explicación final.",
      rate_limited: "Demasiados intentos. Espera un minuto e inténtalo de nuevo.",
      locked: "Completa la lección anterior para desbloquear esta.",
    };
    throw new Error(messages[code] ?? "No se pudo validar en el servidor. Inténtalo de nuevo.");
  }
  return body;
}

export async function submitTrainingTask(lessonId: string, taskId: string, answer: string) {
  const r = await caseApi({ action: "task", lessonId, taskId, answer });
  return { accepted: r.accepted === true, completed: r.completed === true };
}

export async function requestTrainingHint(lessonId: string, hintKey: string) {
  const r = await caseApi({ action: "hint", lessonId, hintKey });
  return {
    hint: typeof r.hint === "string" ? r.hint : "",
    hintsUsed: typeof r.hints_used === "number" ? r.hints_used : 0,
    hintsTotal: typeof r.hints_total === "number" ? r.hints_total : 0,
  };
}

export async function loadTrainingCaseClosure(lessonId: string): Promise<TrainingCaseClosure> {
  const r = await caseApi({ action: "closure", lessonId });
  return {
    explanation: typeof r.explanation === "string" ? r.explanation : "",
    mitigation: typeof r.mitigation === "string" ? r.mitigation : "",
    sources: Array.isArray(r.sources) ? (r.sources as TrainingSource[]) : [],
    badge_slug: typeof r.badge_slug === "string" ? r.badge_slug : null,
  };
}

export async function loadTrainingTaskProgress(
  supabase: SupabaseClient, userId: string,
): Promise<Record<string, string[]>> {
  const { data, error } = await supabase
    .from("training_task_progress").select("lesson_id,task_id").eq("user_id", userId);
  if (error) return {};
  const out: Record<string, string[]> = {};
  for (const row of (data ?? []) as { lesson_id: string; task_id: string }[]) {
    (out[row.lesson_id] ??= []).push(row.task_id);
  }
  return out;
}

export async function loadTrainingBadges(
  supabase: SupabaseClient, userId: string,
): Promise<TrainingBadge[]> {
  const [catalog, mine] = await Promise.all([
    supabase.from("training_badges").select("slug,name,description,icon,level"),
    supabase.from("training_user_badges").select("badge_slug,awarded_at").eq("user_id", userId),
  ]);
  if (catalog.error) return [];
  const awarded = new Map(
    ((mine.data ?? []) as { badge_slug: string; awarded_at: string }[])
      .map((r) => [r.badge_slug, r.awarded_at]),
  );
  return ((catalog.data ?? []) as Omit<TrainingBadge, "awarded_at">[])
    .map((b) => ({ ...b, awarded_at: awarded.get(b.slug) ?? null }));
}

/** Cliente del navegador para las lecturas de TrainingHub. */
export function getTrainingClient(): SupabaseClient {
  return createClient();
}
