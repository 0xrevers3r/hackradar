-- ============================================================================
-- HackRadar — migración 027: paquete crítico de seguridad
--
-- Aplicar DESPUÉS de 001–026, en el SQL Editor de Supabase, ANTES de
-- mergear la rama fix/seguridad-critica (el cliente nuevo lee la vista
-- profiles_public y la vista de participantes enmascarada; sin esta
-- migración esas consultas fallan). Idempotente de verdad: se puede
-- reejecutar entera sin 42710 y sin cambiar el resultado (DROP POLICY
-- IF EXISTS antes de CADA CREATE POLICY, ADD COLUMN IF NOT EXISTS,
-- CREATE OR REPLACE FUNCTION/VIEW, DROP TRIGGER IF EXISTS previo).
-- No borra ni reescribe filas existentes.
--
-- Qué cierra (informe 2026-12-29, paquete crítico):
--   A1  Auto-desbaneo: ya no se puede borrar la fila propia de
--       profiles para recrearla sin baneo. El borrado de cuenta va
--       por la ruta API con service_role (en producción está
--       configurada); sin service_role, profiles queda marcado como
--       pendiente en la respuesta de esa ruta, no se finge borrado.
--   A4  profiles deja de ser legible entero por anónimos: la tabla
--       solo la lee el dueño o el equipo con el panel desbloqueado.
--       El resto lee la vista profiles_public (columnas seguras;
--       un perfil 'private' solo expone identidad básica y
--       is_suspended, sin motivo ni fechas de baneo, sin rol, plan,
--       vencimiento, referral ni XP internos).
--   A5  DM rechazado: el remitente no puede seguir insertando, no
--       puede ver que fue rechazado (la vista de participantes
--       enmascara 'declined' ajeno como 'pending'), create_dm ya no
--       reabre rechazadas (cooldown de 30 días y solo si ahora sí
--       sigue al remitente), read_at exige ambos aceptados, y hay
--       bloqueo real (user_blocks) aplicado en create_dm y al
--       insertar mensajes.
--   A2  aal2 en servidor: si la cuenta staff tiene un factor TOTP
--       verificado, panel_unlocked() exige aal='aal2' en el JWT.
--       Sin factor verificado no se bloquea a nadie de golpe (la
--       clave de 15 dígitos sigue siendo el factor); en cuanto se
--       enrola TOTP, el servidor lo exige sin bypass de UI.
--   A3  Desbloqueo de panel atado a la sesión (session_id del JWT)
--       con tope absoluto de 4 horas desde que se desbloqueó;
--       touch solo renueva dentro de ese tope. Los desbloqueos
--       anteriores a esta migración quedan invalidados (sin sesión
--       registrada): hay que escribir la clave una vez más.
--   N-1 is_admin() ya no salta nada: exige rol admin, no estar
--       baneado y panel desbloqueado (sesión + aal2 si hay TOTP).
--       Todas las políticas que lo usan (payment_events con el raw
--       de Mercado Pago, company_requests, applications, audit_log,
--       guías/training, etc.) quedan detrás de la clave del panel.
--   A6  Storage: se quita el SELECT público que permitía enumerar
--       los buckets. Las URLs públicas de contenido publicado
--       siguen sirviendo (bucket público), pero ya no se puede
--       listar. Cada quien lista/borra lo suyo; el equipo con el
--       panel desbloqueado puede borrar objetos ajenos (moderación).
--   A7  Storage: un baneado no puede subir ni sobrescribir, y hay
--       cuota por usuario (300 archivos / 150 MB entre los 5
--       buckets) aplicada por trigger al insertar objetos.
--
-- Pendiente documentado (no cabe en esta migración): limpieza
-- programada de objetos caducados (fotos de historias de más de
-- 24 h y huérfanos viejos). El cliente ya borra el objeto al
-- borrar/moderar/reemplazar contenido; lo caducado sin borrar
-- necesita un job con service_role.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Panel: sesión, tope absoluto y aal2 en servidor (A2 + A3)
-- ----------------------------------------------------------------------------

ALTER TABLE public.panel_keys
  ADD COLUMN IF NOT EXISTS unlock_session_id UUID;
ALTER TABLE public.panel_keys
  ADD COLUMN IF NOT EXISTS unlock_started_at TIMESTAMPTZ;

-- session_id del JWT actual (NULL si no viene o no es un UUID).
CREATE OR REPLACE FUNCTION public.panel_session_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN (auth.jwt() ->> 'session_id')
         ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    THEN (auth.jwt() ->> 'session_id')::uuid
  END;
$$;
REVOKE ALL ON FUNCTION public.panel_session_id() FROM PUBLIC;

-- ¿El nivel de aseguramiento alcanza? Solo se exige aal2 cuando la
-- cuenta tiene un factor TOTP verificado; sin factor no se bloquea
-- a nadie (la clave del panel sigue mandando).
CREATE OR REPLACE FUNCTION public.panel_aal_ok()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (
    NOT EXISTS (
      SELECT 1 FROM auth.mfa_factors
      WHERE user_id = auth.uid() AND status = 'verified'
    )
    OR COALESCE(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
  );
$$;
REVOKE ALL ON FUNCTION public.panel_aal_ok() FROM PUBLIC;

-- Desbloqueo vigente: staff no baneado + aal2 si hay TOTP + esta
-- sesión fue la que desbloqueó + dentro del tope absoluto de 4 h.
-- Todas las RPC y políticas que ya usaban panel_unlocked() heredan
-- estas guardas sin tocarlas una por una.
CREATE OR REPLACE FUNCTION public.panel_unlocked()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_panel_staff(auth.uid())
     AND public.panel_aal_ok()
     AND EXISTS (
       SELECT 1 FROM public.panel_keys
       WHERE user_id = auth.uid()
         AND unlocked_until > now()
         AND (locked_until IS NULL OR locked_until <= now())
         AND unlock_session_id IS NOT NULL
         AND unlock_session_id = public.panel_session_id()
         AND unlock_started_at IS NOT NULL
         AND unlock_started_at > now() - interval '4 hours'
     );
$$;
REVOKE ALL ON FUNCTION public.panel_unlocked() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.panel_unlocked() TO authenticated;

-- Crear/cambiar la clave: con TOTP verificado exige aal2 (una sesión
-- robada en aal1 ya no puede fijar ni sustituir la clave). El
-- desbloqueo queda atado a esta sesión con su hora de inicio.
CREATE OR REPLACE FUNCTION public.set_panel_key(p_key text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_salt  text;
  v_until timestamptz := now() + interval '30 minutes';
BEGIN
  IF NOT public.is_panel_staff(v_actor) THEN
    RAISE EXCEPTION 'permiso denegado: se requiere rol moderador o admin'
      USING ERRCODE = '42501';
  END IF;
  IF NOT public.panel_aal_ok() THEN
    RAISE EXCEPTION 'verificación en dos pasos requerida: entra con tu código TOTP antes de crear o cambiar la clave del panel'
      USING ERRCODE = '42501';
  END IF;
  IF p_key IS NULL OR p_key !~ '^[0-9]{15}$' THEN
    RAISE EXCEPTION 'la clave del panel debe tener exactamente 15 dígitos'
      USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.panel_keys WHERE user_id = v_actor)
     AND NOT public.panel_unlocked() THEN
    RAISE EXCEPTION 'panel bloqueado: desbloquea el panel con tu clave actual antes de cambiarla'
      USING ERRCODE = '42501';
  END IF;

  v_salt := encode(sha256(convert_to(
    gen_random_uuid()::text || ':' || gen_random_uuid()::text, 'UTF8')),
    'hex');

  INSERT INTO public.panel_keys
    (user_id, key_hash, key_salt, failed_attempts, locked_until,
     unlocked_until, last_unlocked_at, unlock_session_id,
     unlock_started_at)
  VALUES
    (v_actor, public.panel_key_hash(p_key, v_salt), v_salt, 0, NULL,
     v_until, now(), public.panel_session_id(), now())
  ON CONFLICT (user_id) DO UPDATE
    SET key_hash = EXCLUDED.key_hash,
        key_salt = EXCLUDED.key_salt,
        failed_attempts = 0,
        locked_until = NULL,
        unlocked_until = EXCLUDED.unlocked_until,
        last_unlocked_at = now(),
        unlock_session_id = EXCLUDED.unlock_session_id,
        unlock_started_at = now();

  RETURN jsonb_build_object('ok', true, 'unlocked_until', v_until);
END;
$$;
REVOKE ALL ON FUNCTION public.set_panel_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_panel_key(text) TO authenticated;

-- Verificar la clave: mismo cuerpo de 021 más la guarda aal2 y el
-- registro de sesión/inicio del desbloqueo.
CREATE OR REPLACE FUNCTION public.verify_panel_key(p_key text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor    uuid := auth.uid();
  v_row      public.panel_keys%ROWTYPE;
  v_attempts integer;
  v_until    timestamptz;
BEGIN
  IF NOT public.is_panel_staff(v_actor) THEN
    RAISE EXCEPTION 'permiso denegado: se requiere rol moderador o admin'
      USING ERRCODE = '42501';
  END IF;
  IF NOT public.panel_aal_ok() THEN
    RETURN jsonb_build_object('ok', false, 'has_key', true,
      'error', 'Verificación en dos pasos requerida: entra con tu código TOTP antes de desbloquear el panel.',
      'attempts_left', 5, 'locked_until', NULL, 'unlocked_until', NULL);
  END IF;

  SELECT * INTO v_row FROM public.panel_keys
  WHERE user_id = v_actor FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'has_key', false,
      'error', 'Aún no tienes clave del panel: créala para entrar.',
      'attempts_left', 5, 'locked_until', NULL, 'unlocked_until', NULL);
  END IF;

  IF v_row.locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'has_key', true,
      'error', 'Demasiados intentos fallidos: el panel está bloqueado temporalmente.',
      'attempts_left', 0, 'locked_until', v_row.locked_until,
      'unlocked_until', NULL);
  END IF;

  IF v_row.failed_attempts >= 5 THEN
    UPDATE public.panel_keys
       SET failed_attempts = 0, locked_until = NULL
     WHERE user_id = v_actor;
    v_row.failed_attempts := 0;
    v_row.locked_until := NULL;
  END IF;

  IF p_key IS NOT NULL AND p_key ~ '^[0-9]{15}$'
     AND public.panel_key_hash(p_key, v_row.key_salt) = v_row.key_hash THEN
    v_until := now() + interval '30 minutes';
    UPDATE public.panel_keys
       SET failed_attempts = 0, locked_until = NULL,
           unlocked_until = v_until, last_unlocked_at = now(),
           unlock_session_id = public.panel_session_id(),
           unlock_started_at = now()
     WHERE user_id = v_actor;
    RETURN jsonb_build_object('ok', true, 'has_key', true, 'error', NULL,
      'attempts_left', 5, 'locked_until', NULL,
      'unlocked_until', v_until);
  END IF;

  UPDATE public.panel_keys
     SET failed_attempts = failed_attempts + 1,
         unlocked_until = NULL,
         unlock_session_id = NULL,
         unlock_started_at = NULL,
         locked_until = CASE WHEN failed_attempts + 1 >= 5
                             THEN now() + interval '15 minutes' END
   WHERE user_id = v_actor
   RETURNING failed_attempts, locked_until INTO v_attempts, v_until;

  RETURN jsonb_build_object('ok', false, 'has_key', true,
    'error', CASE WHEN v_attempts >= 5
                  THEN 'Clave incorrecta. El panel se bloqueó 15 minutos tras 5 intentos fallidos.'
                  ELSE format('Clave incorrecta. Te quedan %s intentos.',
                              5 - v_attempts)
             END,
    'attempts_left', GREATEST(0, 5 - v_attempts),
    'locked_until', v_until, 'unlocked_until', NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.verify_panel_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_panel_key(text) TO authenticated;

-- Bloquear al instante: también olvida sesión e inicio.
CREATE OR REPLACE FUNCTION public.lock_panel()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_panel_staff(auth.uid()) THEN
    RAISE EXCEPTION 'permiso denegado: se requiere rol moderador o admin'
      USING ERRCODE = '42501';
  END IF;
  UPDATE public.panel_keys
     SET unlocked_until = NULL,
         unlock_session_id = NULL,
         unlock_started_at = NULL
   WHERE user_id = auth.uid();
  RETURN jsonb_build_object('ok', true, 'unlocked_until', NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.lock_panel() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_panel() TO authenticated;

-- Renovar por actividad, sin pasar nunca del tope absoluto de 4 h
-- desde que se desbloqueó con la clave.
CREATE OR REPLACE FUNCTION public.touch_panel_unlock()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_until timestamptz;
BEGIN
  IF NOT public.panel_unlocked() THEN
    RETURN jsonb_build_object('ok', false, 'unlocked_until', NULL);
  END IF;
  UPDATE public.panel_keys
     SET unlocked_until = LEAST(
           now() + interval '30 minutes',
           unlock_started_at + interval '4 hours')
   WHERE user_id = auth.uid()
   RETURNING unlocked_until INTO v_until;
  RETURN jsonb_build_object('ok', true, 'unlocked_until', v_until);
END;
$$;
REVOKE ALL ON FUNCTION public.touch_panel_unlock() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.touch_panel_unlock() TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. is_admin() deja de saltarse el panel (N-1)
--    Antes solo miraba role='admin': una sesión admin robada en aal1,
--    sin clave de panel y aunque estuviera baneada, leía/escribía por
--    PostgREST todo lo que usa is_admin() (payment_events con el raw
--    de Mercado Pago, company_requests, applications, audit_log,
--    guías, training_lessons...). Ahora exige además no estar
--    baneado y panel desbloqueado (sesión + aal2 si hay TOTP).
--    service_role no pasa por RLS y no se ve afectado.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = auth.uid() AND role = 'admin'
         AND (banned_until IS NULL OR banned_until <= now())
     )
     AND public.panel_unlocked();
$$;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. profiles: sin auto-desbaneo y sin lectura anónima total (A1 + A4)
-- ----------------------------------------------------------------------------

-- A1: nadie borra su fila de profiles por API. Sin fila que borrar
-- no hay recreación sin baneo. El borrado de cuenta real va por la
-- ruta API con service_role (o queda pendiente honesto sin ella).
DROP POLICY IF EXISTS profiles_delete_own ON public.profiles;
REVOKE DELETE ON public.profiles FROM PUBLIC, anon, authenticated;

-- A4: la tabla completa solo la lee el dueño o el equipo con el
-- panel desbloqueado (moderación). El resto usa profiles_public.
DROP POLICY IF EXISTS profiles_select_public ON public.profiles;
DROP POLICY IF EXISTS profiles_select_own_or_panel ON public.profiles;
CREATE POLICY profiles_select_own_or_panel ON public.profiles
  FOR SELECT TO authenticated USING (
    id = auth.uid() OR public.panel_unlocked()
  );
REVOKE SELECT ON public.profiles FROM PUBLIC, anon;
GRANT SELECT ON public.profiles TO authenticated;

-- Vista pública: columnas seguras. Un perfil 'private' ajeno solo
-- expone identidad básica (id, handle, nombre, avatar, visibilidad,
-- tipo de cuenta, fecha y si está suspendido); el resto va NULL.
-- Nunca salen rol, plan, vencimiento, referral, XP/puntos/racha,
-- ni motivo/fechas de baneo. La vista corre como su dueño (sin
-- security_invoker) para poder leer profiles pese a la política de
-- arriba; el filtro de privacidad va en la propia vista.
CREATE OR REPLACE VIEW public.profiles_public AS
SELECT
  p.id,
  p.handle,
  p.display_name,
  CASE WHEN p.visibility = 'private' AND p.id IS DISTINCT FROM auth.uid()
       THEN '' ELSE p.bio END AS bio,
  p.avatar_color,
  p.avatar_url,
  CASE WHEN p.visibility = 'private' AND p.id IS DISTINCT FROM auth.uid()
       THEN '' ELSE p.headline END AS headline,
  CASE WHEN p.visibility = 'private' AND p.id IS DISTINCT FROM auth.uid()
       THEN '' ELSE p.city END AS city,
  CASE WHEN p.visibility = 'private' AND p.id IS DISTINCT FROM auth.uid()
       THEN '' ELSE p.school END AS school,
  CASE WHEN p.visibility = 'private' AND p.id IS DISTINCT FROM auth.uid()
       THEN '' ELSE p.team END AS team,
  CASE WHEN p.visibility = 'private' AND p.id IS DISTINCT FROM auth.uid()
       THEN '[]'::jsonb ELSE p.skills END AS skills,
  CASE WHEN p.visibility = 'private' AND p.id IS DISTINCT FROM auth.uid()
       THEN '' ELSE p.availability END AS availability,
  CASE WHEN p.visibility = 'private' AND p.id IS DISTINCT FROM auth.uid()
       THEN '' ELSE p.availability_message END AS availability_message,
  CASE WHEN p.visibility = 'private' AND p.id IS DISTINCT FROM auth.uid()
       THEN '' ELSE p.status END AS status,
  p.cover_color,
  CASE WHEN p.visibility = 'private' AND p.id IS DISTINCT FROM auth.uid()
       THEN NULL ELSE p.banner_url END AS banner_url,
  p.banner_color,
  p.account_type,
  p.visibility,
  CASE WHEN p.visibility = 'private' AND p.id IS DISTINCT FROM auth.uid()
       THEN NULL ELSE p.founder_rank END AS founder_rank,
  p.created_at,
  (p.banned_until IS NOT NULL AND p.banned_until > now())
    AS is_suspended
FROM public.profiles p;

REVOKE ALL ON public.profiles_public FROM PUBLIC;
GRANT SELECT ON public.profiles_public TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. DM: rechazo que bloquea de verdad + bloqueo real (A5)
-- ----------------------------------------------------------------------------

-- Bloqueos entre usuarios. Cada quien ve/crea/borra solo los suyos;
-- nadie puede saber por API si otra cuenta lo bloqueó (las
-- comprobaciones van en funciones SECURITY DEFINER).
CREATE TABLE IF NOT EXISTS public.user_blocks (
  blocker_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  blocked_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_blocks FROM PUBLIC, anon;
GRANT SELECT, INSERT, DELETE ON public.user_blocks TO authenticated;

DROP POLICY IF EXISTS user_blocks_select_own ON public.user_blocks;
CREATE POLICY user_blocks_select_own ON public.user_blocks
  FOR SELECT TO authenticated USING (blocker_id = auth.uid());
DROP POLICY IF EXISTS user_blocks_insert_own ON public.user_blocks;
CREATE POLICY user_blocks_insert_own ON public.user_blocks
  FOR INSERT TO authenticated
  WITH CHECK (
    blocker_id = auth.uid()
    AND NOT public.is_banned(auth.uid())
  );
DROP POLICY IF EXISTS user_blocks_delete_own ON public.user_blocks;
CREATE POLICY user_blocks_delete_own ON public.user_blocks
  FOR DELETE TO authenticated USING (blocker_id = auth.uid());

-- ¿Hay bloqueo en cualquier dirección entre yo y la otra cuenta?
CREATE OR REPLACE FUNCTION public.dm_blocked(p_other_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_blocks
    WHERE (blocker_id = auth.uid() AND blocked_id = p_other_id)
       OR (blocker_id = p_other_id AND blocked_id = auth.uid())
  );
$$;
REVOKE ALL ON FUNCTION public.dm_blocked(uuid) FROM PUBLIC;

-- ¿Puedo escribir en esta conversación? Soy participante, mi estado
-- no es 'declined', el del otro tampoco, y no hay bloqueo entre
-- ambos. Quien está 'pending' sí puede escribir (responder acepta,
-- trigger de 017); tras un rechazo nadie puede seguir insertando.
CREATE OR REPLACE FUNCTION public.can_write_dm(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conversation_participants me
    JOIN public.conversation_participants other
      ON other.conversation_id = me.conversation_id
     AND other.user_id <> me.user_id
    WHERE me.conversation_id = p_conversation_id
      AND me.user_id = auth.uid()
      AND me.state <> 'declined'
      AND other.state <> 'declined'
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE (b.blocker_id = me.user_id
               AND b.blocked_id = other.user_id)
           OR (b.blocker_id = other.user_id
               AND b.blocked_id = me.user_id)
      )
  );
$$;
REVOKE ALL ON FUNCTION public.can_write_dm(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_write_dm(uuid) TO authenticated;

-- ¿Ambos aceptaron? Solo entonces se puede marcar read_at.
CREATE OR REPLACE FUNCTION public.dm_both_accepted(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conversation_participants me
    JOIN public.conversation_participants other
      ON other.conversation_id = me.conversation_id
     AND other.user_id <> me.user_id
    WHERE me.conversation_id = p_conversation_id
      AND me.user_id = auth.uid()
      AND me.state = 'accepted'
      AND other.state = 'accepted'
  );
$$;
REVOKE ALL ON FUNCTION public.dm_both_accepted(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.dm_both_accepted(uuid) TO authenticated;

DROP POLICY IF EXISTS messages_insert_participant ON public.messages;
CREATE POLICY messages_insert_participant ON public.messages
  FOR INSERT TO authenticated WITH CHECK (
    sender_id = auth.uid()
    AND public.can_write_dm(conversation_id)
  );

DROP POLICY IF EXISTS messages_update_participant ON public.messages;
CREATE POLICY messages_update_participant ON public.messages
  FOR UPDATE TO authenticated
  USING (
    sender_id <> auth.uid()
    AND public.dm_both_accepted(conversation_id)
  )
  WITH CHECK (
    sender_id <> auth.uid()
    AND public.dm_both_accepted(conversation_id)
  );

-- Participantes: cada quien solo ve su propia fila en la tabla. El
-- estado del otro se lee por la vista enmascarada de abajo, donde
-- un 'declined' ajeno se ve como 'pending' (rechazar no avisa).
DROP POLICY IF EXISTS conversation_participants_select_participant
  ON public.conversation_participants;
DROP POLICY IF EXISTS conversation_participants_select_own
  ON public.conversation_participants;
CREATE POLICY conversation_participants_select_own
  ON public.conversation_participants
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- Vista de participantes para la bandeja: mis filas tal cual y las
-- del otro con el estado enmascarado. last_read_at/responded_at del
-- otro solo se exponen si ambos aceptaron.
CREATE OR REPLACE VIEW public.conversation_participants_view AS
SELECT
  cp.id,
  cp.conversation_id,
  cp.user_id,
  CASE
    WHEN cp.user_id = auth.uid() THEN cp.state
    WHEN cp.state = 'declined' THEN 'pending'
    ELSE cp.state
  END AS state,
  CASE
    WHEN cp.user_id = auth.uid() THEN cp.responded_at
    WHEN cp.state = 'accepted' AND EXISTS (
      SELECT 1 FROM public.conversation_participants me
      WHERE me.conversation_id = cp.conversation_id
        AND me.user_id = auth.uid()
        AND me.state = 'accepted'
    ) THEN cp.responded_at
  END AS responded_at,
  CASE
    WHEN cp.user_id = auth.uid() THEN cp.last_read_at
    WHEN cp.state = 'accepted' AND EXISTS (
      SELECT 1 FROM public.conversation_participants me
      WHERE me.conversation_id = cp.conversation_id
        AND me.user_id = auth.uid()
        AND me.state = 'accepted'
    ) THEN cp.last_read_at
  END AS last_read_at
FROM public.conversation_participants cp
WHERE public.is_conversation_member(cp.conversation_id);

REVOKE ALL ON public.conversation_participants_view FROM PUBLIC, anon;
GRANT SELECT ON public.conversation_participants_view TO authenticated;

-- create_dm: sin reabrir rechazadas a la ligera y con bloqueo real.
-- Cambios frente a 017:
--   * Si hay bloqueo en cualquier dirección, error genérico.
--   * Una solicitud rechazada solo se reabre si pasaron 30 días
--     desde el rechazo Y la otra cuenta ahora sí sigue al
--     remitente; si no, la conversación se devuelve tal cual
--     (sigue rechazada en servidor y enmascarada en la vista).
--   * other_state devuelto va enmascarado: 'declined' se devuelve
--     como 'pending', indistinguible de una solicitud sin responder.
CREATE OR REPLACE FUNCTION public.create_dm(p_other_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_me uuid := auth.uid();
  v_conv uuid;
  v_my_state text;
  v_other_state text;
  v_other_responded_at timestamptz;
  v_other_follows_me boolean;
  v_created boolean := false;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'permiso denegado: no autenticado'
      USING ERRCODE = '42501';
  END IF;
  IF p_other_id IS NULL OR p_other_id = v_me THEN
    RAISE EXCEPTION 'no puedes escribirte a ti mismo'
      USING ERRCODE = '22023';
  END IF;
  IF public.is_banned(v_me) THEN
    RAISE EXCEPTION 'cuenta suspendida: no puedes crear conversaciones'
      USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_other_id) THEN
    RAISE EXCEPTION 'la cuenta no existe' USING ERRCODE = 'P0002';
  END IF;
  IF public.dm_blocked(p_other_id) THEN
    RAISE EXCEPTION 'no puedes escribir a esta cuenta'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext(least(v_me::text, p_other_id::text)
             || ':' || greatest(v_me::text, p_other_id::text))
  );

  SELECT EXISTS (
    SELECT 1 FROM public.follows
    WHERE follower_id = p_other_id AND following_id = v_me
  ) INTO v_other_follows_me;

  SELECT cp.conversation_id INTO v_conv
  FROM public.conversation_participants cp
  WHERE cp.user_id = v_me
    AND EXISTS (
      SELECT 1 FROM public.conversation_participants cp2
      WHERE cp2.conversation_id = cp.conversation_id
        AND cp2.user_id = p_other_id
    )
    AND (SELECT count(*) FROM public.conversation_participants cp3
         WHERE cp3.conversation_id = cp.conversation_id) = 2
  ORDER BY cp.conversation_id
  LIMIT 1;

  PERFORM set_config('hackradar.dm_internal', 'on', true);

  IF v_conv IS NULL THEN
    INSERT INTO public.conversations (created_by) VALUES (v_me)
    RETURNING id INTO v_conv;
    v_my_state := 'accepted';
    v_other_state := CASE WHEN v_other_follows_me
                          THEN 'accepted' ELSE 'pending' END;
    INSERT INTO public.conversation_participants
      (conversation_id, user_id, state)
    VALUES (v_conv, v_me, v_my_state),
           (v_conv, p_other_id, v_other_state);
    v_created := true;
  ELSE
    SELECT state INTO v_my_state FROM public.conversation_participants
    WHERE conversation_id = v_conv AND user_id = v_me;
    SELECT state, responded_at
      INTO v_other_state, v_other_responded_at
    FROM public.conversation_participants
    WHERE conversation_id = v_conv AND user_id = p_other_id;

    -- Yo había rechazado y ahora busco a la persona: acepto.
    IF v_my_state = 'declined' THEN
      v_my_state := 'accepted';
      UPDATE public.conversation_participants
      SET state = 'accepted', responded_at = now()
      WHERE conversation_id = v_conv AND user_id = v_me;
    END IF;
    -- Rechazada: solo reabre tras 30 días y si ahora me sigue.
    IF v_other_state = 'declined'
       AND v_other_follows_me
       AND COALESCE(v_other_responded_at, now() - interval '31 days')
           < now() - interval '30 days' THEN
      v_other_state := 'accepted';
      UPDATE public.conversation_participants
      SET state = 'accepted', responded_at = now()
      WHERE conversation_id = v_conv AND user_id = p_other_id;
    ELSIF v_other_state = 'pending' AND v_other_follows_me THEN
      v_other_state := 'accepted';
      UPDATE public.conversation_participants
      SET state = 'accepted', responded_at = now()
      WHERE conversation_id = v_conv AND user_id = p_other_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'conversation_id', v_conv,
    'my_state', v_my_state,
    -- Enmascarado: rechazado se ve como solicitud sin responder.
    'other_state', CASE WHEN v_other_state = 'declined'
                        THEN 'pending' ELSE v_other_state END,
    'created', v_created
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_dm(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_dm(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Storage: sin enumeración, con baneo y cuota (A6 + A7)
-- ----------------------------------------------------------------------------

-- Cuota por usuario entre los 5 buckets públicos: 300 archivos y
-- 150 MB. El trigger corre antes de insertar el objeto; las subidas
-- con service_role (auth.uid() NULL) no se limitan aquí.
CREATE OR REPLACE FUNCTION public.storage_quota_guard()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_files bigint;
  v_bytes bigint;
  v_new_bytes bigint;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.bucket_id NOT IN
       ('avatars', 'post-images', 'reel-videos', 'reel-posters',
        'banners') THEN
    RETURN NEW;
  END IF;
  IF public.is_banned(v_uid) THEN
    RAISE EXCEPTION 'cuenta suspendida: no puedes subir archivos'
      USING ERRCODE = '42501';
  END IF;
  SELECT count(*),
         COALESCE(sum((metadata ->> 'size')::bigint), 0)
    INTO v_files, v_bytes
  FROM storage.objects
  WHERE bucket_id IN
          ('avatars', 'post-images', 'reel-videos', 'reel-posters',
           'banners')
    AND (storage.foldername(name))[1] = v_uid::text;
  v_new_bytes := COALESCE((NEW.metadata ->> 'size')::bigint, 0);
  IF v_files >= 300 OR v_bytes + v_new_bytes > 150 * 1024 * 1024 THEN
    RAISE EXCEPTION 'cuota de almacenamiento alcanzada: borra contenido viejo antes de subir más'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.storage_quota_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS storage_quota_guard ON storage.objects;
CREATE TRIGGER storage_quota_guard
  BEFORE INSERT ON storage.objects
  FOR EACH ROW EXECUTE FUNCTION public.storage_quota_guard();

-- Políticas por bucket: fuera el SELECT público enumerable. La URL
-- pública de un objeto conocido sigue sirviendo (bucket público);
-- listar exige sesión y solo se lista lo propio. Subir/sobrescribir
-- exige no estar baneado. Borrar: lo propio, o el equipo con el
-- panel desbloqueado (moderación de contenido ajeno).
DO $$
DECLARE
  b text;
BEGIN
  FOREACH b IN ARRAY ARRAY['avatars', 'post-images', 'reel-videos',
                           'reel-posters', 'banners'] LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON storage.objects',
      b || '_select_public');
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON storage.objects',
      b || '_select_own');
    EXECUTE format(
      'CREATE POLICY %I ON storage.objects FOR SELECT TO authenticated '
      || 'USING (bucket_id = %L '
      || 'AND (storage.foldername(name))[1] = auth.uid()::text)',
      b || '_select_own', b);

    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON storage.objects',
      b || '_insert_own');
    EXECUTE format(
      'CREATE POLICY %I ON storage.objects FOR INSERT TO authenticated '
      || 'WITH CHECK (bucket_id = %L '
      || 'AND (storage.foldername(name))[1] = auth.uid()::text '
      || 'AND NOT public.is_banned(auth.uid()))',
      b || '_insert_own', b);

    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON storage.objects',
      b || '_update_own');
    EXECUTE format(
      'CREATE POLICY %I ON storage.objects FOR UPDATE TO authenticated '
      || 'USING (bucket_id = %L '
      || 'AND (storage.foldername(name))[1] = auth.uid()::text '
      || 'AND NOT public.is_banned(auth.uid())) '
      || 'WITH CHECK (bucket_id = %L '
      || 'AND (storage.foldername(name))[1] = auth.uid()::text '
      || 'AND NOT public.is_banned(auth.uid()))',
      b || '_update_own', b, b);

    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON storage.objects',
      b || '_delete_own');
    EXECUTE format(
      'CREATE POLICY %I ON storage.objects FOR DELETE TO authenticated '
      || 'USING (bucket_id = %L AND ('
      || '(storage.foldername(name))[1] = auth.uid()::text '
      || 'OR public.panel_unlocked()))',
      b || '_delete_own', b);
  END LOOP;
END $$;

-- ============================================================================
-- Fin de 027_seguridad_critica.sql
--
-- Verificación (después de aplicar, con cuentas de prueba):
--   1. Reejecutar este archivo entero: sin errores ni cambios.
--   2. Sin sesión: GET /rest/v1/profiles -> 401/403 o vacío;
--      GET /rest/v1/profiles_public -> solo columnas seguras y los
--      perfiles privados sin bio/ciudad/etc.
--   3. Baneado: DELETE /rest/v1/profiles?id=eq.<yo> -> denegado.
--   4. Panel: desbloquear en un navegador no desbloquea otro token;
--      con TOTP verificado y sesión aal1, ban_user -> 42501.
--   5. DM: B rechaza; A ya no puede insertar mensajes ni ver
--      'declined' (ve 'pending'); create_dm no reabre.
--   6. Storage: list() anónimo de cada bucket -> vacío/denegado;
--      la URL pública de un post publicado sigue cargando; un
--      baneado no puede subir.
-- ============================================================================
