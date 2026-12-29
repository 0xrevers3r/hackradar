/* POST /api/training/case — tareas, pistas y cierre de un caso de
   Aprender (migración 028). Requiere sesión. La validación la hacen
   las funciones SECURITY DEFINER en Supabase: la respuesta correcta,
   el orden correcto, la rúbrica y las pistas no alcanzadas nunca
   salen al navegador. Estudiar no da XP. */

import { createClient } from "@/lib/supabase/server";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorStatus(error: string): number {
  switch (error) {
    case "not_authenticated":
      return 401;
    case "locked":
    case "not_completed":
    case "no_hints":
    case "no_more_hints":
      return 403;
    case "not_found":
      return 404;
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
    return Response.json({ error: "not_authenticated" }, { status: 401 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const { action, lessonId, taskId, answer, hintKey } = body;
  if (typeof lessonId !== "string" || !UUID_RE.test(lessonId)) {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }

  let rpc: string;
  let args: Record<string, unknown>;
  if (action === "task") {
    if (
      typeof taskId !== "string" ||
      taskId.length > 100 ||
      typeof answer !== "string" ||
      answer.length > 8000
    ) {
      return Response.json({ error: "bad_request" }, { status: 400 });
    }
    rpc = "submit_training_task";
    args = { p_lesson_id: lessonId, p_task_id: taskId, p_answer: answer };
  } else if (action === "hint") {
    if (typeof hintKey !== "string" || hintKey.length > 140) {
      return Response.json({ error: "bad_request" }, { status: 400 });
    }
    rpc = "request_training_hint";
    args = { p_lesson_id: lessonId, p_hint_key: hintKey };
  } else if (action === "closure") {
    rpc = "get_training_case_closure";
    args = { p_lesson_id: lessonId };
  } else {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }

  const { data, error } = await supabase.rpc(rpc, args);
  if (error) {
    return Response.json({ error: "server_error" }, { status: 500 });
  }
  const result = (data ?? {}) as Record<string, unknown>;
  if (typeof result.error === "string") {
    return Response.json(
      { error: result.error },
      { status: errorStatus(result.error) },
    );
  }
  return Response.json(result);
}
