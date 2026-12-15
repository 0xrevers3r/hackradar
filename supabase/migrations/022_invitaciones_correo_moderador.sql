-- ============================================================================
-- HackRadar — migración 022: invitación con código enviada por correo
-- y moderador solo por invitación (sin promoción directa)
--
-- Aplicar DESPUÉS de 001–021, en el SQL Editor de Supabase. Solo esta
-- migración. Refinamiento de Alejandro (2026-12-11) sobre 019/021: el
-- código aleatorio de la invitación debe llegarle al invitado por
-- correo automáticamente (lo envía la ruta API en el servidor, no se
-- entrega a mano), y pasar de perfil a moderador también exige
-- invitación con código y aceptación: ya no hay promoción directa.
--
-- Qué cambia (solo tres funciones, sin tablas ni políticas nuevas):
--   1. `create_admin_invitation(text, text)`: cuerpo vigente de 021
--      (poder de nombramiento, `require_panel_unlocked()`, mismas
--      validaciones, código aleatorio hasheado, caducidad de 48 h,
--      historial y mismo JSON devuelto) más límite anti-spam en el
--      servidor: máximo 10 invitaciones creadas por invitador en la
--      última hora. Cuentan TODAS las creadas en la ventana, también
--      las revocadas, rechazadas, caducadas o ya aceptadas (el conteo
--      no filtra por estado), con `pg_advisory_xact_lock` por
--      invitador para cerrar la carrera de dos creaciones simultáneas
--      (mismo patrón que el anti-spam de reportes de 016). El JSON no
--      gana el correo de destino cuando se invita por @handle: ese
--      correo no debe llegar al navegador.
--   2. `admin_invitation_delivery_email(uuid)`: devuelve el correo al
--      que la ruta API debe enviar el código de una invitación
--      pendiente y no caducada — `invitee_email` si se invitó por
--      correo; si se invitó por @handle, el email de `auth.users` de
--      la cuenta invitada —. Ejecutable SOLO por `service_role`
--      (REVOKE a PUBLIC/anon/authenticated): la ruta API lo obtiene
--      en el servidor sin exponerlo al navegador. Si la invitación no
--      existe, ya no está pendiente o caducó, devuelve NULL y la API
--      no debe enviar nada.
--   3. `set_user_role(uuid, text)`: cuerpo vigente de 021 (solo admin
--      no baneado, `require_panel_unlocked()`, nunca crea admin, no
--      toca el rol de un admin, historial `rol_cambiado`) pero ya no
--      sube a nadie a moderador directamente: solo permite bajar de
--      moderador a usuario. Pedir el rol que la cuenta ya tiene sigue
--      siendo un no-op idempotente; pedir moderador para un usuario
--      da un error claro indicando que debe ser por invitación con
--      código enviada por correo y aceptada por la persona invitada.
--
-- Orden: aplicar 022 al final, después de 021. Si alguna migración
-- anterior (019 o 021) se reejecuta después, sus versiones de
-- `create_admin_invitation`/`set_user_role` pisan estas: hay que
-- reejecutar 022 después para restaurar el límite, la entrega por
-- correo y el cierre de la promoción directa a moderador.
--
-- Idempotente de verdad: solo CREATE OR REPLACE FUNCTION con sus
-- REVOKE/GRANT (reejecutables sin 42710 ni duplicados). Sin políticas
-- nuevas y sin políticas auto-referenciadas.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Crear invitación: cuerpo de 021 + anti-spam 10/hora por invitador.
--    El bloqueo advisory se toma tras validar poder y desbloqueo del
--    panel y se mantiene hasta el fin de la transacción, así el conteo
--    y el INSERT quedan serializados por invitador: dos peticiones
--    simultáneas no pueden colarse ambas por debajo del límite. Una
--    creación que luego falla por otra validación no inserta fila y
--    por tanto no consume cupo; solo cuentan invitaciones creadas.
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
  v_recent      integer;
BEGIN
  IF NOT public.has_admin_appointment_power(v_actor) THEN
    RAISE EXCEPTION 'permiso denegado: no tienes el poder de nombrar administradores'
      USING ERRCODE = '42501';
  END IF;
  PERFORM public.require_panel_unlocked();

  -- Anti-spam (022): máximo 10 invitaciones creadas por invitador en
  -- la última hora, sea cual sea su estado actual (pendientes,
  -- aceptadas, rechazadas, revocadas o caducadas cuentan igual).
  PERFORM pg_advisory_xact_lock(
    hashtext('admin_invitations:' || v_actor::text));
  SELECT count(*) INTO v_recent
    FROM public.admin_invitations
   WHERE invited_by = v_actor
     AND created_at > now() - interval '1 hour';
  IF v_recent >= 10 THEN
    RAISE EXCEPTION 'límite de invitaciones alcanzado: máximo 10 invitaciones por hora, inténtalo más tarde'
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

-- ----------------------------------------------------------------------------
-- 2. Correo de entrega del código: SOLO para la ruta API
--    (service_role). Devuelve el correo de una invitación pendiente y
--    no caducada: el guardado si se invitó por correo, o el de
--    `auth.users` si se invitó por @handle. NULL si la invitación no
--    existe, ya no está pendiente o caducó (la API no envía nada).
--    Ningún rol de cliente puede ejecutarla: el correo de una cuenta
--    invitada por handle nunca se expone al navegador.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_invitation_delivery_email(
  p_invitation_id uuid
)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(i.invitee_email, u.email)
    FROM public.admin_invitations i
    LEFT JOIN auth.users u ON u.id = i.invitee_user_id
   WHERE i.id = p_invitation_id
     AND i.status = 'pendiente'
     AND i.expires_at > now();
$$;
REVOKE ALL ON FUNCTION public.admin_invitation_delivery_email(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_invitation_delivery_email(uuid)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 3. set_user_role: cuerpo de 021 sin promoción directa a moderador.
--    Solo baja moderador -> usuario (con historial). Pedir el rol que
--    la cuenta ya tiene es no-op; pedir moderador para un usuario se
--    rechaza: subir a moderador (igual que a administrador) es por
--    invitación con código enviada por correo y aceptación.
-- ----------------------------------------------------------------------------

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
    RAISE EXCEPTION 'rol no válido: desde aquí solo se puede quitar el rol de moderador (usuario); subir a moderador o administrador es por invitación con código'
      USING ERRCODE = '22023';
  END IF;
  IF p_role = 'admin' THEN
    RAISE EXCEPTION 'permiso denegado: el rol de administrador solo se asigna aceptando una invitación con código enviada por correo, no directamente'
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
  -- Llegados aquí, el único cambio permitido es moderador -> usuario.
  -- Un usuario no sube a moderador directamente (022).
  IF p_role = 'moderador' THEN
    RAISE EXCEPTION 'permiso denegado: nadie sube a moderador directamente; debe ser por invitación con código enviada por correo y aceptada por la persona invitada'
      USING ERRCODE = '42501';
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

-- ============================================================================
-- Fin de 022_invitaciones_correo_moderador.sql
--
-- Verificación (SQL Editor, después de aplicar; todo en comentarios):
--   1. Reejecutar este archivo entero: debe terminar sin errores
--      (sin 42710) y sin cambiar el resultado.
--   2. Límite anti-spam: con el panel desbloqueado y el poder de
--      nombramiento, crear invitaciones de prueba a correos o
--      @handles distintos (revocándolas si hace falta para no chocar
--      con el duplicado pendiente: revocadas también cuentan); la
--      undécima dentro de la misma hora debe fallar con «límite de
--      invitaciones alcanzado: máximo 10 invitaciones por hora…».
--      Conteo de control:
--        SELECT count(*) FROM public.admin_invitations
--        WHERE invited_by = (SELECT id FROM public.profiles
--                            WHERE handle = 'tu_handle')
--          AND created_at > now() - interval '1 hour';
--   3. Correo de entrega solo service_role: como usuario autenticado
--      (app o JWT simulado en transacción revertida),
--      SELECT public.admin_invitation_delivery_email('<id>') debe
--      dar permiso denegado (42501). Como service_role (ruta API o
--      SQL Editor) debe devolver el correo guardado si se invitó por
--      correo, el email de auth.users si se invitó por @handle, y
--      NULL para una invitación revocada, aceptada o caducada.
--   4. Sin promoción directa: como admin con el panel desbloqueado,
--      set_user_role(<usuario>, 'moderador') debe fallar con
--      «nadie sube a moderador directamente…» y el rol no cambia;
--      set_user_role(<moderador>, 'usuario') debe funcionar y dejar
--      su fila `rol_cambiado` en moderation_actions;
--      set_user_role(<usuario>, 'admin') sigue dando 42501; y pedir
--      el rol que la cuenta ya tiene no da error ni escribe historial.
--   5. Flujo completo: invitar a moderador por @handle desde Equipo,
--      comprobar que el código llega por correo a esa cuenta sin que
--      el correo aparezca en el navegador, y que al aceptarlo con el
--      código en el panel temporal su rol pasa a moderador.
-- ============================================================================
