/* Pagos — configuración (Fase 7).
   Solo variables de entorno del servidor: el access token de Mercado
   Pago NUNCA llega al navegador. Sin estas variables, la integración
   está "no configurada": el checkout devuelve 503 y la UI de Planes
   avisa que aún no se puede pagar.  */

export interface PaymentsConfig {
  /** Access token de Mercado Pago (credenciales de producción o prueba). */
  accessToken: string;
  /** Secreto del webhook (panel de Mercado Pago → Webhooks). */
  webhookSecret: string;
  /** URL pública de la app (para las URLs de regreso y el webhook). */
  appUrl: string;
}

export function getPaymentsConfig(): PaymentsConfig | null {
  const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN ?? "";
  const webhookSecret = process.env.MERCADOPAGO_WEBHOOK_SECRET ?? "";
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
  if (!accessToken) return null;
  return { accessToken, webhookSecret, appUrl };
}

/** ¿Está lista la integración para cobrar? */
export function isPaymentsConfigured(): boolean {
  return getPaymentsConfig() !== null;
}
