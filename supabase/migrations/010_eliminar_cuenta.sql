-- ============================================================================
-- HackRadar — migración 010: eliminación de cuenta (baja real en el servidor)
--
-- Aplicar DESPUÉS de 001–009, en el SQL Editor de Supabase, en orden.
-- Idempotente: todo usa IF NOT EXISTS / DROP POLICY IF EXISTS, se puede
-- volver a ejecutar sin romper nada.
--
-- Contenido:
-- 1. Tabla `account_deletion_requests`: solicitudes de baja que el
--    servidor no pudo completar solo. La ruta `/api/account/delete`
--    borra siempre los datos del usuario en las tablas; para borrar
--    el usuario de Auth hace falta la service_role key en el servidor
--    (variable SUPABASE_SERVICE_ROLE_KEY en Vercel). Si esa clave no
--    está configurada, la ruta deja aquí la solicitud (estado
--    'pendiente') para que el administrador borre el acceso desde el
--    panel de Supabase (Authentication → Users) y limpie lo que
--    quedara. `user_id` NO tiene clave foránea a `auth.users`: la
--    solicitud debe sobrevivir al borrado del usuario para que quede
--    constancia de que se procesó.
-- 2. Políticas DELETE propias que faltaban en 003/006/009, para que el
--    dueño de los datos pueda borrarlos también desde el cliente
--    (la ruta sin service_role borra con la sesión del usuario y RLS):
--    follows (lado del seguido), hackathon_results, referrals,
--    redemptions, activity_days, legal_acceptances, reel_views y
--    training_profiles.
--
-- Lo que NO se añade a propósito (la ruta usa service_role cuando la
-- hay y borra esas filas sin necesitar política de cliente):
-- - `ctf_solves`: sin DELETE por diseño en 003 ("una solución no se
--   deshace"); el borrado de cuenta no es deshacer una solución a mano.
-- - `audit_log`: registro de solo añadir (005); al borrar el usuario
--   de Auth, `user_id` pasa a NULL (ON DELETE SET NULL) y el evento
--   queda anónimo.
-- - `subscriptions` y `payment_events`: comprobantes de pago; la ruta
--   borra la suscripción con service_role y `payment_events.user_id`
--   pasa a NULL (ON DELETE SET NULL) para conservar el comprobante
--   sin identificar al usuario.
-- - `training_progress` y `training_attempts`: solo las escribe el
--   servidor (009), sin políticas de cliente; la ruta las borra con
--   service_role.
-- - Contenido oficial sin dueño personal (`guides`, `hackathons`,
--   `opportunities`, `training_courses`): lo creado por el usuario
--   queda publicado y su autor pasa a NULL (ON DELETE SET NULL).
-- - `room_tasks` como asignado: solo el creador borra la tarea (003);
--   la asignación se pone a NULL al borrar el usuario.
--
-- Nota de cascadas: casi todas las referencias a usuarios son
-- `REFERENCES auth.users (id) ON DELETE CASCADE`, así que al borrar
-- el usuario de Auth se borran en cascada perfil, publicaciones,
-- comentarios, reacciones, seguimientos, equipos, salas, mensajes,
-- progreso y demás. Las eliminaciones explícitas de la ruta existen
-- para el caso sin service_role, donde el usuario de Auth NO se
-- borra y hay que limpiar las tablas una a una.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Solicitudes de baja pendientes de procesar por el administrador
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.account_deletion_requests (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL, -- sin FK: sobrevive al borrado del usuario
  email        TEXT NOT NULL DEFAULT '',
  handle       TEXT NOT NULL DEFAULT '',
  status       VARCHAR(32) NOT NULL DEFAULT 'pendiente', -- pendiente | procesada | descartada
  detail       JSONB NOT NULL DEFAULT '{}'::jsonb, -- p. ej. { "pending_tables": ["ctf_solves"], "reason": "sin service_role" }
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  CHECK (status IN ('pendiente', 'procesada', 'descartada'))
);

CREATE INDEX IF NOT EXISTS account_deletion_requests_user_idx
  ON public.account_deletion_requests (user_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS account_deletion_requests_status_idx
  ON public.account_deletion_requests (status, requested_at);

ALTER TABLE public.account_deletion_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_deletion_requests_insert_own ON public.account_deletion_requests;
CREATE POLICY account_deletion_requests_insert_own ON public.account_deletion_requests
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS account_deletion_requests_select_own_or_admin ON public.account_deletion_requests;
CREATE POLICY account_deletion_requests_select_own_or_admin ON public.account_deletion_requests
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS account_deletion_requests_update_admin ON public.account_deletion_requests;
CREATE POLICY account_deletion_requests_update_admin ON public.account_deletion_requests
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Sin política DELETE para el cliente: la solicitud solo la cierra el
-- administrador (o se borra desde el panel de Supabase).

-- ----------------------------------------------------------------------------
-- 2. Políticas DELETE propias que faltaban
-- ----------------------------------------------------------------------------

-- Un usuario puede quitarse como seguido (borrar a un seguidor): en
-- 003 solo el seguidor podía borrar la fila.
DROP POLICY IF EXISTS follows_delete_following ON public.follows;
CREATE POLICY follows_delete_following ON public.follows
  FOR DELETE TO authenticated USING (following_id = auth.uid());

-- El dueño de un resultado de hackatón puede borrarlo (en 003 solo
-- el admin podía).
DROP POLICY IF EXISTS hackathon_results_delete_own ON public.hackathon_results;
CREATE POLICY hackathon_results_delete_own ON public.hackathon_results
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- Referidos: el referente o el referido pueden borrar la fila.
DROP POLICY IF EXISTS referrals_delete_involved ON public.referrals;
CREATE POLICY referrals_delete_involved ON public.referrals
  FOR DELETE TO authenticated USING (referrer_id = auth.uid() OR referred_id = auth.uid());

-- Canjes de puntos propios.
DROP POLICY IF EXISTS redemptions_delete_own ON public.redemptions;
CREATE POLICY redemptions_delete_own ON public.redemptions
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- Días de actividad (racha) propios.
DROP POLICY IF EXISTS activity_days_delete_own ON public.activity_days;
CREATE POLICY activity_days_delete_own ON public.activity_days
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- Aceptaciones de documentos legales propias.
DROP POLICY IF EXISTS legal_acceptances_delete_own ON public.legal_acceptances;
CREATE POLICY legal_acceptances_delete_own ON public.legal_acceptances
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- Vistas de reels propias (en 003 solo se podía registrar la vista).
DROP POLICY IF EXISTS reel_views_delete_own ON public.reel_views;
CREATE POLICY reel_views_delete_own ON public.reel_views
  FOR DELETE TO authenticated USING (viewer_id = auth.uid());

-- Perfil de aprendizaje (nivel y objetivos del onboarding) propio.
DROP POLICY IF EXISTS training_profiles_delete_own ON public.training_profiles;
CREATE POLICY training_profiles_delete_own ON public.training_profiles
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- ============================================================================
-- Fin de 010_eliminar_cuenta.sql
-- ============================================================================
