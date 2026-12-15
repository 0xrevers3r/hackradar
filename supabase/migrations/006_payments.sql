-- ============================================================================
-- HackRadar — migración 006: pagos con Mercado Pago (Fase 7)
--
-- La migración NO activa cobros: solo crea las tablas que necesita la
-- integración preparada en `src/lib/payments/` y las rutas
-- `/api/payments/checkout` y `/api/payments/webhook`. Sin las variables
-- de entorno de Mercado Pago , esas rutas devuelven
-- "no configurado" y no se cobra nada.
--
-- NUNCA se guardan datos de tarjeta: Mercado Pago procesa el pago en
-- su propio checkout y aquí solo queda el id de la preferencia, el id
-- del pago y su estado. El `external_reference` de la preferencia es
-- `<user_id>:<plan>:<uuid>`; el webhook lo usa para saber a quién
-- activar el plan.
--
-- Aplicar DESPUÉS de 001–005, en el SQL Editor de Supabase, en orden.
-- Idempotente en lo que crea con IF NOT EXISTS; si una tabla queda a
-- medias, bórrala antes de reintentar.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Suscripciones: un plan de pago por usuario (Free no tiene fila: es
-- el plan por defecto de `profiles.plan`). El plan efectivo de un
-- usuario es `profiles.plan`; esta tabla es el comprobante del pago.
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.subscriptions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  plan                  VARCHAR(32) NOT NULL CHECK (plan IN ('basico', 'medio', 'avanzado')),
  status                VARCHAR(32) NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'active', 'past_due', 'cancelled', 'expired')),
  mp_preference_id      TEXT,
  mp_payment_id         TEXT,
  mp_subscription_id    TEXT,
  current_period_start  TIMESTAMPTZ,
  current_period_end    TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Una sola suscripción activa por usuario y plan.
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_one_active_idx
  ON public.subscriptions (user_id, plan) WHERE status = 'active';

CREATE INDEX IF NOT EXISTS subscriptions_user_id_idx
  ON public.subscriptions (user_id, created_at DESC);

DROP TRIGGER IF EXISTS subscriptions_updated_at ON public.subscriptions;
CREATE TRIGGER subscriptions_updated_at BEFORE UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- Eventos de pago (webhook): una fila por pago de Mercado Pago.
-- `mp_payment_id` UNIQUE es lo que hace idempotente al webhook: si
-- Mercado Pago reintenta la notificación, el segundo INSERT choca
-- con el UNIQUE y no se vuelve a activar el plan ni a duplicar nada.
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.payment_events (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mp_payment_id  TEXT NOT NULL UNIQUE,
  user_id        UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  plan           VARCHAR(32) CHECK (plan IN ('basico', 'medio', 'avanzado')),
  status         VARCHAR(32) NOT NULL,
  amount         NUMERIC(10, 2),
  currency       VARCHAR(3) NOT NULL DEFAULT 'MXN',
  raw            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payment_events_user_id_idx
  ON public.payment_events (user_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- RLS (44 tablas en total con estas dos)
-- ----------------------------------------------------------------------------

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;

-- El usuario ve sus suscripciones; el admin ve todas.
CREATE POLICY subscriptions_select_own_or_admin ON public.subscriptions
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

-- El checkout (ruta `/api/payments/checkout`, con la sesión del
-- usuario) crea la fila en estado 'pending'. Nadie crea una
-- suscripción activa desde el cliente: a 'active' solo llega el
-- webhook, que usa la service_role key (pasa por encima de RLS).
CREATE POLICY subscriptions_insert_own_pending ON public.subscriptions
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND status = 'pending');

-- Sin políticas UPDATE ni DELETE para el cliente: el estado lo
-- cambia solo el webhook (service_role) o un admin desde el panel.

-- El usuario ve sus eventos de pago; el admin ve todos.
CREATE POLICY payment_events_select_own_or_admin ON public.payment_events
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

-- Sin INSERT para el cliente: los eventos los escribe solo el
-- webhook (service_role).

-- ============================================================================
-- Fin de 006_payments.sql
-- ============================================================================
