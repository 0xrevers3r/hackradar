-- ============================================================================
-- HackRadar — migración 026: pagos de organizador con Orders API
--
-- Modelo: usuarios todo gratis; solo pagan organizadores
-- (empresa $749, escuela privada $349, comunidad $199 MXN/mes).
-- La integración pasa de la API de Preferences (marcada para
-- descontinuarse) a la API de Orders de Checkout Pro: la clave de
-- idempotencia del webhook pasa a ser la order (`mp_order_id`).
--
-- Qué hace:
-- 1. Amplía los CHECK de plan en profiles, subscriptions y
--    payment_events para aceptar organizador_empresa,
--    organizador_escuela y organizador_comunidad, además de los
--    valores existentes (los planes de usuario viejos se quedan
--    en el CHECK para no romper filas históricas; ya no se venden).
-- 2. Añade mp_order_id a subscriptions y payment_events.
-- 3. Índice único parcial en subscriptions(mp_order_id): una
--    order activa como máximo una suscripción.
-- 4. Índice único parcial en payment_events(mp_order_id): una
--    fila de evento por order (se actualiza con cada aviso).
-- 5. payment_events.mp_payment_id deja de ser NOT NULL (una order
--    recién creada aún no tiene pago) y su UNIQUE pasa a parcial.
--
-- Aplicar DESPUÉS de 001–025 (no existen la 018 ni la 024), en el
-- SQL Editor de Supabase. Idempotente: se puede correr dos veces
-- seguidas sin error. NO activa cobros por sí sola: faltan las
-- variables de Mercado Pago y de servicio en Vercel.
-- ============================================================================

-- 1. CHECK de plan: se retiran los CHECK actuales sobre la columna
--    plan (el nombre autogenerado puede variar) y se recrean con
--    nombre fijo y los valores nuevos incluidos.
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname, conrelid::regclass AS tabla
    FROM pg_constraint
    WHERE contype = 'c'
      AND conrelid IN (
        'public.profiles'::regclass,
        'public.subscriptions'::regclass,
        'public.payment_events'::regclass
      )
      AND pg_get_constraintdef(oid) ILIKE '%plan IN%'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tabla, c.conname);
  END LOOP;
END $$;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_plan_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_plan_check CHECK (plan IN (
    'free', 'basico', 'medio', 'avanzado',
    'organizador_empresa', 'organizador_escuela', 'organizador_comunidad'
  ));

ALTER TABLE public.subscriptions
  DROP CONSTRAINT IF EXISTS subscriptions_plan_check;
ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_plan_check CHECK (plan IN (
    'basico', 'medio', 'avanzado',
    'organizador_empresa', 'organizador_escuela', 'organizador_comunidad'
  ));

ALTER TABLE public.payment_events
  DROP CONSTRAINT IF EXISTS payment_events_plan_check;
ALTER TABLE public.payment_events
  ADD CONSTRAINT payment_events_plan_check CHECK (plan IN (
    'basico', 'medio', 'avanzado',
    'organizador_empresa', 'organizador_escuela', 'organizador_comunidad'
  ));

-- 2. Columnas de order.
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS mp_order_id TEXT;
ALTER TABLE public.payment_events
  ADD COLUMN IF NOT EXISTS mp_order_id TEXT;

-- 3 y 4. Unicidad por order (parcial: las filas viejas sin order
--        no chocan entre sí).
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_mp_order_id_idx
  ON public.subscriptions (mp_order_id)
  WHERE mp_order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS payment_events_mp_order_id_idx
  ON public.payment_events (mp_order_id)
  WHERE mp_order_id IS NOT NULL;

-- 5. mp_payment_id ya no es obligatorio ni único total: el UNIQUE
--    original de la migración 006 se sustituye por uno parcial.
ALTER TABLE public.payment_events
  ALTER COLUMN mp_payment_id DROP NOT NULL;

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE contype = 'u'
      AND conrelid = 'public.payment_events'::regclass
      AND pg_get_constraintdef(oid) ILIKE '%mp_payment_id%'
  LOOP
    EXECUTE format(
      'ALTER TABLE public.payment_events DROP CONSTRAINT %I', c.conname
    );
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS payment_events_mp_payment_id_idx
  ON public.payment_events (mp_payment_id)
  WHERE mp_payment_id IS NOT NULL;

-- Verificación (opcional, tras correrla):
--   SELECT column_name FROM information_schema.columns
--   WHERE table_name IN ('subscriptions','payment_events')
--     AND column_name = 'mp_order_id';
-- Debe devolver 2 filas.

-- ============================================================================
-- Fin de 026_pagos_organizadores_orders.sql
-- ============================================================================
