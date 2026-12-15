/* Pagos — tipos compartidos (Fase 7).
   La interfaz `payments` esconde el proveedor detrás de estos tipos:
   si un día se cambia Mercado Pago por otro, solo cambia la
   implementación en `mercadopago.ts`, no las rutas ni la UI.
   NUNCA se guardan datos de tarjeta: el pago se hace en el checkout
   de Mercado Pago y aquí solo quedan ids y estados. */

import type { PlanId } from "@/lib/types";

/** Planes que se pueden pagar (Free no se cobra). */
export type PaidPlanId = Exclude<PlanId, "free">;

export const PAID_PLANS: PaidPlanId[] = ["basico", "medio", "avanzado"];

/** Precios mensuales en MXN — los mismos de la tabla de Planes. */
export const PLAN_PRICES_MXN: Record<PaidPlanId, number> = {
  basico: 49,
  medio: 99,
  avanzado: 149,
};

export const PLAN_NAMES: Record<PaidPlanId, string> = {
  basico: "Básico",
  medio: "Medio",
  avanzado: "Avanzado",
};

export function isPaidPlan(value: unknown): value is PaidPlanId {
  return (
    typeof value === "string" &&
    (PAID_PLANS as string[]).includes(value)
  );
}

export interface CheckoutPreference {
  preferenceId: string;
  /** URL del checkout de Mercado Pago (ahí paga el usuario). */
  initPoint: string;
}

export interface CreatePreferenceInput {
  plan: PaidPlanId;
  userId: string;
  email: string | null;
  /** Origen de la app (para las URLs de regreso del checkout). */
  appUrl: string;
}

export type PaymentStatus =
  | "approved"
  | "pending"
  | "in_process"
  | "rejected"
  | "cancelled"
  | "refunded"
  | "charged_back";

export interface PaymentInfo {
  id: string;
  status: PaymentStatus;
  amount: number;
  currency: string;
  /** `<user_id>:<plan>:<uuid>` — lo puso el checkout al crear la preferencia. */
  externalReference: string | null;
  payerEmail: string | null;
  raw: Record<string, unknown>;
}

export interface PaymentsProvider {
  readonly name: "mercadopago";
  createPreference(input: CreatePreferenceInput): Promise<CheckoutPreference>;
  getPayment(paymentId: string): Promise<PaymentInfo>;
}
