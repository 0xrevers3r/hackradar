-- ============================================================================
-- HackRadar — migración 012: RLS de mensajes sin recursión infinita
--
-- Aplicar DESPUÉS de 001–011, en el SQL Editor de Supabase, en orden
-- (007, 008, 009, 010, 011 y luego esta). También funciona si se corre
-- antes que 011: todo es idempotente y 011 ya lleva la versión
-- corregida de su política (ver su cabecera).
--
-- EL BUG (visto en vivo 2026-12-09, consola de /mensajes):
--   GET /rest/v1/conversation_participants?select=conversation_id
--   → HTTP 500, y la app muestra "No se pudieron cargar tus
--   conversaciones."
-- Causa: la política `conversation_participants_select_participant`
-- (003_rls.sql) se consultaba A SÍ MISMA: su USING tenía un
-- `EXISTS (SELECT 1 FROM public.conversation_participants cp
-- WHERE cp.conversation_id = conversation_participants.conversation_id
-- ...)`. PostgreSQL detecta la recursión infinita en la política y
-- el query falla con 500. No es tabla inexistente (eso sería 404) ni
-- RLS vacío (eso sería 200 con []).
--
-- EL ARREGLO (mismo patrón que `is_admin()` en 001_base.sql):
-- funciones SECURITY DEFINER que comprueban la pertenencia SIN RLS
-- (corren como dueño y no recursan) y políticas que las usan.
--
-- El mismo anti-patrón estaba en la política que creó 011 para
-- `community_members` (su segunda rama consultaba
-- `public.community_members` dentro de una política SOBRE
-- `community_members`): también se reescribe aquí, y 011 ya lleva
-- la versión corregida para quien la corra después de esta.
--
-- Revisión completa de 001–011: las demás políticas solo consultan
-- OTRAS tablas (posts, teams, rooms, communities, community_members
-- desde community_posts/community_messages, etc.) o usan
-- `auth.uid()` / `public.is_admin()`, así que no recursan.
-- 008 NO reintroduce el bug: solo toca políticas INSERT (sobre
-- conversations/communities/teams, tablas distintas).
--
-- Todo idempotente: CREATE OR REPLACE en funciones y DROP POLICY IF
-- EXISTS + CREATE POLICY; se puede volver a correr sin romper nada.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. ¿El usuario actual es miembro de esta conversación?
-- SECURITY DEFINER: lee conversation_participants sin RLS, así que la
-- política que la llama no se vuelve a evaluar a sí misma.
-- STABLE + SET search_path = public (mismo patrón que is_admin()).
-- auth.uid() sigue siendo el del usuario que llama (lee el JWT).
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_conversation_member(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversation_participants
    WHERE conversation_id = p_conversation_id AND user_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.is_conversation_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_conversation_member(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. ¿El usuario actual es miembro de esta comunidad? (misma idea;
-- la política de community_members también la leen anónimos, así que
-- la función se concede a anon y authenticated: con auth.uid() NULL
-- el EXISTS es falso y no se filtra nada de más.)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_community_member(p_community_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.community_members
    WHERE community_id = p_community_id AND user_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.is_community_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_community_member(uuid) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Participantes de DM: la rama "soy miembro de la conversación"
-- ya no se consulta a sí misma; usa la función. Semántica idéntica
-- a 003: veo mis propias filas, o las de conversaciones de las que
-- soy miembro.
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS conversation_participants_select_participant
  ON public.conversation_participants;
CREATE POLICY conversation_participants_select_participant
  ON public.conversation_participants
  FOR SELECT TO authenticated USING (
    user_id = auth.uid() OR public.is_conversation_member(conversation_id)
  );

-- ----------------------------------------------------------------------------
-- 4. Miembros de comunidad: la rama "soy miembro" ya no se consulta
-- a sí misma; usa la función. Semántica idéntica a 011: se ven los
-- miembros si la comunidad es pública, o si quien lee es miembro
-- o creador. (011 ya lleva esta misma versión corregida; esto cubre
-- a quien ya hubiera corrido la 011 anterior.)
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS community_members_select_public_or_member
  ON public.community_members;
CREATE POLICY community_members_select_public_or_member
  ON public.community_members
  FOR SELECT TO anon, authenticated USING (
    EXISTS (SELECT 1 FROM public.communities c
            WHERE c.id = community_members.community_id AND c.is_public)
    OR public.is_community_member(community_members.community_id)
    OR EXISTS (SELECT 1 FROM public.communities c
               WHERE c.id = community_members.community_id
                 AND c.created_by = auth.uid())
  );

-- ============================================================================
-- Fin de 012_mensajes_rls.sql — sin tablas nuevas, sin datos de ejemplo.
-- Verificación (SQL Editor, después de aplicar; como usuario normal):
--   SELECT conversation_id FROM public.conversation_participants
--     WHERE user_id = auth.uid();
--   --> debe devolver [] (o sus conversaciones), NO un error 500.
--   SELECT * FROM public.community_members LIMIT 1;
--   --> debe devolver filas (públicas) o [], NO un error 500.
-- ============================================================================
