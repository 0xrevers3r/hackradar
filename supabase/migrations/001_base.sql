-- ============================================================================
-- HackRadar — migración 001: esquema base (adaptado a Supabase)
-- Origen: ../../hackradar-backend/db/schema.sql (32 tablas del backend
-- portable). Esta migración crea 30 tablas.
--
-- ADAPTACIONES A SUPABASE AUTH (decisiones documentadas):
-- 1. La tabla `users` del backend portable NO se crea. Supabase Auth ya
--    tiene `auth.users` (email, contraseña con bcrypt, verificación,
--    recuperación, etc.). Todas las referencias a usuarios apuntan a
--    `auth.users (id)`.
-- 2. `profiles.id` ES el id de `auth.users` (clave primaria y foránea a
--    `auth.users (id) ON DELETE CASCADE`). Ya no existe la columna
--    `profiles.user_id`: el id del perfil y el id de Auth son el mismo.
--    Por eso todas las tablas que antes referenciaban `users (id)`
--    ahora referencian `auth.users (id)`.
-- 3. La tabla `sessions` del backend portable NO se crea. Supabase Auth
--    gestiona las sesiones (JWT + refresh tokens en `auth.sessions`);
--    los tokens con huella SHA-256 y la caducidad de 30 días del
--    backend portable quedan sustituidos por ese modelo.
-- 4. Los hashes de contraseña PBKDF2-SHA256 (60.000 iteraciones) de la
--    app vieja NO se pueden importar: Supabase Auth usa bcrypt y no
--    acepta hashes PBKDF2. Las cuentas se recrean (ver supabase/README.md).
-- 5. `conversations` gana la columna `created_by` (no estaba en el
--    backend portable). Es necesaria para que las políticas RLS de
--    `conversation_participants` permitan al creador añadir al otro
--    participante al crear una conversación 1:1.
-- 6. `profiles` gana la columna `role` (`usuario` | `moderador` |
--    `admin`, por defecto `usuario`). El backend portable no tenía
--    roles; sin ella no habría forma de restringir en RLS la creación
--    de guías, hackatones, oportunidades y retos oficiales. El
--    fundador (@0xjuarez) recibe `admin` al recrear su cuenta.
-- 7. Se añade el trigger `on_auth_user_created`: al registrarse un
--    usuario en Auth se crea su perfil automáticamente (handle
--    derivado de su correo). Sin este trigger, las claves foráneas a
--    `profiles` no aplicarían y el perfil quedaría vacío.
--
-- REGLAS PORTADAS DEL BACKEND (src/auth.js, src/plans.js, src/xp.js,
-- src/routes/*.js):
-- - XP solo por resolver retos CTF y por publicar problemas CTF
--   (publicar otorga 50 XP; resolver otorga los puntos del reto).
-- - Rango máximo: Súper Hacker (2,500 XP). La racha se activa con
--   cualquier actividad diaria (tabla `activity_days`).
-- - Referidos: +100 puntos al registrarse, +200 si paga al registrarse.
--   Canjes: 300 / 500 / 900 puntos por meses gratis.
-- - CVE colaborativo: SIN columna de PoC (divulgación responsable).
--   El rechazo de contenido de PoC vive en el trigger
--   `cve_reject_poc()` (ver abajo) y en la revisión humana
--   (`status` por defecto `en_revision`).
-- - Las flags de CTF se guardan solo como hash SHA-256 (`flag_hash`),
--   nunca en claro. La lectura de `flag_hash` se bloquea en 003_rls.sql.
--
-- La base arranca VACÍA: no hay datos de ejemplo ni semillas.
-- Las políticas RLS viven en 003_rls.sql (RLS desactivado hasta entonces).
-- ============================================================================

-- `pgcrypto` aporta `sha256()` (la usa `verify_ctf_flag()` en 003) y
-- `gen_random_uuid()`; en Supabase suele venir preactivada, pero se
-- declara aquí para que la migración también funcione en local.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Función genérica para mantener updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- Perfiles (id = auth.users.id)
-- ============================================================================

CREATE TABLE public.profiles (
  id                    UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  handle                VARCHAR(50) NOT NULL UNIQUE,  -- ej. 0xjuarez (sin @)
  display_name          VARCHAR(100) NOT NULL DEFAULT '',
  bio                   TEXT NOT NULL DEFAULT '',
  avatar_color          VARCHAR(16) NOT NULL DEFAULT '#09090b',
  avatar_url            TEXT,
  headline              VARCHAR(160) NOT NULL DEFAULT '',
  city                  VARCHAR(100) NOT NULL DEFAULT '',
  school                VARCHAR(160) NOT NULL DEFAULT '',
  team                  VARCHAR(100) NOT NULL DEFAULT '',
  skills                JSONB NOT NULL DEFAULT '[]'::jsonb,
  availability          VARCHAR(32) NOT NULL DEFAULT '',
  availability_message  TEXT NOT NULL DEFAULT '',
  status                VARCHAR(64) NOT NULL DEFAULT '',
  cover_color           VARCHAR(16) NOT NULL DEFAULT '#09090b',
  account_type          VARCHAR(32) NOT NULL DEFAULT 'personal', -- personal | empresa | escuela | comunidad
  visibility            VARCHAR(16) NOT NULL DEFAULT 'public',   -- public | companies | private
  role                  VARCHAR(32) NOT NULL DEFAULT 'usuario',  -- usuario | moderador | admin (nuevo: ver nota 6)
  xp                    INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),   -- solo por resolver y publicar retos CTF
  points                INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0), -- puntos de referidos y canjes
  streak_days           INTEGER NOT NULL DEFAULT 0 CHECK (streak_days >= 0),
  level                 INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1),
  rank                  VARCHAR(64) NOT NULL DEFAULT 'Novato',  -- top: Súper Hacker (2,500 XP)
  founder_rank          VARCHAR(64),  -- Pionero | Impulsor | Fundador Premium
  plan                  VARCHAR(32) NOT NULL DEFAULT 'free',    -- free | basico | medio | avanzado
  plan_expires_at       TIMESTAMPTZ,
  referral_code         VARCHAR(16) UNIQUE,
  referred_by           UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  secret_rank_visible   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (char_length(handle) BETWEEN 2 AND 50),
  CHECK (account_type IN ('personal', 'empresa', 'escuela', 'comunidad')),
  CHECK (visibility IN ('public', 'companies', 'private')),
  CHECK (role IN ('usuario', 'moderador', 'admin')),
  CHECK (plan IN ('free', 'basico', 'medio', 'avanzado')),
  CHECK (founder_rank IS NULL OR founder_rank IN ('Pionero', 'Impulsor', 'Fundador Premium'))
);
CREATE INDEX profiles_handle_idx ON public.profiles (lower(handle));
CREATE INDEX profiles_rank_idx ON public.profiles (xp DESC);
CREATE TRIGGER profiles_updated_at BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ¿El usuario actual es admin? (la usan las políticas RLS de 003_rls.sql).
-- SECURITY DEFINER para que lea profiles aunque RLS esté activo.
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- Perfil automático al registrarse en Supabase Auth.
-- El handle se deriva de la parte local del correo (solo a-z, 0-9 y _);
-- si ya existe, se añade un sufijo numérico (_1, _2, ...).
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger AS $$
DECLARE
  base_handle text;
  new_handle text;
  intento integer := 0;
BEGIN
  base_handle := lower(regexp_replace(split_part(NEW.email, '@', 1), '[^a-z0-9_]', '', 'g'));
  IF base_handle IS NULL OR base_handle = '' THEN
    base_handle := 'usuario';
  END IF;
  -- El handle tiene mínimo 2 caracteres (CHECK de profiles).
  IF char_length(base_handle) < 2 THEN
    base_handle := base_handle || '_';
  END IF;
  new_handle := base_handle;
  LOOP
    BEGIN
      INSERT INTO public.profiles (id, handle, display_name)
      VALUES (NEW.id, new_handle, split_part(NEW.email, '@', 1));
      RETURN NEW;
    EXCEPTION WHEN unique_violation THEN
      intento := intento + 1;
      new_handle := base_handle || '_' || intento::text;
      IF intento > 100 THEN
        RAISE;
      END IF;
    END;
  END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================================
-- Feed: posts, comentarios, reacciones, seguimientos
-- ============================================================================

CREATE TABLE public.posts (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id  UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX posts_author_id_idx ON public.posts (author_id);
CREATE INDEX posts_created_at_idx ON public.posts (created_at DESC);
CREATE TRIGGER posts_updated_at BEFORE UPDATE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.comments (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    UUID NOT NULL REFERENCES public.posts (id) ON DELETE CASCADE,
  author_id  UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX comments_post_id_idx ON public.comments (post_id, created_at);
CREATE TRIGGER comments_updated_at BEFORE UPDATE ON public.comments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Reacciones con emoji (múltiples por usuario y post, una por emoji).
CREATE TABLE public.reactions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    UUID NOT NULL REFERENCES public.posts (id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  emoji      VARCHAR(16) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (post_id, user_id, emoji)
);
CREATE INDEX reactions_post_id_idx ON public.reactions (post_id);

CREATE TABLE public.follows (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  follower_id  UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  following_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (follower_id, following_id),
  CHECK (follower_id <> following_id)
);
CREATE INDEX follows_follower_id_idx ON public.follows (follower_id);
CREATE INDEX follows_following_id_idx ON public.follows (following_id);

-- ============================================================================
-- Equipos
-- ============================================================================

CREATE TABLE public.teams (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(100) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by  UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER teams_updated_at BEFORE UPDATE ON public.teams
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.team_members (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id   UUID NOT NULL REFERENCES public.teams (id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  role      VARCHAR(32) NOT NULL DEFAULT 'miembro', -- miembro | lider
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (team_id, user_id),
  CHECK (role IN ('miembro', 'lider'))
);
CREATE INDEX team_members_team_id_idx ON public.team_members (team_id);
CREATE INDEX team_members_user_id_idx ON public.team_members (user_id);

-- ============================================================================
-- Salas de reuniones
-- ============================================================================

CREATE TABLE public.rooms (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(120) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by  UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  is_public   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER rooms_updated_at BEFORE UPDATE ON public.rooms
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.room_messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id    UUID NOT NULL REFERENCES public.rooms (id) ON DELETE CASCADE,
  author_id  UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX room_messages_room_id_idx ON public.room_messages (room_id, created_at);

CREATE TABLE public.room_tasks (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id     UUID NOT NULL REFERENCES public.rooms (id) ON DELETE CASCADE,
  title       VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  assigned_to UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  status      VARCHAR(32) NOT NULL DEFAULT 'pendiente', -- pendiente | en_progreso | hecho
  created_by  UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status IN ('pendiente', 'en_progreso', 'hecho'))
);
CREATE INDEX room_tasks_room_id_idx ON public.room_tasks (room_id);
CREATE TRIGGER room_tasks_updated_at BEFORE UPDATE ON public.room_tasks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- Aprender: guías de estudio y CTF guiados
-- ============================================================================

CREATE TABLE public.guides (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title        VARCHAR(200) NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  difficulty   VARCHAR(16) NOT NULL DEFAULT 'principiante', -- principiante | intermedio | avanzado
  category     VARCHAR(64) NOT NULL DEFAULT '',
  steps        JSONB NOT NULL DEFAULT '[]'::jsonb,
  order_index  INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (difficulty IN ('principiante', 'intermedio', 'avanzado'))
);
CREATE INDEX guides_order_idx ON public.guides (order_index);
CREATE TRIGGER guides_updated_at BEFORE UPDATE ON public.guides
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.guide_step_progress (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  guide_id     UUID NOT NULL REFERENCES public.guides (id) ON DELETE CASCADE,
  step_index   INTEGER NOT NULL CHECK (step_index >= 0),
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, guide_id, step_index)
);
CREATE INDEX guide_step_progress_user_idx ON public.guide_step_progress (user_id, guide_id);

-- ============================================================================
-- CTF: retos, soluciones, ranking y CTF guiados
-- ============================================================================

CREATE TABLE public.ctf_challenges (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category    VARCHAR(64) NOT NULL DEFAULT '',
  difficulty  VARCHAR(16) NOT NULL DEFAULT 'facil', -- facil | medio | dificil
  points      INTEGER NOT NULL DEFAULT 100 CHECK (points BETWEEN 10 AND 1000), -- XP que otorga resolverlo
  flag_hash   VARCHAR(128) NOT NULL,                -- hash SHA-256 de la flag, nunca en claro
  created_by  UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  is_guided   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (difficulty IN ('facil', 'medio', 'dificil'))
);
CREATE INDEX ctf_challenges_category_idx ON public.ctf_challenges (category);
CREATE TRIGGER ctf_challenges_updated_at BEFORE UPDATE ON public.ctf_challenges
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Resolver un reto otorga XP (ver regla en el servidor: xp.js).
CREATE TABLE public.ctf_solves (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id UUID NOT NULL REFERENCES public.ctf_challenges (id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  solved_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (challenge_id, user_id)
);
CREATE INDEX ctf_solves_user_id_idx ON public.ctf_solves (user_id);
CREATE INDEX ctf_solves_challenge_id_idx ON public.ctf_solves (challenge_id);

CREATE TABLE public.guided_ctfs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  difficulty  VARCHAR(16) NOT NULL DEFAULT 'principiante',
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (difficulty IN ('principiante', 'intermedio', 'avanzado'))
);
CREATE INDEX guided_ctfs_order_idx ON public.guided_ctfs (order_index);
CREATE TRIGGER guided_ctfs_updated_at BEFORE UPDATE ON public.guided_ctfs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.guided_progress (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  guided_ctf_id UUID NOT NULL REFERENCES public.guided_ctfs (id) ON DELETE CASCADE,
  status        VARCHAR(32) NOT NULL DEFAULT 'en_progreso', -- en_progreso | completado
  completed_at  TIMESTAMPTZ,
  UNIQUE (user_id, guided_ctf_id),
  CHECK (status IN ('en_progreso', 'completado'))
);
CREATE INDEX guided_progress_user_idx ON public.guided_progress (user_id);

-- ============================================================================
-- Hackatones
-- ============================================================================

CREATE TABLE public.hackathons (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  starts_at   TIMESTAMPTZ,
  ends_at     TIMESTAMPTZ,
  location    VARCHAR(160) NOT NULL DEFAULT '',
  url         TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at >= starts_at)
);
CREATE TRIGGER hackathons_updated_at BEFORE UPDATE ON public.hackathons
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.hackathon_results (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hackathon_id UUID NOT NULL REFERENCES public.hackathons (id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  team_id      UUID REFERENCES public.teams (id) ON DELETE SET NULL,
  place        INTEGER CHECK (place IS NULL OR place > 0),
  prize        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX hackathon_results_hackathon_idx ON public.hackathon_results (hackathon_id);

-- ============================================================================
-- CVE colaborativo (divulgación responsable, SIN PoCs)
-- ============================================================================
-- No hay columna de PoC a propósito: los PoCs nunca se publican ni se
-- guardan. El trigger de abajo es una primera línea de defensa: rechaza
-- descripciones que incluyan una sección etiquetada como PoC
-- ("PoC:", "Proof of Concept:", "Prueba de concepto:"). NO sustituye
-- a la revisión humana: todo hallazgo nace con status `en_revision`
-- y el backend/API debe seguir rechazando campos `poc`,
-- `proof_of_concept` o `exploit`, como hacía el backend portable
-- (src/routes/cve.js). Un escaneo de contenido más agresivo daría
-- falsos positivos: palabras como "exploit" o "payload" pueden aparecer
-- legítimamente en la descripción de una vulnerabilidad.

CREATE OR REPLACE FUNCTION public.cve_reject_poc() RETURNS trigger AS $$
BEGIN
  IF NEW.title ~* '(^|\n)[[:space:]]*(poc|proof[- ]of[- ]concept|prueba de concepto)[[:space:]]*:'
     OR NEW.description ~* '(^|\n)[[:space:]]*(poc|proof[- ]of[- ]concept|prueba de concepto)[[:space:]]*:' THEN
    RAISE EXCEPTION 'los PoCs no se aceptan: divulgación responsable (cve_findings)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE public.cve_findings (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       VARCHAR(200) NOT NULL,
  description TEXT NOT NULL,
  severity    VARCHAR(16) NOT NULL DEFAULT 'media', -- baja | media | alta | critica
  cwe         VARCHAR(16) NOT NULL DEFAULT '',
  status      VARCHAR(32) NOT NULL DEFAULT 'en_revision', -- en_revision | confirmado | publicado | descartado
  reporter_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  vendor      VARCHAR(160) NOT NULL DEFAULT '',
  reported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (severity IN ('baja', 'media', 'alta', 'critica')),
  CHECK (status IN ('en_revision', 'confirmado', 'publicado', 'descartado'))
  -- No hay columna de PoC a propósito: los PoCs nunca se publican ni se guardan.
);
CREATE INDEX cve_findings_severity_idx ON public.cve_findings (severity);
CREATE INDEX cve_findings_status_idx ON public.cve_findings (status);
CREATE TRIGGER cve_findings_updated_at BEFORE UPDATE ON public.cve_findings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER cve_findings_reject_poc BEFORE INSERT OR UPDATE ON public.cve_findings
  FOR EACH ROW EXECUTE FUNCTION public.cve_reject_poc();

-- ============================================================================
-- Referidos y canjes
-- ============================================================================

CREATE TABLE public.referrals (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id         UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  referred_id         UUID NOT NULL UNIQUE REFERENCES auth.users (id) ON DELETE CASCADE,
  code                VARCHAR(16) NOT NULL,
  paid_at_registration BOOLEAN NOT NULL DEFAULT FALSE,
  points_awarded      INTEGER NOT NULL DEFAULT 0 CHECK (points_awarded >= 0), -- +100 al registrarse, +200 si paga al registrarse
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (referrer_id <> referred_id)
);
CREATE INDEX referrals_referrer_id_idx ON public.referrals (referrer_id);

-- Canjes de puntos por meses gratis: 300 / 500 / 900 puntos.
CREATE TABLE public.redemptions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  points_spent INTEGER NOT NULL CHECK (points_spent > 0),
  reward      VARCHAR(64) NOT NULL, -- ej. "1 mes gratis"
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX redemptions_user_id_idx ON public.redemptions (user_id);

-- ============================================================================
-- Solicitudes, oportunidades y miembros
-- ============================================================================

CREATE TABLE public.applications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  type       VARCHAR(64) NOT NULL,  -- ej. organizador_empresa, organizador_escuela, organizador_comunidad
  status     VARCHAR(32) NOT NULL DEFAULT 'pendiente', -- pendiente | aprobada | rechazada
  details    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status IN ('pendiente', 'aprobada', 'rechazada'))
);
CREATE INDEX applications_user_id_idx ON public.applications (user_id);
CREATE TRIGGER applications_updated_at BEFORE UPDATE ON public.applications
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.opportunities (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  company     VARCHAR(160) NOT NULL DEFAULT '',
  type        VARCHAR(64) NOT NULL DEFAULT '',
  location    VARCHAR(160) NOT NULL DEFAULT '',
  url         TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER opportunities_updated_at BEFORE UPDATE ON public.opportunities
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.company_requests (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name  VARCHAR(160) NOT NULL,
  contact_email VARCHAR(255) NOT NULL,
  message       TEXT NOT NULL DEFAULT '',
  status        VARCHAR(32) NOT NULL DEFAULT 'pendiente',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status IN ('pendiente', 'en_proceso', 'resuelta', 'descartada'))
);

CREATE TABLE public.members (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization VARCHAR(128) NOT NULL,
  user_id      UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  role         VARCHAR(64) NOT NULL DEFAULT 'miembro',
  joined_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization, user_id)
);
CREATE INDEX members_user_id_idx ON public.members (user_id);

-- ============================================================================
-- Mensajes (conversaciones 1 a 1 y en grupo)
-- ============================================================================

CREATE TABLE public.conversations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID REFERENCES auth.users (id) ON DELETE SET NULL, -- nuevo: lo exige RLS (ver nota 5)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER conversations_updated_at BEFORE UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.conversation_participants (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  last_read_at    TIMESTAMPTZ,
  UNIQUE (conversation_id, user_id)
);
CREATE INDEX conversation_participants_user_idx ON public.conversation_participants (user_id);
CREATE INDEX conversation_participants_conv_idx ON public.conversation_participants (conversation_id);

CREATE TABLE public.messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
  sender_id       UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  body            TEXT NOT NULL,
  read_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation_idx ON public.messages (conversation_id, created_at);
CREATE INDEX messages_sender_idx ON public.messages (sender_id);

-- ============================================================================
-- Actividad diaria (racha) y aceptación de documentos legales
-- ============================================================================

-- Un renglón por usuario y día con actividad. La racha se calcula desde aquí.
CREATE TABLE public.activity_days (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  activity_date DATE NOT NULL,
  xp_earned     INTEGER NOT NULL DEFAULT 0 CHECK (xp_earned >= 0),
  UNIQUE (user_id, activity_date)
);
CREATE INDEX activity_days_user_idx ON public.activity_days (user_id, activity_date DESC);

CREATE TABLE public.legal_acceptances (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  document    VARCHAR(64) NOT NULL, -- terminos | aviso_privacidad | cookies | seguridad | divulgacion_responsable
  version     VARCHAR(16) NOT NULL DEFAULT '2026-11-24',
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, document, version)
);
CREATE INDEX legal_acceptances_user_idx ON public.legal_acceptances (user_id);

-- ============================================================================
-- Fin de 001_base.sql — 30 tablas (32 del backend portable menos `users`
-- y `sessions`, que las cubre Supabase Auth). RLS en 003_rls.sql.
-- ============================================================================
