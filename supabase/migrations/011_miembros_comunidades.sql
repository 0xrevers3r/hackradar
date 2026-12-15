-- 011 — Miembros de comunidades privadas: no enumerables.
-- Revisión de seguridad 2026-12-09 (la revisión de seguridad, Baja).
-- La política anterior (003_rls.sql, `community_members_select_public`,
-- USING (true)) permitía leer la lista de miembros de CUALQUIER
-- comunidad, también privada, aunque el muro y el chat de las
-- privadas sí exigen ser miembro. La nueva política solo muestra
-- miembros si la comunidad es pública, o si quien lee es miembro
-- o creador de esa comunidad. Las comunidades públicas no cambian.
-- Aplicar después de 001-010, en el SQL Editor de Supabase.
--
-- CORRECCIÓN 2026-12-09 (migración 012): la primera versión de esta
-- política tenía el mismo anti-patrón que rompió Mensajes — su
-- segunda rama consultaba `public.community_members` dentro de una
-- política SOBRE `community_members`, y PostgreSQL lo rechaza con
-- recursión infinita (HTTP 500 al listar miembros). La rama "soy
-- miembro" ahora usa la función SECURITY DEFINER
-- `public.is_community_member()` (definida aquí mismo, igual que en
-- 012, para que esta migración sea autocontenida se corra en el
-- orden que se corra). Semántica idéntica a la versión anterior.

-- Función de pertenencia a una comunidad (sin RLS: SECURITY DEFINER,
-- mismo patrón que is_admin() en 001_base.sql). Se define aquí para
-- que 011 no dependa de 012; 012 la vuelve a crear igual
-- (CREATE OR REPLACE), así que el orden 011↔012 no importa.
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

DROP POLICY IF EXISTS community_members_select_public ON public.community_members;

CREATE POLICY community_members_select_public_or_member ON public.community_members
  FOR SELECT TO anon, authenticated USING (
    EXISTS (SELECT 1 FROM public.communities c
            WHERE c.id = community_members.community_id AND c.is_public)
    OR public.is_community_member(community_members.community_id)
    OR EXISTS (SELECT 1 FROM public.communities c
               WHERE c.id = community_members.community_id
                 AND c.created_by = auth.uid())
  );
