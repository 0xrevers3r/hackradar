/* POST /api/training/command — valida un comando de la terminal de
   un curso de TrainingHub.
   Requiere sesión (401 sin ella). El cliente manda { lessonId,
   command }; la validación la hace la función
   `submit_training_command()` en Supabase (migración
   009_training.sql): compara el comando con el paso actual de la
   lección, sin ejecutar shell (la whitelist es el modelo del reto:
   solo se acepta el comando exacto de ese paso; sin `eval`, sin
   `exec`). La respuesta esperada y la flag NUNCA salen al cliente:
   la lección se lee en el servidor y la función solo devuelve si el
   comando fue aceptado, la salida del paso y si la lección se
   completó. Solo entonces la función registra el progreso y el día
   de actividad (racha) en Supabase, con xp_earned = 0: estudiar no
   da XP. El cliente nunca decide si el reto se completó. */

import { createClient } from "@/lib/supabase/server";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RpcResult = {
  accepted?: unknown;
  completed?: unknown;
  steps_completed?: unknown;
  total_steps?: unknown;
  output?: unknown;
  error?: unknown;
  required?: unknown;
};

/** Errores de la función → estado HTTP. */
function errorStatus(error: string): number {
  switch (error) {
    case "not_authenticated":
      return 401;
    case "bad_request":
      return 400;
    case "not_found":
      return 404;
    case "plan_required":
    case "locked":
      return 403;
    case "rate_limited":
      return 429;
    default:
      return 400;
  }
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json(
      {
        error: "not_authenticated",
        message: "Inicia sesión para practicar en la terminal.",
      },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "bad_request", message: "Petición inválida." },
      { status: 400 },
    );
  }
  const record = body as Record<string, unknown>;
  const lessonId = record?.lessonId;
  const command = record?.command;
  if (
    typeof lessonId !== "string" ||
    !UUID_RE.test(lessonId) ||
    typeof command !== "string" ||
    command.trim() === "" ||
    command.length > 500 ||
    command.includes("\n") ||
    command.includes("\r")
  ) {
    return Response.json(
      { error: "bad_request", message: "Petición inválida." },
      { status: 400 },
    );
  }

  const { data, error } = await supabase.rpc("submit_training_command", {
    p_lesson_id: lessonId,
    p_command: command,
  });
  if (error) {
    return Response.json(
      {
        error: "server_error",
        message: "No se pudo validar el comando. Inténtalo de nuevo.",
      },
      { status: 500 },
    );
  }
  const result = (data ?? {}) as RpcResult;
  if (typeof result.error === "string") {
    const code = result.error;
    // already_completed no es un error de petición: la lección ya
    // estaba completa y el cliente solo tiene que mostrarlo.
    if (code === "already_completed") {
      return Response.json({
        accepted: false,
        completed: true,
        stepsCompleted:
          typeof result.steps_completed === "number"
            ? result.steps_completed
            : 0,
        totalSteps:
          typeof result.total_steps === "number" ? result.total_steps : 0,
        output: null,
      });
    }
    return Response.json(
      {
        error: code,
        required:
          typeof result.required === "string" ? result.required : undefined,
      },
      { status: errorStatus(code) },
    );
  }
  return Response.json({
    accepted: result.accepted === true,
    completed: result.completed === true,
    stepsCompleted:
      typeof result.steps_completed === "number" ? result.steps_completed : 0,
    totalSteps:
      typeof result.total_steps === "number" ? result.total_steps : 0,
    output: typeof result.output === "string" ? result.output : null,
  });
}
