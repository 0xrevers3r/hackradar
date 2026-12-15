-- ============================================================================
-- HackRadar — migración 008: endurecimiento de seguridad (auditoría 2026-12-09)
--
-- Aplicar DESPUÉS de 001–007, en el SQL Editor de Supabase, en orden.
-- Corrige los huecos de autorización que dejó la auditoría de la app
-- (las políticas RLS de 003/004 limitaban la FILA pero no la COLUMNA,
-- y dos INSERT permitían unirse a conversaciones y comunidades
-- privadas ajenas). No crea tablas ni toca datos.
--
-- Contenido:
-- 1. `profiles`: un usuario podía actualizar SU fila con CUALQUIER
--    columna (role, plan, plan_expires_at, xp, points, founder_rank,
--    secret_rank_visible...): auto-promoción a admin y a plan Avanzado
--    con una sola llamada desde el navegador. Ahora INSERT/UPDATE solo
--    permiten las columnas que usa Ajustes (ver
--    `src/components/localProfile.ts`, `localToProfilePayload`) más
--    `secret_rank_visible`. El resto (role, plan, xp, points, etc.)
--    solo lo toca el webhook (service_role) o un admin desde el panel.
--    El trigger `handle_new_user` no se ve afectado: es SECURITY
--    DEFINER y crea el perfil con los privilegios del dueño.
-- 2. `messages`: cualquier participante podía reescribir el contenido
--    (body, sender_id) de CUALQUIER mensaje de la conversación. La app
--    solo actualiza `read_at` (marcar como leído, `ChatThread.tsx`).
--    Ahora UPDATE solo permite esa columna.
-- 3. `conversation_participants`: la rama "añadirse a uno mismo"
--    permitía a CUALQUIER usuario unirse a CUALQUIER conversación
--    (también DMs ajenos) y leer sus mensajes. Ahora solo el creador
--    de la conversación añade participantes (el flujo de la app,
--    `MensajesContent.tsx`, crea la conversación y añade a ambos como
--    creador, así que no se rompe).
-- 4. `community_members`: cualquiera podía unirse a una comunidad
--    PRIVADA y leer su muro/chat, y además auto-darse
--    role='administrador' al unirse. Ahora: unirse por uno mismo solo
--    a comunidades públicas y solo como 'miembro'; el creador sí puede
--    añadirse (o añadir a otros) con cualquier rol.
-- 5. `team_members`: al unirse a un equipo uno mismo se podía poner
--    role='lider'. Ahora: unirse por uno mismo solo como 'miembro';
--    el creador del equipo añade con cualquier rol (al crear el equipo
--    se pone 'lider', `EquiposContent.tsx`).
-- 6. `cve_findings`: un hallazgo se podía insertar ya con
--    status='publicado', saltándose la revisión. Ahora el trigger
--    `cve_reject_poc()` fuerza status='en_revision' en el INSERT
--    (el cambio de estado posterior sigue siendo del reportero o del
--    admin, como diseñó 003).
--
-- Todo es idempotente: REVOKE/GRANT y CREATE OR REPLACE se pueden
-- repetir; las políticas se borran con IF EXISTS antes de recrearse.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. profiles: solo columnas de perfil editables por el usuario
-- ----------------------------------------------------------------------------
-- Columnas que escribe la app (AjustesView → localToProfilePayload):
-- id, display_name, handle, bio, headline, team, city, school, skills,
-- availability, availability_message, status, avatar_color, avatar_url,
-- cover_color, banner_url, account_type, visibility, secret_rank_visible.
-- FUERA: role, xp, points, streak_days, level, rank, founder_rank,
-- plan, plan_expires_at, referral_code, referred_by, created_at,
-- updated_at. Sin estas concesiones, un UPDATE a `role`/`plan` desde
-- el navegador devuelve 42501 (permiso denegado) aunque RLS lo
-- permitiera: hacen falta AMBOS permisos (RLS + concesión de columna).

REVOKE INSERT, UPDATE ON public.profiles FROM authenticated;
GRANT INSERT (
  id, display_name, handle, bio, headline, team, city, school, skills,
  availability, availability_message, status, avatar_color, avatar_url,
  cover_color, banner_url, account_type, visibility, secret_rank_visible
) ON public.profiles TO authenticated;
GRANT UPDATE (
  display_name, handle, bio, headline, team, city, school, skills,
  availability, availability_message, status, avatar_color, avatar_url,
  cover_color, banner_url, account_type, visibility, secret_rank_visible
) ON public.profiles TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. messages: solo se puede actualizar read_at (marcar como leído)
-- ----------------------------------------------------------------------------

REVOKE UPDATE ON public.messages FROM authenticated;
GRANT UPDATE (read_at) ON public.messages TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. conversation_participants: solo el creador añade participantes
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS conversation_participants_insert_self_or_creator
  ON public.conversation_participants;

CREATE POLICY conversation_participants_insert_creator
  ON public.conversation_participants
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_participants.conversation_id
        AND c.created_by = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 4. community_members: unirse solo a comunidades públicas, como miembro
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS community_members_insert_self
  ON public.community_members;

CREATE POLICY community_members_insert_self_public_or_creator
  ON public.community_members
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    AND (
      (
        role = 'miembro'
        AND EXISTS (
          SELECT 1 FROM public.communities c
          WHERE c.id = community_members.community_id AND c.is_public
        )
      )
      OR EXISTS (
        SELECT 1 FROM public.communities c
        WHERE c.id = community_members.community_id
          AND c.created_by = auth.uid()
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 5. team_members: unirse solo como miembro; el creador añade con rol
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS team_members_insert_self_or_creator
  ON public.team_members;

CREATE POLICY team_members_insert_member_or_creator
  ON public.team_members
  FOR INSERT TO authenticated WITH CHECK (
    (user_id = auth.uid() AND role = 'miembro')
    OR EXISTS (
      SELECT 1 FROM public.teams t
      WHERE t.id = team_members.team_id AND t.created_by = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 6. cve_findings: todo hallazgo NACE en_revision (también por INSERT)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cve_reject_poc() RETURNS trigger AS $$
BEGIN
  -- El estado inicial siempre es en_revision: nadie puede insertar
  -- un hallazgo ya publicado y saltarse la revisión humana.
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'en_revision';
  END IF;
  IF NEW.title ~* '(^|\n)[[:space:]]*(poc|proof[- ]of[- ]concept|prueba de concepto)[[:space:]]*:'
     OR NEW.description ~* '(^|\n)[[:space:]]*(poc|proof[- ]of[- ]concept|prueba de concepto)[[:space:]]*:' THEN
    RAISE EXCEPTION 'los PoCs no se aceptan: divulgación responsable (cve_findings)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- Fin de 008_seguridad.sql — sin tablas nuevas, sin datos de ejemplo.
-- Verificación (SQL Editor, después de aplicar):
--   -- 1. Un usuario NO puede subirse el plan ni el rol:
--   --    como usuario normal: update public.profiles set plan='avanzado'
--   --    where id = auth.uid();  --> debe dar 42501 (permiso denegado).
--   --    Y sí puede: update public.profiles set bio='hola' where id = auth.uid();
--   -- 2. Un participante NO puede editar el texto de un mensaje ajeno:
--   --    update public.messages set body='x' where id=<mensaje-de-otro>;
--   --    --> 42501. Sí puede: update ... set read_at=now() ...
--   -- 3. Un usuario NO puede añadirse a una conversación ajena ni a
--   --    una comunidad privada (el INSERT debe fallar por RLS).
--   -- 4. Un hallazgo insertado con status='publicado' nace 'en_revision'.
-- ============================================================================
