-- ============================================================================
-- HackRadar — migración 002: tablas nuevas (multiformato y comunidad)
-- Estas tablas NO existen en el backend portable
-- (../../hackradar-backend/db/schema.sql): son las funciones que la app
-- vieja (hackradar-web/index.html) tenía solo en localStorage y que la
-- migración multi-formato del 2026-12-05 añadió al producto:
-- historias de 24 h, comunidades con muro y chat, colecciones de
-- guardados, Reels verticales 9:16, Páginas estilo Facebook y posts
-- cortos (≤280 caracteres) con hilos, repost y citas.
--
-- También añade a `posts` las columnas de formato y a `profiles` el
-- banner (la app vieja ya mostraba foto y banner en el perfil).
--
-- Reglas de producto portadas de la app vieja:
-- - Historias: duran 24 horas (`expires_at` = creación + 24 h).
-- - Reels: vídeo vertical MP4/WebM/MOV de hasta 13 MB (el límite de
--   tamaño lo aplica la app al subir, no la base), insignia
--   "Hecho con IA" (`ai_generated`), 1 vista por cuenta
--   (`UNIQUE (reel_id, viewer_id)` en `reel_views`).
-- - Posts cortos (`post_type = 'corta'`): máximo 280 caracteres.
-- - Un post no puede ser repost y cita a la vez, ni referenciarse
--   a sí mismo.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Páginas (estilo Facebook: muro propio, seguidores). Se crea antes que
-- las columnas de posts porque posts.page_id la referencia.
-- ----------------------------------------------------------------------------

CREATE TABLE public.pages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  name        VARCHAR(120) NOT NULL,
  slug        VARCHAR(80) NOT NULL UNIQUE,  -- para la URL: /paginas/<slug>
  type        VARCHAR(32) NOT NULL DEFAULT 'comunidad', -- empresa | escuela | comunidad | personal
  description TEXT NOT NULL DEFAULT '',
  avatar_url  TEXT,
  banner_url  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (char_length(slug) BETWEEN 2 AND 80),
  CHECK (slug ~ '^[a-z0-9-]+$'),
  CHECK (type IN ('empresa', 'escuela', 'comunidad', 'personal'))
);
CREATE INDEX pages_owner_id_idx ON public.pages (owner_id);
CREATE INDEX pages_slug_idx ON public.pages (lower(slug));
CREATE TRIGGER pages_updated_at BEFORE UPDATE ON public.pages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.page_follows (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id    UUID NOT NULL REFERENCES public.pages (id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (page_id, user_id)
);
CREATE INDEX page_follows_page_id_idx ON public.page_follows (page_id);
CREATE INDEX page_follows_user_id_idx ON public.page_follows (user_id);

-- ----------------------------------------------------------------------------
-- Comunidades (muro + chat) y sus miembros
-- ----------------------------------------------------------------------------

CREATE TABLE public.communities (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(120) NOT NULL,
  topic       VARCHAR(120) NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  created_by  UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  is_public   BOOLEAN NOT NULL DEFAULT TRUE,
  avatar_color VARCHAR(16) NOT NULL DEFAULT '#09090b',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX communities_name_idx ON public.communities (lower(name));
CREATE TRIGGER communities_updated_at BEFORE UPDATE ON public.communities
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.community_members (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES public.communities (id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  role         VARCHAR(32) NOT NULL DEFAULT 'miembro', -- miembro | moderador | administrador
  joined_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (community_id, user_id),
  CHECK (role IN ('miembro', 'moderador', 'administrador'))
);
CREATE INDEX community_members_community_idx ON public.community_members (community_id);
CREATE INDEX community_members_user_idx ON public.community_members (user_id);

-- Muro de la comunidad.
CREATE TABLE public.community_posts (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES public.communities (id) ON DELETE CASCADE,
  author_id    UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  body         TEXT NOT NULL,
  image_url    TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX community_posts_community_idx ON public.community_posts (community_id, created_at DESC);
CREATE TRIGGER community_posts_updated_at BEFORE UPDATE ON public.community_posts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Chat de la comunidad.
CREATE TABLE public.community_messages (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES public.communities (id) ON DELETE CASCADE,
  author_id    UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  body         TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX community_messages_community_idx ON public.community_messages (community_id, created_at);

-- ----------------------------------------------------------------------------
-- Historias (24 h)
-- ----------------------------------------------------------------------------

CREATE TABLE public.stories (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id  UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  body       TEXT NOT NULL DEFAULT '',
  bg_color   VARCHAR(16) NOT NULL DEFAULT '#09090b',
  image_url  TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '24 hours',
  CHECK (expires_at > created_at)
);
CREATE INDEX stories_author_id_idx ON public.stories (author_id, created_at DESC);
CREATE INDEX stories_expires_at_idx ON public.stories (expires_at);
-- Nota: las historias vencidas se ocultan por RLS (003_rls.sql) y se
-- pueden borrar con una limpieza periódica; no se borran solas.

-- ----------------------------------------------------------------------------
-- Reels verticales 9:16 (+ vistas únicas por cuenta y likes)
-- ----------------------------------------------------------------------------

CREATE TABLE public.reels (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id        UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  title            VARCHAR(200) NOT NULL DEFAULT '',
  description      TEXT NOT NULL DEFAULT '',
  category         VARCHAR(64) NOT NULL DEFAULT '',
  video_url        TEXT NOT NULL,  -- MP4/WebM/MOV, hasta 13 MB (límite en la app)
  poster_url       TEXT,
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  ai_generated     BOOLEAN NOT NULL DEFAULT FALSE, -- insignia "Hecho con IA"
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX reels_author_id_idx ON public.reels (author_id);
CREATE INDEX reels_created_at_idx ON public.reels (created_at DESC);
CREATE INDEX reels_category_idx ON public.reels (category);
CREATE TRIGGER reels_updated_at BEFORE UPDATE ON public.reels
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 1 vista por cuenta: el UNIQUE impide contar dos veces al mismo usuario.
CREATE TABLE public.reel_views (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reel_id   UUID NOT NULL REFERENCES public.reels (id) ON DELETE CASCADE,
  viewer_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (reel_id, viewer_id)
);
CREATE INDEX reel_views_reel_id_idx ON public.reel_views (reel_id);

CREATE TABLE public.reel_likes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reel_id    UUID NOT NULL REFERENCES public.reels (id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (reel_id, user_id)
);
CREATE INDEX reel_likes_reel_id_idx ON public.reel_likes (reel_id);

-- ----------------------------------------------------------------------------
-- Colecciones y guardados
-- ----------------------------------------------------------------------------

CREATE TABLE public.collections (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  name        VARCHAR(120) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_id, name)
);
CREATE INDEX collections_owner_id_idx ON public.collections (owner_id);
CREATE TRIGGER collections_updated_at BEFORE UPDATE ON public.collections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Un guardado apunta a un post O a un reel (exactamente uno de los dos).
-- Sin colección, es un guardado general del usuario.
CREATE TABLE public.saved_posts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  collection_id UUID REFERENCES public.collections (id) ON DELETE CASCADE,
  post_id       UUID REFERENCES public.posts (id) ON DELETE CASCADE,
  reel_id       UUID REFERENCES public.reels (id) ON DELETE CASCADE,
  saved_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((post_id IS NOT NULL) <> (reel_id IS NOT NULL))
);
CREATE INDEX saved_posts_user_id_idx ON public.saved_posts (user_id, saved_at DESC);
CREATE INDEX saved_posts_collection_id_idx ON public.saved_posts (collection_id);
-- Un usuario no guarda dos veces el mismo post ni el mismo reel.
CREATE UNIQUE INDEX saved_posts_user_post_idx ON public.saved_posts (user_id, post_id)
  WHERE post_id IS NOT NULL;
CREATE UNIQUE INDEX saved_posts_user_reel_idx ON public.saved_posts (user_id, reel_id)
  WHERE reel_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- Formato de posts: corto (≤280), hilos, repost, citas, foto y página
-- ----------------------------------------------------------------------------

ALTER TABLE public.posts
  ADD COLUMN post_type VARCHAR(16) NOT NULL DEFAULT 'post', -- post | corta | writeup
  ADD COLUMN category VARCHAR(64) NOT NULL DEFAULT '',
  ADD COLUMN image_url TEXT,
  ADD COLUMN parent_id UUID REFERENCES public.posts (id) ON DELETE CASCADE, -- hilo: post al que responde
  ADD COLUMN repost_of_id UUID REFERENCES public.posts (id) ON DELETE CASCADE,
  ADD COLUMN quote_of_id UUID REFERENCES public.posts (id) ON DELETE CASCADE,
  ADD COLUMN page_id UUID REFERENCES public.pages (id) ON DELETE SET NULL; -- post publicado en una página

ALTER TABLE public.posts
  ADD CONSTRAINT posts_post_type_check CHECK (post_type IN ('post', 'corta', 'writeup')),
  ADD CONSTRAINT posts_short_length_check CHECK (post_type <> 'corta' OR char_length(body) <= 280),
  ADD CONSTRAINT posts_repost_quote_exclusive_check CHECK (repost_of_id IS NULL OR quote_of_id IS NULL),
  ADD CONSTRAINT posts_no_self_parent_check CHECK (parent_id IS NULL OR parent_id <> id),
  ADD CONSTRAINT posts_no_self_repost_check CHECK (repost_of_id IS NULL OR repost_of_id <> id),
  ADD CONSTRAINT posts_no_self_quote_check CHECK (quote_of_id IS NULL OR quote_of_id <> id);

CREATE INDEX posts_parent_id_idx ON public.posts (parent_id, created_at);
CREATE INDEX posts_page_id_idx ON public.posts (page_id, created_at DESC);
CREATE INDEX posts_post_type_idx ON public.posts (post_type, created_at DESC);

-- ----------------------------------------------------------------------------
-- Banner del perfil (la app vieja ya mostraba foto y banner)
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN banner_url TEXT,
  ADD COLUMN banner_color VARCHAR(16) NOT NULL DEFAULT '#09090b';

-- ============================================================================
-- Fin de 002_new_tables.sql — 12 tablas nuevas + columnas en posts y profiles.
-- RLS en 003_rls.sql.
-- ============================================================================
