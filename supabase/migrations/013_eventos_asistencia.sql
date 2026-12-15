-- ============================================================================
-- HackRadar — migración 013: asistencia a hackatones (Eventos)
--
-- Aplicar DESPUÉS de 001–012, en el SQL Editor de Supabase.
-- Cubre la carencia central de /hackatones: hasta ahora no había
-- tabla de inscripciones, así que "inscrito" no se guardaba en línea.
--
-- Contenido:
-- 1. Tabla `hackathon_attendance`: un usuario confirma asistencia
--    ('asistire') o interés ('interesa') en un hackatón, y puede
--    activar un recordatorio in-app ('remind'). Una fila por usuario
--    y hackatón (UNIQUE). El recordatorio es solo una marca en la
--    fila: NO hay envío de correos ni notificaciones push; la app
--    muestra "Tus próximos eventos" con los días que faltan.
-- 2. RLS: lectura pública (para contar asistentes y listarlos, como
--    `hackathon_results`); INSERT/UPDATE/DELETE solo de la propia
--    fila (user_id = auth.uid()). SIN auto-referencias: ninguna
--    política consulta su propia tabla (la 012 demostró que
--    PostgreSQL rechaza la recursión con HTTP 500).
-- 3. Realtime: la tabla entra en la publicación `supabase_realtime`
--    (mismo patrón que 007) y lleva REPLICA IDENTITY FULL, para que
--    el contador de asistentes se actualice en vivo.
--
-- Todo idempotente: CREATE TABLE/INDEX IF NOT EXISTS, trigger solo
-- si falta, DROP POLICY IF EXISTS antes de cada CREATE POLICY
-- (CREATE POLICY no tiene IF NOT EXISTS). Se puede volver a correr
-- sin romper nada.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabla de asistencia
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.hackathon_attendance (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hackathon_id UUID NOT NULL REFERENCES public.hackathons (id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'asistire',
  remind       BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, hackathon_id),
  CHECK (status IN ('asistire', 'interesa'))
);
CREATE INDEX IF NOT EXISTS hackathon_attendance_hackathon_idx
  ON public.hackathon_attendance (hackathon_id);
CREATE INDEX IF NOT EXISTS hackathon_attendance_user_idx
  ON public.hackathon_attendance (user_id);

-- Trigger updated_at (misma función que el resto de tablas, 001):
-- solo se crea si aún no existe.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'hackathon_attendance_updated_at'
      AND tgrelid = 'public.hackathon_attendance'::regclass
  ) THEN
    CREATE TRIGGER hackathon_attendance_updated_at
      BEFORE UPDATE ON public.hackathon_attendance
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

ALTER TABLE public.hackathon_attendance ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 2. RLS: leer es público; escribir, solo lo propio.
--    (Ninguna política consulta hackathon_attendance: sin recursión.)
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS hackathon_attendance_select_public
  ON public.hackathon_attendance;
CREATE POLICY hackathon_attendance_select_public
  ON public.hackathon_attendance
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS hackathon_attendance_insert_own
  ON public.hackathon_attendance;
CREATE POLICY hackathon_attendance_insert_own
  ON public.hackathon_attendance
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS hackathon_attendance_update_own
  ON public.hackathon_attendance;
CREATE POLICY hackathon_attendance_update_own
  ON public.hackathon_attendance
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS hackathon_attendance_delete_own
  ON public.hackathon_attendance;
CREATE POLICY hackathon_attendance_delete_own
  ON public.hackathon_attendance
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 3. Realtime: contador de asistentes en vivo (mismo patrón que 007).
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'hackathon_attendance'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.hackathon_attendance;
  END IF;
END $$;

ALTER TABLE public.hackathon_attendance REPLICA IDENTITY FULL;

-- ============================================================================
-- Fin de 013_eventos_asistencia.sql — sin datos de ejemplo.
-- Verificación (SQL Editor, después de aplicar):
--   SELECT * FROM public.hackathon_attendance;
--   --> debe devolver [] (sin error). La app crea las filas al
--   pulsar "Asistiré" / "Me interesa" en /hackatones.
-- ============================================================================
