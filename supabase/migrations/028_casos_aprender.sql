-- ============================================================================
-- HackRadar — migración 028: Aprender por casos reales (Fase 0, modelo)
--
-- Extiende TrainingHub (009/025) sin sistema paralelo:
--   1. Nivel 'experto' en cursos, lecciones y perfil de aprendizaje.
--   2. Columnas de caso en training_lessons: contexto (hechos reales),
--      escenario (relato ficticio marcado), requisitos, tema, evidencia
--      ficticia, tareas, fuentes oficiales, explicación final,
--      mitigación, comandos sugeridos (plantillas, nunca la respuesta)
--      e insignia del caso.
--   3. Tareas (opcion | orden | informe) validadas en servidor con
--      submit_training_task(): la respuesta correcta, el orden correcto
--      y la rúbrica viven solo en la tabla base; la vista pública expone
--      enunciado y opciones sin marcar la correcta.
--   4. Pistas graduales entregadas por el servidor con
--      request_training_hint(): Principiante sin límite, Intermedio
--      máximo 2 por paso/tarea, Avanzado y Experto sin pistas.
--   5. Insignias de estudio (training_badges / training_user_badges),
--      escritas solo por el servidor al completar. Sin XP: el XP sigue
--      saliendo solo de CTF.
--   6. Explicación final y mitigación solo tras completar el caso
--      (get_training_case_closure()).
--   7. Semilla del caso modelo de Principiante: Heartbleed
--      (CVE-2014-0160), con evidencia ficticia marcada como material
--      de práctica. Sin exploits, PoC ni payloads.
--
-- Idempotente. Correrla ANTES de desplegar el cliente de esta fase:
-- el cliente nuevo lee columnas nuevas de training_lessons_public.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Nivel experto
-- ----------------------------------------------------------------------------
ALTER TABLE public.training_courses DROP CONSTRAINT IF EXISTS training_courses_level_check;
ALTER TABLE public.training_courses ADD CONSTRAINT training_courses_level_check
  CHECK (level IN ('principiante', 'intermedio', 'avanzado', 'experto'));
ALTER TABLE public.training_lessons DROP CONSTRAINT IF EXISTS training_lessons_level_check;
ALTER TABLE public.training_lessons ADD CONSTRAINT training_lessons_level_check
  CHECK (level IN ('principiante', 'intermedio', 'avanzado', 'experto'));
ALTER TABLE public.training_profiles DROP CONSTRAINT IF EXISTS training_profiles_level_check;
ALTER TABLE public.training_profiles ADD CONSTRAINT training_profiles_level_check
  CHECK (level IS NULL OR level IN ('principiante', 'intermedio', 'avanzado', 'experto'));

-- ----------------------------------------------------------------------------
-- 2. Columnas de caso
-- ----------------------------------------------------------------------------
ALTER TABLE public.training_lessons ADD COLUMN IF NOT EXISTS context TEXT NOT NULL DEFAULT '';
ALTER TABLE public.training_lessons ADD COLUMN IF NOT EXISTS scenario TEXT NOT NULL DEFAULT '';
ALTER TABLE public.training_lessons ADD COLUMN IF NOT EXISTS requirements TEXT NOT NULL DEFAULT '';
ALTER TABLE public.training_lessons ADD COLUMN IF NOT EXISTS topic VARCHAR(64) NOT NULL DEFAULT '';
ALTER TABLE public.training_lessons ADD COLUMN IF NOT EXISTS evidence JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.training_lessons ADD COLUMN IF NOT EXISTS tasks JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.training_lessons ADD COLUMN IF NOT EXISTS sources JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.training_lessons ADD COLUMN IF NOT EXISTS explanation TEXT NOT NULL DEFAULT '';
ALTER TABLE public.training_lessons ADD COLUMN IF NOT EXISTS mitigation TEXT NOT NULL DEFAULT '';
ALTER TABLE public.training_lessons ADD COLUMN IF NOT EXISTS suggested_commands JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.training_lessons ADD COLUMN IF NOT EXISTS badge_slug VARCHAR(100);
ALTER TABLE public.training_progress ADD COLUMN IF NOT EXISTS last_task_at TIMESTAMPTZ;

-- ----------------------------------------------------------------------------
-- 3. Tablas nuevas: progreso de tareas, uso de pistas e insignias
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.training_task_progress (
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  lesson_id UUID NOT NULL REFERENCES public.training_lessons (id) ON DELETE CASCADE,
  task_id VARCHAR(100) NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lesson_id, task_id)
);
CREATE TABLE IF NOT EXISTS public.training_hint_usage (
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  lesson_id UUID NOT NULL REFERENCES public.training_lessons (id) ON DELETE CASCADE,
  hint_key VARCHAR(140) NOT NULL,
  hints_used INTEGER NOT NULL DEFAULT 0 CHECK (hints_used >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lesson_id, hint_key)
);
CREATE TABLE IF NOT EXISTS public.training_badges (
  slug VARCHAR(100) PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon VARCHAR(40) NOT NULL DEFAULT 'award',
  level VARCHAR(16) CHECK (level IS NULL OR level IN ('principiante', 'intermedio', 'avanzado', 'experto')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.training_user_badges (
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  badge_slug VARCHAR(100) NOT NULL REFERENCES public.training_badges (slug) ON DELETE CASCADE,
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, badge_slug)
);

ALTER TABLE public.training_task_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_hint_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_badges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_user_badges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS training_task_progress_select_own ON public.training_task_progress;
CREATE POLICY training_task_progress_select_own ON public.training_task_progress
  FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS training_hint_usage_select_own ON public.training_hint_usage;
CREATE POLICY training_hint_usage_select_own ON public.training_hint_usage
  FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS training_badges_select_auth ON public.training_badges;
CREATE POLICY training_badges_select_auth ON public.training_badges
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS training_user_badges_select_own ON public.training_user_badges;
CREATE POLICY training_user_badges_select_own ON public.training_user_badges
  FOR SELECT TO authenticated USING (user_id = auth.uid());
-- Sin políticas de escritura para authenticated en las 4 tablas:
-- solo escriben las funciones SECURITY DEFINER de abajo.

-- ----------------------------------------------------------------------------
-- 4. Vista pública: caso sin respuestas
--    tasks_public quita answer/hints; hints trae solo la primera pista
--    de cada paso (las demás las entrega request_training_hint).
--    explanation/mitigation NO van en la vista: se piden al completar.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.training_lessons_public AS
SELECT
  l.id,
  l.course_id,
  l.slug,
  l.title,
  l.category,
  l.objective,
  l.level,
  l.duration_minutes,
  l.order_index,
  jsonb_array_length(l.commands) AS total_steps,
  (
    SELECT jsonb_agg(COALESCE(c ->> 'hint', c -> 'hints' ->> 0))
    FROM jsonb_array_elements(l.commands) AS c
  ) AS hints,
  l.cve_report,
  l.created_at,
  l.updated_at,
  l.context,
  l.scenario,
  l.requirements,
  l.topic,
  l.evidence,
  l.sources,
  l.suggested_commands,
  l.badge_slug,
  (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', t ->> 'id',
      'type', t ->> 'type',
      'title', t ->> 'title',
      'prompt', t ->> 'prompt',
      'options', COALESCE(t -> 'options', '[]'::jsonb)
    ) ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements(l.tasks) WITH ORDINALITY AS e(t, ord)
  ) AS tasks_public,
  c.slug AS course_slug,
  c.order_index AS course_order
FROM public.training_lessons l
JOIN public.training_courses c ON c.id = l.course_id;
GRANT SELECT ON public.training_lessons_public TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Ayudantes internos (sin EXECUTE para clientes)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.training_tasks_done(p_user uuid, p_lesson uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tasks jsonb; v_done integer;
BEGIN
  SELECT tasks INTO v_tasks FROM public.training_lessons WHERE id = p_lesson;
  IF v_tasks IS NULL OR jsonb_array_length(v_tasks) = 0 THEN RETURN true; END IF;
  SELECT count(*) INTO v_done FROM public.training_task_progress
  WHERE user_id = p_user AND lesson_id = p_lesson;
  RETURN v_done >= jsonb_array_length(v_tasks);
END; $$;
REVOKE ALL ON FUNCTION public.training_tasks_done(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.training_maybe_complete(p_user uuid, p_lesson uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_lesson record; v_progress record; v_today date; v_level_cases integer; v_level_done integer;
BEGIN
  SELECT * INTO v_lesson FROM public.training_lessons WHERE id = p_lesson;
  SELECT * INTO v_progress FROM public.training_progress
  WHERE user_id = p_user AND lesson_id = p_lesson;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_progress.status = 'completado' THEN RETURN true; END IF;
  IF v_progress.steps_completed < jsonb_array_length(v_lesson.commands) THEN RETURN false; END IF;
  IF NOT public.training_tasks_done(p_user, p_lesson) THEN RETURN false; END IF;

  UPDATE public.training_progress
  SET status = 'completado', completed_at = now(), last_task_at = now()
  WHERE id = v_progress.id;
  v_today := (now() AT TIME ZONE 'America/Mexico_City')::date;
  INSERT INTO public.activity_days (user_id, activity_date, xp_earned)
  VALUES (p_user, v_today, 0) ON CONFLICT (user_id, activity_date) DO NOTHING;

  IF v_lesson.badge_slug IS NOT NULL THEN
    INSERT INTO public.training_user_badges (user_id, badge_slug)
    VALUES (p_user, v_lesson.badge_slug) ON CONFLICT DO NOTHING;
  END IF;
  -- Insignia de nivel: todos los casos del nivel, mínimo 2 sembrados.
  SELECT count(*) INTO v_level_cases FROM public.training_lessons
  WHERE level = v_lesson.level AND badge_slug IS NOT NULL AND context <> '';
  SELECT count(*) INTO v_level_done FROM public.training_progress tp
  JOIN public.training_lessons tl ON tl.id = tp.lesson_id
  WHERE tp.user_id = p_user AND tp.status = 'completado'
    AND tl.level = v_lesson.level AND tl.badge_slug IS NOT NULL AND tl.context <> '';
  IF v_level_cases >= 2 AND v_level_done >= v_level_cases THEN
    INSERT INTO public.training_user_badges (user_id, badge_slug)
    SELECT p_user, slug FROM public.training_badges WHERE level = v_lesson.level
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.training_maybe_complete(uuid, uuid) FROM PUBLIC;

-- ----------------------------------------------------------------------------
-- 6. Terminal: igual que 025, pero completar exige también las tareas
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_training_command(p_lesson_id uuid, p_command text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid(); v_cmd text; v_lesson record; v_progress record;
  v_total integer; v_expected text; v_output text; v_prev uuid; v_prev_done boolean;
  v_attempts integer; v_new_steps integer; v_completed boolean;
BEGIN
  IF v_user IS NULL THEN RETURN jsonb_build_object('error', 'not_authenticated'); END IF;
  IF p_command IS NULL OR p_command LIKE '%' || chr(10) || '%' OR p_command LIKE '%' || chr(13) || '%' THEN
    RETURN jsonb_build_object('error', 'bad_request');
  END IF;
  v_cmd := regexp_replace(btrim(p_command), '\s+', ' ', 'g');
  IF v_cmd = '' OR char_length(v_cmd) > 500 THEN RETURN jsonb_build_object('error', 'bad_request'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_user::text));
  SELECT * INTO v_lesson FROM public.training_lessons WHERE id = p_lesson_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  SELECT id INTO v_prev FROM public.training_lessons
  WHERE course_id = v_lesson.course_id AND order_index < v_lesson.order_index
  ORDER BY order_index DESC LIMIT 1;
  IF v_prev IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM public.training_progress
      WHERE user_id = v_user AND lesson_id = v_prev AND status = 'completado') INTO v_prev_done;
    IF NOT v_prev_done THEN RETURN jsonb_build_object('error', 'locked'); END IF;
  END IF;
  v_total := jsonb_array_length(v_lesson.commands);
  SELECT * INTO v_progress FROM public.training_progress
  WHERE user_id = v_user AND lesson_id = p_lesson_id;
  IF NOT FOUND THEN
    INSERT INTO public.training_progress (user_id, lesson_id, steps_completed, status)
    VALUES (v_user, p_lesson_id, 0, 'en_progreso')
    ON CONFLICT (user_id, lesson_id) DO NOTHING RETURNING * INTO v_progress;
    IF NOT FOUND THEN
      SELECT * INTO v_progress FROM public.training_progress
      WHERE user_id = v_user AND lesson_id = p_lesson_id;
    END IF;
  END IF;
  IF v_progress.status = 'completado' THEN
    RETURN jsonb_build_object('accepted', false, 'completed', true,
      'steps_completed', v_progress.steps_completed, 'total_steps', v_total,
      'error', 'already_completed');
  END IF;
  IF v_progress.steps_completed >= v_total THEN
    RETURN jsonb_build_object('accepted', false, 'completed', false,
      'terminal_completed', true, 'steps_completed', v_progress.steps_completed,
      'total_steps', v_total, 'error', 'terminal_completed');
  END IF;
  SELECT count(*) INTO v_attempts FROM public.training_attempts
  WHERE user_id = v_user AND created_at > now() - interval '1 minute';
  IF v_attempts >= 30 THEN RETURN jsonb_build_object('error', 'rate_limited'); END IF;
  v_expected := regexp_replace(btrim(v_lesson.commands -> v_progress.steps_completed ->> 'command'), '\s+', ' ', 'g');
  v_output := v_lesson.commands -> v_progress.steps_completed ->> 'output';
  IF v_expected IS NULL THEN RETURN jsonb_build_object('error', 'bad_request'); END IF;
  INSERT INTO public.training_attempts (user_id, lesson_id, command, accepted)
  VALUES (v_user, p_lesson_id, left(p_command, 500), COALESCE(v_cmd = v_expected, false));
  IF v_cmd <> v_expected THEN
    RETURN jsonb_build_object('accepted', false, 'completed', false,
      'steps_completed', v_progress.steps_completed, 'total_steps', v_total);
  END IF;
  v_new_steps := v_progress.steps_completed + 1;
  UPDATE public.training_progress
  SET steps_completed = v_new_steps, last_task_at = now() WHERE id = v_progress.id;
  v_completed := public.training_maybe_complete(v_user, p_lesson_id);
  RETURN jsonb_build_object('accepted', true, 'completed', v_completed,
    'terminal_completed', v_new_steps >= v_total,
    'steps_completed', v_new_steps, 'total_steps', v_total, 'output', v_output);
END; $$;
REVOKE ALL ON FUNCTION public.submit_training_command(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_training_command(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Tareas de respuesta: opcion | orden | informe (rúbrica por palabras)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_training_task(p_lesson_id uuid, p_task_id text, p_answer text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid(); v_lesson record; v_task jsonb; v_ok boolean := false;
  v_attempts integer; v_completed boolean; v_kw text; v_hits integer := 0; v_need integer;
BEGIN
  IF v_user IS NULL THEN RETURN jsonb_build_object('error', 'not_authenticated'); END IF;
  IF p_task_id IS NULL OR p_answer IS NULL OR char_length(p_answer) > 8000 THEN
    RETURN jsonb_build_object('error', 'bad_request');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_user::text));
  SELECT * INTO v_lesson FROM public.training_lessons WHERE id = p_lesson_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  SELECT t INTO v_task FROM jsonb_array_elements(v_lesson.tasks) t WHERE t ->> 'id' = p_task_id;
  IF v_task IS NULL THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  SELECT count(*) INTO v_attempts FROM public.training_attempts
  WHERE user_id = v_user AND created_at > now() - interval '1 minute';
  IF v_attempts >= 30 THEN RETURN jsonb_build_object('error', 'rate_limited'); END IF;

  IF v_task ->> 'type' = 'opcion' THEN
    v_ok := btrim(p_answer) = (v_task ->> 'answer');
  ELSIF v_task ->> 'type' = 'orden' THEN
    v_ok := regexp_replace(btrim(p_answer), '\s+', '', 'g') =
            regexp_replace(v_task ->> 'answer', '\s+', '', 'g');
  ELSIF v_task ->> 'type' = 'informe' THEN
    v_need := COALESCE((v_task ->> 'min_keywords')::integer, 1);
    FOR v_kw IN SELECT jsonb_array_elements_text(COALESCE(v_task -> 'keywords', '[]'::jsonb)) LOOP
      IF lower(p_answer) LIKE '%' || lower(v_kw) || '%' THEN v_hits := v_hits + 1; END IF;
    END LOOP;
    v_ok := v_hits >= v_need;
  ELSE
    RETURN jsonb_build_object('error', 'bad_request');
  END IF;

  INSERT INTO public.training_attempts (user_id, lesson_id, command, accepted)
  VALUES (v_user, p_lesson_id, left('tarea:' || p_task_id || ':' || p_answer, 500), v_ok);
  IF NOT v_ok THEN
    RETURN jsonb_build_object('accepted', false, 'completed', false,
      'keyword_hits', v_hits);
  END IF;
  INSERT INTO public.training_progress (user_id, lesson_id, steps_completed, status)
  VALUES (v_user, p_lesson_id, 0, 'en_progreso') ON CONFLICT (user_id, lesson_id) DO NOTHING;
  INSERT INTO public.training_task_progress (user_id, lesson_id, task_id)
  VALUES (v_user, p_lesson_id, p_task_id) ON CONFLICT DO NOTHING;
  UPDATE public.training_progress SET last_task_at = now()
  WHERE user_id = v_user AND lesson_id = p_lesson_id;
  v_completed := public.training_maybe_complete(v_user, p_lesson_id);
  RETURN jsonb_build_object('accepted', true, 'completed', v_completed, 'keyword_hits', v_hits);
END; $$;
REVOKE ALL ON FUNCTION public.submit_training_task(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_training_task(uuid, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Pistas graduales por servidor
--    p_hint_key: 'terminal:<paso>' o 'task:<id>'
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.request_training_hint(p_lesson_id uuid, p_hint_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid(); v_lesson record; v_hints jsonb; v_used integer; v_limit integer;
BEGIN
  IF v_user IS NULL THEN RETURN jsonb_build_object('error', 'not_authenticated'); END IF;
  SELECT * INTO v_lesson FROM public.training_lessons WHERE id = p_lesson_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF v_lesson.level IN ('avanzado', 'experto') THEN
    RETURN jsonb_build_object('error', 'no_hints');
  END IF;
  IF p_hint_key LIKE 'terminal:%' THEN
    v_hints := v_lesson.commands -> (split_part(p_hint_key, ':', 2))::integer -> 'hints';
    IF v_hints IS NULL THEN
      v_hints := jsonb_build_array(v_lesson.commands -> (split_part(p_hint_key, ':', 2))::integer ->> 'hint');
    END IF;
  ELSIF p_hint_key LIKE 'task:%' THEN
    SELECT t -> 'hints' INTO v_hints FROM jsonb_array_elements(v_lesson.tasks) t
    WHERE t ->> 'id' = split_part(p_hint_key, ':', 2);
  ELSE
    RETURN jsonb_build_object('error', 'bad_request');
  END IF;
  IF v_hints IS NULL OR jsonb_array_length(v_hints) = 0 THEN
    RETURN jsonb_build_object('error', 'no_hints');
  END IF;
  v_limit := CASE WHEN v_lesson.level = 'intermedio' THEN 2 ELSE 100 END;
  SELECT hints_used INTO v_used FROM public.training_hint_usage
  WHERE user_id = v_user AND lesson_id = p_lesson_id AND hint_key = p_hint_key;
  v_used := COALESCE(v_used, 0);
  IF v_used >= LEAST(v_limit, jsonb_array_length(v_hints)) THEN
    RETURN jsonb_build_object('error', 'no_more_hints', 'hints_used', v_used);
  END IF;
  INSERT INTO public.training_hint_usage (user_id, lesson_id, hint_key, hints_used)
  VALUES (v_user, p_lesson_id, p_hint_key, v_used + 1)
  ON CONFLICT (user_id, lesson_id, hint_key)
  DO UPDATE SET hints_used = EXCLUDED.hints_used, updated_at = now();
  RETURN jsonb_build_object('hint', v_hints ->> v_used, 'hints_used', v_used + 1,
    'hints_total', jsonb_array_length(v_hints));
END; $$;
REVOKE ALL ON FUNCTION public.request_training_hint(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_training_hint(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. Cierre del caso: explicación y mitigación solo al completar
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_training_case_closure(p_lesson_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid := auth.uid(); v_lesson record; v_done boolean;
BEGIN
  IF v_user IS NULL THEN RETURN jsonb_build_object('error', 'not_authenticated'); END IF;
  SELECT * INTO v_lesson FROM public.training_lessons WHERE id = p_lesson_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  SELECT EXISTS (SELECT 1 FROM public.training_progress
    WHERE user_id = v_user AND lesson_id = p_lesson_id AND status = 'completado') INTO v_done;
  IF NOT v_done THEN RETURN jsonb_build_object('error', 'not_completed'); END IF;
  RETURN jsonb_build_object('explanation', v_lesson.explanation,
    'mitigation', v_lesson.mitigation, 'sources', v_lesson.sources,
    'badge_slug', v_lesson.badge_slug);
END; $$;
REVOKE ALL ON FUNCTION public.get_training_case_closure(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_training_case_closure(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. Semilla: insignias + curso de casos + caso modelo Heartbleed
--     Hechos reales verificados en NVD y aviso de OpenSSL del
--     7-abr-2014; el servidor y los archivos son ficticios.
-- ----------------------------------------------------------------------------
INSERT INTO public.training_badges (slug, name, description, icon, level) VALUES
  ('caso-heartbleed', 'Caso Heartbleed', 'Completaste el caso CVE-2014-0160: leer el aviso, revisar la evidencia y elegir la mitigación.', 'shield', NULL),
  ('nivel-principiante', 'Principiante de casos', 'Completaste todos los casos de nivel Principiante.', 'award', 'principiante')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.training_courses
  (id, slug, title, description, category, level, duration_minutes, objective, plan_required, order_index)
VALUES
  ('b7c1e2a4-5f6d-4a3b-9c8e-1d2f3a4b5c6d', 'casos-cve-reales',
   'Casos reales de CVE por nivel',
   'Casos reales documentados, con evidencia ficticia de práctica y validación en servidor.',
   'Casos CVE', 'principiante', 0,
   'Aprende a leer avisos oficiales, revisar evidencia y decidir mitigaciones.',
   'free', -1)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.training_lessons
  (id, course_id, slug, title, category, objective, level, duration_minutes,
   order_index, commands, cve_report, context, scenario, requirements, topic,
   evidence, tasks, sources, explanation, mitigation, suggested_commands, badge_slug)
SELECT
  'c8d2f3b5-6a7e-4b4c-8d9f-2e3a4b5c6d7e', c.id, 'caso-heartbleed',
  'Heartbleed: leer un aviso CVE', 'CVE · Criptografía',
  'Lee el aviso oficial de Heartbleed, identifica la versión afectada en la evidencia y elige la mitigación correcta.',
  'principiante', 15, 0,
  '[
    {"command": "cat evidencia/inventario.txt",
     "output": "servidor: laboratorio ficticio de práctica\nservicio: TLS (sitio de ejemplo)\nopenssl: 1.0.1f\nnota: inventario inventado para este caso",
     "hints": ["Lee el archivo de inventario dentro de la carpeta evidencia.", "El comando es cat seguido de la ruta del archivo de inventario."]},
    {"command": "grep -n heartbeat evidencia/aviso.txt",
     "output": "3: extension heartbeat de TLS: falta una comprobacion de limites",
     "hints": ["Busca la palabra heartbeat en el aviso, con numero de linea.", "Usa grep -n con la palabra heartbeat y el archivo del aviso."]},
    {"command": "cat evidencia/plan.txt",
     "output": "borrador ficticio: actualizar OpenSSL, reiniciar el servicio y rotar claves y certificados",
     "hints": ["Lee el borrador del plan dentro de evidencia.", "El comando es cat seguido de la ruta del plan."]}
  ]'::jsonb,
  '{"id": "CVE-2014-0160", "title": "OpenSSL Heartbleed",
    "summary": "Falta una comprobación de límites en la extensión heartbeat de TLS: un cliente o servidor conectado podía revelar hasta 64k de memoria.",
    "impact": "La memoria revelada podía incluir claves privadas y datos sensibles de la aplicación.",
    "remediation": "Actualizar a OpenSSL 1.0.1g o recompilar sin heartbeats; rotar claves y certificados expuestos.",
    "source": "https://nvd.nist.gov/vuln/detail/CVE-2014-0160"}'::jsonb,
  'El 7 de abril de 2014 OpenSSL publicó su aviso de seguridad por CVE-2014-0160, conocido como Heartbleed. Una comprobación de límites faltante en la extensión heartbeat de TLS permitía revelar hasta 64k de memoria a un cliente o servidor conectado. Afectó a OpenSSL 1.0.1 hasta 1.0.1f y a las betas 1.0.2; las ramas 0.9.8 y 1.0.0 no estaban afectadas. NVD lo califica con CVSS 7.5 (severidad alta). La corrección llegó en OpenSSL 1.0.1g el mismo día.',
  'Eres la persona de guardia de un laboratorio ficticio. El inventario dice que un servidor de ejemplo corre OpenSSL 1.0.1f. Todos los archivos de la pestaña Evidencia son material de práctica creado para este caso: no son registros reales ni de ningún sistema verdadero.',
  'Saber leer un archivo con cat y buscar texto con grep. No necesitas experiencia previa con OpenSSL.',
  'Criptografía',
  '[
    {"name": "evidencia/inventario.txt", "body": "servidor: laboratorio ficticio de práctica\nservicio: TLS (sitio de ejemplo)\nopenssl: 1.0.1f\nnota: inventario inventado para este caso"},
    {"name": "evidencia/aviso.txt", "body": "resumen de práctica del aviso oficial\nCVE-2014-0160, 7 de abril de 2014\nextension heartbeat de TLS: falta una comprobacion de limites\nversiones afectadas: OpenSSL 1.0.1 a 1.0.1f y betas 1.0.2\nseveridad NVD: CVSS 7.5 (alta)"},
    {"name": "evidencia/registro.txt", "body": "registro ficticio de práctica\n09:12 conexion TLS de ejemplo aceptada\n09:13 sesion de ejemplo cerrada sin errores\nnota: no hay datos reales en este archivo"},
    {"name": "evidencia/plan.txt", "body": "borrador ficticio: actualizar OpenSSL, reiniciar el servicio y rotar claves y certificados"}
  ]'::jsonb,
  '[
    {"id": "version-afectada", "type": "opcion",
     "title": "Versión afectada",
     "prompt": "Según el inventario ficticio y el aviso oficial, ¿el servidor de ejemplo está afectado?",
     "options": [
       {"id": "a", "label": "No: 1.0.1f es la versión corregida"},
       {"id": "b", "label": "Sí: 1.0.1f está dentro del rango afectado 1.0.1 a 1.0.1f"},
       {"id": "c", "label": "No se puede saber con el aviso"}],
     "answer": "b",
     "hints": ["Compara la versión del inventario con el rango afectado del aviso.", "El rango afectado termina en 1.0.1f, y esa es justo la versión del inventario."]},
    {"id": "severidad", "type": "opcion",
     "title": "Severidad",
     "prompt": "¿Qué severidad le da NVD a CVE-2014-0160?",
     "options": [
       {"id": "a", "label": "CVSS 7.5, severidad alta"},
       {"id": "b", "label": "CVSS 2.0, severidad baja"},
       {"id": "c", "label": "Sin calificación"}],
     "answer": "a",
     "hints": ["La severidad está en el resumen del aviso de la evidencia.", "Busca el número CVSS en evidencia/aviso.txt."]},
    {"id": "mitigacion", "type": "opcion",
     "title": "Mitigación",
     "prompt": "¿Cuál es la mitigación correcta según el aviso de OpenSSL?",
     "options": [
       {"id": "a", "label": "Apagar el servidor y no volver a encenderlo"},
       {"id": "b", "label": "Cambiar el puerto del servicio TLS"},
       {"id": "c", "label": "Actualizar a OpenSSL 1.0.1g (o recompilar sin heartbeats) y rotar claves y certificados expuestos"}],
     "answer": "c",
     "hints": ["El aviso oficial nombra una versión corregida concreta.", "Actualizar no basta si la clave pudo filtrarse: también hay que rotarla."]}
  ]'::jsonb,
  '[
    {"name": "NVD — CVE-2014-0160", "url": "https://nvd.nist.gov/vuln/detail/CVE-2014-0160"},
    {"name": "OpenSSL — aviso de seguridad, 7 de abril de 2014", "url": "https://www.openssl.org/news/secadv_20140407.txt"}
  ]'::jsonb,
  'Heartbleed no rompía el cifrado: leía memoria del proceso por un límite que no se comprobaba. Por eso actualizar el paquete no cerraba el incidente por completo: si la clave privada pudo salir en esos 64k, había que regenerarla y reemitir el certificado. La lección de principiante es el método: leer el aviso oficial, ubicar tu versión dentro o fuera del rango afectado, mirar la severidad y aplicar la mitigación del proveedor, en ese orden.',
  'Actualizar a OpenSSL 1.0.1g o posterior (o recompilar con -DOPENSSL_NO_HEARTBEATS si no se puede actualizar de inmediato), reiniciar los servicios que usan OpenSSL y rotar claves privadas, certificados y sesiones que pudieron exponerse.',
  '["cat evidencia/<archivo>", "grep -n <palabra> evidencia/<archivo>"]'::jsonb,
  'caso-heartbleed'
FROM public.training_courses c WHERE c.slug = 'casos-cve-reales'
ON CONFLICT (course_id, slug) DO NOTHING;

-- Fin de 028. Verificación tras aplicar:
--   select slug, total_steps, jsonb_array_length(tasks_public) from
--     public.training_lessons_public where slug = 'caso-heartbleed';
