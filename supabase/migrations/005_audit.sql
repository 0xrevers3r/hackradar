-- ============================================================================
-- HackRadar — migración 005: registro de auditoría (Fase 6).
--
-- Tabla `audit_log`: eventos de cuenta del propio usuario (inicio de
-- sesión, cierre de sesión, cambio de contraseña, alta/baja de TOTP,
-- reenvío de correo de verificación). La escribe el cliente con la
-- anon key desde src/lib/audit.ts; es un registro de apoyo, no una
-- prueba forense: los eventos críticos de Auth también quedan en el
-- registro de servidor del panel de Supabase (Authentication → Logs).
--
-- RLS: cada uno solo inserta y lee SUS eventos; el admin los lee
-- todos. Nadie puede modificar ni borrar filas (no hay políticas
-- UPDATE/DELETE): el registro es de solo añadir.
--
-- Aplicar después de 004_permisos.sql (SQL Editor o `supabase db push`).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.audit_log (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  event      TEXT NOT NULL,
  detail     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_log_user_id_idx
  ON public.audit_log (user_id, created_at DESC);

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY audit_log_insert_own ON public.audit_log
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

CREATE POLICY audit_log_select_own_or_admin ON public.audit_log
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

-- Sin políticas UPDATE ni DELETE: el registro es de solo añadir.

-- ============================================================================
-- Fin de 005_audit.sql
-- ============================================================================
