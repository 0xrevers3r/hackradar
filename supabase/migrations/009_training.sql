-- ============================================================================
-- HackRadar — migración 009: TrainingHub en línea (cursos, lecciones y
-- terminal con validación en servidor)
--
-- Aplicar DESPUÉS de 001–008, en el SQL Editor de Supabase, en orden.
-- Es COMPLETAMENTE idempotente: se puede volver a ejecutar sin romper
-- nada (todo usa IF NOT EXISTS, ON CONFLICT DO NOTHING, CREATE OR
-- REPLACE o bloques DO que comprueban antes de crear). No crea datos
-- de ejemplo: solo siembra el contenido que ya existe en
-- `src/components/TrainingHub.tsx` (los 5 laboratorios de Copilot),
-- para que el modo servidor muestre lo mismo que hoy muestra el modo
-- local.
--
-- DECISIÓN: contenido NUEVO, no reutilizar `guides` / `guide_step_progress`
-- ----------------------------------------------------------------------------
-- Los laboratorios de TrainingHub NO caben en `guides`:
-- - Una guía es una lista de pasos de texto con checkbox
--   (`guide_step_progress` se escribe desde el CLIENTE con
--   INSERT propio: el cliente decide si el paso está hecho).
-- - Un laboratorio es una secuencia ORDENADA de comandos de terminal
--   con salida esperada, orden bloqueante (la lección N+1 no se abre
--   sin completar la N) y un informe CVE opcional al final. Su
--   progreso SOLO lo escribe el servidor, tras validar el comando.
-- Por eso 008 crea sus propias tablas (`training_courses`,
-- `training_lessons`, `training_progress`, `training_attempts`,
-- `training_profiles`) y deja `guides` / `guide_step_progress` como
-- están para `AprenderContent.tsx`.
--
-- ANTI-TRAMPA (cómo se valida la terminal)
-- ----------------------------------------------------------------------------
-- 1. El cliente NUNCA lee los comandos esperados: la tabla
--    `training_lessons` no tiene política SELECT para usuarios
--    normales (solo admin la lee entera). Lo que lee el cliente es
--    la vista `training_lessons_public`, que expone todo MENOS la
--    columna `commands` (lleva `total_steps` y las `hints` de cada
--    paso, que no revelan el comando). Es el mismo patrón que
--    `ctf_challenges` / `ctf_challenges_public` en 003_rls.sql.
-- 2. El cliente NUNCA decide si el reto se completó: las tablas
--    `training_progress` y `training_attempts` NO tienen políticas de
--    INSERT/UPDATE para `authenticated`. La única escritura pasa por
--    la función SECURITY DEFINER `submit_training_command()`, que
--    llama la API route `/api/training/command` con la sesión del
--    usuario. Un cliente que intente escribir directamente recibe un
--    error de RLS.
-- 3. La función valida en el servidor, sin ejecutar shell: compara el
--    comando normalizado (espacios colapsados) con el comando
--    esperado del paso actual (`commands[steps_completed]`). La
--    whitelist ES el modelo del reto: solo se acepta el comando
--    exacto de ese paso. No hay `eval`, no hay `exec`, no se ejecuta
--    nada del usuario.
-- 4. Orden bloqueante y plan: la función rechaza el comando si la
--    lección anterior del mismo curso no está completada (`locked`)
--    o si el plan del usuario no cubre el `plan_required` del curso
--    (`plan_required`). La racha se escribe solo al completar la
--    lección, en `activity_days` con `xp_earned = 0`.
-- 5. Límite de intentos: 30 por minuto por usuario (dentro de la
--    función). Todos los intentos quedan en `training_attempts`.
--
-- REGLA XP INTACTA: estudiar o completar lecciones NO da XP. El XP
-- solo se gana resolviendo y publicando retos CTF (ver 001_base.sql
-- y `CtfContent.tsx`). La racha es actividad verificada, no XP: por
-- eso `activity_days.xp_earned` se inserta en 0 al completar una
-- lección.
--
-- Contenido:
-- 1. Tablas `training_courses`, `training_lessons`,
--    `training_progress`, `training_attempts`, `training_profiles`.
-- 2. Vista `training_lessons_public` (sin `commands`).
-- 3. Función `submit_training_command(p_lesson_id, p_command)`.
-- 4. RLS en las 5 tablas (ver §9 del README).
-- 5. Siembra del curso "Fundamentos de terminal y análisis de CVE"
--    con las 5 lecciones de `TrainingHub.tsx` (mismos textos,
--    comandos, salidas e informes CVE). `plan_required = 'free'`.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Cursos
-- ----------------------------------------------------------------------------
-- Un curso es una secuencia ordenada de lecciones. `plan_required`
-- es el plan mínimo para practicarlo (free | basico | medio |
-- avanzado); lo comprueba `submit_training_command()`.

CREATE TABLE IF NOT EXISTS public.training_courses (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug             VARCHAR(100) NOT NULL UNIQUE, -- ej. fundamentos-terminal-cve
  title            VARCHAR(200) NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  category         VARCHAR(64) NOT NULL DEFAULT '',
  level            VARCHAR(16) NOT NULL DEFAULT 'principiante', -- principiante | intermedio | avanzado
  duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0),
  objective        TEXT NOT NULL DEFAULT '',
  plan_required    VARCHAR(32) NOT NULL DEFAULT 'free', -- free | basico | medio | avanzado
  order_index      INTEGER NOT NULL DEFAULT 0,
  created_by       UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (level IN ('principiante', 'intermedio', 'avanzado')),
  CHECK (plan_required IN ('free', 'basico', 'medio', 'avanzado'))
);
CREATE INDEX IF NOT EXISTS training_courses_order_idx
  ON public.training_courses (order_index);
DROP TRIGGER IF EXISTS training_courses_updated_at ON public.training_courses;
CREATE TRIGGER training_courses_updated_at BEFORE UPDATE ON public.training_courses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Lecciones
-- ----------------------------------------------------------------------------
-- `commands` es el modelo del reto: array JSONB de objetos
--   { "command": "...", "output": "...", "hint": "..." }
-- en el orden en que deben ejecutarse. La `hint` guía sin revelar
-- el comando (es lo que ve el cliente); `command` y `output` NO
-- salen nunca al cliente (ver vista `training_lessons_public`).
-- `cve_report` es el informe que se muestra al completar la lección:
--   { "id": "CVE-...", "title": "...", "summary": "...",
--     "impact": "...", "remediation": "...", "source": "https://..." }
-- o NULL si la lección no tiene CVE asociada. Sin pasos de
-- explotación, sin payloads, sin PoC (igual que en TrainingHub.tsx).

CREATE TABLE IF NOT EXISTS public.training_lessons (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id        UUID NOT NULL REFERENCES public.training_courses (id) ON DELETE CASCADE,
  slug             VARCHAR(100) NOT NULL,
  title            VARCHAR(200) NOT NULL,
  category         VARCHAR(64) NOT NULL DEFAULT '',
  objective        TEXT NOT NULL DEFAULT '',
  level            VARCHAR(16) NOT NULL DEFAULT 'principiante', -- principiante | intermedio | avanzado
  duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0),
  order_index      INTEGER NOT NULL DEFAULT 0,
  commands         JSONB NOT NULL DEFAULT '[]'::jsonb,
  cve_report       JSONB,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (course_id, slug),
  CHECK (level IN ('principiante', 'intermedio', 'avanzado')),
  CHECK (jsonb_typeof(commands) = 'array'),
  CHECK (jsonb_array_length(commands) > 0)
);
CREATE INDEX IF NOT EXISTS training_lessons_course_idx
  ON public.training_lessons (course_id, order_index);
DROP TRIGGER IF EXISTS training_lessons_updated_at ON public.training_lessons;
CREATE TRIGGER training_lessons_updated_at BEFORE UPDATE ON public.training_lessons
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Progreso por usuario y lección (SOLO lo escribe el servidor)
-- ----------------------------------------------------------------------------
-- `steps_completed` es el paso actual (0 = sin empezar). Cuando
-- llega al total de comandos, `status` pasa a `completado` y se
-- fija `completed_at`. SIN políticas de INSERT/UPDATE/DELETE para
-- `authenticated`: solo `submit_training_command()` escribe aquí.

CREATE TABLE IF NOT EXISTS public.training_progress (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  lesson_id       UUID NOT NULL REFERENCES public.training_lessons (id) ON DELETE CASCADE,
  steps_completed INTEGER NOT NULL DEFAULT 0 CHECK (steps_completed >= 0),
  status          VARCHAR(32) NOT NULL DEFAULT 'en_progreso', -- en_progreso | completado
  completed_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, lesson_id),
  CHECK (status IN ('en_progreso', 'completado')),
  CHECK (status <> 'completado' OR completed_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS training_progress_user_idx
  ON public.training_progress (user_id, lesson_id);
DROP TRIGGER IF EXISTS training_progress_updated_at ON public.training_progress;
CREATE TRIGGER training_progress_updated_at BEFORE UPDATE ON public.training_progress
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Intentos de terminal (auditoría; SOLO lo escribe el servidor)
-- ----------------------------------------------------------------------------
-- Un renglón por comando enviado a la API, aceptado o no. Sirve
-- para el límite de intentos y para revisar actividad sospechosa.
-- SIN políticas de escritura para `authenticated`.

CREATE TABLE IF NOT EXISTS public.training_attempts (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  lesson_id  UUID NOT NULL REFERENCES public.training_lessons (id) ON DELETE CASCADE,
  command    TEXT NOT NULL,
  accepted   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_attempts_user_idx
  ON public.training_attempts (user_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 5. Perfil de aprendizaje (nivel + objetivos; lo edita el dueño)
-- ----------------------------------------------------------------------------
-- El onboarding de TrainingHub (nivel y objetivos). No es progreso
-- verificable, así que el cliente lo escribe directamente con su
-- sesión (políticas propias). `goals` usa los mismos ids que la UI:
-- linux | web | forense | certificaciones.

CREATE TABLE IF NOT EXISTS public.training_profiles (
  user_id    UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  level      VARCHAR(16), -- principiante | intermedio | avanzado (NULL = sin definir)
  goals      TEXT[] NOT NULL DEFAULT '{}'::text[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (level IS NULL OR level IN ('principiante', 'intermedio', 'avanzado')),
  CHECK (goals <@ ARRAY['linux', 'web', 'forense', 'certificaciones']::text[])
);
DROP TRIGGER IF EXISTS training_profiles_updated_at ON public.training_profiles;
CREATE TRIGGER training_profiles_updated_at BEFORE UPDATE ON public.training_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Vista pública de lecciones (SIN los comandos esperados)
-- ----------------------------------------------------------------------------
-- El cliente lee esta vista, no la tabla. Expone `total_steps` y
-- las `hints` (que no revelan el comando) para que la terminal
-- pueda mostrar "Paso X/N" y la pista del paso actual. Es el mismo
-- patrón que `ctf_challenges_public` en 003_rls.sql: la vista la
-- ejecuta su dueño, así que no necesita SELECT sobre la tabla.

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
    SELECT jsonb_agg(c ->> 'hint')
    FROM jsonb_array_elements(l.commands) AS c
  ) AS hints,
  l.cve_report,
  l.created_at,
  l.updated_at
FROM public.training_lessons l;
GRANT SELECT ON public.training_lessons_public TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Validación de terminal en el servidor
-- ----------------------------------------------------------------------------
-- `submit_training_command(p_lesson_id, p_command)` valida un
-- comando contra el paso actual de la lección y, solo si es el
-- esperado, avanza el progreso. No ejecuta shell: la whitelist es
-- el array `commands` de la lección. Devuelve siempre un JSONB:
--
--   { "accepted": bool, "completed": bool,
--     "steps_completed": int, "total_steps": int,
--     "output": string | null }              -- salida del paso, si aceptado
--   { "error": "not_authenticated" | "bad_request" | "not_found"
--     | "plan_required" | "locked" | "rate_limited"
--     | "already_completed", ... }
--
-- Al completar la lección inserta el día en `activity_days` con
-- `xp_earned = 0` (estudiar no da XP; la racha es solo actividad
-- verificada). La fecha es el día actual en America/Mexico_City.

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
  -- Normaliza: sin espacios en los extremos, espacios internos colapsados.
  v_cmd := regexp_replace(btrim(p_command), '\s+', ' ', 'g');
  IF v_cmd = '' OR char_length(v_cmd) > 500
     OR v_cmd LIKE '%' || chr(10) || '%' OR v_cmd LIKE '%' || chr(13) || '%' THEN
    RETURN jsonb_build_object('error', 'bad_request');
  END IF;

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
    RETURNING * INTO v_progress;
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

  v_expected := v_lesson.commands -> v_progress.steps_completed ->> 'command';
  v_output := v_lesson.commands -> v_progress.steps_completed ->> 'output';

  INSERT INTO public.training_attempts (user_id, lesson_id, command, accepted)
  VALUES (v_user, p_lesson_id, v_cmd, v_cmd = v_expected);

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

-- ----------------------------------------------------------------------------
-- 8. RLS
-- ----------------------------------------------------------------------------
-- - Cursos: lectura para todos los autenticados; solo admin escribe.
-- - Lecciones: solo admin lee/escribe la tabla entera (los comandos
--   esperados no salen al cliente); los usuarios leen la vista
--   `training_lessons_public`.
-- - Progreso e intentos: cada uno ve solo lo suyo; NADIE escribe
--   desde el cliente (solo la función SECURITY DEFINER).
-- - Perfil de aprendizaje: cada uno ve y edita solo el suyo.

ALTER TABLE public.training_courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_profiles ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'training_courses'
      AND policyname = 'training_courses_select_auth'
  ) THEN
    CREATE POLICY training_courses_select_auth ON public.training_courses
      FOR SELECT TO authenticated USING (true);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'training_courses'
      AND policyname = 'training_courses_write_admin'
  ) THEN
    CREATE POLICY training_courses_write_admin ON public.training_courses
      FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'training_lessons'
      AND policyname = 'training_lessons_select_admin'
  ) THEN
    CREATE POLICY training_lessons_select_admin ON public.training_lessons
      FOR SELECT TO authenticated USING (public.is_admin());
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'training_lessons'
      AND policyname = 'training_lessons_write_admin'
  ) THEN
    CREATE POLICY training_lessons_write_admin ON public.training_lessons
      FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'training_progress'
      AND policyname = 'training_progress_select_own'
  ) THEN
    CREATE POLICY training_progress_select_own ON public.training_progress
      FOR SELECT TO authenticated USING (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'training_attempts'
      AND policyname = 'training_attempts_select_own'
  ) THEN
    CREATE POLICY training_attempts_select_own ON public.training_attempts
      FOR SELECT TO authenticated USING (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'training_profiles'
      AND policyname = 'training_profiles_select_own'
  ) THEN
    CREATE POLICY training_profiles_select_own ON public.training_profiles
      FOR SELECT TO authenticated USING (user_id = auth.uid());
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'training_profiles'
      AND policyname = 'training_profiles_insert_own'
  ) THEN
    CREATE POLICY training_profiles_insert_own ON public.training_profiles
      FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'training_profiles'
      AND policyname = 'training_profiles_update_own'
  ) THEN
    CREATE POLICY training_profiles_update_own ON public.training_profiles
      FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 9. Siembra: el contenido actual de TrainingHub.tsx, en el servidor
-- ----------------------------------------------------------------------------
-- Un curso con las 5 lecciones que hoy viven en `LABS` (mismos
-- textos, comandos, salidas e informes CVE). Las `hints` guían sin
-- revelar el comando. UUIDs fijos para que re-ejecutar la migración
-- no duplique nada (ON CONFLICT DO NOTHING).

INSERT INTO public.training_courses
  (id, slug, title, description, category, level, duration_minutes, objective, plan_required, order_index)
VALUES
  ('5e4d9778-dbcc-4827-9f13-3fd7742b55a7',
   'fundamentos-terminal-cve',
   'Fundamentos de terminal y análisis de CVE',
   'Rutas por nivel, una terminal con validación en servidor y análisis de vulnerabilidades documentadas.',
   'Fundamentos',
   'principiante',
   110,
   'Navega un sistema de archivos ficticio, revisa cambios con Git y analiza avisos de seguridad reales con evidencias sanitizadas.',
   'free',
   0)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.training_lessons
  (id, course_id, slug, title, category, objective, level, duration_minutes, order_index, commands, cve_report)
SELECT
  '7052f3ae-f3d1-4536-a728-94e541417a78',
  c.id,
  'linux-basics',
  'Primeros pasos en terminal',
  'Linux',
  'Navega un sistema de archivos ficticio y lee un archivo de bienvenida.',
  'principiante',
  15,
  0,
  '[
    {"command": "pwd", "output": "/home/analista/lab", "hint": "Muestra en qué carpeta estás."},
    {"command": "ls -la", "output": "README.md  evidence/  notes.txt", "hint": "Lista el contenido de la carpeta, incluidos los archivos ocultos."},
    {"command": "cat README.md", "output": "Entorno de práctica aislado. No contiene archivos de tu dispositivo.", "hint": "Lee el contenido de un archivo de texto."}
  ]'::jsonb,
  NULL
FROM public.training_courses c WHERE c.slug = 'fundamentos-terminal-cve'
ON CONFLICT (course_id, slug) DO NOTHING;

INSERT INTO public.training_lessons
  (id, course_id, slug, title, category, objective, level, duration_minutes, order_index, commands, cve_report)
SELECT
  'dd7a30a7-3ccf-4fa6-8f88-e3e4101c410e',
  c.id,
  'git-review',
  'Revisar cambios con Git',
  'Git',
  'Inspecciona el estado y el historial de un repositorio simulado.',
  'intermedio',
  20,
  1,
  '[
    {"command": "git status --short", "output": " M src/config.example", "hint": "Muestra los archivos cambiados en forma corta."},
    {"command": "git log --oneline -3", "output": "a14c2b1 actualiza dependencias\n917ab44 agrega pruebas\n6209e8d estructura inicial", "hint": "Muestra los últimos 3 commits, uno por línea."},
    {"command": "git diff --stat", "output": " src/config.example | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)", "hint": "Resume cuántas líneas cambiaron por archivo."}
  ]'::jsonb,
  NULL
FROM public.training_courses c WHERE c.slug = 'fundamentos-terminal-cve'
ON CONFLICT (course_id, slug) DO NOTHING;

INSERT INTO public.training_lessons
  (id, course_id, slug, title, category, objective, level, duration_minutes, order_index, commands, cve_report)
SELECT
  'd8f33287-845f-4267-bc97-20ee9360d618',
  c.id,
  'log4shell-review',
  'Analizar un aviso de Log4j',
  'CVE · Aplicaciones',
  'Revisa evidencias sanitizadas, identifica el componente afectado y documenta una mitigación.',
  'intermedio',
  25,
  2,
  '[
    {"command": "cat lab/dependency.txt", "output": "componente: Apache Log4j\nversion_detectada: 2.14.1", "hint": "Lee el archivo con la dependencia instalada."},
    {"command": "grep -n \"lookup\" lab/service.log", "output": "18: registro de práctica: entrada no confiable procesada por el logger", "hint": "Busca la palabra lookup en el registro, con número de línea."},
    {"command": "cat lab/remediation.txt", "output": "Acción recomendada: actualizar a una versión corregida y verificar dependencias transitivas.", "hint": "Lee el archivo con la acción recomendada."}
  ]'::jsonb,
  '{
    "id": "CVE-2021-44228",
    "title": "Apache Log4j 2 (Log4Shell)",
    "summary": "Una resolución insegura de nombres en ciertas versiones de Log4j podía permitir ejecución remota de código al procesar datos controlados por un atacante.",
    "impact": "El impacto depende de la versión, configuración y exposición de la aplicación. La vulnerabilidad fue explotada ampliamente.",
    "remediation": "Actualizar Log4j a una versión corregida, revisar dependencias transitivas y buscar indicadores en registros.",
    "source": "https://nvd.nist.gov/vuln/detail/CVE-2021-44228"
  }'::jsonb
FROM public.training_courses c WHERE c.slug = 'fundamentos-terminal-cve'
ON CONFLICT (course_id, slug) DO NOTHING;

INSERT INTO public.training_lessons
  (id, course_id, slug, title, category, objective, level, duration_minutes, order_index, commands, cve_report)
SELECT
  '7f1c3b17-7abf-4736-bc2f-a227780627c8',
  c.id,
  'apache-review',
  'Revisar configuración de Apache',
  'CVE · Servidores web',
  'Correlaciona una versión vulnerable y una configuración de laboratorio con su aviso de seguridad.',
  'avanzado',
  30,
  3,
  '[
    {"command": "cat lab/httpd-version.txt", "output": "Apache HTTP Server 2.4.49 (inventario de práctica)", "hint": "Lee el archivo con la versión instalada."},
    {"command": "grep -n \"Require\" lab/httpd.conf", "output": "12: Require all granted (configuración ficticia para análisis)", "hint": "Busca la directiva Require en la configuración."},
    {"command": "cat lab/patch-plan.txt", "output": "Acción recomendada: actualizar a una versión corregida y validar controles de acceso.", "hint": "Lee el archivo con el plan de actualización."}
  ]'::jsonb,
  '{
    "id": "CVE-2021-41773",
    "title": "Apache HTTP Server 2.4.49",
    "summary": "Un error en la normalización de rutas podía exponer archivos fuera del directorio previsto en configuraciones afectadas.",
    "impact": "La exposición dependía de la configuración de acceso; ciertas condiciones podían elevar el impacto.",
    "remediation": "Actualizar a una versión corregida y revisar permisos, reglas de acceso y registros del servidor.",
    "source": "https://nvd.nist.gov/vuln/detail/CVE-2021-41773"
  }'::jsonb
FROM public.training_courses c WHERE c.slug = 'fundamentos-terminal-cve'
ON CONFLICT (course_id, slug) DO NOTHING;

INSERT INTO public.training_lessons
  (id, course_id, slug, title, category, objective, level, duration_minutes, order_index, commands, cve_report)
SELECT
  '773ac948-0871-4a27-a105-39bb8c5b535b',
  c.id,
  'moveit-review',
  'Analizar el aviso de MOVEit',
  'CVE · Transferencia de archivos',
  'Revisa evidencias sintéticas de un incidente y documenta acciones de contención y mitigación.',
  'avanzado',
  30,
  4,
  '[
    {"command": "cat lab/advisory.txt", "output": "Aviso de práctica: transferencia gestionada de archivos; revisar el boletín del proveedor.", "hint": "Lee el aviso de práctica."},
    {"command": "grep -n \"suspicious\" lab/audit.log", "output": "7: evento de auditoría sintético marcado para revisión", "hint": "Busca eventos marcados como sospechosos en la auditoría."},
    {"command": "cat lab/containment.md", "output": "Acción recomendada: seguir el aviso oficial, aplicar parches y preservar evidencias.", "hint": "Lee el archivo con las acciones de contención."}
  ]'::jsonb,
  '{
    "id": "CVE-2023-34362",
    "title": "MOVEit Transfer",
    "summary": "Una vulnerabilidad de inyección SQL en MOVEit Transfer permitió acceso no autorizado a datos en sistemas vulnerables.",
    "impact": "El proveedor documentó explotación activa e incidentes de exposición de datos.",
    "remediation": "Aplicar las actualizaciones y recomendaciones oficiales de Progress Software; revisar registros y notificar conforme al plan de incidentes.",
    "source": "https://nvd.nist.gov/vuln/detail/CVE-2023-34362"
  }'::jsonb
FROM public.training_courses c WHERE c.slug = 'fundamentos-terminal-cve'
ON CONFLICT (course_id, slug) DO NOTHING;

-- ============================================================================
-- Fin de 009_training.sql — 5 tablas nuevas, 1 vista, 1 función,
-- 1 curso sembrado con 5 lecciones (el contenido de TrainingHub.tsx).
-- Verificación (SQL Editor, después de aplicar; ver README §9):
--   select count(*) from public.training_courses;    -- 1
--   select count(*) from public.training_lessons;    -- 5
--   select slug, total_steps from public.training_lessons_public
--     order by order_index;                          -- 5 filas, sin commands
--   select count(*) from pg_policies where schemaname = 'public'
--     and tablename like 'training_%';               -- 9 políticas
-- ============================================================================
