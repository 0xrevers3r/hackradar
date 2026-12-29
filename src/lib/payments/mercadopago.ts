/* Pagos — Mercado Pago, API de Orders (Checkout Pro).
   Implementación de `PaymentsProvider` con `fetch` (sin
   dependencias nuevas). Solo se usa desde el servidor (rutas
   `/api/payments/*`): el access token nunca sale del servidor.

   - Checkout Pro vía Orders: se crea una order
     (`POST /v1/orders`, type "online", processing_mode "manual")
     y el organizador paga en el `checkout_url` devuelto (tarjeta,
     transferencia, efectivo, según Mercado Pago). HackRadar no ve
     ni guarda datos de tarjeta. La API de Preferences quedó
     marcada para descontinuarse; por eso Orders.
   - Webhook: Mercado Pago avisa por el tópico de orders
     (`type`/`topic` "orders" u "order", `data.id` = id de la
     order); la firma se verifica con HMAC-SHA256 (ver
     `verifyWebhookSignature`) antes de creer nada. La order se
     vuelve a leer desde la API (`GET /v1/orders/{id}`): nunca se
     confía en el cuerpo de la notificación. En Orders no hay
     `notification_url` por order: la URL del webhook se configura
     en el panel (Tus integraciones → Configuración de webhooks).
   Documentación: mercadopago.com.mx/developers, Checkout Pro
   (Orders): crear order, URLs de retorno en `config.online`
   (callback_url es retorno del comprador, NO el webhook) y
   estados de la order. */

import {
  PLAN_NAMES,
  PLAN_PRICES_MXN,
  buildExternalReference,
  type CheckoutOrder,
  type CreateOrderInput,
  type OrderInfo,
  type OrderStatus,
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

/* Cuerpo de POST /v1/orders. Exportado para probarlo sin red:
   precios de organizador, montos como string con dos decimales
   (así los pide Orders) y URLs de retorno en config.online. */
export function buildOrderBody(input: CreateOrderInput) {
  const price = PLAN_PRICES_MXN[input.plan].toFixed(2);
  return {
    type: "online",
    processing_mode: "manual",
    total_amount: price,
    external_reference: buildExternalReference(input.userId, input.plan),
    description: `HackRadar — Plan ${PLAN_NAMES[input.plan]} (mensual)`,
    payer: input.email ? { email: input.email } : undefined,
    items: [
      {
        title: `HackRadar — Plan ${PLAN_NAMES[input.plan]} (mensual)`,
        quantity: 1,
        unit_price: price,
      },
    ],
    config: {
      online: {
        callback_url: `${input.appUrl}/planes`,
        success_url: `${input.appUrl}/planes?cobro=exito`,
        failure_url: `${input.appUrl}/planes?cobro=fallo`,
        pending_url: `${input.appUrl}/planes?cobro=pendiente`,
        auto_return: "approved",
      },
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

/* Normaliza la respuesta de GET /v1/orders/{id}. Exportado para
   probarlo sin red con respuestas de ejemplo de la documentación. */
export function parseOrder(body: Record<string, unknown>): OrderInfo {
  const payer = asRecord(body.payer);
  const transactions = asRecord(body.transactions);
  const payments = Array.isArray(transactions?.payments)
    ? transactions.payments
    : [];
  const firstPayment = asRecord(payments[0]);
  const amount = Number(body.total_amount);
  return {
    id: String(body.id ?? ""),
    status: String(body.status ?? "created") as OrderStatus,
    statusDetail:
      typeof body.status_detail === "string" ? body.status_detail : null,
    amount: Number.isFinite(amount) ? amount : 0,
    currency: String(body.currency ?? ""),
    externalReference:
      typeof body.external_reference === "string"
        ? body.external_reference
        : null,
    payerEmail:
      payer && typeof payer.email === "string" ? payer.email : null,
    paymentId:
      firstPayment && typeof firstPayment.id === "string"
        ? firstPayment.id
        : null,
    raw: body,
  };
}

export class MercadoPagoProvider implements PaymentsProvider {
  readonly name = "mercadopago" as const;

  constructor(private readonly accessToken: string) {}

  async createOrder(input: CreateOrderInput): Promise<CheckoutOrder> {
    const body = await mpFetch(this.accessToken, "/v1/orders", {
      method: "POST",
      /* Idempotencia de creación: un reintento de red con la misma
         clave no crea dos orders. Clave nueva por intento. */
      headers: { "X-Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify(buildOrderBody(input)),
    });
    const orderId = String(body.id ?? "");
    const checkoutUrl = String(body.checkout_url ?? "");
    if (!orderId || !checkoutUrl) {
      throw new Error("Mercado Pago no devolvió la order de pago.");
    }
    return { orderId, checkoutUrl };
  }

  async getOrder(orderId: string): Promise<OrderInfo> {
    const body = await mpFetch(
      this.accessToken,
      `/v1/orders/${encodeURIComponent(orderId)}`,
    );
    return parseOrder(body);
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
 * Normaliza el id de order para releerla de la API: los ids reales
 * son alfanuméricos en mayúsculas (ORD.../ORDTST...), pero el
 * simulador del panel puede mandar el data.id en minúsculas y la
 * API no encuentra la order así (502). Solo se toca el formato de
 * order (empieza con "ord", sin importar caso); cualquier otro id
 * se devuelve tal cual. La firma NO usa esto: se verifica con el
 * data.id tal como llegó (ver verifyWebhookSignature).
 */
export function normalizeOrderId(orderId: string): string {
  return /^ord/i.test(orderId) ? orderId.toUpperCase() : orderId;
}

/**
 * Verifica la firma de un webhook de Mercado Pago.
 * Cabeceras: `x-signature: ts=<ts>,v1=<hmac>` y `x-request-id`.
 * El mensaje firmado es `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`
 * con HMAC-SHA256 y el secreto del webhook. Ojo: Mercado Pago firma
 * el `data.id` en MINÚSCULAS (los ids de order llegan alfanuméricos
 * en mayúsculas, p. ej. ORDTST...), así que el manifest se arma con
 * `dataId.toLowerCase()`; el id original se conserva para releer la
 * order en la API. Sin secreto configurado no se puede verificar:
 * devuelve false.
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
  /* Mercado Pago firma data.id en minúsculas: ver comentario de la
     función. Solo el manifest va en minúsculas. */
  const manifest = `id:${dataId.toLowerCase()};request-id:${xRequestId};ts:${ts};`;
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
