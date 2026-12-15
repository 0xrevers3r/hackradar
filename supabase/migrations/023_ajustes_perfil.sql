-- ============================================================================
-- HackRadar — migración 023: Ajustes guarda nombre y apodo (handle)
--
-- Aplicar DESPUÉS de 001–022, en el SQL Editor de Supabase. Solo esta
-- migración. En /ajustes no se podía cambiar el nombre ni el
-- usuario; el perfil se quedaba con el nombre derivado del correo.
--
-- Causa raíz (confirmada en PostgreSQL local con los grants de 008):
-- el guardado de Ajustes usaba upsert sobre `profiles`. PostgREST
-- traduce el upsert a INSERT ... ON CONFLICT (id) DO UPDATE SET con
-- TODAS las columnas del payload, incluida `id`; pero 008 solo concede
-- UPDATE sobre las columnas editables y NO sobre `id`, así que cada
-- guardado moría con 42501 (permiso denegado) y no se guardaba nada,
-- ni siquiera el nombre. El arreglo principal va en el cliente
-- (UPDATE directo sobre la fila propia, sin upsert); esta migración
-- deja la base coherente con ese arreglo y corrige el origen:
--
--   1. `handle_new_user()` respeta el nombre y el apodo elegidos en
--      /registro (llegan en raw_user_meta_data: name/handle y antes
--      se ignoraban, derivando todo del correo). El apodo elegido
--      solo se usa si tiene formato válido (3–20, a-z 0-9 _); si está
--      ocupado (sin importar mayúsculas) o es reservado ajeno, se
--      sufija como hasta ahora (_1, _2…) en vez de romper el alta.
--   2. `reject_reserved_handle()` gana la excepción del upsert: un
--      INSERT que en realidad es el guardado de una fila existente
--      con ese mismo handle reservado (ON CONFLICT) no se tumba.
--      Adoptar un reservado nuevo sigue bloqueado, y el admin sigue
--      pudiendo ponerse un handle de la marca en su propia fila.
--   3. Unicidad del handle sin importar mayúsculas: índice único
--      sobre lower(handle), creado solo si no hay duplicados previos
--      que difieran en mayúsculas (si los hubiera, no se rompe la
--      migración: el cliente avisa "ya está en uso" antes de guardar
--      y la unicidad exacta de 001 sigue vigente).
--   4. Se reafirman políticas y grants de columna de `profiles`
--      (003 + 008): cada quien actualiza solo su fila y solo las
--      columnas de Ajustes. `id` sigue SIN grant de UPDATE a
--      propósito: por eso el cliente ya no usa upsert.
--
-- Idempotente de verdad: CREATE OR REPLACE FUNCTION, DROP TRIGGER
-- IF EXISTS antes de cada CREATE TRIGGER, DROP POLICY IF EXISTS
-- antes de CADA CREATE POLICY, CREATE UNIQUE INDEX IF NOT EXISTS
-- dentro de un DO con guarda. Reejecutarla no da 42710.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. handle_new_user(): respeta nombre y apodo de /registro.
--    /registro envía options.data = { name, handle, ... } en signUp,
--    que Supabase guarda en auth.users.raw_user_meta_data. Antes esta
--    función lo ignoraba y derivaba display_name y handle de la parte
--    local del correo: por eso el perfil nacía como el correo.
--    Validación del apodo elegido: mismo formato que /registro
--    (^[a-z0-9_]{3,20}$ tras pasar a minúsculas). Si no vale, se
--    deriva del correo como hasta ahora. El nombre elegido se recorta
--    a 100 caracteres (columna display_name); si viene vacío, se usa
--    la parte local del correo.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger AS $$
DECLARE
  base_handle text;
  new_handle text;
  display text;
  intento integer := 0;
  v_owner_handle boolean;
  meta_name text := nullif(btrim(coalesce(NEW.raw_user_meta_data ->> 'name', '')), '');
  meta_handle text := lower(btrim(coalesce(NEW.raw_user_meta_data ->> 'handle', '')));
BEGIN
  IF meta_handle ~ '^[a-z0-9_]{3,20}$' THEN
    base_handle := meta_handle;
  ELSE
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
  END IF;
  display := substring(coalesce(meta_name, split_part(NEW.email, '@', 1)), 1, 100);
  -- El dueño sí nace con su handle reservado exacto (016, sección 3).
  v_owner_handle :=
    (lower(NEW.email) = 'devsecuritymx@gmail.com' AND base_handle = 'devsecuritymx');
  new_handle := base_handle;
  LOOP
    BEGIN
      IF NOT v_owner_handle AND public.is_reserved_handle(new_handle) THEN
        -- Reservado: se trata como ocupado y se prueba el sufijo.
        RAISE unique_violation;
      END IF;
      -- Ocupado sin importar mayúsculas: también sufijo, para que
      -- 'Vecina' y 'vecina' no convivan como cuentas distintas.
      IF EXISTS (
        SELECT 1 FROM public.profiles WHERE lower(handle) = lower(new_handle)
      ) THEN
        RAISE unique_violation;
      END IF;
      INSERT INTO public.profiles (id, handle, display_name)
      VALUES (NEW.id, new_handle, display);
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

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 2. reject_reserved_handle(): misma regla de 016 más la excepción
--    del upsert. Con INSERT ... ON CONFLICT DO UPDATE el trigger
--    BEFORE INSERT se dispara aunque la fila ya exista y el handle
--    no cambie; sin esta excepción, guardar el perfil de una fila
--    vieja con handle reservado moría en el INSERT fantasma. Si ya
--    existe una fila con ese id y ese mismo handle (normalizado),
--    es la misma cuenta guardando lo suyo: pasa. Un alta nueva que
--    intente adoptar un reservado sigue rechazada.
-- ----------------------------------------------------------------------------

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
  -- Upsert de la propia fila existente con su handle de siempre.
  IF TG_OP = 'INSERT' AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = NEW.id
      AND regexp_replace(lower(COALESCE(handle, '')), '[._-]', '', 'g') = v_norm
  ) THEN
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
-- 3. Handle único sin importar mayúsculas. El UNIQUE de 001 es
--    exacto ('Vecina' y 'vecina' pasarían); este índice lo cierra.
--    Solo se crea si no hay duplicados previos por mayúsculas: si
--    los hubiera, la migración no se rompe y queda el aviso del
--    cliente más la unicidad exacta.
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    GROUP BY lower(handle) HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS profiles_handle_lower_unique_idx
      ON public.profiles (lower(handle));
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Políticas y grants de `profiles` reafirmados (003 + 008).
--    UPDATE solo sobre la fila propia y solo columnas de Ajustes;
--    `id` sin grant de UPDATE (el cliente guarda con UPDATE directo,
--    no con upsert: ver la causa raíz arriba).
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS profiles_select_public ON public.profiles;
CREATE POLICY profiles_select_public ON public.profiles
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
CREATE POLICY profiles_insert_own ON public.profiles
  FOR INSERT TO authenticated WITH CHECK (id = auth.uid());
DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());
DROP POLICY IF EXISTS profiles_delete_own ON public.profiles;
CREATE POLICY profiles_delete_own ON public.profiles
  FOR DELETE TO authenticated USING (id = auth.uid());

REVOKE INSERT, UPDATE ON public.profiles FROM authenticated;
GRANT INSERT (
  id, display_name, handle, bio, headline, team, city, school, skills,
  availability, availability_message, status, avatar_color, avatar_url,
  cover_color, banner_url, banner_color, account_type, visibility,
  secret_rank_visible
) ON public.profiles TO authenticated;
GRANT UPDATE (
  display_name, handle, bio, headline, team, city, school, skills,
  availability, availability_message, status, avatar_color, avatar_url,
  cover_color, banner_url, banner_color, account_type, visibility,
  secret_rank_visible
) ON public.profiles TO authenticated;

-- ============================================================================
-- Fin de 023_ajustes_perfil.sql
--
-- Verificación (SQL Editor, después de aplicar; todo en comentarios):
--   1. Reejecutar este archivo entero: debe terminar sin errores
--      (sin 42710) y sin cambiar el resultado.
--   2. En /ajustes: cambiar solo el Nombre y guardar (sin tocar
--      el handle) debe guardar y verse en perfil y menú; cambiar
--      el apodo a uno válido también; un apodo ya usado por otra
--      cuenta debe dar
--      "Ese apodo ya está en uso" sin tumbar el resto del guardado.
--   3. Registro nuevo con nombre y apodo elegidos: el perfil nace
--      con ese nombre y ese apodo, no con los del correo.
-- ============================================================================
