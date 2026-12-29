/* Pagos — tipos compartidos.
   Modelo: para usuarios todo es gratis; solo pagan las cuentas de
   organizador. La interfaz esconde el proveedor detrás de estos
   tipos: hoy es Mercado Pago con la API de Orders (Checkout Pro),
   porque la API de Preferences quedó marcada para descontinuarse.
   NUNCA se guardan datos de tarjeta: el pago se hace en el checkout
   de Mercado Pago y aquí solo quedan ids y estados. */

/** Planes de organizador que se pueden pagar (usuarios: gratis). */
export type PaidPlanId =
  | "organizador_empresa"
  | "organizador_escuela"
  | "organizador_comunidad";

export const PAID_PLANS: PaidPlanId[] = [
  "organizador_empresa",
  "organizador_escuela",
  "organizador_comunidad",
];

/** Precios mensuales en MXN — los mismos de la tabla de Planes. */
export const PLAN_PRICES_MXN: Record<PaidPlanId, number> = {
  organizador_empresa: 749,
  organizador_escuela: 349,
  organizador_comunidad: 199,
};

export const PLAN_NAMES: Record<PaidPlanId, string> = {
  organizador_empresa: "Organizador Empresa",
  organizador_escuela: "Organizador Escuela privada",
  organizador_comunidad: "Organizador Comunidad",
};

export function isPaidPlan(value: unknown): value is PaidPlanId {
  return (
    typeof value === "string" &&
    (PAID_PLANS as string[]).includes(value)
  );
}

/* external_reference de la order: la API de Orders exige máximo 64
   caracteres y solo letras, números, guiones y guiones bajos (sin
   dos puntos), así que el formato viejo `<user_id>:<plan>:<uuid>`
   ya no cabe. Formato: `hr_<user_id sin guiones>_<código>_<azar>`
   (50 caracteres), con código de un carácter por plan. El webhook
   lo parsea para saber a quién activar; la fila 'pending' también
   guarda el mp_order_id, que es la clave de idempotencia. */
const PLAN_CODES: Record<PaidPlanId, string> = {
  organizador_empresa: "e",
  organizador_escuela: "s",
  organizador_comunidad: "c",
};

export function buildExternalReference(
  userId: string,
  plan: PaidPlanId,
): string {
  const user = userId.replace(/-/g, "");
  const random = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  return `hr_${user}_${PLAN_CODES[plan]}_${random}`;
}

export function parseExternalReference(
  reference: string | null,
): { userId: string; plan: PaidPlanId } | null {
  if (!reference) return null;
  const match = /^hr_([0-9a-f]{32})_([esc])_[0-9a-f]{12}$/.exec(reference);
  if (!match) return null;
  const hex = match[1];
  const userId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const plan = (Object.keys(PLAN_CODES) as PaidPlanId[]).find(
    (p) => PLAN_CODES[p] === match[2],
  );
  return plan ? { userId, plan } : null;
}

export interface CheckoutOrder {
  orderId: string;
  /** URL del checkout de Mercado Pago (ahí paga el organizador). */
  checkoutUrl: string;
}

export interface CreateOrderInput {
  plan: PaidPlanId;
  userId: string;
  email: string | null;
  /** Origen de la app (para las URLs de regreso del checkout). */
  appUrl: string;
}

/* Estados de una order online (API de Orders): created, processing,
   action_required, processed, failed, canceled, expired, refunded
   y charged_back. Solo `processed` activa; `refunded` y
   `charged_back` revocan. */
export type OrderStatus =
  | "created"
  | "processing"
  | "action_required"
  | "processed"
  | "failed"
  | "canceled"
  | "expired"
  | "refunded"
  | "charged_back";

export interface OrderInfo {
  id: string;
  status: OrderStatus;
  statusDetail: string | null;
  /** total_amount de la order, en número. */
  amount: number;
  currency: string;
  externalReference: string | null;
  payerEmail: string | null;
  /** transactions.payments[0].id si la order ya trae pago. */
  paymentId: string | null;
  raw: Record<string, unknown>;
}

export interface PaymentsProvider {
  readonly name: "mercadopago";
  createOrder(input: CreateOrderInput): Promise<CheckoutOrder>;
  getOrder(orderId: string): Promise<OrderInfo>;
}
