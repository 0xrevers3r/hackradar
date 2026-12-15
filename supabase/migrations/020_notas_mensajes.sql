-- ============================================================================
-- HackRadar — migración 020: notas estilo Instagram + Realtime de
-- mensajes re-afirmado
--
-- Aplicar DESPUÉS de 001–019, en orden. Depende de la 015
-- (is_banned / reject_if_banned). Idempotente: se puede volver a
-- correr sin 42710 (DROP POLICY IF EXISTS antes de cada CREATE
-- POLICY, también las de nombre nuevo; CREATE TABLE IF NOT EXISTS;
-- funciones CREATE OR REPLACE; triggers con DROP IF EXISTS previo).
-- Ninguna política consulta su propia tabla (la recursión da 500,
-- lección de la 012): la visibilidad de notas se comprueba contra
-- `follows`, no contra `notes`.
--
-- NOTAS:
--   - Una nota activa por persona (user_id es la PK): texto corto de
--     máximo 60 caracteres que caduca a las 24 h. La caducidad la
--     fija un trigger en el servidor (como las historias de la 014):
--     el cliente no puede poner una nota eterna ni alargar la suya
--     editando expires_at (el GRANT de UPDATE solo permite `body`).
--     Editar la nota reinicia el plazo de 24 h.
--   - Solo la ven los mutuos (yo sigo a la persona y la persona me
--     sigue) y su dueño; las caducadas no se ven ni para el dueño.
--   - Un baneado no puede publicar ni editar su nota
--     (reject_if_banned de la 015 + chequeo en las políticas).
--   - Responder una nota es un DM normal vía create_dm() (017): como
--     solo los mutuos ven notas, la respuesta entra directo a la
--     bandeja; si la relación cambió, create_dm aplica la regla de
--     solicitudes igual que siempre.
--
-- REALTIME:
--   - `notes` entra en la publicación supabase_realtime para que las
--     notas nuevas aparezcan sin recargar (la visibilidad sigue
--     mandada por RLS).
--   - Se re-afirma que `messages` y `conversation_participants`
--     estén en la publicación (007 y 017 ya lo hacen; aquí es un
--     no-op si ya están). El fallo de "hay que recargar para ver el
--     mensaje" NO era la publicación: era el cliente, que reutilizaba
--     el mismo nombre de canal para "escribiendo…" (broadcast) y para
--     los mensajes (postgres_changes); realtime-js devuelve el canal
--     existente por tema y añadir callbacks postgres_changes tras
--     subscribe() lanza error, que quedaba tragado en silencio. Se
--     corrigió en src/lib/realtime.ts con temas únicos por propósito.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabla de notas
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.notes (
  user_id    UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  body       VARCHAR(60) NOT NULL
             CHECK (char_length(btrim(body)) BETWEEN 1 AND 60),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '24 hours')
);

CREATE INDEX IF NOT EXISTS notes_expires_at_idx
  ON public.notes (expires_at);

ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;

-- Solo mutuos (y el dueño), y solo mientras no caduque.
DROP POLICY IF EXISTS notes_select_mutual_or_own ON public.notes;
CREATE POLICY notes_select_mutual_or_own ON public.notes
  FOR SELECT TO authenticated USING (
    expires_at > now()
    AND (
      user_id = auth.uid()
      OR (
        EXISTS (
          SELECT 1 FROM public.follows f
          WHERE f.follower_id = auth.uid()
            AND f.following_id = notes.user_id
        )
        AND EXISTS (
          SELECT 1 FROM public.follows f
          WHERE f.follower_id = notes.user_id
            AND f.following_id = auth.uid()
        )
      )
    )
  );

DROP POLICY IF EXISTS notes_insert_own ON public.notes;
CREATE POLICY notes_insert_own ON public.notes
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    AND NOT public.is_banned(auth.uid())
  );

DROP POLICY IF EXISTS notes_update_own ON public.notes;
CREATE POLICY notes_update_own ON public.notes
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_banned(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_banned(auth.uid()));

DROP POLICY IF EXISTS notes_delete_own ON public.notes;
CREATE POLICY notes_delete_own ON public.notes
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- Solo se puede tocar `body`: created_at/expires_at los fija el
-- trigger, y user_id no se puede mover a otra cuenta.
REVOKE UPDATE ON public.notes FROM authenticated;
GRANT UPDATE (body) ON public.notes TO authenticated;

-- Caducidad en servidor: cada nota (nueva o editada) vive 24 h
-- desde ahora, ponga lo que ponga el cliente.
CREATE OR REPLACE FUNCTION public.notes_force_expiry()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.body := btrim(NEW.body);
  NEW.created_at := now();
  NEW.expires_at := NEW.created_at + interval '24 hours';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.notes_force_expiry() FROM PUBLIC;

DROP TRIGGER IF EXISTS notes_force_expiry ON public.notes;
CREATE TRIGGER notes_force_expiry
  BEFORE INSERT OR UPDATE ON public.notes
  FOR EACH ROW EXECUTE FUNCTION public.notes_force_expiry();

-- Un baneado no publica ni edita notas (015).
DROP TRIGGER IF EXISTS reject_if_banned ON public.notes;
CREATE TRIGGER reject_if_banned
  BEFORE INSERT OR UPDATE ON public.notes
  FOR EACH ROW EXECUTE FUNCTION public.reject_if_banned();

-- ----------------------------------------------------------------------------
-- 2. Realtime: notas en vivo + re-afirmar mensajes/participantes
-- ----------------------------------------------------------------------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['notes', 'messages', 'conversation_participants'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

ALTER TABLE public.notes REPLICA IDENTITY FULL;

-- ============================================================================
-- Fin de 020_notas_mensajes.sql
-- Verificación (SQL Editor, después de aplicar):
--   select tablename from pg_publication_tables
--     where pubname = 'supabase_realtime' and schemaname = 'public'
--       and tablename in ('notes', 'messages', 'conversation_participants');
--     -- debe listar las tres
--   Reejecutar esta migración entera no debe dar ningún 42710.
-- ============================================================================
