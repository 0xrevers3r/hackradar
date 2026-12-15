-- ============================================================================
-- HackRadar — migración 015: moderación (reportes, baneos, advertencias)
--
-- Aplicar DESPUÉS de 001–014, en el SQL Editor de Supabase. Solo esta
-- migración: no depende de cambios de código para ser segura, aunque la
-- UI de moderación la consuma después.
--
-- Modelo:
--   * `profiles.banned_until` marca la suspensión/baneo a nivel de app
--     y base de datos (NO es un baneo de Supabase Auth: la cuenta puede
--     seguir iniciando sesión y leyendo, pero los triggers de esta
--     migración le impiden publicar/enviar/reportar). Permanente =
--     'infinity'::timestamptz. No se necesita SUPABASE_SERVICE_ROLE_KEY
--     ni en el cliente ni en el servidor para moderar: las acciones
--     pasan por funciones SECURITY DEFINER que validan el rol.
--   * `reports`: reportes de usuarios sobre contenido o sobre otro
--     usuario. `target_id` es polimórfico (sin FK: apunta a tablas
--     distintas según `target_type`), así que el contenido reportado
--     puede borrarse sin arrastrar el reporte; `content_snapshot`
--     conserva lo que el cliente vio al reportar (es evidencia
--     aportada por el reportante, NO verificada por el servidor: el
--     moderador debe contrastarla con el contenido real si aún existe).
--   * `moderation_actions`: registro de solo añadir de cada acción
--     (advertencia, suspensión, baneo, desbaneo, borrado, descarte,
--     cambio de rol). Sin políticas UPDATE/DELETE.
--   * Roles ya existentes en `profiles.role` (001): usuario |
--     moderador | admin. Jerarquía: un moderador solo actúa sobre
--     usuarios normales; un admin no puede banear a otro admin ni
--     degradarse a sí mismo (seguridad operativa: evitar que un admin
--     comprometido o en conflicto deje fuera a los demás; el baneo de
--     un admin, si hiciera falta, se hace a mano en el SQL Editor).
--     Un admin sí puede advertir/desbanear a otro admin y degradar a
--     otro admin con `set_user_role` (queda registrado).
--   * Primera asignación de admin: manual, en el SQL Editor, porque
--     `set_user_role` exige un admin previo y ningún cliente puede
--     tocar `role` (grants de columna de 008):
--       UPDATE public.profiles SET role = 'admin'
--       WHERE handle = '<tu-handle>';
--
-- Idempotente de verdad: CREATE TABLE/INDEX IF NOT EXISTS, ADD COLUMN
-- IF NOT EXISTS, CREATE OR REPLACE FUNCTION, DROP POLICY IF EXISTS
-- antes de CADA CREATE POLICY (también los nombres nuevos) y DROP
-- TRIGGER IF EXISTS antes de cada CREATE TRIGGER. Reejecutarla no da
-- 42710 (duplicate_object) ni rompe las políticas de 012/014: no se
-- toca ninguna política existente, solo se añaden políticas DELETE de
-- moderador separadas. Ninguna política consulta su propia tabla (la
-- recursión de 012): las comprobaciones de rol/baneo van en funciones
-- SECURITY DEFINER que leen `profiles` sin RLS.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. profiles: columnas de baneo
--    Sin concesión INSERT/UPDATE al cliente: la lista de columnas de
--    008 ya las excluye (como a `role`); el REVOKE de columna de abajo
--    lo deja explícito. OJO: `profiles_select_public` (003) sigue
--    siendo lectura pública, así que banned_until/ban_reason son
--    visibles para cualquiera que consulte el perfil: el motivo debe
--    redactarse sin datos sensibles (ver la revisión de seguridad).
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS ban_reason TEXT
    CHECK (ban_reason IS NULL OR char_length(ban_reason) <= 1000);
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS banned_by UUID
    REFERENCES auth.users (id) ON DELETE SET NULL;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS profiles_banned_until_idx
  ON public.profiles (banned_until)
  WHERE banned_until IS NOT NULL;
CREATE INDEX IF NOT EXISTS profiles_role_idx
  ON public.profiles (role);

REVOKE INSERT (banned_until, ban_reason, banned_by, banned_at, role)
  ON public.profiles FROM anon, authenticated;
REVOKE UPDATE (banned_until, ban_reason, banned_by, banned_at, role)
  ON public.profiles FROM anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. reports: reportes de usuarios
--    FK a auth.users con ON DELETE SET NULL: si el reportante, el
--    reportado o quien resolvió borra su cuenta, el reporte se
--    conserva como historial (por eso las tres columnas admiten NULL
--    en la tabla; la política INSERT exige reporter_id = auth.uid() y
--    target_user_id no nulo y distinto, así que al crear nunca son
--    nulos ni iguales).
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.reports (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id      UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  target_type      TEXT NOT NULL
                     CHECK (target_type IN ('post', 'comment', 'user',
                                            'message', 'community_post',
                                            'reel', 'story')),
  target_id        UUID NOT NULL,
  target_user_id   UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  reason           TEXT NOT NULL
                     CHECK (reason IN ('spam', 'acoso', 'estafa',
                                       'suplantacion', 'contenido_ilegal',
                                       'otro')),
  details          TEXT NOT NULL DEFAULT ''
                     CHECK (char_length(details) <= 1000),
  content_snapshot TEXT NOT NULL DEFAULT ''
                     CHECK (char_length(content_snapshot) <= 4000),
  status           TEXT NOT NULL DEFAULT 'pendiente'
                     CHECK (status IN ('pendiente', 'en_revision',
                                       'resuelto', 'descartado')),
  resolution       TEXT
                     CHECK (resolution IS NULL OR resolution IN
                            ('sin_accion', 'contenido_borrado',
                             'advertencia', 'suspension', 'baneo')),
  resolved_by      UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  resolved_at      TIMESTAMPTZ,
  resolution_note  TEXT NOT NULL DEFAULT ''
                     CHECK (char_length(resolution_note) <= 1000),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Sin autorreportes (también lo exige la política INSERT; el CHECK
  -- protege además frente a escrituras con service_role/SQL Editor).
  CONSTRAINT reports_no_self_report_check
    CHECK (reporter_id IS NULL OR target_user_id IS NULL
           OR reporter_id <> target_user_id)
);

-- Cola de moderación: pendientes primero, más recientes antes.
CREATE INDEX IF NOT EXISTS reports_status_created_idx
  ON public.reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS reports_reporter_idx
  ON public.reports (reporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reports_target_user_idx
  ON public.reports (target_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reports_target_idx
  ON public.reports (target_type, target_id);
-- Sin duplicados abiertos: el mismo reportante no puede tener dos
-- reportes pendiente/en_revision sobre el mismo objetivo. Al
-- resolverse o descartarse puede volver a reportar. El índice único
-- parcial también cierra la carrera de dos INSERT simultáneos.
CREATE UNIQUE INDEX IF NOT EXISTS reports_open_unique_idx
  ON public.reports (reporter_id, target_type, target_id)
  WHERE status IN ('pendiente', 'en_revision');

DROP TRIGGER IF EXISTS reports_updated_at ON public.reports;
CREATE TRIGGER reports_updated_at BEFORE UPDATE ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. moderation_actions: registro de acciones (solo añadir)
--    actor/target con ON DELETE SET NULL para conservar el historial
--    si alguna de las cuentas se borra.
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.moderation_actions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id       UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  target_user_id UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  action         TEXT NOT NULL
                   CHECK (action IN ('advertencia', 'suspension',
                                     'baneo', 'desbaneo',
                                     'contenido_borrado',
                                     'reporte_descartado',
                                     'rol_cambiado')),
  reason         TEXT NOT NULL DEFAULT ''
                   CHECK (char_length(reason) <= 1000),
  until          TIMESTAMPTZ,
  report_id      UUID REFERENCES public.reports (id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- `until` solo tiene sentido en suspensión/baneo, y ahí es obligatorio.
  CONSTRAINT moderation_actions_until_check
    CHECK ((action IN ('suspension', 'baneo') AND until IS NOT NULL)
           OR (action NOT IN ('suspension', 'baneo') AND until IS NULL))
);

CREATE INDEX IF NOT EXISTS moderation_actions_target_idx
  ON public.moderation_actions (target_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS moderation_actions_actor_idx
  ON public.moderation_actions (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS moderation_actions_report_idx
  ON public.moderation_actions (report_id);
CREATE INDEX IF NOT EXISTS moderation_actions_action_idx
  ON public.moderation_actions (action, created_at DESC);

-- ----------------------------------------------------------------------------
-- 4. Comprobaciones de rol y baneo (SECURITY DEFINER: leen profiles
--    sin RLS, así las políticas que las usan no recursan).
--    Solo `authenticated`: ninguna política pública (anon) las usa, y
--    concederlas a anon permitiría sondear el estado de baneo ajeno
--    sin sesión. `is_moderator()` es solo por rol; que un moderador
--    baneado no pueda actuar se exige aparte en políticas y funciones
--    (AND NOT is_banned(auth.uid())).
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_moderator()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('moderador', 'admin')
  );
$$;
REVOKE ALL ON FUNCTION public.is_moderator() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_moderator() TO authenticated;

CREATE OR REPLACE FUNCTION public.is_banned(p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT banned_until > now() FROM public.profiles WHERE id = p_user_id),
    false
  );
$$;
REVOKE ALL ON FUNCTION public.is_banned(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_banned(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Acciones de moderación (SECURITY DEFINER).
--    Validaciones comunes: actor autenticado con perfil de moderador/
--    admin y no baneado; nadie actúa sobre sí mismo; un moderador solo
--    actúa sobre usuarios normales; si se pasa p_report_id, el reporte
--    debe existir y ser sobre ese mismo usuario (enlace de auditoría
--    correcto). Errores: 42501 permiso denegado, 22023 argumento
--    inválido, P0002 usuario objetivo sin perfil.
--    Estas funciones NO resuelven el reporte: la UI actualiza
--    reports.status/resolution aparte (política UPDATE de moderador).
-- ----------------------------------------------------------------------------

-- 5.1 Banear/suspender. p_until futuro, o 'infinity' para permanente.
--     Se registra como 'baneo' si es permanente y 'suspension' si no.
--     Banear a alguien ya baneado actualiza plazo y motivo (extender).
CREATE OR REPLACE FUNCTION public.ban_user(
  p_user_id uuid,
  p_until timestamptz,
  p_reason text,
  p_report_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor        uuid := auth.uid();
  v_actor_role   text;
  v_actor_banned timestamptz;
  v_target_role  text;
  v_reason       text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'permiso denegado: no autenticado' USING ERRCODE = '42501';
  END IF;
  SELECT role, banned_until INTO v_actor_role, v_actor_banned
    FROM public.profiles WHERE id = v_actor;
  IF NOT FOUND OR v_actor_role NOT IN ('moderador', 'admin') THEN
    RAISE EXCEPTION 'permiso denegado: se requiere rol moderador o admin'
      USING ERRCODE = '42501';
  END IF;
  IF v_actor_banned > now() THEN
    RAISE EXCEPTION 'permiso denegado: tu cuenta está suspendida'
      USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION 'no puedes banearte a ti mismo' USING ERRCODE = '22023';
  END IF;
  IF v_reason = '' OR char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'el motivo del baneo es obligatorio (máx. 1000 caracteres)'
      USING ERRCODE = '22023';
  END IF;
  IF p_until IS NULL OR p_until <= now() THEN
    RAISE EXCEPTION 'la fecha de fin debe ser futura (o infinity para permanente)'
      USING ERRCODE = '22023';
  END IF;
  SELECT role INTO v_target_role FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'usuario objetivo no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_actor_role = 'moderador' AND v_target_role <> 'usuario' THEN
    RAISE EXCEPTION 'permiso denegado: un moderador solo puede actuar sobre usuarios normales'
      USING ERRCODE = '42501';
  END IF;
  IF v_actor_role = 'admin' AND v_target_role = 'admin' THEN
    RAISE EXCEPTION 'permiso denegado: un admin no puede banear a otro admin'
      USING ERRCODE = '42501';
  END IF;
  IF p_report_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.reports
    WHERE id = p_report_id AND target_user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'el reporte indicado no existe o no es sobre ese usuario'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles
     SET banned_until = p_until,
         ban_reason   = v_reason,
         banned_by    = v_actor,
         banned_at    = now()
   WHERE id = p_user_id;

  INSERT INTO public.moderation_actions
    (actor_id, target_user_id, action, reason, until, report_id)
  VALUES
    (v_actor, p_user_id,
     CASE WHEN p_until = 'infinity'::timestamptz THEN 'baneo'
          ELSE 'suspension' END,
     v_reason, p_until, p_report_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ban_user(uuid, timestamptz, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ban_user(uuid, timestamptz, text, uuid)
  TO authenticated;

-- 5.2 Desbanear: limpia los campos de baneo y registra 'desbaneo'.
--     Un admin sí puede desbanear a otro admin/moderador (es la vía
--     de recuperación si el baneo se puso a mano en el SQL Editor).
CREATE OR REPLACE FUNCTION public.unban_user(
  p_user_id uuid,
  p_reason text DEFAULT '',
  p_report_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor        uuid := auth.uid();
  v_actor_role   text;
  v_actor_banned timestamptz;
  v_target_role  text;
  v_target_until timestamptz;
  v_reason       text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'permiso denegado: no autenticado' USING ERRCODE = '42501';
  END IF;
  SELECT role, banned_until INTO v_actor_role, v_actor_banned
    FROM public.profiles WHERE id = v_actor;
  IF NOT FOUND OR v_actor_role NOT IN ('moderador', 'admin') THEN
    RAISE EXCEPTION 'permiso denegado: se requiere rol moderador o admin'
      USING ERRCODE = '42501';
  END IF;
  IF v_actor_banned > now() THEN
    RAISE EXCEPTION 'permiso denegado: tu cuenta está suspendida'
      USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION 'no puedes desbanearte a ti mismo' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'el motivo supera los 1000 caracteres'
      USING ERRCODE = '22023';
  END IF;
  SELECT role, banned_until INTO v_target_role, v_target_until
    FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'usuario objetivo no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_actor_role = 'moderador' AND v_target_role <> 'usuario' THEN
    RAISE EXCEPTION 'permiso denegado: un moderador solo puede actuar sobre usuarios normales'
      USING ERRCODE = '42501';
  END IF;
  IF v_target_until IS NULL THEN
    RAISE EXCEPTION 'ese usuario no está baneado' USING ERRCODE = '22023';
  END IF;
  IF p_report_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.reports
    WHERE id = p_report_id AND target_user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'el reporte indicado no existe o no es sobre ese usuario'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles
     SET banned_until = NULL,
         ban_reason   = NULL,
         banned_by    = NULL,
         banned_at    = NULL
   WHERE id = p_user_id;

  INSERT INTO public.moderation_actions
    (actor_id, target_user_id, action, reason, until, report_id)
  VALUES (v_actor, p_user_id, 'desbaneo', v_reason, NULL, p_report_id);
END;
$$;
REVOKE ALL ON FUNCTION public.unban_user(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.unban_user(uuid, text, uuid) TO authenticated;

-- 5.3 Advertencia: solo registra la acción, no toca el perfil.
CREATE OR REPLACE FUNCTION public.warn_user(
  p_user_id uuid,
  p_reason text,
  p_report_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor        uuid := auth.uid();
  v_actor_role   text;
  v_actor_banned timestamptz;
  v_target_role  text;
  v_reason       text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'permiso denegado: no autenticado' USING ERRCODE = '42501';
  END IF;
  SELECT role, banned_until INTO v_actor_role, v_actor_banned
    FROM public.profiles WHERE id = v_actor;
  IF NOT FOUND OR v_actor_role NOT IN ('moderador', 'admin') THEN
    RAISE EXCEPTION 'permiso denegado: se requiere rol moderador o admin'
      USING ERRCODE = '42501';
  END IF;
  IF v_actor_banned > now() THEN
    RAISE EXCEPTION 'permiso denegado: tu cuenta está suspendida'
      USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION 'no puedes advertirte a ti mismo' USING ERRCODE = '22023';
  END IF;
  IF v_reason = '' OR char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'el motivo de la advertencia es obligatorio (máx. 1000 caracteres)'
      USING ERRCODE = '22023';
  END IF;
  SELECT role INTO v_target_role FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'usuario objetivo no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_actor_role = 'moderador' AND v_target_role <> 'usuario' THEN
    RAISE EXCEPTION 'permiso denegado: un moderador solo puede actuar sobre usuarios normales'
      USING ERRCODE = '42501';
  END IF;
  IF p_report_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.reports
    WHERE id = p_report_id AND target_user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'el reporte indicado no existe o no es sobre ese usuario'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.moderation_actions
    (actor_id, target_user_id, action, reason, until, report_id)
  VALUES (v_actor, p_user_id, 'advertencia', v_reason, NULL, p_report_id);
END;
$$;
REVOKE ALL ON FUNCTION public.warn_user(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.warn_user(uuid, text, uuid) TO authenticated;

-- 5.4 Cambio de rol: solo admin. No puede degradarse a sí mismo; sí
--     puede degradar a otro admin (p. ej. cuenta comprometida), y
--     queda registrado como 'rol_cambiado' con el rol anterior y el
--     nuevo en el motivo. Sin cambio real, no registra nada.
CREATE OR REPLACE FUNCTION public.set_user_role(
  p_user_id uuid,
  p_role text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor        uuid := auth.uid();
  v_actor_role   text;
  v_actor_banned timestamptz;
  v_target_role  text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'permiso denegado: no autenticado' USING ERRCODE = '42501';
  END IF;
  SELECT role, banned_until INTO v_actor_role, v_actor_banned
    FROM public.profiles WHERE id = v_actor;
  IF NOT FOUND OR v_actor_role <> 'admin' THEN
    RAISE EXCEPTION 'permiso denegado: solo un admin puede cambiar roles'
      USING ERRCODE = '42501';
  END IF;
  IF v_actor_banned > now() THEN
    RAISE EXCEPTION 'permiso denegado: tu cuenta está suspendida'
      USING ERRCODE = '42501';
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('usuario', 'moderador', 'admin') THEN
    RAISE EXCEPTION 'rol no válido: usuario, moderador o admin'
      USING ERRCODE = '22023';
  END IF;
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'usuario objetivo no indicado' USING ERRCODE = '22023';
  END IF;
  IF p_user_id = v_actor AND p_role <> 'admin' THEN
    RAISE EXCEPTION 'permiso denegado: un admin no puede degradarse a sí mismo'
      USING ERRCODE = '42501';
  END IF;
  SELECT role INTO v_target_role FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'usuario objetivo no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_target_role = p_role THEN
    RETURN;
  END IF;

  UPDATE public.profiles SET role = p_role WHERE id = p_user_id;

  INSERT INTO public.moderation_actions
    (actor_id, target_user_id, action, reason, until, report_id)
  VALUES (v_actor, p_user_id, 'rol_cambiado',
          format('rol: %s -> %s', v_target_role, p_role), NULL, NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.set_user_role(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RLS y concesiones de reports / moderation_actions
--    Grants de columna: el cliente no puede fijar id, status,
--    resolution ni marcas de tiempo al crear un reporte (nacen por
--    DEFAULT), ni reescribir reporter/target/motivo/snapshot al
--    resolverlo (UPDATE solo de los campos de resolución). En
--    moderation_actions no hay UPDATE ni DELETE para nadie desde el
--    cliente; el INSERT directo queda para registrar borrados y
--    descartes que hace la UI (contenido_borrado/reporte_descartado),
--    siempre como actor = auth.uid() y siendo moderador no baneado.
--    Las funciones SECURITY DEFINER insertan como dueño, sin pasar
--    por estas concesiones ni por RLS.
-- ----------------------------------------------------------------------------

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.moderation_actions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.reports TO authenticated;
GRANT INSERT (reporter_id, target_type, target_id, target_user_id,
              reason, details, content_snapshot)
  ON public.reports TO authenticated;
GRANT UPDATE (status, resolution, resolved_by, resolved_at,
              resolution_note)
  ON public.reports TO authenticated;
-- Sin GRANT DELETE ni política DELETE: los reportes no se borran
-- desde el cliente.

REVOKE ALL ON public.moderation_actions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.moderation_actions TO authenticated;
GRANT INSERT (actor_id, target_user_id, action, reason, until, report_id)
  ON public.moderation_actions TO authenticated;
-- Sin GRANT UPDATE/DELETE: registro de solo añadir.

DROP POLICY IF EXISTS reports_insert_own ON public.reports;
CREATE POLICY reports_insert_own ON public.reports
  FOR INSERT TO authenticated WITH CHECK (
    reporter_id = auth.uid()
    AND target_user_id IS NOT NULL
    AND reporter_id <> target_user_id
    AND NOT public.is_banned(auth.uid())
  );

DROP POLICY IF EXISTS reports_select_own_or_moderator ON public.reports;
CREATE POLICY reports_select_own_or_moderator ON public.reports
  FOR SELECT TO authenticated USING (
    reporter_id = auth.uid()
    OR (public.is_moderator() AND NOT public.is_banned(auth.uid()))
  );

DROP POLICY IF EXISTS reports_update_moderator ON public.reports;
CREATE POLICY reports_update_moderator ON public.reports
  FOR UPDATE TO authenticated
  USING (public.is_moderator() AND NOT public.is_banned(auth.uid()))
  WITH CHECK (public.is_moderator() AND NOT public.is_banned(auth.uid()));

DROP POLICY IF EXISTS moderation_actions_select_moderator
  ON public.moderation_actions;
CREATE POLICY moderation_actions_select_moderator
  ON public.moderation_actions
  FOR SELECT TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
  );

DROP POLICY IF EXISTS moderation_actions_insert_moderator
  ON public.moderation_actions;
CREATE POLICY moderation_actions_insert_moderator
  ON public.moderation_actions
  FOR INSERT TO authenticated WITH CHECK (
    actor_id = auth.uid()
    AND public.is_moderator()
    AND NOT public.is_banned(auth.uid())
  );

-- ----------------------------------------------------------------------------
-- 7. Aplicación del baneo: trigger compartido BEFORE INSERT.
--    Usa auth.uid(): si es NULL (service_role sin JWT de usuario,
--    semillas, SQL Editor) no bloquea. Si el usuario está baneado,
--    42501 con mensaje claro para que la UI lo muestre tal cual.
--    Cubre publicar y enviar en todas las superficies reportables;
--    no bloquea leer, editar el perfil, borrar lo propio ni
--    reacciones/seguimientos/asistencia (ver límites en §12).
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reject_if_banned()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_until timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT banned_until INTO v_until
    FROM public.profiles WHERE id = auth.uid();
  IF v_until > now() THEN
    IF v_until = 'infinity'::timestamptz THEN
      RAISE EXCEPTION 'cuenta suspendida de forma permanente: no puedes publicar ni enviar mensajes'
        USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'cuenta suspendida hasta %: no puedes publicar ni enviar mensajes',
      to_char(v_until AT TIME ZONE 'America/Mexico_City',
              'YYYY-MM-DD HH24:MI')
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reject_if_banned() FROM PUBLIC;

DROP TRIGGER IF EXISTS reject_if_banned ON public.posts;
CREATE TRIGGER reject_if_banned BEFORE INSERT ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.reject_if_banned();

DROP TRIGGER IF EXISTS reject_if_banned ON public.comments;
CREATE TRIGGER reject_if_banned BEFORE INSERT ON public.comments
  FOR EACH ROW EXECUTE FUNCTION public.reject_if_banned();

DROP TRIGGER IF EXISTS reject_if_banned ON public.messages;
CREATE TRIGGER reject_if_banned BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.reject_if_banned();

DROP TRIGGER IF EXISTS reject_if_banned ON public.community_posts;
CREATE TRIGGER reject_if_banned BEFORE INSERT ON public.community_posts
  FOR EACH ROW EXECUTE FUNCTION public.reject_if_banned();

DROP TRIGGER IF EXISTS reject_if_banned ON public.community_messages;
CREATE TRIGGER reject_if_banned BEFORE INSERT ON public.community_messages
  FOR EACH ROW EXECUTE FUNCTION public.reject_if_banned();

DROP TRIGGER IF EXISTS reject_if_banned ON public.room_messages;
CREATE TRIGGER reject_if_banned BEFORE INSERT ON public.room_messages
  FOR EACH ROW EXECUTE FUNCTION public.reject_if_banned();

DROP TRIGGER IF EXISTS reject_if_banned ON public.stories;
CREATE TRIGGER reject_if_banned BEFORE INSERT ON public.stories
  FOR EACH ROW EXECUTE FUNCTION public.reject_if_banned();

DROP TRIGGER IF EXISTS reject_if_banned ON public.reels;
CREATE TRIGGER reject_if_banned BEFORE INSERT ON public.reels
  FOR EACH ROW EXECUTE FUNCTION public.reject_if_banned();

DROP TRIGGER IF EXISTS reject_if_banned ON public.cve_findings;
CREATE TRIGGER reject_if_banned BEFORE INSERT ON public.cve_findings
  FOR EACH ROW EXECUTE FUNCTION public.reject_if_banned();

DROP TRIGGER IF EXISTS reject_if_banned ON public.reports;
CREATE TRIGGER reject_if_banned BEFORE INSERT ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.reject_if_banned();

-- ----------------------------------------------------------------------------
-- 8. Borrado por moderación: políticas DELETE separadas (permisivas,
--    se suman a las de dueño existentes sin tocarlas) para todo el
--    contenido reportable. En `messages` el moderador puede borrar
--    por id el mensaje reportado, pero sigue sin poder LEER DMs
--    ajenos: la política SELECT de participantes (003/012) no cambia
--    y la evidencia es el content_snapshot del reporte.
--    El borrado no registra nada por sí solo: la UI inserta la fila
--    'contenido_borrado' en moderation_actions (sección 6).
-- ----------------------------------------------------------------------------

GRANT DELETE ON public.posts, public.comments, public.community_posts,
  public.reels, public.stories, public.messages TO authenticated;

DROP POLICY IF EXISTS posts_delete_moderator ON public.posts;
CREATE POLICY posts_delete_moderator ON public.posts
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
  );

DROP POLICY IF EXISTS comments_delete_moderator ON public.comments;
CREATE POLICY comments_delete_moderator ON public.comments
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
  );

DROP POLICY IF EXISTS community_posts_delete_moderator
  ON public.community_posts;
CREATE POLICY community_posts_delete_moderator ON public.community_posts
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
  );

DROP POLICY IF EXISTS reels_delete_moderator ON public.reels;
CREATE POLICY reels_delete_moderator ON public.reels
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
  );

DROP POLICY IF EXISTS stories_delete_moderator ON public.stories;
CREATE POLICY stories_delete_moderator ON public.stories
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
  );

DROP POLICY IF EXISTS messages_delete_moderator ON public.messages;
CREATE POLICY messages_delete_moderator ON public.messages
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
  );

-- ============================================================================
-- Fin de 015_moderacion.sql
--
-- Verificación (SQL Editor, después de aplicar; todo en comentarios):
--   1. Reejecutar este archivo entero: debe terminar sin errores
--      (sin 42710) y sin cambiar el resultado.
--   2. Inventario:
--        SELECT tablename, policyname, cmd FROM pg_policies
--        WHERE schemaname = 'public'
--          AND tablename IN ('reports', 'moderation_actions', 'posts',
--            'comments', 'community_posts', 'reels', 'stories',
--            'messages')
--        ORDER BY tablename, policyname;
--        SELECT tgrelid::regclass, tgname FROM pg_trigger
--        WHERE tgname = 'reject_if_banned' AND NOT tgisinternal;
--        --> 10 filas (posts, comments, messages, community_posts,
--            community_messages, room_messages, stories, reels,
--            cve_findings, reports).
--   3. Primer admin (manual, una sola vez) y comprobación:
--        UPDATE public.profiles SET role = 'admin'
--        WHERE handle = '<tu-handle>';
--        SELECT handle, role, banned_until FROM public.profiles
--        WHERE role IN ('moderador', 'admin');
--   4. Como usuario normal (app con sesión, o SQL Editor simulando el
--      JWT dentro de una transacción que se revierte):
--        BEGIN;
--        SELECT set_config('request.jwt.claims',
--          json_build_object('sub', '<uuid-usuario>',
--                            'role', 'authenticated')::text, true);
--        SET LOCAL ROLE authenticated;
--        SELECT public.is_moderator(), public.is_banned(auth.uid());
--        -- Autorreporte: debe fallar (RLS/CHECK).
--        INSERT INTO public.reports
--          (reporter_id, target_type, target_id, target_user_id, reason)
--        VALUES (auth.uid(), 'user', auth.uid(), auth.uid(), 'spam');
--        -- Reporte válido y su duplicado abierto: el segundo debe
--        -- fallar por reports_open_unique_idx.
--        ROLLBACK;
--   5. Flujo completo con dos cuentas de prueba: reportar un post,
--      resolverlo como moderador (UPDATE de status/resolution),
--      ban_user(...) con fecha cercana, comprobar que el baneado no
--      puede publicar ni enviar DMs (42501) pero sí iniciar sesión y
--      leer, y unban_user(...) para restaurar. Revisar la fila en
--      moderation_actions tras cada acción.
-- ============================================================================
