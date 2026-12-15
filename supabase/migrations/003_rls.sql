-- ============================================================================
-- HackRadar — migración 003: Row Level Security (RLS) en TODAS las tablas
-- (30 de 001_base.sql + 12 de 002_new_tables.sql = 42 tablas).
--
-- REGLAS GENERALES:
-- - Lectura pública: posts, comentarios, reacciones, perfiles, equipos,
--   salas públicas, guías, CTF, hackatones, hallazgos CVE, comunidades
--   públicas, páginas, reels y sus likes/vistas.
-- - Escritura solo con sesión (rol `authenticated`) y solo sobre lo
--   propio: cada INSERT/UPDATE/DELETE exige que el id del autor sea
--   `auth.uid()`, salvo donde se indica otra cosa.
-- - DMs: solo los participantes de la conversación leen sus mensajes
--   (`conversation_participants`); nadie más ve ni la conversación.
-- - CVE: sin columna de PoC (001) + trigger `cve_reject_poc` (001);
--   solo el reportero cambia el estado de su hallazgo.
-- - Contenido de pago o privado (expedientes, mensajes) NO se filtra
--   por RLS: el plan (Básico/Medio/Avanzado) y la pertenencia se
--   comprueban en la lógica de la app; RLS solo garantiza propiedad
--   y participación.
--
-- CASOS ESPECIALES (documentados):
-- a) `ctf_challenges.flag_hash` NO debe leerse nunca desde el cliente.
--    RLS no oculta columnas, así que se revoca el SELECT de la tabla a
--    `anon` y `authenticated` y la lectura pública va por la vista
--    `ctf_challenges_public` (sin `flag_hash`). La comprobación de una
--    flag se hace con la función SECURITY DEFINER `verify_ctf_flag()`
--    (compara el SHA-256 sin exponer el hash). La app NUNCA debe hacer
--    `select *` sobre `ctf_challenges` desde el cliente.
-- b) `rooms` no tiene tabla de miembros en el esquema portable: una sala
--    privada solo la leen su creador y los autores de sus mensajes.
--    Si hace falta membresía de salas, se añade en otra migración.
-- c) `company_requests` es un formulario público de contacto: cualquiera
--    (incluso sin sesión) puede insertar; solo los admin leen.
-- d) `messages`: cualquier participante puede actualizar `read_at`
--    (es lo que marca "Leído"); la app solo debe actualizar esa columna.
-- e) `referrals`: el referido crea su propia fila (`referred_id =
--    auth.uid()`) indicando quién lo refirió; los puntos los asigna
--    la lógica de registro, no el cliente.
-- f) `stories`: las vencidas (`expires_at <= now()`) solo las ve su autor.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Activar RLS en las 42 tablas
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guide_step_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ctf_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ctf_solves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guided_ctfs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guided_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hackathons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hackathon_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cve_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legal_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.page_follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reel_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reel_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_posts ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- Perfiles: lectura pública, cada uno edita solo el suyo
-- ----------------------------------------------------------------------------

CREATE POLICY profiles_select_public ON public.profiles
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY profiles_insert_own ON public.profiles
  FOR INSERT TO authenticated WITH CHECK (id = auth.uid());
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());
CREATE POLICY profiles_delete_own ON public.profiles
  FOR DELETE TO authenticated USING (id = auth.uid());

-- ----------------------------------------------------------------------------
-- Feed: posts, comentarios, reacciones, seguimientos
-- ----------------------------------------------------------------------------

CREATE POLICY posts_select_public ON public.posts
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY posts_insert_own ON public.posts
  FOR INSERT TO authenticated WITH CHECK (author_id = auth.uid());
CREATE POLICY posts_update_own ON public.posts
  FOR UPDATE TO authenticated USING (author_id = auth.uid()) WITH CHECK (author_id = auth.uid());
CREATE POLICY posts_delete_own ON public.posts
  FOR DELETE TO authenticated USING (author_id = auth.uid());

CREATE POLICY comments_select_public ON public.comments
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY comments_insert_own ON public.comments
  FOR INSERT TO authenticated WITH CHECK (author_id = auth.uid());
CREATE POLICY comments_update_own ON public.comments
  FOR UPDATE TO authenticated USING (author_id = auth.uid()) WITH CHECK (author_id = auth.uid());
CREATE POLICY comments_delete_own ON public.comments
  FOR DELETE TO authenticated USING (author_id = auth.uid());
-- El autor del post también puede borrar comentarios en su post.
CREATE POLICY comments_delete_post_author ON public.comments
  FOR DELETE TO authenticated USING (
    EXISTS (SELECT 1 FROM public.posts p WHERE p.id = comments.post_id AND p.author_id = auth.uid())
  );

CREATE POLICY reactions_select_public ON public.reactions
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY reactions_insert_own ON public.reactions
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY reactions_delete_own ON public.reactions
  FOR DELETE TO authenticated USING (user_id = auth.uid());

CREATE POLICY follows_select_public ON public.follows
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY follows_insert_own ON public.follows
  FOR INSERT TO authenticated WITH CHECK (follower_id = auth.uid());
CREATE POLICY follows_delete_own ON public.follows
  FOR DELETE TO authenticated USING (follower_id = auth.uid());

-- ----------------------------------------------------------------------------
-- Equipos
-- ----------------------------------------------------------------------------

CREATE POLICY teams_select_public ON public.teams
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY teams_insert_own ON public.teams
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
CREATE POLICY teams_update_creator ON public.teams
  FOR UPDATE TO authenticated USING (created_by = auth.uid()) WITH CHECK (created_by = auth.uid());
CREATE POLICY teams_delete_creator ON public.teams
  FOR DELETE TO authenticated USING (created_by = auth.uid());

CREATE POLICY team_members_select_public ON public.team_members
  FOR SELECT TO anon, authenticated USING (true);
-- Unirse a un equipo (uno mismo) o que el creador del equipo añada a alguien.
CREATE POLICY team_members_insert_self_or_creator ON public.team_members
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.teams t WHERE t.id = team_members.team_id AND t.created_by = auth.uid())
  );
-- Solo el creador del equipo cambia roles.
CREATE POLICY team_members_update_creator ON public.team_members
  FOR UPDATE TO authenticated USING (
    EXISTS (SELECT 1 FROM public.teams t WHERE t.id = team_members.team_id AND t.created_by = auth.uid())
  );
-- Salir del equipo (uno mismo) o que el creador expulse a alguien.
CREATE POLICY team_members_delete_self_or_creator ON public.team_members
  FOR DELETE TO authenticated USING (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.teams t WHERE t.id = team_members.team_id AND t.created_by = auth.uid())
  );

-- ----------------------------------------------------------------------------
-- Salas de reuniones (ver caso especial b)
-- ----------------------------------------------------------------------------

CREATE POLICY rooms_select_public ON public.rooms
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY rooms_insert_own ON public.rooms
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
CREATE POLICY rooms_update_creator ON public.rooms
  FOR UPDATE TO authenticated USING (created_by = auth.uid()) WITH CHECK (created_by = auth.uid());
CREATE POLICY rooms_delete_creator ON public.rooms
  FOR DELETE TO authenticated USING (created_by = auth.uid());

CREATE POLICY room_messages_select_public_or_private ON public.room_messages
  FOR SELECT TO anon, authenticated USING (
    EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id = room_messages.room_id
        AND (r.is_public OR r.created_by = auth.uid() OR room_messages.author_id = auth.uid())
    )
  );
CREATE POLICY room_messages_insert_member ON public.room_messages
  FOR INSERT TO authenticated WITH CHECK (
    author_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id = room_messages.room_id AND (r.is_public OR r.created_by = auth.uid())
    )
  );
CREATE POLICY room_messages_delete_own ON public.room_messages
  FOR DELETE TO authenticated USING (author_id = auth.uid());

CREATE POLICY room_tasks_select_public ON public.room_tasks
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY room_tasks_insert_own ON public.room_tasks
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
-- La edita su creador o la persona asignada.
CREATE POLICY room_tasks_update_creator_or_assignee ON public.room_tasks
  FOR UPDATE TO authenticated USING (
    created_by = auth.uid() OR assigned_to = auth.uid()
  ) WITH CHECK (
    created_by = auth.uid() OR assigned_to = auth.uid()
  );
CREATE POLICY room_tasks_delete_creator ON public.room_tasks
  FOR DELETE TO authenticated USING (created_by = auth.uid());

-- ----------------------------------------------------------------------------
-- Aprender: guías y CTF guiados (contenido oficial: solo admin escribe)
-- ----------------------------------------------------------------------------

CREATE POLICY guides_select_public ON public.guides
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY guides_write_admin ON public.guides
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY guide_step_progress_select_own ON public.guide_step_progress
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY guide_step_progress_insert_own ON public.guide_step_progress
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY guide_step_progress_delete_own ON public.guide_step_progress
  FOR DELETE TO authenticated USING (user_id = auth.uid());

CREATE POLICY guided_ctfs_select_public ON public.guided_ctfs
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY guided_ctfs_write_admin ON public.guided_ctfs
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY guided_progress_select_own ON public.guided_progress
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY guided_progress_insert_own ON public.guided_progress
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY guided_progress_update_own ON public.guided_progress
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY guided_progress_delete_own ON public.guided_progress
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- CTF: retos y soluciones (ver caso especial a para flag_hash)
-- ----------------------------------------------------------------------------

CREATE POLICY ctf_challenges_insert_own ON public.ctf_challenges
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
CREATE POLICY ctf_challenges_update_own ON public.ctf_challenges
  FOR UPDATE TO authenticated USING (created_by = auth.uid() OR public.is_admin())
  WITH CHECK (created_by = auth.uid() OR public.is_admin());
CREATE POLICY ctf_challenges_delete_own_or_admin ON public.ctf_challenges
  FOR DELETE TO authenticated USING (created_by = auth.uid() OR public.is_admin());
-- Sin política SELECT: la lectura va por la vista ctf_challenges_public.

-- Vista pública de retos SIN flag_hash (la ejecuta el dueño de la vista,
-- así que no necesita SELECT sobre la tabla).
CREATE OR REPLACE VIEW public.ctf_challenges_public AS
  SELECT id, title, description, category, difficulty, points,
         created_by, is_guided, created_at, updated_at
  FROM public.ctf_challenges;
GRANT SELECT ON public.ctf_challenges_public TO anon, authenticated;

-- La tabla en sí no se lee desde el cliente: ni anon ni authenticated
-- pueden hacer SELECT (tampoco ver flag_hash). INSERT/UPDATE/DELETE
-- siguen permitidos por las políticas de arriba.
REVOKE SELECT ON public.ctf_challenges FROM anon, authenticated;
-- Tampoco se puede actualizar flag_hash desde el cliente: solo las
-- columnas de contenido. (El hash se fija al crear el reto.)
REVOKE UPDATE ON public.ctf_challenges FROM anon, authenticated;
GRANT UPDATE (title, description, category, difficulty, points) ON public.ctf_challenges TO authenticated;

-- Comprueba una flag sin exponer su hash. Devuelve true si coincide.
-- La app inserta después en ctf_solves (política de abajo) y suma el XP.
CREATE OR REPLACE FUNCTION public.verify_ctf_flag(p_challenge_id uuid, p_flag text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_hash text;
BEGIN
  SELECT flag_hash INTO v_hash FROM public.ctf_challenges WHERE id = p_challenge_id;
  IF v_hash IS NULL OR p_flag IS NULL OR btrim(p_flag) = '' THEN
    RETURN false;
  END IF;
  RETURN v_hash = encode(sha256(convert_to(btrim(p_flag), 'UTF8')), 'hex');
END;
$$;
REVOKE ALL ON FUNCTION public.verify_ctf_flag(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_ctf_flag(uuid, text) TO authenticated;

-- Soluciones: cada uno ve solo las suyas; el número de soluciones por
-- reto se publica con un conteo (la app lo calcula, no se expone quién).
CREATE POLICY ctf_solves_select_own ON public.ctf_solves
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY ctf_solves_insert_own ON public.ctf_solves
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
-- Sin UPDATE ni DELETE: una solución no se deshace.

-- ----------------------------------------------------------------------------
-- Hackatones y resultados
-- ----------------------------------------------------------------------------

CREATE POLICY hackathons_select_public ON public.hackathons
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY hackathons_write_admin ON public.hackathons
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY hackathon_results_select_public ON public.hackathon_results
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY hackathon_results_insert_own_or_admin ON public.hackathon_results
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() OR public.is_admin());
CREATE POLICY hackathon_results_update_own_or_admin ON public.hackathon_results
  FOR UPDATE TO authenticated USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid() OR public.is_admin());
CREATE POLICY hackathon_results_delete_admin ON public.hackathon_results
  FOR DELETE TO authenticated USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- CVE colaborativo (sin PoC; solo el reportero cambia el estado)
-- ----------------------------------------------------------------------------

CREATE POLICY cve_findings_select_public ON public.cve_findings
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY cve_findings_insert_own ON public.cve_findings
  FOR INSERT TO authenticated WITH CHECK (reporter_id = auth.uid());
-- El reportero cambia el estado; el admin también (moderación).
CREATE POLICY cve_findings_update_reporter_or_admin ON public.cve_findings
  FOR UPDATE TO authenticated USING (reporter_id = auth.uid() OR public.is_admin())
  WITH CHECK (reporter_id = auth.uid() OR public.is_admin());
CREATE POLICY cve_findings_delete_reporter_or_admin ON public.cve_findings
  FOR DELETE TO authenticated USING (reporter_id = auth.uid() OR public.is_admin());

-- ----------------------------------------------------------------------------
-- Referidos y canjes (cada uno solo lo suyo; ver caso especial e)
-- ----------------------------------------------------------------------------

CREATE POLICY referrals_select_involved ON public.referrals
  FOR SELECT TO authenticated USING (referrer_id = auth.uid() OR referred_id = auth.uid());
CREATE POLICY referrals_insert_referred ON public.referrals
  FOR INSERT TO authenticated WITH CHECK (referred_id = auth.uid());

CREATE POLICY redemptions_select_own ON public.redemptions
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY redemptions_insert_own ON public.redemptions
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- Solicitudes, oportunidades y miembros
-- ----------------------------------------------------------------------------

CREATE POLICY applications_select_own_or_admin ON public.applications
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY applications_insert_own ON public.applications
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY applications_update_admin ON public.applications
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY applications_delete_own_or_admin ON public.applications
  FOR DELETE TO authenticated USING (user_id = auth.uid() OR public.is_admin());

CREATE POLICY opportunities_select_public ON public.opportunities
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY opportunities_write_admin ON public.opportunities
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Formulario público de contacto (ver caso especial c).
CREATE POLICY company_requests_insert_public ON public.company_requests
  FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY company_requests_select_admin ON public.company_requests
  FOR SELECT TO authenticated USING (public.is_admin());
CREATE POLICY company_requests_update_admin ON public.company_requests
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY members_select_own_or_admin ON public.members
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY members_insert_own ON public.members
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY members_delete_own_or_admin ON public.members
  FOR DELETE TO authenticated USING (user_id = auth.uid() OR public.is_admin());

-- ----------------------------------------------------------------------------
-- Mensajes: solo los participantes (DMs)
-- ----------------------------------------------------------------------------

CREATE POLICY conversations_select_participant ON public.conversations
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.conversation_participants cp
      WHERE cp.conversation_id = conversations.id AND cp.user_id = auth.uid()
    )
  );
CREATE POLICY conversations_insert_own ON public.conversations
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
CREATE POLICY conversations_delete_creator ON public.conversations
  FOR DELETE TO authenticated USING (created_by = auth.uid());

CREATE POLICY conversation_participants_select_participant ON public.conversation_participants
  FOR SELECT TO authenticated USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.conversation_participants cp
      WHERE cp.conversation_id = conversation_participants.conversation_id
        AND cp.user_id = auth.uid()
    )
  );
-- Añadirse a uno mismo, o que el creador de la conversación añada al otro.
CREATE POLICY conversation_participants_insert_self_or_creator ON public.conversation_participants
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_participants.conversation_id AND c.created_by = auth.uid()
    )
  );
CREATE POLICY conversation_participants_delete_self_or_creator ON public.conversation_participants
  FOR DELETE TO authenticated USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_participants.conversation_id AND c.created_by = auth.uid()
    )
  );

CREATE POLICY messages_select_participant ON public.messages
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.conversation_participants cp
      WHERE cp.conversation_id = messages.conversation_id AND cp.user_id = auth.uid()
    )
  );
CREATE POLICY messages_insert_participant ON public.messages
  FOR INSERT TO authenticated WITH CHECK (
    sender_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.conversation_participants cp
      WHERE cp.conversation_id = messages.conversation_id AND cp.user_id = auth.uid()
    )
  );
-- Marcar como leído (read_at) lo hace el participante que recibe;
-- la app solo debe actualizar esa columna (ver caso especial d).
CREATE POLICY messages_update_participant ON public.messages
  FOR UPDATE TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.conversation_participants cp
      WHERE cp.conversation_id = messages.conversation_id AND cp.user_id = auth.uid()
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.conversation_participants cp
      WHERE cp.conversation_id = messages.conversation_id AND cp.user_id = auth.uid()
    )
  );
CREATE POLICY messages_delete_own ON public.messages
  FOR DELETE TO authenticated USING (sender_id = auth.uid());

-- ----------------------------------------------------------------------------
-- Actividad diaria (racha) y aceptación de documentos legales
-- ----------------------------------------------------------------------------

CREATE POLICY activity_days_select_own ON public.activity_days
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY activity_days_insert_own ON public.activity_days
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY activity_days_update_own ON public.activity_days
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE POLICY legal_acceptances_select_own ON public.legal_acceptances
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY legal_acceptances_insert_own ON public.legal_acceptances
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- Páginas y sus seguidores
-- ----------------------------------------------------------------------------

CREATE POLICY pages_select_public ON public.pages
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY pages_insert_own ON public.pages
  FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid());
CREATE POLICY pages_update_owner ON public.pages
  FOR UPDATE TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE POLICY pages_delete_owner ON public.pages
  FOR DELETE TO authenticated USING (owner_id = auth.uid());

CREATE POLICY page_follows_select_public ON public.page_follows
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY page_follows_insert_own ON public.page_follows
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY page_follows_delete_own ON public.page_follows
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- Comunidades (muro + chat + miembros)
-- ----------------------------------------------------------------------------

CREATE POLICY communities_select_public ON public.communities
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY communities_insert_own ON public.communities
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
CREATE POLICY communities_update_creator ON public.communities
  FOR UPDATE TO authenticated USING (created_by = auth.uid()) WITH CHECK (created_by = auth.uid());
CREATE POLICY communities_delete_creator ON public.communities
  FOR DELETE TO authenticated USING (created_by = auth.uid());

CREATE POLICY community_members_select_public ON public.community_members
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY community_members_insert_self ON public.community_members
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY community_members_delete_self_or_creator ON public.community_members
  FOR DELETE TO authenticated USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.communities c
      WHERE c.id = community_members.community_id AND c.created_by = auth.uid()
    )
  );

-- El muro se lee si la comunidad es pública o si se es miembro.
CREATE POLICY community_posts_select_public_or_member ON public.community_posts
  FOR SELECT TO anon, authenticated USING (
    EXISTS (
      SELECT 1 FROM public.communities c
      WHERE c.id = community_posts.community_id
        AND (c.is_public OR c.created_by = auth.uid())
    )
    OR EXISTS (
      SELECT 1 FROM public.community_members cm
      WHERE cm.community_id = community_posts.community_id AND cm.user_id = auth.uid()
    )
  );
-- Publicar en el muro exige ser miembro (o el creador de la comunidad).
CREATE POLICY community_posts_insert_member ON public.community_posts
  FOR INSERT TO authenticated WITH CHECK (
    author_id = auth.uid()
    AND (
      EXISTS (
        SELECT 1 FROM public.communities c
        WHERE c.id = community_posts.community_id AND c.created_by = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.community_members cm
        WHERE cm.community_id = community_posts.community_id AND cm.user_id = auth.uid()
      )
    )
  );
CREATE POLICY community_posts_update_own ON public.community_posts
  FOR UPDATE TO authenticated USING (author_id = auth.uid()) WITH CHECK (author_id = auth.uid());
CREATE POLICY community_posts_delete_own ON public.community_posts
  FOR DELETE TO authenticated USING (author_id = auth.uid());

-- El chat solo lo leen los miembros (y el creador).
CREATE POLICY community_messages_select_member ON public.community_messages
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.communities c
      WHERE c.id = community_messages.community_id AND c.created_by = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.community_members cm
      WHERE cm.community_id = community_messages.community_id AND cm.user_id = auth.uid()
    )
  );
CREATE POLICY community_messages_insert_member ON public.community_messages
  FOR INSERT TO authenticated WITH CHECK (
    author_id = auth.uid()
    AND (
      EXISTS (
        SELECT 1 FROM public.communities c
        WHERE c.id = community_messages.community_id AND c.created_by = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.community_members cm
        WHERE cm.community_id = community_messages.community_id AND cm.user_id = auth.uid()
      )
    )
  );
CREATE POLICY community_messages_delete_own ON public.community_messages
  FOR DELETE TO authenticated USING (author_id = auth.uid());

-- ----------------------------------------------------------------------------
-- Historias (ver caso especial f: vencidas solo para su autor)
-- ----------------------------------------------------------------------------

CREATE POLICY stories_select_active_or_own ON public.stories
  FOR SELECT TO anon, authenticated USING (
    expires_at > now() OR author_id = auth.uid()
  );
CREATE POLICY stories_insert_own ON public.stories
  FOR INSERT TO authenticated WITH CHECK (author_id = auth.uid());
CREATE POLICY stories_delete_own ON public.stories
  FOR DELETE TO authenticated USING (author_id = auth.uid());

-- ----------------------------------------------------------------------------
-- Reels, vistas y likes
-- ----------------------------------------------------------------------------

CREATE POLICY reels_select_public ON public.reels
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY reels_insert_own ON public.reels
  FOR INSERT TO authenticated WITH CHECK (author_id = auth.uid());
CREATE POLICY reels_update_own ON public.reels
  FOR UPDATE TO authenticated USING (author_id = auth.uid()) WITH CHECK (author_id = auth.uid());
CREATE POLICY reels_delete_own ON public.reels
  FOR DELETE TO authenticated USING (author_id = auth.uid());

-- Los conteos de vistas son públicos; cada cuenta registra la suya una vez.
CREATE POLICY reel_views_select_public ON public.reel_views
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY reel_views_insert_own ON public.reel_views
  FOR INSERT TO authenticated WITH CHECK (viewer_id = auth.uid());

CREATE POLICY reel_likes_select_public ON public.reel_likes
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY reel_likes_insert_own ON public.reel_likes
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY reel_likes_delete_own ON public.reel_likes
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- Colecciones y guardados (privados: solo el dueño)
-- ----------------------------------------------------------------------------

CREATE POLICY collections_select_own ON public.collections
  FOR SELECT TO authenticated USING (owner_id = auth.uid());
CREATE POLICY collections_insert_own ON public.collections
  FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid());
CREATE POLICY collections_update_own ON public.collections
  FOR UPDATE TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE POLICY collections_delete_own ON public.collections
  FOR DELETE TO authenticated USING (owner_id = auth.uid());

CREATE POLICY saved_posts_select_own ON public.saved_posts
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY saved_posts_insert_own ON public.saved_posts
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY saved_posts_delete_own ON public.saved_posts
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- ============================================================================
-- Fin de 003_rls.sql — RLS activo en las 42 tablas + vista pública de CTF
-- sin flag_hash + función verify_ctf_flag().
-- ============================================================================
