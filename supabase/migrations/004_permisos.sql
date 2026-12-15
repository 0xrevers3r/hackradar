-- ============================================================================
-- HackRadar — migración 004: permisos de dueño (Fase 4).
--
-- Huecos encontrados al auditar 003_rls.sql contra el modelo de
-- permisos de la app (solo quien creó un recurso ve sus controles de
-- edición/borrado):
--
-- 1. `hackathons` NO tenía columna de creador y su única política de
--    escritura era `hackathons_write_admin` (FOR ALL, solo admin).
--    Eso contradice la regla de negocio documentada en Planes
--    (Básico: "Crear y publicar hackatones") y el modelo de la Fase 4
--    (el organizador —quien creó el hackatón— edita equipos,
--    resultado y borrado). Se añade `created_by` y se sustituye la
--    política por INSERT/UPDATE/DELETE de creador o admin.
-- 2. `guide_step_progress` no tenía política UPDATE: marcar o
--    desmarcar un paso de una guía (su propio avance) quedaba
--    bloqueado; solo existían INSERT y DELETE.
-- 3. `hackathon_results` permitía INSERT y UPDATE propios pero el
--    DELETE era solo de admin: quien registra su resultado no podía
--    borrarlo. Se añade DELETE propio o admin.
-- 4. `company_requests` (formulario público de contacto) no tenía
--    DELETE: el admin no podía borrar solicitudes atendidas o spam.
--
-- Todo lo demás ya validaba dueño en UPDATE/DELETE en 003 (posts,
-- comentarios, equipos, salas, retos CTF, hallazgos CVE, páginas,
-- comunidades, colecciones, historias, reels, mensajes y resto).
-- No se tocan las migraciones 001–003.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Hackatones: columna de creador + políticas de creador o admin
-- ----------------------------------------------------------------------------

ALTER TABLE public.hackathons
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users (id) ON DELETE SET NULL;

DROP POLICY IF EXISTS hackathons_write_admin ON public.hackathons;

CREATE POLICY hackathons_insert_creator ON public.hackathons
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
CREATE POLICY hackathons_update_creator_or_admin ON public.hackathons
  FOR UPDATE TO authenticated USING (created_by = auth.uid() OR public.is_admin())
  WITH CHECK (created_by = auth.uid() OR public.is_admin());
CREATE POLICY hackathons_delete_creator_or_admin ON public.hackathons
  FOR DELETE TO authenticated USING (created_by = auth.uid() OR public.is_admin());

-- ----------------------------------------------------------------------------
-- 2. Avance en guías: cada uno actualiza solo el suyo
-- ----------------------------------------------------------------------------

CREATE POLICY guide_step_progress_update_own ON public.guide_step_progress
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 3. Resultados de hackatón: quien lo registró puede borrarlo
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS hackathon_results_delete_admin ON public.hackathon_results;

CREATE POLICY hackathon_results_delete_own_or_admin ON public.hackathon_results
  FOR DELETE TO authenticated USING (user_id = auth.uid() OR public.is_admin());

-- ----------------------------------------------------------------------------
-- 4. Solicitudes de empresas: el admin puede borrarlas
-- ----------------------------------------------------------------------------

CREATE POLICY company_requests_delete_admin ON public.company_requests
  FOR DELETE TO authenticated USING (public.is_admin());

-- ============================================================================
-- Fin de 004_permisos.sql
-- ============================================================================
