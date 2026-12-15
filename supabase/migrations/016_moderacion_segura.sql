-- ============================================================================
-- HackRadar — migración 016: moderación oculta y endurecida
--
-- Aplicar DESPUÉS de 001–015, en el SQL Editor de Supabase. Solo esta
-- migración. Petición de Alejandro (2026-12-11): el panel de
-- moderación es solo para él, él es el único admin y solo él nombra
-- moderadores, con más seguridad alrededor.
--
-- Qué cambia respecto a 015:
--   1. `set_user_role()` ya NO puede asignar 'admin' ni tocar el rol
--      de un admin existente: desde la app solo se asigna 'moderador'
--      o 'usuario'. El único admin es el puesto a mano en el SQL
--      Editor (Alejandro); crear o degradar un admin exige acceso
--      directo a la base, no una sesión robada.
--   2. Anti-spam de reportes: máximo 10 reportes por usuario y hora,
--      aplicado con trigger en la base (no solo en la UI).
--   3. Handles reservados de la marca/equipo: nadie puede registrar
--      ni cambiar su handle a esos nombres ni a variantes obvias
--      (mayúsculas, guiones bajos, guiones y puntos se normalizan).
--      Las filas que ya los usan no se tumban (ver sección 3) y
--      `handle_new_user()` sufija el handle derivado del correo si
--      cae en uno reservado, para que el registro no se rompa.
--
-- Idempotente de verdad: CREATE OR REPLACE FUNCTION, DROP TRIGGER
-- IF EXISTS antes de cada CREATE TRIGGER, sin CREATE POLICY nuevo
-- (no hace falta: las políticas de 015 ya cubren reports y
-- moderation_actions; el historial y las alertas del panel leen con
-- esas mismas políticas). Reejecutarla no da 42710. Ninguna
-- política consulta su propia tabla (la recursión de 012): los
-- conteos y comprobaciones van en funciones SECURITY DEFINER.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. set_user_role(): solo 'moderador' o 'usuario', nunca 'admin'
--    Antes (015) un admin podía crear otro admin o degradar a otro
--    admin desde la app. Ahora:
--      * p_role = 'admin' -> error: el rol de administrador solo se
--        asigna a mano en el SQL Editor.
--      * Si la cuenta objetivo ya es admin, su rol no se toca desde
--        la app (ni siquiera por el propio admin: es él mismo, y ya
--        estaba prohibido degradarse; si algún día hubiera un
--        segundo admin creado a mano, degradarlo también es manual).
--    Se mantiene: solo un admin (no baneado) llama a la función, y
--    cada cambio real queda en moderation_actions como 'rol_cambiado'.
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
-- 2. Anti-spam de reportes: máximo 10 por usuario y hora.
--    Trigger BEFORE INSERT sobre reports (se suma al reject_if_banned
--    de 015; el orden alfabético hace que el baneo se compruebe
--    primero). El conteo va en función SECURITY DEFINER para contar
--    también los reportes ya cerrados de la última hora (la política
--    SELECT del reportante ya los ve, pero así no depende de RLS) y
--    con pg_advisory_xact_lock por reportante para cerrar la carrera
--    de dos INSERT simultáneos (mismo patrón que TrainingHub, 014).
--    Con auth.uid() nulo (service_role/SQL Editor) no limita, igual
--    que reject_if_banned: los procesos de servidor no se rompen.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reports_rate_limit()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count integer;
BEGIN
  IF auth.uid() IS NULL OR NEW.reporter_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('reports:' || NEW.reporter_id::text));
  SELECT count(*) INTO v_count
    FROM public.reports
   WHERE reporter_id = NEW.reporter_id
     AND created_at > now() - interval '1 hour';
  IF v_count >= 10 THEN
    RAISE EXCEPTION 'límite de reportes alcanzado: máximo 10 reportes por hora, inténtalo más tarde'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reports_rate_limit() FROM PUBLIC;

DROP TRIGGER IF EXISTS reports_rate_limit ON public.reports;
CREATE TRIGGER reports_rate_limit BEFORE INSERT ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.reports_rate_limit();

-- ----------------------------------------------------------------------------
-- 3. Handles reservados (marca y equipo).
--    Normalización: minúsculas y sin guiones bajos, guiones ni
--    puntos, así 'hack_radar', 'hack-radar', 'HackRadar' y
--    'hack.radar' caen en el mismo reservado. La lista vive en
--    is_reserved_handle() y se espeja en la UI
--    (src/lib/reservedHandles.ts) solo para dar el error claro
--    antes de enviar; la barrera de verdad es este trigger.
--
--    Excepciones (para no tumbar lo que ya existe):
--      * UPDATE que no cambia el handle normalizado: pasa siempre
--        (una fila vieja con handle reservado puede seguir editando
--        su perfil; solo no puede ADOPTAR uno reservado nuevo).
--      * El admin puede ponerse un handle reservado a sí mismo
--        (es su marca): si quien escribe es admin y la fila es la
--        suya, pasa.
--      * Alta derivada del correo de la marca: devsecuritymx@
--        (gmail.com) puede nacer con su handle reservado exacto,
--        porque handle_new_user() lo deriva del correo. Un correo
--        ajeno con esa parte local en otro
--        dominio NO entra: handle_new_user() le sufija el handle
--        (sección 4) y el trigger bloquea el intento directo.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_reserved_handle(p_handle text)
RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT regexp_replace(lower(COALESCE(p_handle, '')), '[._-]', '', 'g')
    IN ('hackradar', 'hackradarmx', 'hackradarmxweb',
        'admin', 'administrador', 'moderador', 'moderacion',
        'soporte', 'staff', 'oficial',
        'devsecuritymx', '0xrevers3r', '0xjuarez', 'jesjuarez590');
$$;
REVOKE ALL ON FUNCTION public.is_reserved_handle(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_reserved_handle(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reject_reserved_handle()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_norm text := regexp_replace(lower(COALESCE(NEW.handle, '')), '[._-]', '', 'g');
  v_email text;
BEGIN
  IF NOT public.is_reserved_handle(NEW.handle) THEN
    RETURN NEW;
  END IF;
  -- Fila existente que ya tenía ese handle (normalizado): no se tumba.
  IF TG_OP = 'UPDATE'
     AND regexp_replace(lower(COALESCE(OLD.handle, '')), '[._-]', '', 'g') = v_norm THEN
    RETURN NEW;
  END IF;
  -- El admin puede ponerse un handle de la marca en su propia fila.
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.id AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  ) THEN
    RETURN NEW;
  END IF;
  -- Alta del dueño: su correo exacto con su handle exacto.
  SELECT lower(email) INTO v_email FROM auth.users WHERE id = NEW.id;
  IF v_email = 'devsecuritymx@gmail.com' AND v_norm = 'devsecuritymx' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ese apodo (handle) está reservado para el equipo de HackRadar: elige otro'
    USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION public.reject_reserved_handle() FROM PUBLIC;

DROP TRIGGER IF EXISTS reject_reserved_handle ON public.profiles;
CREATE TRIGGER reject_reserved_handle
  BEFORE INSERT OR UPDATE OF handle ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.reject_reserved_handle();

-- ----------------------------------------------------------------------------
-- 4. handle_new_user(): si el handle derivado del correo es
--    reservado (p. ej. admin@ejemplo.com) y no es el correo del
--    dueño, se sufija como si estuviera ocupado (admin_1, admin_2…)
--    en vez de romper el registro. Es la versión de 014 con ese
--    único añadido en el bucle; el resto no cambia.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger AS $$
DECLARE
  base_handle text;
  new_handle text;
  intento integer := 0;
  v_owner_handle boolean;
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
  -- El dueño sí nace con su handle reservado exacto (sección 3).
  v_owner_handle :=
    (lower(NEW.email) = 'devsecuritymx@gmail.com' AND base_handle = 'devsecuritymx');
  new_handle := base_handle;
  LOOP
    BEGIN
      IF NOT v_owner_handle AND public.is_reserved_handle(new_handle) THEN
        -- Reservado: se trata como ocupado y se prueba el sufijo.
        RAISE unique_violation;
      END IF;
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

-- ============================================================================
-- Fin de 016_moderacion_segura.sql
--
-- Verificación (SQL Editor, después de aplicar; todo en comentarios):
--   1. Reejecutar este archivo entero: debe terminar sin errores
--      (sin 42710) y sin cambiar el resultado.
--   2. Único admin y set_user_role cerrado:
--        SELECT handle, role FROM public.profiles WHERE role = 'admin';
--        --> solo la fila de Alejandro.
--      Como admin en la app (o simulando su JWT en una transacción
--      que se revierte): set_user_role(<uuid>, 'admin') debe dar
--      42501; set_user_role(<uuid>, 'moderador') y luego 'usuario'
--      deben funcionar y dejar dos filas 'rol_cambiado'.
--   3. Anti-spam: con una cuenta de prueba, enviar 10 reportes en
--      una hora (objetivos distintos) y el 11.º debe fallar con
--      'límite de reportes alcanzado'.
--   4. Handles reservados:
--        SELECT public.is_reserved_handle('hack_radar'),
--               public.is_reserved_handle('HackRadar'),
--               public.is_reserved_handle('vecina_demo');
--        --> true, true, false.
--      Cambiar el handle de una cuenta de prueba a 'admin' o
--      'hack_radar' debe fallar con 'está reservado'; editar el
--      perfil de Alejandro sin tocar su handle debe seguir
--      funcionando.
-- ============================================================================
