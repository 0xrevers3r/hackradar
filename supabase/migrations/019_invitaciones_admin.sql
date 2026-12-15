-- ============================================================================
-- HackRadar — migración 019: nombramiento de administradores por
-- invitación con código (poder exclusivo del administrador 1)
--
-- Aplicar DESPUÉS de 001–018, en el SQL Editor de Supabase. Solo esta
-- migración. El administrador 1 nombra administradores poniendo el correo o el
-- @handle de alguien de su equipo; a esa persona se le abre un panel
-- temporal en la app, pone el código aleatorio que le llega por
-- correo (migración 022 + ruta API con Resend) y solo entonces se
-- vuelve administradora o moderadora.
--
-- Modelo:
--   * `admin_appointment_powers`: quién tiene el poder de nombrar
--     administradores. Tabla privada separada (nada en `profiles`,
--     que es de lectura pública): RLS activado, sin políticas y sin
--     concesiones al cliente; todo pasa por funciones SECURITY
--     DEFINER. El poder solo es efectivo si la cuenta sigue siendo
--     `role = 'admin'` y no está baneada. Hay un solo administrador 1
--     (`is_primary`, índice único parcial): solo él puede dar o quitar
--     el poder a otro admin, y no puede quitárselo a sí mismo. Un
--     admin nuevo NO recibe el poder automáticamente.
--   * `admin_invitations`: invitaciones pendientes/aceptadas/
--     rechazadas/revocadas/caducadas para rol `admin` o `moderador`.
--     El código se genera en el servidor (16 caracteres de un
--     alfabeto de 32, 80 bits, de dos UUID aleatorios hasheados con
--     SHA-256), se envía por correo al invitado (022) y en la base
--     solo vive su hash SHA-256 con el id de la invitación como
--     contexto: nunca el código en claro, ni en logs ni en el
--     historial. Caduca a las 48 h (caducidad perezosa al listar/
--     obtener/aceptar/rechazar/revocar) y se bloquea tras 5 intentos
--     fallidos. Invitar por correo sin cuenta guarda el correo: al
--     registrarse o iniciar sesión con ese correo, el panel temporal
--     aparece y el código vincula la cuenta. La 022 añade el envío
--     automático por correo y el límite anti-spam; si el correo no
--     está configurado o falla, la UI muestra el código una vez como
--     respaldo manual.
--   * `set_user_role()` en esta migración sigue sin crear admins
--     (016). La 022 lo endurece más: tampoco sube a moderador de
--     forma directa; administrador y moderador nuevos solo nacen
--     aceptando una invitación con código por correo. Quitar el rol
--     de moderador sí sigue directo con confirmación.
--   * Cada creación/aceptación/rechazo/revocación y cada otorgar/
--     retirar poder queda en `moderation_actions` (acciones nuevas).
--     El INSERT directo del cliente en `moderation_actions` queda
--     restringido a `contenido_borrado`/`reporte_descartado` para
--     que nadie falsifique acciones de invitación o de poder.
--
-- Administrador 1 inicial: esta migración NO siembra a nadie. En una
-- instalación nueva, registra primero tu cuenta y después desígnala
-- administrador 1 una sola vez en el SQL Editor, sustituyendo
-- 'tu_handle' por tu apodo (ver supabase/README.md):
--     UPDATE public.profiles SET role = 'admin'
--     WHERE handle = 'tu_handle';
--     INSERT INTO public.admin_appointment_powers
--       (user_id, is_primary, granted_by)
--     SELECT id, true, id FROM public.profiles
--     WHERE handle = 'tu_handle'
--     ON CONFLICT (user_id) DO UPDATE SET is_primary = true;
--   (Si ya hubiera OTRO primario, el INSERT falla por el índice
--   único parcial: revísalo antes con
--   SELECT * FROM public.admin_appointment_powers WHERE is_primary;)
--
-- Idempotente de verdad: CREATE TABLE/INDEX IF NOT EXISTS, CREATE OR
-- REPLACE FUNCTION, DROP TRIGGER IF EXISTS antes de cada CREATE
-- TRIGGER, DROP POLICY IF EXISTS antes de cada CREATE POLICY (la
-- única política que se recrea es la de INSERT directo de 015, ahora
-- restringida) y el CHECK de acciones se amplía con guarda. Sin
-- políticas auto-referenciadas: las tablas nuevas no tienen políticas
-- de cliente y las comprobaciones van en funciones SECURITY DEFINER.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tablas privadas: poderes e invitaciones
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.admin_appointment_powers (
  user_id    UUID PRIMARY KEY
               REFERENCES auth.users (id) ON DELETE CASCADE,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  granted_by UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Un solo administrador 1 en toda la plataforma.
CREATE UNIQUE INDEX IF NOT EXISTS admin_appointment_powers_primary_idx
  ON public.admin_appointment_powers (is_primary)
  WHERE is_primary;

CREATE TABLE IF NOT EXISTS public.admin_invitations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invitee_user_id UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  invitee_email   TEXT
                    CHECK (invitee_email IS NULL
                           OR (invitee_email = lower(btrim(invitee_email))
                               AND char_length(invitee_email) BETWEEN 3 AND 254)),
  invitee_handle  TEXT
                    CHECK (invitee_handle IS NULL
                           OR char_length(invitee_handle) BETWEEN 2 AND 50),
  role_to_grant   TEXT NOT NULL CHECK (role_to_grant IN ('admin', 'moderador')),
  code_hash       TEXT NOT NULL CHECK (char_length(code_hash) = 64),
  status          TEXT NOT NULL DEFAULT 'pendiente'
                    CHECK (status IN ('pendiente', 'aceptada', 'rechazada',
                                      'revocada', 'caducada')),
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  invited_by      UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  responded_at    TIMESTAMPTZ,
  revoked_by      UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  revoked_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Siempre hay destinatario: cuenta, correo, o ambos.
  CONSTRAINT admin_invitations_target_check
    CHECK (invitee_user_id IS NOT NULL OR invitee_email IS NOT NULL)
);

-- Una sola invitación pendiente por cuenta+rol y por correo+rol.
CREATE UNIQUE INDEX IF NOT EXISTS admin_invitations_pending_user_idx
  ON public.admin_invitations (invitee_user_id, role_to_grant)
  WHERE status = 'pendiente' AND invitee_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS admin_invitations_pending_email_idx
  ON public.admin_invitations (invitee_email, role_to_grant)
  WHERE status = 'pendiente' AND invitee_email IS NOT NULL;
CREATE INDEX IF NOT EXISTS admin_invitations_status_created_idx
  ON public.admin_invitations (status, created_at DESC);
CREATE INDEX IF NOT EXISTS admin_invitations_invited_by_idx
  ON public.admin_invitations (invited_by, created_at DESC);

DROP TRIGGER IF EXISTS admin_appointment_powers_updated_at
  ON public.admin_appointment_powers;
CREATE TRIGGER admin_appointment_powers_updated_at
  BEFORE UPDATE ON public.admin_appointment_powers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS admin_invitations_updated_at
  ON public.admin_invitations;
CREATE TRIGGER admin_invitations_updated_at
  BEFORE UPDATE ON public.admin_invitations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Sin acceso directo de cliente: ni leer invitaciones ajenas, ni
-- hashes, ni quién tiene el poder. RLS activado y ninguna política:
-- solo las funciones SECURITY DEFINER de abajo (dueño de la tabla)
-- leen y escriben.
ALTER TABLE public.admin_appointment_powers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_appointment_powers FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.admin_invitations FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. moderation_actions: acciones nuevas + INSERT directo restringido
--    El CHECK original de 015 no tenía nombre propio (Postgres lo
--    llamó moderation_actions_action_check); se sustituye una sola
--    vez por uno con nombre, con guarda para reejecutar sin error.
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'moderation_actions_action_check_v2'
      AND conrelid = 'public.moderation_actions'::regclass
  ) THEN
    ALTER TABLE public.moderation_actions
      DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
    ALTER TABLE public.moderation_actions
      ADD CONSTRAINT moderation_actions_action_check_v2
      CHECK (action IN ('advertencia', 'suspension', 'baneo', 'desbaneo',
                        'contenido_borrado', 'reporte_descartado',
                        'rol_cambiado', 'invitacion_creada',
                        'invitacion_aceptada', 'invitacion_rechazada',
                        'invitacion_revocada', 'poder_admin_otorgado',
                        'poder_admin_retirado'));
  END IF;
END;
$$;

-- El INSERT directo (UI) solo registra borrados y descartes; las
-- acciones de invitación/poder solo las escriben las funciones
-- SECURITY DEFINER, así nadie las falsifica con su sesión.
DROP POLICY IF EXISTS moderation_actions_insert_moderator
  ON public.moderation_actions;
CREATE POLICY moderation_actions_insert_moderator
  ON public.moderation_actions
  FOR INSERT TO authenticated WITH CHECK (
    actor_id = auth.uid()
    AND action IN ('contenido_borrado', 'reporte_descartado')
    AND public.is_moderator()
    AND NOT public.is_banned(auth.uid())
  );

-- ----------------------------------------------------------------------------
-- 3. Ayudantes internos (sin EXECUTE para el cliente: solo los llaman
--    las funciones SECURITY DEFINER de abajo, como dueño).
-- ----------------------------------------------------------------------------

-- ¿La cuenta tiene el poder efectivo? Fila de poder + admin + no
-- baneada. Si deja de ser admin o la banean, el poder no vale.
CREATE OR REPLACE FUNCTION public.has_admin_appointment_power(p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.admin_appointment_powers pw
    JOIN public.profiles pr ON pr.id = pw.user_id
    WHERE pw.user_id = p_user_id
      AND pr.role = 'admin'
      AND (pr.banned_until IS NULL OR pr.banned_until <= now())
  );
$$;
REVOKE ALL ON FUNCTION public.has_admin_appointment_power(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.is_primary_admin(p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.admin_appointment_powers pw
    JOIN public.profiles pr ON pr.id = pw.user_id
    WHERE pw.user_id = p_user_id
      AND pw.is_primary
      AND pr.role = 'admin'
      AND (pr.banned_until IS NULL OR pr.banned_until <= now())
  );
$$;
REVOKE ALL ON FUNCTION public.is_primary_admin(uuid) FROM PUBLIC;

-- Caducidad perezosa: pendiente vencida pasa a caducada.
CREATE OR REPLACE FUNCTION public.expire_admin_invitations()
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.admin_invitations
     SET status = 'caducada'
   WHERE status = 'pendiente' AND expires_at <= now();
$$;
REVOKE ALL ON FUNCTION public.expire_admin_invitations() FROM PUBLIC;

-- Hash del código con el id de la invitación como contexto.
-- Normaliza: mayúsculas y sin guiones ni espacios.
CREATE OR REPLACE FUNCTION public.admin_invitation_code_hash(
  p_invitation_id uuid,
  p_code text
)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT encode(
    sha256(convert_to(
      p_invitation_id::text || ':' ||
      upper(regexp_replace(COALESCE(p_code, ''), '[\s-]', '', 'g')),
      'UTF8')),
    'hex');
$$;
REVOKE ALL ON FUNCTION public.admin_invitation_code_hash(uuid, text) FROM PUBLIC;

-- ----------------------------------------------------------------------------
-- 4. Contexto propio y lista de poderes
-- ----------------------------------------------------------------------------

-- Mi contexto (solo el mío): si tengo el poder y si soy el
-- administrador 1. La UI lo usa para mostrar u ocultar la
-- subsección de invitaciones en Equipo.
CREATE OR REPLACE FUNCTION public.my_admin_appointment_context()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'permiso denegado: no autenticado' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'has_power', public.has_admin_appointment_power(auth.uid()),
    'is_primary', public.is_primary_admin(auth.uid())
  );
END;
$$;
REVOKE ALL ON FUNCTION public.my_admin_appointment_context() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_admin_appointment_context()
  TO authenticated;

-- Quiénes tienen el poder: solo para quien tiene el poder.
CREATE OR REPLACE FUNCTION public.list_admin_appointment_powers()
RETURNS TABLE (
  power_user_id uuid,
  power_handle text,
  power_display_name text,
  power_is_primary boolean,
  power_granted_by_handle text,
  power_granted_at timestamptz,
  power_effective boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_admin_appointment_power(auth.uid()) THEN
    RAISE EXCEPTION 'permiso denegado: no tienes el poder de nombrar administradores'
      USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT pw.user_id,
           pr.handle::text,
           pr.display_name::text,
           pw.is_primary,
           gb.handle::text,
           pw.granted_at,
           (pr.role = 'admin'
            AND (pr.banned_until IS NULL OR pr.banned_until <= now()))
    FROM public.admin_appointment_powers pw
    LEFT JOIN public.profiles pr ON pr.id = pw.user_id
    LEFT JOIN public.profiles gb ON gb.id = pw.granted_by
    ORDER BY pw.is_primary DESC, pw.granted_at ASC;
END;
$$;
REVOKE ALL ON FUNCTION public.list_admin_appointment_powers() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_admin_appointment_powers()
  TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Crear invitación (solo con el poder). Devuelve el código UNA vez.
--    Destino: correo (con @ y dominio) o @handle / handle.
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
    -- Correo: se normaliza y, si ya hay cuenta con ese correo, se
    -- vincula desde ahora; si no, queda guardado para cuando se
    -- registre o inicie sesión con él.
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
    -- @handle exacto (sin distinguir mayúsculas).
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

  -- Código: 16 caracteres de alfabeto de 32 (80 bits), en grupos de
  -- 4. La entropía sale de dos UUID aleatorios hasheados; en la base
  -- solo queda el hash con el id como contexto.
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

-- ----------------------------------------------------------------------------
-- 6. Listar invitaciones pendientes (seguras, sin hash): solo con poder
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.list_admin_invitations()
RETURNS TABLE (
  invitation_id uuid,
  invitation_role text,
  invitation_handle text,
  invitation_email text,
  invitation_has_account boolean,
  invitation_invited_by_handle text,
  invitation_created_at timestamptz,
  invitation_expires_at timestamptz,
  invitation_failed_attempts integer
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_admin_appointment_power(auth.uid()) THEN
    RAISE EXCEPTION 'permiso denegado: no tienes el poder de nombrar administradores'
      USING ERRCODE = '42501';
  END IF;
  PERFORM public.expire_admin_invitations();
  RETURN QUERY
    SELECT i.id,
           i.role_to_grant,
           i.invitee_handle,
           i.invitee_email,
           i.invitee_user_id IS NOT NULL,
           ib.handle::text,
           i.created_at,
           i.expires_at,
           i.failed_attempts
    FROM public.admin_invitations i
    LEFT JOIN public.profiles ib ON ib.id = i.invited_by
    WHERE i.status = 'pendiente'
    ORDER BY i.created_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.list_admin_invitations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_admin_invitations() TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Mi invitación pendiente (panel temporal del invitado).
--    Solo la propia: por cuenta vinculada o por correo coincidente.
--    Sin hash y sin datos de invitaciones ajenas.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.my_pending_admin_invitations()
RETURNS TABLE (
  invitation_id uuid,
  invitation_role text,
  invitation_invited_by_handle text,
  invitation_created_at timestamptz,
  invitation_expires_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_email text;
  v_banned timestamptz;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'permiso denegado: no autenticado' USING ERRCODE = '42501';
  END IF;
  SELECT banned_until INTO v_banned FROM public.profiles WHERE id = v_actor;
  IF v_banned > now() THEN
    RETURN;
  END IF;
  SELECT lower(u.email) INTO v_email FROM auth.users u WHERE u.id = v_actor;
  PERFORM public.expire_admin_invitations();
  RETURN QUERY
    SELECT i.id, i.role_to_grant, ib.handle::text, i.created_at, i.expires_at
    FROM public.admin_invitations i
    LEFT JOIN public.profiles ib ON ib.id = i.invited_by
    WHERE i.status = 'pendiente'
      AND (i.invitee_user_id = v_actor
           OR (v_email IS NOT NULL AND i.invitee_email = v_email))
    ORDER BY i.created_at ASC;
END;
$$;
REVOKE ALL ON FUNCTION public.my_pending_admin_invitations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_pending_admin_invitations()
  TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Aceptar / rechazar (el invitado) y revocar (quien tiene el poder).
--    Aceptar devuelve jsonb y NO lanza por código incorrecto: lanzar
--    revertiría el incremento de intentos fallidos.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.accept_admin_invitation(
  p_invitation_id uuid,
  p_code text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor    uuid := auth.uid();
  v_email    text;
  v_banned   timestamptz;
  v_inv      public.admin_invitations%ROWTYPE;
  v_attempts integer;
BEGIN
  IF v_actor IS NULL THEN
    RETURN jsonb_build_object('ok', false,
      'error', 'Inicia sesión con la cuenta invitada para aceptar.');
  END IF;
  SELECT banned_until INTO v_banned FROM public.profiles WHERE id = v_actor;
  IF v_banned > now() THEN
    RETURN jsonb_build_object('ok', false,
      'error', 'Tu cuenta está suspendida: no puedes aceptar invitaciones ahora.');
  END IF;
  SELECT lower(u.email) INTO v_email FROM auth.users u WHERE u.id = v_actor;

  PERFORM public.expire_admin_invitations();
  SELECT * INTO v_inv FROM public.admin_invitations
  WHERE id = p_invitation_id
    AND (invitee_user_id = v_actor
         OR (v_email IS NOT NULL AND invitee_email = v_email))
  FOR UPDATE;
  IF NOT FOUND OR v_inv.status <> 'pendiente' THEN
    RETURN jsonb_build_object('ok', false,
      'error', 'Esta invitación ya no está pendiente: pudo caducar, revocarse o aceptarse antes.');
  END IF;
  IF v_inv.failed_attempts >= 5 THEN
    RETURN jsonb_build_object('ok', false,
      'error', 'Esta invitación se bloqueó tras 5 intentos fallidos. Pide que te creen una nueva.');
  END IF;

  IF public.admin_invitation_code_hash(v_inv.id, p_code) <> v_inv.code_hash THEN
    UPDATE public.admin_invitations
       SET failed_attempts = failed_attempts + 1
     WHERE id = v_inv.id
     RETURNING failed_attempts INTO v_attempts;
    RETURN jsonb_build_object('ok', false,
      'error', CASE WHEN v_attempts >= 5
                    THEN 'Código incorrecto. La invitación se bloqueó tras 5 intentos fallidos: pide que te creen una nueva.'
                    ELSE format('Código incorrecto. Te quedan %s intentos.',
                                5 - v_attempts)
               END,
      'attempts_left', GREATEST(0, 5 - v_attempts));
  END IF;

  -- Código correcto: rol al instante, cuenta vinculada, invitación
  -- consumida y cualquier otra pendiente equivalente cerrada.
  UPDATE public.profiles SET role = v_inv.role_to_grant WHERE id = v_actor;
  UPDATE public.admin_invitations
     SET status = 'aceptada',
         invitee_user_id = v_actor,
         responded_at = now()
   WHERE id = v_inv.id;
  UPDATE public.admin_invitations
     SET status = 'revocada',
         revoked_by = v_actor,
         revoked_at = now()
   WHERE id <> v_inv.id
     AND status = 'pendiente'
     AND role_to_grant = v_inv.role_to_grant
     AND (invitee_user_id = v_actor
          OR (v_email IS NOT NULL AND invitee_email = v_email));

  INSERT INTO public.moderation_actions
    (actor_id, target_user_id, action, reason, until, report_id)
  VALUES
    (v_actor, v_actor, 'invitacion_aceptada',
     format('aceptó la invitación a %s con código', v_inv.role_to_grant),
     NULL, NULL);

  RETURN jsonb_build_object('ok', true, 'role', v_inv.role_to_grant);
END;
$$;
REVOKE ALL ON FUNCTION public.accept_admin_invitation(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_admin_invitation(uuid, text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.reject_admin_invitation(p_invitation_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_email text;
  v_inv   public.admin_invitations%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RETURN jsonb_build_object('ok', false,
      'error', 'Inicia sesión con la cuenta invitada para rechazar.');
  END IF;
  SELECT lower(u.email) INTO v_email FROM auth.users u WHERE u.id = v_actor;
  PERFORM public.expire_admin_invitations();
  SELECT * INTO v_inv FROM public.admin_invitations
  WHERE id = p_invitation_id
    AND (invitee_user_id = v_actor
         OR (v_email IS NOT NULL AND invitee_email = v_email))
  FOR UPDATE;
  IF NOT FOUND OR v_inv.status <> 'pendiente' THEN
    RETURN jsonb_build_object('ok', false,
      'error', 'Esta invitación ya no está pendiente.');
  END IF;

  UPDATE public.admin_invitations
     SET status = 'rechazada',
         invitee_user_id = v_actor,
         responded_at = now()
   WHERE id = v_inv.id;

  INSERT INTO public.moderation_actions
    (actor_id, target_user_id, action, reason, until, report_id)
  VALUES
    (v_actor, v_actor, 'invitacion_rechazada',
     format('rechazó la invitación a %s', v_inv.role_to_grant),
     NULL, NULL);

  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.reject_admin_invitation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reject_admin_invitation(uuid)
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

-- ----------------------------------------------------------------------------
-- 9. Dar / quitar el poder: solo el administrador 1
-- ----------------------------------------------------------------------------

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
-- 10. Administrador 1 inicial: sin siembra automática.
--     Quien instala el proyecto designa a su primer administrador
--     con el SQL de ejemplo del encabezado (placeholder 'tu_handle')
--     o el de supabase/README.md, después de registrar su cuenta.
--     Así nadie hereda el poder por registrar un handle ajeno.
-- ----------------------------------------------------------------------------

-- ============================================================================
-- Fin de 019_invitaciones_admin.sql
--
-- Verificación (SQL Editor, después de aplicar; todo en comentarios):
--   1. Reejecutar este archivo entero: debe terminar sin errores
--      (sin 42710) y sin cambiar el resultado.
--   2. Administrador 1 y poderes:
--        SELECT p.handle, pw.is_primary, pw.granted_at
--        FROM public.admin_appointment_powers pw
--        JOIN public.profiles p ON p.id = pw.user_id;
--        --> una fila: tu handle, is_primary = true. Si no sale,
--            corre el SQL de designación del encabezado.
--   3. Sin acceso directo: como usuario normal (app o JWT simulado
--      en transacción revertida), SELECT sobre
--      admin_invitations/admin_appointment_powers debe dar permiso
--      denegado, y my_admin_appointment_context() debe devolver
--      {"has_power": false, "is_primary": false}.
--   4. Flujo con dos cuentas de prueba: como administrador 1, crear una
--      invitación a admin por @handle (Equipo → Invitaciones),
--      comprobar que el código llega por correo (o se ve una vez
--      como respaldo si el correo no está configurado) y que en la
--      base solo hay code_hash; con la otra cuenta, poner un código
--      incorrecto (quedan 4 intentos) y luego el correcto: su rol
--      pasa a admin al instante, pero
--      my_admin_appointment_context() sigue en has_power = false
--      hasta que el administrador 1 se lo dé. set_user_role(uuid,
--      'admin') debe seguir dando 42501.
--   5. Correo sin cuenta: invitar un correo nuevo, registrarse con
--      él y aceptar con el código; y dejar caducar una invitación
--      (o adelantar expires_at a mano en una de prueba) para ver que
--      el panel temporal no aparece y la lista la marca caducada.
-- ============================================================================
