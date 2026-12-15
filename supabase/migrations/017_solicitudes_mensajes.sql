-- ============================================================================
-- HackRadar — migración 017: crear DMs sin huevo-gallina + solicitudes
--
-- Aplicar DESPUÉS de 001–016, en orden. En particular depende de la
-- 015 (is_banned / reject_if_banned) y de la 012
-- (is_conversation_member). Idempotente: se puede volver a correr sin
-- 42710 (DROP POLICY IF EXISTS antes de cada CREATE POLICY, también
-- las de nombre nuevo; ADD COLUMN IF NOT EXISTS; funciones CREATE OR
-- REPLACE; triggers con DROP IF EXISTS previo).
--
-- EL FALLO AL CREAR UNA CONVERSACIÓN (captura de Alejandro,
-- 2026-12-11: el handle existe y aun así salía "No se pudo crear la
-- conversación"):
--   1. La política SELECT de `conversations` (003) solo dejaba ver
--      conversaciones donde YA eres participante. Al insertar una
--      conversación nueva, el creador todavía no es participante, así
--      que el RETURNING del insert (.select("id").single() en
--      MensajesContent) no veía la fila recién creada.
--   2. La política INSERT de participantes (008) comprobaba con un
--      EXISTS sobre `conversations` que el creador es quien añade;
--      ese EXISTS también pasa por la política SELECT anterior, así
--      que devolvía vacío y denegaba añadir a nadie.
--   El trigger reject_if_banned de la 015 NO está en conversations ni
--   en conversation_participants (está en messages y demás contenido),
--   así que no era el culpable.
--   Arreglo de raíz: el creador siempre puede ver sus conversaciones
--   (created_by = auth.uid() en la política SELECT) y la creación pasa
--   por create_dm(), una función SECURITY DEFINER atómica que crea la
--   conversación y ambos participantes con el estado correcto. Los
--   INSERT directos en conversations/conversation_participants quedan
--   denegados: sin eso, un cliente directo podría saltarse la
--   solicitud insertando al otro como 'accepted' o crear DMs estando
--   baneado.
--
-- SOLICITUDES (estilo Instagram, adaptado):
--   - Estado por participante: 'accepted' | 'pending' | 'declined'
--     (las filas existentes nacen 'accepted').
--   - Si B sigue a A, el DM de A entra directo a la bandeja de B
--     (ambos 'accepted'). Si B no sigue a A, B queda 'pending': es una
--     solicitud. A puede escribir; B ve los mensajes dentro de la
--     solicitud y puede Aceptar o Rechazar. Rechazar no avisa a A.
--   - Si B escribe en la conversación, su estado pasa a 'accepted'
--     (trigger al insertar el mensaje).
--   - Un participante solo puede cambiar su propio estado y solo con
--     transiciones válidas (trigger): pending->accepted/declined,
--     declined->accepted. Nadie se pone 'pending' a mano ni degrada
--     una conversación aceptada.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Estado por participante
-- ----------------------------------------------------------------------------

ALTER TABLE public.conversation_participants
  ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'accepted';
ALTER TABLE public.conversation_participants
  ADD COLUMN IF NOT EXISTS responded_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'conversation_participants_state_check'
      AND conrelid = 'public.conversation_participants'::regclass
  ) THEN
    ALTER TABLE public.conversation_participants
      ADD CONSTRAINT conversation_participants_state_check
      CHECK (state IN ('accepted', 'pending', 'declined'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS conversation_participants_pending_idx
  ON public.conversation_participants (user_id, state)
  WHERE state = 'pending';

-- ----------------------------------------------------------------------------
-- 2. El creador siempre ve sus conversaciones (arreglo huevo-gallina).
--    Sin esto, ni el RETURNING del insert ni el EXISTS de la 008
--    veían la conversación recién creada.
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS conversations_select_participant ON public.conversations;
CREATE POLICY conversations_select_participant ON public.conversations
  FOR SELECT TO authenticated USING (
    created_by = auth.uid()
    OR public.is_conversation_member(id)
  );

-- La creación ya no es por INSERT directo: va por create_dm()
-- (sección 4), que aplica la regla de solicitudes y el baneo.
DROP POLICY IF EXISTS conversations_insert_own ON public.conversations;
DROP POLICY IF EXISTS conversations_insert_via_create_dm ON public.conversations;
CREATE POLICY conversations_insert_via_create_dm ON public.conversations
  FOR INSERT TO authenticated WITH CHECK (false);

-- ----------------------------------------------------------------------------
-- 3. Participantes: sin INSERT directo (solo create_dm), UPDATE solo
--    del propio estado, DELETE solo de la propia fila.
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS conversation_participants_insert_self_or_creator
  ON public.conversation_participants;
DROP POLICY IF EXISTS conversation_participants_insert_creator
  ON public.conversation_participants;
DROP POLICY IF EXISTS conversation_participants_insert_via_create_dm
  ON public.conversation_participants;
CREATE POLICY conversation_participants_insert_via_create_dm
  ON public.conversation_participants
  FOR INSERT TO authenticated WITH CHECK (false);

-- Solo se pueden tocar state/responded_at/last_read_at de la propia
-- fila (los grants de columna impiden mover la fila a otra
-- conversación o a otro usuario).
REVOKE UPDATE ON public.conversation_participants FROM authenticated;
GRANT UPDATE (state, responded_at, last_read_at)
  ON public.conversation_participants TO authenticated;

DROP POLICY IF EXISTS conversation_participants_update_own_state
  ON public.conversation_participants;
CREATE POLICY conversation_participants_update_own_state
  ON public.conversation_participants
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_banned(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_banned(auth.uid()));

-- Antes el creador podía borrar la fila del otro participante; ahora
-- cada quien solo borra la suya (rechazar una solicitud es cambiar el
-- estado, no borrar filas ajenas).
DROP POLICY IF EXISTS conversation_participants_delete_self_or_creator
  ON public.conversation_participants;
DROP POLICY IF EXISTS conversation_participants_delete_self
  ON public.conversation_participants;
CREATE POLICY conversation_participants_delete_self
  ON public.conversation_participants
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- Transiciones válidas del estado. create_dm() marca su trabajo
-- interno con un ajuste local para poder reabrir una solicitud
-- rechazada (declined -> pending), algo que un cliente directo no
-- puede hacer.
CREATE OR REPLACE FUNCTION public.guard_participant_state()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.state IS NOT DISTINCT FROM OLD.state THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL
     OR current_setting('hackradar.dm_internal', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF OLD.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'permiso denegado: solo puedes cambiar tu propio estado'
      USING ERRCODE = '42501';
  END IF;
  IF (OLD.state = 'pending' AND NEW.state IN ('accepted', 'declined'))
     OR (OLD.state = 'declined' AND NEW.state = 'accepted') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'transición de estado no permitida'
    USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION public.guard_participant_state() FROM PUBLIC;

DROP TRIGGER IF EXISTS guard_participant_state
  ON public.conversation_participants;
CREATE TRIGGER guard_participant_state
  BEFORE UPDATE OF state ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.guard_participant_state();

-- ----------------------------------------------------------------------------
-- 4. create_dm(): creación atómica con la regla de solicitudes.
--    - Exige sesión, cuenta no baneada y que la otra cuenta exista.
--    - Si ya hay un DM entre ambos, lo devuelve (y pone al día los
--      estados: quien había rechazado y vuelve a buscar a la persona
--      queda aceptado; una solicitud rechazada se reabre como
--      pendiente, o aceptada si ahora sí sigue al remitente).
--    - Si no hay, crea conversación + participantes: el remitente
--      'accepted'; la otra persona 'accepted' solo si sigue al
--      remitente, si no 'pending' (solicitud).
--    Devuelve jsonb {conversation_id, my_state, other_state, created}.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_dm(p_other_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_me uuid := auth.uid();
  v_conv uuid;
  v_my_state text;
  v_other_state text;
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

  -- Serializa creaciones simultáneas del mismo par (sin duplicados).
  PERFORM pg_advisory_xact_lock(
    hashtext(least(v_me::text, p_other_id::text)
             || ':' || greatest(v_me::text, p_other_id::text))
  );

  SELECT EXISTS (
    SELECT 1 FROM public.follows
    WHERE follower_id = p_other_id AND following_id = v_me
  ) INTO v_other_follows_me;

  -- DM existente entre ambos (exactamente dos participantes).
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
    SELECT state INTO v_other_state FROM public.conversation_participants
    WHERE conversation_id = v_conv AND user_id = p_other_id;

    -- Yo había rechazado y ahora busco a la persona: acepto.
    IF v_my_state = 'declined' THEN
      v_my_state := 'accepted';
      UPDATE public.conversation_participants
      SET state = 'accepted', responded_at = now()
      WHERE conversation_id = v_conv AND user_id = v_me;
    END IF;
    -- Solicitud rechazada que se vuelve a enviar: se reabre.
    IF v_other_state = 'declined' THEN
      v_other_state := CASE WHEN v_other_follows_me
                            THEN 'accepted' ELSE 'pending' END;
      UPDATE public.conversation_participants
      SET state = v_other_state, responded_at = NULL
      WHERE conversation_id = v_conv AND user_id = p_other_id;
    -- Pendiente que ahora sí sigue al remitente: entra directo.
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
    'other_state', v_other_state,
    'created', v_created
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_dm(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_dm(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Escribir en la conversación acepta la solicitud (si quien
--    escribe estaba 'pending' o había rechazado).
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.accept_dm_on_message()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM set_config('hackradar.dm_internal', 'on', true);
  UPDATE public.conversation_participants
  SET state = 'accepted', responded_at = now()
  WHERE conversation_id = NEW.conversation_id
    AND user_id = NEW.sender_id
    AND state <> 'accepted';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.accept_dm_on_message() FROM PUBLIC;

DROP TRIGGER IF EXISTS accept_dm_on_message ON public.messages;
CREATE TRIGGER accept_dm_on_message
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.accept_dm_on_message();

-- ----------------------------------------------------------------------------
-- 6. Mensajes: políticas con la función de membresía (012) y read_at
--    solo lo marca quien recibe (antes el remitente podía fingir el
--    "Leído" actualizando su propio mensaje con un cliente directo).
--    El baneo al enviar ya lo cubre reject_if_banned (015).
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS messages_select_participant ON public.messages;
CREATE POLICY messages_select_participant ON public.messages
  FOR SELECT TO authenticated USING (
    public.is_conversation_member(conversation_id)
  );

DROP POLICY IF EXISTS messages_insert_participant ON public.messages;
CREATE POLICY messages_insert_participant ON public.messages
  FOR INSERT TO authenticated WITH CHECK (
    sender_id = auth.uid()
    AND public.is_conversation_member(conversation_id)
  );

DROP POLICY IF EXISTS messages_update_participant ON public.messages;
CREATE POLICY messages_update_participant ON public.messages
  FOR UPDATE TO authenticated
  USING (
    sender_id <> auth.uid()
    AND public.is_conversation_member(conversation_id)
  )
  WITH CHECK (
    sender_id <> auth.uid()
    AND public.is_conversation_member(conversation_id)
  );

-- ----------------------------------------------------------------------------
-- 7. Realtime de estados: aceptar/rechazar se refleja sin recargar
--    (la visibilidad sigue mandada por la política SELECT).
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'conversation_participants'
  ) THEN
    ALTER PUBLICATION supabase_realtime
      ADD TABLE public.conversation_participants;
  END IF;
END $$;

ALTER TABLE public.conversation_participants REPLICA IDENTITY FULL;

-- ============================================================================
-- Fin de 017_solicitudes_mensajes.sql
-- Verificación (SQL Editor, como usuario normal vía la app):
--   SELECT public.create_dm('<uuid de otra cuenta>');
--   --> devuelve el id y los estados; si la otra cuenta no te sigue,
--       other_state = 'pending' (solicitud).
--   Reejecutar esta migración entera no debe dar ningún 42710.
-- ============================================================================
