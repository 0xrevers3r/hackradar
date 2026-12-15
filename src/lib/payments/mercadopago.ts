/* Pagos — Mercado Pago (Fase 7).
   Implementación de `PaymentsProvider` contra la API de Mercado Pago
   con `fetch` (sin dependencias nuevas). Solo se usa desde el servidor
   (rutas `/api/payments/*`): el access token nunca sale del servidor.

   - Checkout Pro: se crea una preferencia y el usuario paga en
     `init_point` (tarjeta, transferencia, efectivo, según Mercado
     Pago). HackRadar no ve ni guarda datos de tarjeta.
   - Webhook: Mercado Pago avisa con `type=payment`; la firma se
     verifica con HMAC-SHA256 (ver `verifyWebhookSignature`) antes de
     creer nada. El pago se vuelve a leer desde la API: nunca se confía
     en el cuerpo de la notificación.
   Documentación de referencia: developers.mercadopago.com (Checkout
   Pro y Webhooks). */

import {
  PLAN_NAMES,
  PLAN_PRICES_MXN,
  type CheckoutPreference,
  type CreatePreferenceInput,
  type PaymentInfo,
  type PaymentsProvider,
} from "./types";

const MP_API = "https://api.mercadopago.com";

async function mpFetch(
  accessToken: string,
  path: string,
  init?: RequestInit,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${MP_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      body && typeof body === "object" && "message" in body
        ? String((body as Record<string, unknown>).message)
        : `Mercado Pago devolvió ${res.status}`;
    throw new Error(message);
  }
  return body as Record<string, unknown>;
}

export class MercadoPagoProvider implements PaymentsProvider {
  readonly name = "mercadopago" as const;

  constructor(private readonly accessToken: string) {}

  async createPreference(input: CreatePreferenceInput): Promise<CheckoutPreference> {
    const externalReference = `${input.userId}:${input.plan}:${crypto.randomUUID()}`;
    const body = await mpFetch(this.accessToken, "/checkout/preferences", {
      method: "POST",
      body: JSON.stringify({
        items: [
          {
            title: `HackRadar — Plan ${PLAN_NAMES[input.plan]} (mensual)`,
            quantity: 1,
            unit_price: PLAN_PRICES_MXN[input.plan],
            currency_id: "MXN",
          },
        ],
        payer: input.email ? { email: input.email } : undefined,
        back_urls: {
          success: `${input.appUrl}/planes?cobro=exito`,
          failure: `${input.appUrl}/planes?cobro=fallo`,
          pending: `${input.appUrl}/planes?cobro=pendiente`,
        },
        auto_return: "approved",
        external_reference: externalReference,
        notification_url: `${input.appUrl}/api/payments/webhook`,
        metadata: { user_id: input.userId, plan: input.plan },
      }),
    });
    const preferenceId = String(body.id ?? "");
    const initPoint = String(body.init_point ?? body.sandbox_init_point ?? "");
    if (!preferenceId || !initPoint) {
      throw new Error("Mercado Pago no devolvió la preferencia de pago.");
    }
    return { preferenceId, initPoint };
  }

  async getPayment(paymentId: string): Promise<PaymentInfo> {
    const body = await mpFetch(
      this.accessToken,
      `/v1/payments/${encodeURIComponent(paymentId)}`,
    );
    return {
      id: String(body.id ?? paymentId),
      status: String(body.status ?? "pending") as PaymentInfo["status"],
      amount:
        typeof body.transaction_amount === "number"
          ? body.transaction_amount
          : 0,
      currency: String(body.currency_id ?? "MXN"),
      externalReference:
        typeof body.external_reference === "string"
          ? body.external_reference
          : null,
      payerEmail:
        body.payer &&
        typeof body.payer === "object" &&
        typeof (body.payer as Record<string, unknown>).email === "string"
          ? String((body.payer as Record<string, unknown>).email)
          : null,
      raw: body,
    };
  }
}

/**
 * Compara dos hex en tiempo constante (sin salir en el primer byte
 * distinto): una comparación con `===` filtra la posición del primer
 * byte distinto por el tiempo que tarda. Longitud distinta = falso.
 */
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verifica la firma de un webhook de Mercado Pago.
 * Cabeceras: `x-signature: ts=<ts>,v1=<hmac>` y `x-request-id`.
 * El mensaje firmado es `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`
 * con HMAC-SHA256 y el secreto del webhook. Sin secreto configurado
 * no se puede verificar: devuelve false.
 */
export async function verifyWebhookSignature(
  webhookSecret: string,
  xSignature: string | null,
  xRequestId: string | null,
  dataId: string,
): Promise<boolean> {
  if (!webhookSecret || !xSignature || !xRequestId) return false;
  const parts = Object.fromEntries(
    xSignature.split(",").map((p) => {
      const [k, ...rest] = p.split("=");
      return [k.trim(), rest.join("=").trim()];
    }),
  );
  const ts = parts.ts;
  const v1 = parts.v1;
  if (!ts || !v1) return false;
  /* Frescura: el `ts` firmado no puede tener más de 5 minutos.
     Sin esto, un aviso válido capturado se podría reenviar siempre
     (la idempotencia lo frena como duplicado, pero el reintento
     seguiría costando una re-lectura del pago). */
  const tsSeconds = Number(ts);
  if (
    !Number.isFinite(tsSeconds) ||
    Math.abs(Date.now() / 1000 - tsSeconds) > 300
  ) {
    return false;
  }
  const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(webhookSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(manifest),
  );
  const hex = [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return timingSafeEqualHex(hex.toLowerCase(), v1.toLowerCase());
}
