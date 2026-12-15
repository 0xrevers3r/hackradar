/* Pagos — punto de entrada (Fase 7).
   `getPaymentsProvider()` devuelve el proveedor configurado o null
   ("no configurado"): las rutas y la UI comprueban null antes de
   intentar cobrar nada. Hoy solo existe Mercado Pago; para cambiar de
   proveedor se añade otra clase que cumpla `PaymentsProvider` y se
   devuelve aquí. */

import { getPaymentsConfig } from "./config";
import { MercadoPagoProvider } from "./mercadopago";
import type { PaymentsProvider } from "./types";

export function getPaymentsProvider(): PaymentsProvider | null {
  const config = getPaymentsConfig();
  if (!config) return null;
  return new MercadoPagoProvider(config.accessToken);
}

export { isPaymentsConfigured } from "./config";
export type { CheckoutPreference, PaidPlanId, PaymentInfo } from "./types";
