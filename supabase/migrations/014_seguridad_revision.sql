-- ============================================================================
-- 014_seguridad_revision.sql — Revisión de seguridad completa (2026-12-09)
-- ============================================================================
-- Corrige los hallazgos de la revisión de todo el código de HackRadar
-- . Idempotente: se puede correr varias veces.
-- Reglas: `DROP POLICY IF EXISTS` antes de cada CREATE POLICY (CREATE
-- POLICY no tiene IF NOT EXISTS) y ninguna política consulta su propia
-- tabla (la recursión da error 500, como pasó con
-- conversation_participants en la 012).
--
-- Orden de aplicación: después de la 013. No toca hackathon_attendance.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. CVE colaborativo: el estado solo lo cambia un admin; lo no revisado
--    ya no es público (antes: cualquier reportero se auto-publicaba y
--    cualquiera leía hallazgos en revisión o descartados).
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS cve_findings_select_public ON public.cve_findings;
CREATE POLICY cve_findings_select_public_reviewed ON public.cve_findings
  FOR SELECT TO anon, authenticated USING (status IN ('confirmado', 'publicado'));
CREATE POLICY cve_findings_select_reporter_or_admin ON public.cve_findings
  FOR SELECT TO authenticated USING (reporter_id = auth.uid() OR public.is_admin());

-- Solo un admin puede cambiar `status`. El trigger es la segunda
-- barrera (además del GRANT de columna de abajo y del cambio de UI):
-- sin él, el reportero seguiría pudiendo actualizar `status` porque
-- la política UPDATE le permite tocar su fila.
CREATE OR REPLACE FUNCTION public.cve_reject_status_change() RETURNS trigger AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'permiso denegado: solo un administrador puede cambiar el estado de un hallazgo';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS cve_reject_status_change ON public.cve_findings;
CREATE TRIGGER cve_reject_status_change BEFORE UPDATE ON public.cve_findings
  FOR EACH ROW EXECUTE FUNCTION public.cve_reject_status_change();

-- Columnas: la app solo actualiza `status` en cve_findings (y solo el
-- admin, tras este cambio). Un reportero ya no puede tocar `severity`,
-- `cwe`, `vendor`, `reported_at` ni `created_at` con un cliente directo.
REVOKE UPDATE ON public.cve_findings FROM authenticated;
GRANT UPDATE (status) ON public.cve_findings TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Posts: solo se puede actualizar `body`, y solo se puede publicar en
--    el muro de una página propia (antes: cualquiera publicaba en el
--    muro de otra página y el post se veía como si fuera de la página).
-- ----------------------------------------------------------------------------

REVOKE UPDATE ON public.posts FROM authenticated;
GRANT UPDATE (body) ON public.posts TO authenticated;

DROP POLICY IF EXISTS posts_insert_own ON public.posts;
CREATE POLICY posts_insert_own ON public.posts
  FOR INSERT TO authenticated WITH CHECK (
    author_id = auth.uid()
    AND (page_id IS NULL OR EXISTS (
      SELECT 1 FROM public.pages p
      WHERE p.id = posts.page_id AND p.owner_id = auth.uid()
    ))
  );
DROP POLICY IF EXISTS posts_update_own ON public.posts;
CREATE POLICY posts_update_own ON public.posts
  FOR UPDATE TO authenticated USING (author_id = auth.uid())
  WITH CHECK (
    author_id = auth.uid()
    AND (page_id IS NULL OR EXISTS (
      SELECT 1 FROM public.pages p
      WHERE p.id = posts.page_id AND p.owner_id = auth.uid()
    ))
  );

-- ----------------------------------------------------------------------------
-- 3. Equipos: `team_members_update_creator` sin WITH CHECK permitía
--    mover la fila a otro equipo, otro usuario y otro rol. El WITH CHECK
--    se evalúa sobre la fila NUEVA: el destino también debe ser un
--    equipo propio.
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS team_members_update_creator ON public.team_members;
CREATE POLICY team_members_update_creator ON public.team_members
  FOR UPDATE TO authenticated USING (
    EXISTS (SELECT 1 FROM public.teams t WHERE t.id = team_members.team_id AND t.created_by = auth.uid())
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM public.teams t WHERE t.id = team_members.team_id AND t.created_by = auth.uid())
  );

-- ----------------------------------------------------------------------------
-- 4. Agenda de salas: las tareas de salas privadas eran públicas y
--    cualquiera podía añadir tareas a cualquier sala.
--    - SELECT: sala pública, o creador de la sala, o creador/asignado
--      de la tarea (igual que `room_messages_select_public_or_private`,
--      más el asignado).
--    - INSERT: solo en sala pública o propia (igual que
--      `room_messages_insert_member`).
--    - UPDATE: solo su creador o el asignado; el GRANT de columna
--      (solo `status`) impide mover la tarea a otra sala o cambiar su
--      creador. El WITH CHECK acepta la sala pública o propia, o la
--      sala cuyo creador es el creador de la tarea (el caso normal en
--      salas privadas: el creador de la sala crea la tarea y la
--      asigna; sin esta rama el asignado no podría marcarla hecha).
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS room_tasks_select_public ON public.room_tasks;
CREATE POLICY room_tasks_select_room_or_member ON public.room_tasks
  FOR SELECT TO anon, authenticated USING (
    EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id = room_tasks.room_id
        AND (r.is_public OR r.created_by = auth.uid()
          OR room_tasks.created_by = auth.uid() OR room_tasks.assigned_to = auth.uid())
    )
  );
DROP POLICY IF EXISTS room_tasks_insert_own ON public.room_tasks;
CREATE POLICY room_tasks_insert_member ON public.room_tasks
  FOR INSERT TO authenticated WITH CHECK (
    created_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id = room_tasks.room_id AND (r.is_public OR r.created_by = auth.uid())
    )
  );
DROP POLICY IF EXISTS room_tasks_update_creator_or_assignee ON public.room_tasks;
CREATE POLICY room_tasks_update_creator_or_assignee ON public.room_tasks
  FOR UPDATE TO authenticated USING (
    created_by = auth.uid() OR assigned_to = auth.uid()
  ) WITH CHECK (
    (created_by = auth.uid() OR assigned_to = auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id = room_tasks.room_id
        AND (r.is_public OR r.created_by = auth.uid() OR r.created_by = room_tasks.created_by)
    )
  );

REVOKE UPDATE ON public.room_tasks FROM authenticated;
GRANT UPDATE (status) ON public.room_tasks TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Guardados: no existía política UPDATE para `saved_posts`, así que
--    mover una publicación a otra colección fallaba por RLS.
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS saved_posts_update_own ON public.saved_posts;
CREATE POLICY saved_posts_update_own ON public.saved_posts
  FOR UPDATE TO authenticated USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 6. Historias: `expires_at` lo ponía el cliente (una historia con
--    expires_at en 2999 nunca caducaba). El trigger lo fija siempre a
--    24 h desde la creación, igual que el DEFAULT de la tabla.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.stories_force_expiry() RETURNS trigger AS $$
BEGIN
  NEW.created_at := now();
  NEW.expires_at := NEW.created_at + interval '24 hours';
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS stories_force_expiry ON public.stories;
CREATE TRIGGER stories_force_expiry BEFORE INSERT ON public.stories
  FOR EACH ROW EXECUTE FUNCTION public.stories_force_expiry();

-- ----------------------------------------------------------------------------
-- 7. Solicitudes de organizador: nacen `pendiente`, aunque el INSERT
--    trajera `status = 'aprobada'`. (Latente: hoy ningún código decide
--    accesos por `applications.status`, pero si algún día lo hace, el
--    estado no puede venir del cliente.)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.applications_force_pending() RETURNS trigger AS $$
BEGIN
  NEW.status := 'pendiente';
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS applications_force_pending ON public.applications;
CREATE TRIGGER applications_force_pending BEFORE INSERT ON public.applications
  FOR EACH ROW EXECUTE FUNCTION public.applications_force_pending();

-- ----------------------------------------------------------------------------
-- 8. Miembros de organización: `role` es texto libre y auto-asignable
--    en el INSERT. No hay código que lea otros roles, así que el
--    trigger fija siempre `miembro` (el conjunto real de roles no se
--    conoce: un CHECK con valores inventados sería peor).
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.members_force_role() RETURNS trigger AS $$
BEGIN
  NEW.role := 'miembro';
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS members_force_role ON public.members;
CREATE TRIGGER members_force_role BEFORE INSERT ON public.members
  FOR EACH ROW EXECUTE FUNCTION public.members_force_role();

-- ----------------------------------------------------------------------------
-- 9. Registro: `handle_new_user()` no truncaba el handle ni el
--    display_name. Un correo con parte local de más de 50 caracteres
--    rompía el registro (CHECK de `profiles.handle`); el display_name
--    tampoco cabía en su VARCHAR(100).
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger AS $$
DECLARE
  base_handle text;
  new_handle text;
  intento integer := 0;
BEGIN
  base_handle := lower(regexp_replace(split_part(NEW.email, '@', 1), '[^a-z0-9_]', '', 'g'));
  IF base_handle IS NULL OR base_handle = '' THEN
    base_handle := 'usuario';
  END IF;
  -- El handle tiene mínimo 2 caracteres (CHECK de profiles).
  IF char_length(base_handle) < 2 THEN
    base_handle := base_handle || '_';
  END IF;
  -- Máximo 45: deja sitio para los sufijos _1 ... _100 (45+4=49<=50).
  base_handle := substring(base_handle, 1, 45);
  new_handle := base_handle;
  LOOP
    BEGIN
      INSERT INTO public.profiles (id, handle, display_name)
      VALUES (NEW.id, new_handle, substring(split_part(NEW.email, '@', 1), 1, 100));
      RETURN NEW;
    EXCEPTION WHEN unique_violation THEN
      intento := intento + 1;
      new_handle := base_handle || '_' || intento::text;
      IF intento > 100 THEN
        RAISE;
      END IF;
    END;
  END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ----------------------------------------------------------------------------
-- 10. Terminal de TrainingHub: `submit_training_command()` (009).
--     - El chequeo de saltos de línea era código muerto: la
--       normalización convertía \n y \r en espacios ANTES del chequeo.
--       Ahora se chequea `p_command` antes de normalizar.
--     - El comando esperado no se normalizaba igual que la entrada:
--       una lección sembrada con doble espacio era incompletable.
--     - Si `steps_completed` quedaba fuera de rango, `v_expected`
--       era NULL y el INSERT en `training_attempts` (accepted NOT
--       NULL) daba 500. Ahora: `bad_request` si no hay paso esperado
--       y COALESCE en el INSERT.
--     - El límite de 30/min tenía carrera (contar e insertar sin
--       bloqueo): `pg_advisory_xact_lock` por usuario serializa las
--       llamadas concurrentes del mismo usuario.
--     - La creación de `training_progress` tenía carrera (dos
--       primeras llamadas a la vez: una abortaba con unique_violation
--       y 500). Ahora ON CONFLICT DO NOTHING + relectura.
--     - `training_attempts` guarda el comando original (truncado a
--       500), no el normalizado: la auditoría conserva la forma exacta.
-- ----------------------------------------------------------------------------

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
  v_plan        text;
  v_rank        integer;
  v_required    integer;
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

  SELECT l.*, c.plan_required INTO v_lesson
  FROM public.training_lessons l
  JOIN public.training_courses c ON c.id = l.course_id
  WHERE l.id = p_lesson_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;

  -- Plan: el plan del usuario debe cubrir el plan_required del curso.
  SELECT plan INTO v_plan FROM public.profiles WHERE id = v_user;
  v_plan := COALESCE(v_plan, 'free');
  v_rank := CASE v_plan WHEN 'avanzado' THEN 3 WHEN 'medio' THEN 2 WHEN 'basico' THEN 1 ELSE 0 END;
  v_required := CASE v_lesson.plan_required WHEN 'avanzado' THEN 3 WHEN 'medio' THEN 2 WHEN 'basico' THEN 1 ELSE 0 END;
  IF v_rank < v_required THEN
    RETURN jsonb_build_object('error', 'plan_required', 'required', v_lesson.plan_required);
  END IF;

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

-- El orden bloqueante asume `order_index` único por curso: dos
-- lecciones con el mismo `order_index` dejarían pasar la segunda sin
-- completar su "hermana". La semilla de 009 usa 0..4 en un solo curso.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'training_lessons_course_order_unique'
      AND conrelid = 'public.training_lessons'::regclass
  ) AND NOT EXISTS (
    SELECT course_id, order_index FROM public.training_lessons
    GROUP BY course_id, order_index HAVING count(*) > 1
  ) THEN
    ALTER TABLE public.training_lessons
      ADD CONSTRAINT training_lessons_course_order_unique UNIQUE (course_id, order_index);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 11. Límites de longitud en la BD (NOT VALID: las filas viejas no
--     pueden tumbar la migración; solo se aplica a INSERT/UPDATE
--     nuevos). La UI ya limita igual: posts 280/1200, comentarios 300,
--     DMs 800, mensajes de sala 400, posts de comunidad 1200, chat de
--     comunidad 600, historias 280.
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'posts_body_max_check') THEN
    ALTER TABLE public.posts ADD CONSTRAINT posts_body_max_check CHECK (char_length(body) <= 1200) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'comments_body_max_check') THEN
    ALTER TABLE public.comments ADD CONSTRAINT comments_body_max_check CHECK (char_length(body) <= 300) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_body_max_check') THEN
    ALTER TABLE public.messages ADD CONSTRAINT messages_body_max_check CHECK (char_length(body) <= 800) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'room_messages_body_max_check') THEN
    ALTER TABLE public.room_messages ADD CONSTRAINT room_messages_body_max_check CHECK (char_length(body) <= 400) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'community_posts_body_max_check') THEN
    ALTER TABLE public.community_posts ADD CONSTRAINT community_posts_body_max_check CHECK (char_length(body) <= 1200) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'community_messages_body_max_check') THEN
    ALTER TABLE public.community_messages ADD CONSTRAINT community_messages_body_max_check CHECK (char_length(body) <= 600) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stories_body_max_check') THEN
    ALTER TABLE public.stories ADD CONSTRAINT stories_body_max_check CHECK (char_length(body) <= 280) NOT VALID;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 12. URL de hackatón: solo https:// (la UI y el render también lo
--     exigen; el CHECK es el respaldo en servidor). NOT VALID por si
--     alguna fila vieja trae otra cosa.
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hackathons_url_https_check') THEN
    ALTER TABLE public.hackathons
      ADD CONSTRAINT hackathons_url_https_check CHECK (url IS NULL OR url ~ '^https://') NOT VALID;
  END IF;
END $$;

-- ============================================================================
-- Fin de 014_seguridad_revision.sql
-- ============================================================================
