-- ============================================================================
-- HackRadar — migración 021: clave única de 15 dígitos para entrar al
-- panel de moderación/admin (/moderacion)
--
-- Aplicar DESPUÉS de 001–020, en el SQL Editor de Supabase. Solo esta
-- migración. Petición de Alejandro (2026-12-11): al ingresar al panel
-- de moderación/admin, exigir una clave única de 15 dígitos por
-- seguridad (prefirió dígitos sobre escanear un QR de Google Auth; el
-- TOTP/aal2 que ya existe en Ajustes se queda y el panel sigue
-- exigiéndolo si está enrolado: esta clave se suma, no lo sustituye).
--
-- Modelo:
--   * Cada moderador/admin tiene SU clave de 15 dígitos, no compartida
--     (`panel_keys`, una fila por cuenta). La primera vez que entra al
--     panel la crea escribiéndola dos veces; después cada entrada la
--     pide. Cambiarla exige desbloqueo vigente.
--   * Tabla privada: RLS activado, sin políticas y sin concesiones al
--     cliente. Todo pasa por funciones SECURITY DEFINER; la clave, su
--     hash y su sal nunca se devuelven al cliente.
--   * Hash: SHA-256 iterado (60 000 rondas) con sal aleatoria por
--     cuenta. No se usa bcrypt de pgcrypto porque en Supabase la
--     extensión vive en el esquema `extensions` y `crypt()` no
--     resuelve con `search_path = public` (el que usan todas las
--     funciones de 015/016/019); `sha256()` es función integrada de
--     PostgreSQL y sí resuelve. La clave nunca se guarda en claro.
--   * Desbloqueo de 30 minutos de inactividad: verificar la clave (o
--     crearla) desbloquea 30 min; la actividad en el panel lo renueva
--     con `touch_panel_unlock()`; sin actividad caduca solo y hay que
--     escribir la clave de nuevo. `lock_panel()` bloquea al instante
--     (botón «Bloquear panel»).
--   * Intentos: tras 5 fallos seguidos, bloqueo temporal de 15
--     minutos en el servidor (no solo en la UI). Verificar devuelve
--     JSON en vez de lanzar, porque una excepción revertiría el
--     incremento de intentos.
--   * Aplicación real, no solo puerta de interfaz: las acciones
--     sensibles comprueban desbloqueo vigente en el servidor y fallan
--     con «panel bloqueado» si no lo hay: `ban_user`, `unban_user`,
--     `warn_user`, `set_user_role` (015/016) y crear/revocar
--     invitación y dar/quitar el poder de nombrar admins (019).
--     Aceptar/rechazar una invitación NO se bloquea: el invitado aún
--     no es equipo y no tiene clave. Por RLS, sin desbloqueo tampoco
--     se puede leer la cola de reportes ni el historial como
--     moderador, actualizar reportes, insertar registros directos de
--     moderación ni borrar contenido ajeno como moderador.
--     Consecuencia intencional: aplicado esto, un miembro del equipo
--     sin clave creada no puede sancionar hasta crearla y desbloquear.
--   * Reset: solo el administrador 1 o quien tenga el poder de nombrar
--     administradores (019), con su propio panel desbloqueado. Borra
--     la clave/desbloqueo/fallos del miembro para que cree una nueva
--     al entrar, y queda registrado en `moderation_actions` como
--     `clave_panel_reseteada`. Autorreset solo si quien lo pide tiene
--     ese poder (el administrador 1) y también queda registrado.
--
-- Recuperación del dueño si olvida su clave (SQL Editor, una sola vez;
-- borra su clave y al entrar al panel crea una nueva):
--     DELETE FROM public.panel_keys
--     WHERE user_id = (SELECT id FROM public.profiles
--                      WHERE handle = 'tu_handle');
--
-- Orden: aplicar 021 al final. Si alguna migración anterior (015,
-- 016 o 019) se reejecuta después, sus funciones/políticas pisan las
-- guardas de esta: hay que reejecutar 021 después para restaurarlas.
--
-- Idempotente de verdad: CREATE TABLE/INDEX IF NOT EXISTS, CREATE OR
-- REPLACE FUNCTION, DROP TRIGGER IF EXISTS antes de cada CREATE
-- TRIGGER, DROP POLICY IF EXISTS antes de CADA CREATE POLICY (también
-- los nombres recreados) y el CHECK de acciones se amplía con guarda.
-- Sin políticas auto-referenciadas: `panel_keys` no tiene políticas de
-- cliente y las comprobaciones van en funciones SECURITY DEFINER que
-- leen `panel_keys`/`profiles`, nunca la tabla de la política.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabla privada de claves y desbloqueos
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.panel_keys (
  user_id         UUID PRIMARY KEY
                    REFERENCES auth.users (id) ON DELETE CASCADE,
  key_hash        TEXT NOT NULL CHECK (char_length(key_hash) = 64),
  key_salt        TEXT NOT NULL CHECK (char_length(key_salt) = 64),
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until    TIMESTAMPTZ,
  unlocked_until  TIMESTAMPTZ,
  last_unlocked_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS panel_keys_updated_at ON public.panel_keys;
CREATE TRIGGER panel_keys_updated_at
  BEFORE UPDATE ON public.panel_keys
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Sin acceso directo de cliente: ni leer hashes ajenos ni el propio.
ALTER TABLE public.panel_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.panel_keys FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. moderation_actions: acción nueva `clave_panel_reseteada`
--    El CHECK vigente tras 019 se llama ..._v2; se sustituye una sola
--    vez por ..._v3 con guarda para reejecutar sin error. Si 019 no
--    estuviera aplicada, también cae el CHECK original de 015.
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  -- Los CHECK anteriores siempre caen (también si 019 se reejecutó
  -- después de 021 y volvió a crear el v2: reejecutar 021 lo limpia).
  ALTER TABLE public.moderation_actions
    DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
  ALTER TABLE public.moderation_actions
    DROP CONSTRAINT IF EXISTS moderation_actions_action_check_v2;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'moderation_actions_action_check_v3'
      AND conrelid = 'public.moderation_actions'::regclass
  ) THEN
    ALTER TABLE public.moderation_actions
      ADD CONSTRAINT moderation_actions_action_check_v3
      CHECK (action IN ('advertencia', 'suspension', 'baneo', 'desbaneo',
                        'contenido_borrado', 'reporte_descartado',
                        'rol_cambiado', 'invitacion_creada',
                        'invitacion_aceptada', 'invitacion_rechazada',
                        'invitacion_revocada', 'poder_admin_otorgado',
                        'poder_admin_retirado', 'clave_panel_reseteada'));
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Ayudantes internos (sin EXECUTE para el cliente)
-- ----------------------------------------------------------------------------

-- Hash de la clave con la sal de la cuenta: SHA-256 iterado.
CREATE OR REPLACE FUNCTION public.panel_key_hash(p_key text, p_salt text)
RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  v_h bytea;
  v_i integer;
BEGIN
  v_h := sha256(convert_to(p_salt || ':' || COALESCE(p_key, ''), 'UTF8'));
  FOR v_i IN 1..60000 LOOP
    v_h := sha256(v_h || convert_to(p_salt, 'UTF8'));
  END LOOP;
  RETURN encode(v_h, 'hex');
END;
$$;
REVOKE ALL ON FUNCTION public.panel_key_hash(text, text) FROM PUBLIC;

-- ¿La cuenta es equipo (moderador/admin) y no está baneada?
CREATE OR REPLACE FUNCTION public.is_panel_staff(p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_user_id
      AND role IN ('moderador', 'admin')
      AND (banned_until IS NULL OR banned_until <= now())
  );
$$;
REVOKE ALL ON FUNCTION public.is_panel_staff(uuid) FROM PUBLIC;

-- Guarda para las acciones sensibles: error claro si el panel de
-- quien llama no está desbloqueado.
CREATE OR REPLACE FUNCTION public.require_panel_unlocked()
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.panel_unlocked() THEN
    RAISE EXCEPTION 'panel bloqueado: escribe tu clave de 15 dígitos en /moderacion para desbloquear el panel antes de esta acción'
      USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.require_panel_unlocked() FROM PUBLIC;

-- ----------------------------------------------------------------------------
-- 4. Estado y desbloqueo (lo usa la UI y las políticas RLS)
-- ----------------------------------------------------------------------------

-- ¿Mi panel está desbloqueado ahora? Falso para quien no sea equipo,
-- no tenga clave, lo tenga caducado o esté en bloqueo por intentos.
CREATE OR REPLACE FUNCTION public.panel_unlocked()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_panel_staff(auth.uid()) AND EXISTS (
    SELECT 1 FROM public.panel_keys
    WHERE user_id = auth.uid()
      AND unlocked_until > now()
      AND (locked_until IS NULL OR locked_until <= now())
  );
$$;
REVOKE ALL ON FUNCTION public.panel_unlocked() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.panel_unlocked() TO authenticated;

CREATE OR REPLACE FUNCTION public.has_panel_key()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_panel_staff(auth.uid()) AND EXISTS (
    SELECT 1 FROM public.panel_keys WHERE user_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.has_panel_key() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_panel_key() TO authenticated;

-- Estado propio para la pantalla de clave (sin hash ni sal).
CREATE OR REPLACE FUNCTION public.panel_key_status()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_row public.panel_keys%ROWTYPE;
BEGIN
  IF NOT public.is_panel_staff(auth.uid()) THEN
    RAISE EXCEPTION 'permiso denegado: se requiere rol moderador o admin'
      USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_row FROM public.panel_keys WHERE user_id = auth.uid();
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'has_key', false, 'unlocked', false,
      'unlocked_until', NULL, 'locked_until', NULL, 'attempts_left', 5);
  END IF;
  RETURN jsonb_build_object(
    'has_key', true,
    'unlocked', public.panel_unlocked(),
    'unlocked_until', v_row.unlocked_until,
    'locked_until', CASE WHEN v_row.locked_until > now()
                         THEN v_row.locked_until END,
    'attempts_left', CASE
      WHEN v_row.locked_until > now() THEN 0
      WHEN v_row.failed_attempts >= 5 THEN 5
      ELSE 5 - v_row.failed_attempts END);
END;
$$;
REVOKE ALL ON FUNCTION public.panel_key_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.panel_key_status() TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Crear / cambiar la clave propia
--    Primera vez: la crea y deja el panel desbloqueado. Si ya existe,
--    cambiarla exige desbloqueo vigente (nadie con una sesión robada
--    puede sustituir la clave sin saber la actual... o sin haberla
--    desbloqueado hace menos de 30 minutos).
-- ----------------------------------------------------------------------------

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
     unlocked_until, last_unlocked_at)
  VALUES
    (v_actor, public.panel_key_hash(p_key, v_salt), v_salt, 0, NULL,
     v_until, now())
  ON CONFLICT (user_id) DO UPDATE
    SET key_hash = EXCLUDED.key_hash,
        key_salt = EXCLUDED.key_salt,
        failed_attempts = 0,
        locked_until = NULL,
        unlocked_until = EXCLUDED.unlocked_until,
        last_unlocked_at = now();

  RETURN jsonb_build_object('ok', true, 'unlocked_until', v_until);
END;
$$;
REVOKE ALL ON FUNCTION public.set_panel_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_panel_key(text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Verificar la clave: desbloquea 30 min o cuenta el fallo.
--    Devuelve JSON (no lanza por clave incorrecta) para que el
--    incremento de intentos no se revierta. 5 fallos = 15 min de
--    bloqueo; al vencer el bloqueo el contador vuelve a cero.
-- ----------------------------------------------------------------------------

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

  -- Bloqueo vencido: el contador de fallos vuelve a cero.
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
           unlocked_until = v_until, last_unlocked_at = now()
     WHERE user_id = v_actor;
    RETURN jsonb_build_object('ok', true, 'has_key', true, 'error', NULL,
      'attempts_left', 5, 'locked_until', NULL,
      'unlocked_until', v_until);
  END IF;

  UPDATE public.panel_keys
     SET failed_attempts = failed_attempts + 1,
         unlocked_until = NULL,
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

-- Bloquear al instante (botón «Bloquear panel»).
CREATE OR REPLACE FUNCTION public.lock_panel()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_panel_staff(auth.uid()) THEN
    RAISE EXCEPTION 'permiso denegado: se requiere rol moderador o admin'
      USING ERRCODE = '42501';
  END IF;
  UPDATE public.panel_keys SET unlocked_until = NULL
   WHERE user_id = auth.uid();
  RETURN jsonb_build_object('ok', true, 'unlocked_until', NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.lock_panel() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_panel() TO authenticated;

-- Renovar el desbloqueo por actividad: solo si sigue vigente (una
-- pestaña abierta sin actividad no lo mantiene vivo).
CREATE OR REPLACE FUNCTION public.touch_panel_unlock()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_until timestamptz;
BEGIN
  IF NOT public.panel_unlocked() THEN
    RETURN jsonb_build_object('ok', false, 'unlocked_until', NULL);
  END IF;
  v_until := now() + interval '30 minutes';
  UPDATE public.panel_keys SET unlocked_until = v_until
   WHERE user_id = auth.uid();
  RETURN jsonb_build_object('ok', true, 'unlocked_until', v_until);
END;
$$;
REVOKE ALL ON FUNCTION public.touch_panel_unlock() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.touch_panel_unlock() TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Reset de la clave de un miembro: solo administrador 1 o quien
--    tenga el poder de nombrar administradores (019), con su panel
--    desbloqueado. Queda registrado en moderation_actions.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reset_panel_key(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_handle text;
BEGIN
  IF NOT public.has_admin_appointment_power(v_actor) THEN
    RAISE EXCEPTION 'permiso denegado: solo el administrador 1 o quien tenga el poder de nombrar administradores puede restablecer claves del panel'
      USING ERRCODE = '42501';
  END IF;
  PERFORM public.require_panel_unlocked();
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'cuenta objetivo no indicada' USING ERRCODE = '22023';
  END IF;
  SELECT handle INTO v_handle FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cuenta objetivo no encontrada' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.panel_keys WHERE user_id = p_user_id;

  INSERT INTO public.moderation_actions
    (actor_id, target_user_id, action, reason, until, report_id)
  VALUES
    (v_actor, p_user_id, 'clave_panel_reseteada',
     format('restableció la clave del panel de @%s: creará una nueva al entrar',
            v_handle),
     NULL, NULL);

  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.reset_panel_key(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reset_panel_key(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Acciones sensibles de 015/016 con guarda de desbloqueo.
--    Cuerpos copiados de 015 (ban/unban/warn) y 016 (set_user_role)
--    con un único añadido: require_panel_unlocked() tras validar rol
--    y baneo del actor. La semántica no cambia.
-- ----------------------------------------------------------------------------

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
  PERFORM public.require_panel_unlocked();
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
  PERFORM public.require_panel_unlocked();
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
  PERFORM public.require_panel_unlocked();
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

-- set_user_role: cuerpo vigente de 016 + guarda de desbloqueo.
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
  PERFORM public.require_panel_unlocked();
  IF p_role IS NULL OR p_role NOT IN ('usuario', 'moderador', 'admin') THEN
    RAISE EXCEPTION 'rol no válido: usuario o moderador'
      USING ERRCODE = '22023';
  END IF;
  IF p_role = 'admin' THEN
    RAISE EXCEPTION 'permiso denegado: el rol de administrador solo se asigna en el SQL Editor, no desde la app'
      USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'usuario objetivo no indicado' USING ERRCODE = '22023';
  END IF;
  SELECT role INTO v_target_role FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'usuario objetivo no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_target_role = 'admin' THEN
    RAISE EXCEPTION 'permiso denegado: el rol de un administrador solo se cambia en el SQL Editor'
      USING ERRCODE = '42501';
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
-- 9. Funciones de equipo de 019 con guarda de desbloqueo: crear y
--    revocar invitación, dar y quitar el poder. Cuerpos copiados de
--    019 con el único añadido de require_panel_unlocked() tras validar
--    el poder. Aceptar/rechazar (el invitado) NO se toca.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_admin_invitation(
  p_destination text,
  p_role text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor       uuid := auth.uid();
  v_dest        text := btrim(COALESCE(p_destination, ''));
  v_email       text;
  v_handle      text;
  v_user_id     uuid;
  v_snap_handle text;
  v_target_role text;
  v_banned      timestamptz;
  v_id          uuid := gen_random_uuid();
  v_bytes       bytea;
  v_alphabet    text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code        text := '';
  v_i           integer;
  v_expires     timestamptz := now() + interval '48 hours';
BEGIN
  IF NOT public.has_admin_appointment_power(v_actor) THEN
    RAISE EXCEPTION 'permiso denegado: no tienes el poder de nombrar administradores'
      USING ERRCODE = '42501';
  END IF;
  PERFORM public.require_panel_unlocked();
  IF p_role IS NULL OR p_role NOT IN ('admin', 'moderador') THEN
    RAISE EXCEPTION 'rol no válido: administrador o moderador'
      USING ERRCODE = '22023';
  END IF;
  IF v_dest = '' OR char_length(v_dest) > 254 THEN
    RAISE EXCEPTION 'escribe el correo o el @handle de la persona invitada'
      USING ERRCODE = '22023';
  END IF;

  PERFORM public.expire_admin_invitations();

  IF position('@' IN substring(v_dest FROM 2)) > 0 THEN
    v_email := lower(v_dest);
    IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      RAISE EXCEPTION 'ese correo no parece válido' USING ERRCODE = '22023';
    END IF;
    SELECT u.id INTO v_user_id
    FROM auth.users u
    WHERE lower(u.email) = v_email
    LIMIT 1;
    IF v_user_id IS NOT NULL THEN
      SELECT handle, role, banned_until
        INTO v_snap_handle, v_target_role, v_banned
      FROM public.profiles WHERE id = v_user_id;
    END IF;
  ELSE
    v_handle := lower(regexp_replace(v_dest, '^@', ''));
    SELECT id, handle, role, banned_until
      INTO v_user_id, v_snap_handle, v_target_role, v_banned
    FROM public.profiles
    WHERE lower(handle) = v_handle;
    IF v_user_id IS NULL THEN
      RAISE EXCEPTION 'no existe una cuenta con ese @handle: revisa que esté bien escrito'
        USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF v_user_id IS NOT NULL THEN
    IF v_user_id = v_actor THEN
      RAISE EXCEPTION 'no puedes invitarte a ti mismo' USING ERRCODE = '22023';
    END IF;
    IF v_banned > now() THEN
      RAISE EXCEPTION 'esa cuenta está suspendida: no se le puede invitar'
        USING ERRCODE = '22023';
    END IF;
    IF v_target_role = 'admin' AND p_role = 'admin' THEN
      RAISE EXCEPTION 'esa cuenta ya es administradora' USING ERRCODE = '22023';
    END IF;
    IF v_target_role = 'admin' AND p_role = 'moderador' THEN
      RAISE EXCEPTION 'esa cuenta ya es administradora: invitarla a moderador la degradaría'
        USING ERRCODE = '22023';
    END IF;
    IF v_target_role = 'moderador' AND p_role = 'moderador' THEN
      RAISE EXCEPTION 'esa cuenta ya es moderadora' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.admin_invitations i
    WHERE i.status = 'pendiente'
      AND i.role_to_grant = p_role
      AND ((v_user_id IS NOT NULL AND i.invitee_user_id = v_user_id)
           OR (v_email IS NOT NULL AND i.invitee_email = v_email))
  ) THEN
    RAISE EXCEPTION 'ya hay una invitación pendiente para esa persona con ese rol: revócala primero si quieres crear otra'
      USING ERRCODE = '22023';
  END IF;

  v_bytes := sha256(convert_to(
    gen_random_uuid()::text || ':' || gen_random_uuid()::text, 'UTF8'));
  FOR v_i IN 0..15 LOOP
    v_code := v_code ||
      substring(v_alphabet FROM (get_byte(v_bytes, v_i) % 32) + 1 FOR 1);
    IF v_i IN (3, 7, 11) THEN
      v_code := v_code || '-';
    END IF;
  END LOOP;

  INSERT INTO public.admin_invitations
    (id, invitee_user_id, invitee_email, invitee_handle, role_to_grant,
     code_hash, invited_by, expires_at)
  VALUES
    (v_id, v_user_id, v_email, v_snap_handle, p_role,
     public.admin_invitation_code_hash(v_id, v_code), v_actor, v_expires);

  INSERT INTO public.moderation_actions
    (actor_id, target_user_id, action, reason, until, report_id)
  VALUES
    (v_actor, v_user_id, 'invitacion_creada',
     format('invitación a %s para %s; caduca en 48 h', p_role,
            CASE WHEN v_snap_handle IS NOT NULL
                 THEN '@' || v_snap_handle
                 ELSE 'un correo sin cuenta todavía' END),
     NULL, NULL);

  RETURN jsonb_build_object(
    'id', v_id,
    'code', v_code,
    'role', p_role,
    'invitee_handle', v_snap_handle,
    'invitee_email', v_email,
    'has_account', v_user_id IS NOT NULL,
    'expires_at', v_expires
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_admin_invitation(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_admin_invitation(text, text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_admin_invitation(p_invitation_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_inv   public.admin_invitations%ROWTYPE;
BEGIN
  IF NOT public.has_admin_appointment_power(v_actor) THEN
    RAISE EXCEPTION 'permiso denegado: no tienes el poder de nombrar administradores'
      USING ERRCODE = '42501';
  END IF;
  PERFORM public.require_panel_unlocked();
  PERFORM public.expire_admin_invitations();
  SELECT * INTO v_inv FROM public.admin_invitations
  WHERE id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitación no encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF v_inv.status <> 'pendiente' THEN
    RAISE EXCEPTION 'esa invitación ya no está pendiente' USING ERRCODE = '22023';
  END IF;

  UPDATE public.admin_invitations
     SET status = 'revocada', revoked_by = v_actor, revoked_at = now()
   WHERE id = v_inv.id;

  INSERT INTO public.moderation_actions
    (actor_id, target_user_id, action, reason, until, report_id)
  VALUES
    (v_actor, v_inv.invitee_user_id, 'invitacion_revocada',
     format('revocó la invitación a %s para %s', v_inv.role_to_grant,
            CASE WHEN v_inv.invitee_handle IS NOT NULL
                 THEN '@' || v_inv.invitee_handle
                 ELSE 'un correo sin cuenta todavía' END),
     NULL, NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_admin_invitation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revoke_admin_invitation(uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.grant_admin_appointment_power(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor       uuid := auth.uid();
  v_target_role text;
  v_banned      timestamptz;
BEGIN
  IF NOT public.is_primary_admin(v_actor) THEN
    RAISE EXCEPTION 'permiso denegado: solo el administrador 1 puede dar este poder'
      USING ERRCODE = '42501';
  END IF;
  PERFORM public.require_panel_unlocked();
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'cuenta objetivo no indicada' USING ERRCODE = '22023';
  END IF;
  SELECT role, banned_until INTO v_target_role, v_banned
  FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cuenta objetivo no encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF v_target_role <> 'admin' THEN
    RAISE EXCEPTION 'solo un administrador puede recibir el poder de nombrar administradores'
      USING ERRCODE = '22023';
  END IF;
  IF v_banned > now() THEN
    RAISE EXCEPTION 'esa cuenta está suspendida: no se le puede dar el poder'
      USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.admin_appointment_powers
             WHERE user_id = p_user_id) THEN
    RETURN;
  END IF;

  INSERT INTO public.admin_appointment_powers (user_id, is_primary, granted_by)
  VALUES (p_user_id, false, v_actor);

  INSERT INTO public.moderation_actions
    (actor_id, target_user_id, action, reason, until, report_id)
  VALUES
    (v_actor, p_user_id, 'poder_admin_otorgado',
     'el administrador 1 le dio el poder de nombrar administradores',
     NULL, NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.grant_admin_appointment_power(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.grant_admin_appointment_power(uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_admin_appointment_power(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor      uuid := auth.uid();
  v_is_primary boolean;
BEGIN
  IF NOT public.is_primary_admin(v_actor) THEN
    RAISE EXCEPTION 'permiso denegado: solo el administrador 1 puede quitar este poder'
      USING ERRCODE = '42501';
  END IF;
  PERFORM public.require_panel_unlocked();
  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION 'el administrador 1 no puede quitarse el poder a sí mismo'
      USING ERRCODE = '22023';
  END IF;
  SELECT is_primary INTO v_is_primary
  FROM public.admin_appointment_powers WHERE user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'esa cuenta no tiene el poder de nombrar administradores'
      USING ERRCODE = '22023';
  END IF;
  IF v_is_primary THEN
    RAISE EXCEPTION 'no se puede quitar el poder al administrador 1'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.admin_appointment_powers WHERE user_id = p_user_id;

  INSERT INTO public.moderation_actions
    (actor_id, target_user_id, action, reason, until, report_id)
  VALUES
    (v_actor, p_user_id, 'poder_admin_retirado',
     'el administrador 1 le quitó el poder de nombrar administradores',
     NULL, NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_admin_appointment_power(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revoke_admin_appointment_power(uuid)
  TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. RLS directo con desbloqueo: leer la cola/historial como
--     moderador, resolver reportes, registrar borrados/descartes y
--     borrar contenido ajeno como moderador exigen panel desbloqueado.
--     La rama de reportante (mis reportes) no cambia: un usuario
--     normal sigue viendo los suyos. Las políticas de dueño para
--     borrar lo propio tampoco cambian (estas son permisivas y se
--     suman). `panel_unlocked()` lee panel_keys/profiles como
--     SECURITY DEFINER: ninguna política consulta su propia tabla.
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS reports_select_own_or_moderator ON public.reports;
CREATE POLICY reports_select_own_or_moderator ON public.reports
  FOR SELECT TO authenticated USING (
    reporter_id = auth.uid()
    OR (public.is_moderator() AND NOT public.is_banned(auth.uid())
        AND public.panel_unlocked())
  );

DROP POLICY IF EXISTS reports_update_moderator ON public.reports;
CREATE POLICY reports_update_moderator ON public.reports
  FOR UPDATE TO authenticated
  USING (public.is_moderator() AND NOT public.is_banned(auth.uid())
         AND public.panel_unlocked())
  WITH CHECK (public.is_moderator() AND NOT public.is_banned(auth.uid())
              AND public.panel_unlocked());

DROP POLICY IF EXISTS moderation_actions_select_moderator
  ON public.moderation_actions;
CREATE POLICY moderation_actions_select_moderator
  ON public.moderation_actions
  FOR SELECT TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
    AND public.panel_unlocked()
  );

-- INSERT directo: solo borrados/descartes de la UI (restricción de
-- 019) y solo con el panel desbloqueado.
DROP POLICY IF EXISTS moderation_actions_insert_moderator
  ON public.moderation_actions;
CREATE POLICY moderation_actions_insert_moderator
  ON public.moderation_actions
  FOR INSERT TO authenticated WITH CHECK (
    actor_id = auth.uid()
    AND action IN ('contenido_borrado', 'reporte_descartado')
    AND public.is_moderator()
    AND NOT public.is_banned(auth.uid())
    AND public.panel_unlocked()
  );

DROP POLICY IF EXISTS posts_delete_moderator ON public.posts;
CREATE POLICY posts_delete_moderator ON public.posts
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
    AND public.panel_unlocked()
  );

DROP POLICY IF EXISTS comments_delete_moderator ON public.comments;
CREATE POLICY comments_delete_moderator ON public.comments
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
    AND public.panel_unlocked()
  );

DROP POLICY IF EXISTS community_posts_delete_moderator
  ON public.community_posts;
CREATE POLICY community_posts_delete_moderator ON public.community_posts
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
    AND public.panel_unlocked()
  );

DROP POLICY IF EXISTS reels_delete_moderator ON public.reels;
CREATE POLICY reels_delete_moderator ON public.reels
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
    AND public.panel_unlocked()
  );

DROP POLICY IF EXISTS stories_delete_moderator ON public.stories;
CREATE POLICY stories_delete_moderator ON public.stories
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
    AND public.panel_unlocked()
  );

DROP POLICY IF EXISTS messages_delete_moderator ON public.messages;
CREATE POLICY messages_delete_moderator ON public.messages
  FOR DELETE TO authenticated USING (
    public.is_moderator() AND NOT public.is_banned(auth.uid())
    AND public.panel_unlocked()
  );

-- ============================================================================
-- Fin de 021_clave_panel.sql
--
-- Verificación (SQL Editor, después de aplicar; todo en comentarios):
--   1. Reejecutar este archivo entero: debe terminar sin errores
--      (sin 42710) y sin cambiar el resultado.
--   2. Sin acceso directo: como usuario normal (app o JWT simulado en
--      transacción revertida), SELECT sobre panel_keys debe dar
--      permiso denegado y panel_unlocked() debe ser false;
--      set_panel_key(...) y verify_panel_key(...) deben dar 42501.
--   3. Flujo como Alejandro: entrar a /moderacion, crear la clave de
--      15 dígitos dos veces y comprobar que el panel abre; pulsar
--      «Bloquear panel» y comprobar que la pide de nuevo; fallar 5
--      veces seguidas y comprobar el bloqueo de 15 minutos (o esperar
--      a que venza). En la base solo debe verse key_hash/key_salt:
--        SELECT user_id, failed_attempts, locked_until, unlocked_until
--        FROM public.panel_keys;
--   4. Con el panel bloqueado, una sanción por RPC debe fallar con
--      «panel bloqueado» y la cola de reportes no debe leerse como
--      moderador; desbloqueado, todo funciona como antes.
--   5. Recuperación si olvidas tu clave (borra la tuya y crea una
--      nueva al entrar):
--        DELETE FROM public.panel_keys
--        WHERE user_id = (SELECT id FROM public.profiles
--                         WHERE handle = 'tu_handle');
-- ============================================================================
