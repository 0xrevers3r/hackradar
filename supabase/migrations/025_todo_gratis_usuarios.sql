-- ============================================================================
-- HackRadar — migración 025: todo gratis para usuarios.
--
-- Decisión del fundador: los usuarios tienen todas las funciones
-- desbloqueadas sin pagar; el apoyo es voluntario en Buy Me a Coffee
-- y solo los organizadores pagan (Mercado Pago, sin activar).
--
-- Qué hace:
--   1. Deja todos los cursos de TrainingHub en `plan_required =
--      'free'` (la columna se queda, ya no bloquea a nadie).
--   2. Redefine `submit_training_command()` (009, revisada en 014)
--      SIN el chequeo de plan: cualquier cuenta registrada puede
--      practicar cualquier lección. Se conserva todo lo demás de la
--      014: sesión obligatoria, orden bloqueante entre lecciones,
--      límite de 30 intentos/minuto, normalización y racha sin XP.
--
-- Idempotente: se puede ejecutar dos veces seguidas sin error
-- (UPDATE sin efecto la segunda vez + CREATE OR REPLACE FUNCTION).
-- Va después de la 023. No borra `profiles.plan` ni el código de
-- pagos de organizadores: simplemente dejan de bloquear usuarios.
-- ============================================================================

UPDATE public.training_courses
SET plan_required = 'free'
WHERE plan_required <> 'free';

CREATE OR REPLACE FUNCTION public.submit_training_command(p_lesson_id uuid, p_command text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user        uuid := auth.uid();
  v_cmd         text;
  v_lesson      record;
  v_progress    record;
  v_total       integer;
  v_expected    text;
  v_output      text;
  v_prev        uuid;
  v_prev_done   boolean;
  v_attempts    integer;
  v_today       date;
  v_new_steps   integer;
  v_completed   boolean;
BEGIN
  IF v_user IS NULL THEN
    RETURN jsonb_build_object('error', 'not_authenticated');
  END IF;
  IF p_command IS NULL THEN
    RETURN jsonb_build_object('error', 'bad_request');
  END IF;
  -- Saltos de línea: se chequean ANTES de normalizar (antes, la
  -- normalización los convertía en espacios y el chequeo nunca saltaba).
  IF p_command LIKE '%' || chr(10) || '%' OR p_command LIKE '%' || chr(13) || '%' THEN
    RETURN jsonb_build_object('error', 'bad_request');
  END IF;
  -- Normaliza: sin espacios en los extremos, espacios internos colapsados.
  v_cmd := regexp_replace(btrim(p_command), '\s+', ' ', 'g');
  IF v_cmd = '' OR char_length(v_cmd) > 500 THEN
    RETURN jsonb_build_object('error', 'bad_request');
  END IF;

  -- Serializa las llamadas del mismo usuario: sin esto, dos llamadas
  -- en paralelo podían pasar el límite de 30/min a la vez (contar e
  -- insertar no eran atómicos) y crear `training_progress` dos veces.
  PERFORM pg_advisory_xact_lock(hashtext(v_user::text));

  SELECT l.* INTO v_lesson
  FROM public.training_lessons l
  WHERE l.id = p_lesson_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;

  -- Sin chequeo de plan: para usuarios todo es gratis, con todas
  -- las funciones desbloqueadas (migración 025).

  -- Orden bloqueante: la lección anterior del mismo curso debe estar completada.
  SELECT id INTO v_prev
  FROM public.training_lessons
  WHERE course_id = v_lesson.course_id AND order_index < v_lesson.order_index
  ORDER BY order_index DESC LIMIT 1;
  IF v_prev IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.training_progress
      WHERE user_id = v_user AND lesson_id = v_prev AND status = 'completado'
    ) INTO v_prev_done;
    IF NOT v_prev_done THEN
      RETURN jsonb_build_object('error', 'locked');
    END IF;
  END IF;

  v_total := jsonb_array_length(v_lesson.commands);

  SELECT * INTO v_progress
  FROM public.training_progress
  WHERE user_id = v_user AND lesson_id = p_lesson_id;
  IF NOT FOUND THEN
    INSERT INTO public.training_progress (user_id, lesson_id, steps_completed, status)
    VALUES (v_user, p_lesson_id, 0, 'en_progreso')
    ON CONFLICT (user_id, lesson_id) DO NOTHING
    RETURNING * INTO v_progress;
    IF NOT FOUND THEN
      -- Otra llamada concurrente creó la fila: leerla.
      SELECT * INTO v_progress
      FROM public.training_progress
      WHERE user_id = v_user AND lesson_id = p_lesson_id;
    END IF;
  END IF;
  IF v_progress.status = 'completado' THEN
    RETURN jsonb_build_object(
      'accepted', false, 'completed', true,
      'steps_completed', v_progress.steps_completed, 'total_steps', v_total,
      'error', 'already_completed'
    );
  END IF;

  -- Límite de intentos: 30 por minuto por usuario.
  SELECT count(*) INTO v_attempts
  FROM public.training_attempts
  WHERE user_id = v_user AND created_at > now() - interval '1 minute';
  IF v_attempts >= 30 THEN
    RETURN jsonb_build_object('error', 'rate_limited');
  END IF;

  -- El comando esperado se normaliza igual que la entrada: si la
  -- lección sembrada trae doble espacio, la comparación seguiría
  -- siendo exacta tras normalizar ambos lados.
  v_expected := regexp_replace(btrim(v_lesson.commands -> v_progress.steps_completed ->> 'command'), '\s+', ' ', 'g');
  v_output := v_lesson.commands -> v_progress.steps_completed ->> 'output';
  IF v_expected IS NULL THEN
    RETURN jsonb_build_object('error', 'bad_request');
  END IF;

  -- Se guarda el comando ORIGINAL (truncado a 500): la auditoría
  -- conserva la forma exacta que escribió el usuario.
  INSERT INTO public.training_attempts (user_id, lesson_id, command, accepted)
  VALUES (v_user, p_lesson_id, left(p_command, 500), COALESCE(v_cmd = v_expected, false));

  IF v_cmd <> v_expected THEN
    RETURN jsonb_build_object(
      'accepted', false, 'completed', false,
      'steps_completed', v_progress.steps_completed, 'total_steps', v_total
    );
  END IF;

  v_new_steps := v_progress.steps_completed + 1;
  v_completed := v_new_steps >= v_total;
  UPDATE public.training_progress
  SET steps_completed = v_new_steps,
      status = CASE WHEN v_completed THEN 'completado' ELSE 'en_progreso' END,
      completed_at = CASE WHEN v_completed THEN now() ELSE completed_at END
  WHERE id = v_progress.id;

  IF v_completed THEN
    -- Racha: día de actividad verificada, SIN XP (estudiar no da XP).
    v_today := (now() AT TIME ZONE 'America/Mexico_City')::date;
    INSERT INTO public.activity_days (user_id, activity_date, xp_earned)
    VALUES (v_user, v_today, 0)
    ON CONFLICT (user_id, activity_date) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'accepted', true, 'completed', v_completed,
    'steps_completed', v_new_steps, 'total_steps', v_total,
    'output', v_output
  );
END;
$$;
REVOKE ALL ON FUNCTION public.submit_training_command(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_training_command(uuid, text) TO authenticated;
