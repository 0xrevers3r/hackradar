-- ============================================================================
-- HackRadar — migración 007: Realtime + Storage (integración en línea)
--
-- Aplicar DESPUÉS de 001–006, en el SQL Editor de Supabase, en orden.
-- Es COMPLETAMENTE idempotente: se puede volver a ejecutar sin romper
-- nada (todo usa IF NOT EXISTS, ON CONFLICT DO NOTHING o bloques DO
-- que comprueban antes de crear). No crea tablas ni toca datos.
--
-- Contenido:
-- 1. Realtime: añade `messages`, `room_messages` y
--    `community_messages` a la publicación `supabase_realtime` (solo
--    las que aún no estén) y pone `REPLICA IDENTITY FULL` en las tres
--    para que los eventos de UPDATE/DELETE lleven la fila completa.
--    Sin esto, `src/lib/realtime.ts` no recibiría los mensajes nuevos
--    en vivo. La visibilidad sigue mandada por RLS (003_rls.sql):
--    Realtime solo entrega a cada usuario lo que sus políticas de
--    SELECT ya le permiten leer.
-- 2. Storage: crea los 5 buckets públicos (`avatars`, `post-images`,
--    `reel-videos`, `reel-posters`, `banners`) con límite de tamaño y
--    tipos MIME permitidos, y sus políticas sobre `storage.objects`:
--    lectura pública, escritura solo autenticado y solo en su propia
--    carpeta (la primera carpeta es su id de Auth), borrado propio.
--    La validación de contenido (firma mágica, tamaño, dimensiones,
--    duración) la sigue haciendo el cliente en `src/lib/uploads.ts`
--    y la reutiliza `src/lib/storage.ts` antes de subir.
-- 3. Columnas que faltaran para la integración: `messages.read_at` y
--    `conversations.updated_at` (+ su trigger) YA existen en
--    001_base.sql; aquí solo quedan como `ADD COLUMN IF NOT EXISTS`
--    por seguridad, por si 001 se aplicó incompleta. En una base con
--    001 completa son no-ops. NO se añaden columnas de onboarding
--    (eso es trabajo de otro agente).
--
-- NOTA sobre la lista de Storage (Fase 6): ese documento preveía
-- buckets PRIVADOS con URL firmada y un bucket `reels`. Esta
-- migración sigue la decisión de la integración en línea: buckets
-- PÚBLICOS (las fotos, banners y reels son contenido público de la
-- red social) y los buckets se llaman `reel-videos` y `reel-posters`
-- para separar vídeo y portada. 
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Realtime: mensajes en vivo (DMs, salas y chat de comunidad)
-- ----------------------------------------------------------------------------

-- Añade cada tabla a la publicación solo si aún no está en ella.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['messages', 'room_messages', 'community_messages'] LOOP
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

-- Fila completa en los eventos de UPDATE/DELETE (por defecto solo
-- llega la clave primaria en el registro viejo). Idempotente.
ALTER TABLE public.messages REPLICA IDENTITY FULL;
ALTER TABLE public.room_messages REPLICA IDENTITY FULL;
ALTER TABLE public.community_messages REPLICA IDENTITY FULL;

-- ----------------------------------------------------------------------------
-- 2. Storage: buckets públicos
-- ----------------------------------------------------------------------------
-- Límites iguales a la validación del cliente (`src/lib/uploads.ts`):
-- imágenes 5 MB (JPG, PNG, GIF, WebP), vídeos de reels 13 MB
-- (MP4, WebM, MOV). Sin SVG (puede llevar <script>) ni HEIC/AVIF.
-- `banners` guarda los banners de perfil y de página (imágenes 5 MB).

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('avatars',     'avatars',     true, 5242880,  ARRAY['image/jpeg', 'image/png', 'image/gif', 'image/webp']),
  ('post-images', 'post-images', true, 5242880,  ARRAY['image/jpeg', 'image/png', 'image/gif', 'image/webp']),
  ('reel-videos', 'reel-videos', true, 13631488, ARRAY['video/mp4', 'video/webm', 'video/quicktime']),
  ('reel-posters','reel-posters',true, 5242880,  ARRAY['image/jpeg', 'image/png', 'image/gif', 'image/webp']),
  ('banners',     'banners',     true, 5242880,  ARRAY['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Storage: políticas sobre storage.objects
-- ----------------------------------------------------------------------------
-- Por bucket: lectura pública; INSERT/UPDATE solo autenticado y solo
-- en su propia carpeta (la primera carpeta de la ruta es su id de
-- Auth, `auth.uid()::text`); DELETE solo de lo propio. Se crean con
-- bloques DO porque Postgres no tiene CREATE POLICY IF NOT EXISTS.

DO $$
DECLARE
  b text;
BEGIN
  FOREACH b IN ARRAY ARRAY['avatars', 'post-images', 'reel-videos', 'reel-posters', 'banners'] LOOP
    -- Lectura pública: cualquiera (con o sin sesión) lee el archivo.
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'storage' AND tablename = 'objects'
        AND policyname = b || '_select_public'
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON storage.objects FOR SELECT TO public USING (bucket_id = %L)',
        b || '_select_public', b
      );
    END IF;

    -- Subida: solo autenticado, solo a su propia carpeta.
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'storage' AND tablename = 'objects'
        AND policyname = b || '_insert_own'
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = %L AND (storage.foldername(name))[1] = auth.uid()::text)',
        b || '_insert_own', b
      );
    END IF;

    -- Sobrescritura: solo autenticado, solo lo propio (misma carpeta).
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'storage' AND tablename = 'objects'
        AND policyname = b || '_update_own'
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = %L AND (storage.foldername(name))[1] = auth.uid()::text) WITH CHECK (bucket_id = %L AND (storage.foldername(name))[1] = auth.uid()::text)',
        b || '_update_own', b, b
      );
    END IF;

    -- Borrado: solo autenticado, solo lo propio.
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'storage' AND tablename = 'objects'
        AND policyname = b || '_delete_own'
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON storage.objects FOR DELETE TO authenticated USING (bucket_id = %L AND (storage.foldername(name))[1] = auth.uid()::text)',
        b || '_delete_own', b
      );
    END IF;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Columnas para la integración (seguridad por si 001 quedó incompleta)
-- ----------------------------------------------------------------------------
-- `messages.read_at` y `conversations.updated_at` YA existen en
-- 001_base.sql (con trigger `conversations_updated_at` incluido).
-- Estas sentencias son no-ops en una base con 001 completa; solo
-- cubren el caso de una 001 aplicada a medias. No se añade ninguna
-- otra columna aquí.

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;

ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'conversations_updated_at'
      AND tgrelid = 'public.conversations'::regclass
  ) THEN
    EXECUTE 'CREATE TRIGGER conversations_updated_at BEFORE UPDATE ON public.conversations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()';
  END IF;
END $$;

-- ============================================================================
-- Fin de 007_online.sql — sin tablas nuevas, sin datos de ejemplo.
-- Verificación (SQL Editor, después de aplicar):
--   select tablename from pg_publication_tables
--     where pubname = 'supabase_realtime' and schemaname = 'public';
--     -- debe listar messages, room_messages y community_messages
--   select id, public, file_size_limit from storage.buckets
--     where id in ('avatars','post-images','reel-videos','reel-posters','banners');
--   select policyname from pg_policies
--     where schemaname = 'storage' and tablename = 'objects'
--       and policyname like '%_select_public' or policyname like '%_insert_own';
--     -- 20 políticas (4 por bucket x 5 buckets)
-- ============================================================================
