/* POST /api/payments/webhook — notificaciones de Mercado Pago
   (API de Orders, Checkout Pro).
   Flujo, en orden:
   1. Solo se atiende el tópico de orders (`type`/`topic` "orders"
      u "order") con `data.id` = id de la order. La URL se
      configura en el panel de Mercado Pago (Tus integraciones →
      Configuración de webhooks, evento "Order (Mercado Pago)"):
      en Orders no hay notification_url por order.
   2. Se verifica la firma HMAC (`x-signature` + secreto del
      webhook) y su frescura (el `ts` firmado no puede tener más
      de 5 minutos). Sin secreto o firma inválida: 401.
   3. La order se vuelve a leer desde la API de Mercado Pago
      (nunca se confía en el cuerpo de la notificación).
   4. Idempotencia por order: `payment_events.mp_order_id` es
      único, así que una order tiene una sola fila de evento que
      se actualiza con cada aviso (created → processed →
      refunded...). El efecto se vuelve a aplicar de forma segura
      en cada aviso (ver `src/lib/payments/webhookEffect.ts`):
      cada order activa como máximo una suscripción, un aviso
      repetido no activa otra ni alarga el plan, y solo puede
      reparar el perfil con la misma fecha de fin.
   5. Solo `status=processed` (pago acreditado) activa el plan de
      organizador: suscripción 'pending' a 'active' (30 días) +
      `profiles.plan` y `plan_expires_at`. En una renovación, la
      activa anterior del mismo plan pasa antes a 'expired' (si
      no, `subscriptions_one_active_idx` rechaza la activación).
      El importe debe ser el del plan y en MXN. Si un UPDATE de
      activación falla, 500 para que Mercado Pago reintente.
   6. `refunded` / `charged_back` revocan: la suscripción de ESA
      order pasa a 'cancelled' y el perfil vuelve a 'free' (salvo
      otra suscripción activa del mismo plan). Otros estados solo
      quedan registrados.
   7. Límite por IP (120/min): frena el bombardeo de firmas
      inválidas.
   Escribe con la service_role key: el webhook no tiene sesión.
   Sin ella: 503 y Mercado Pago reintentará más tarde. */

import { getPaymentsConfig } from "@/lib/payments/config";
import { getPaymentsProvider } from "@/lib/payments/index";
import {
  normalizeOrderId,
  verifyWebhookSignature,
} from "@/lib/payments/mercadopago";
import { parseExternalReference } from "@/lib/payments/types";
import { applyOrderEffect } from "@/lib/payments/webhookEffect";
import type { OrderInfo } from "@/lib/payments/types";
import { rateLimited } from "@/lib/rateLimit";
import { createServiceClient } from "@/lib/supabase/service";

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  if (rateLimited(`webhook:${ip || "unknown"}`, 120, 60 * 1000)) {
    return Response.json(
      { error: "rate_limited", message: "Demasiadas peticiones." },
      { status: 429 },
    );
  }

  const config = getPaymentsConfig();
  const provider = getPaymentsProvider();
  if (!config || !provider) {
    return Response.json(
      { error: "not_configured", message: "Pagos no configurados." },
      { status: 503 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }

  /* Tópico de orders. Según la documentación el tópico es
     "orders" (en el panel: "Order (Mercado Pago)"); se acepta
     también "order" y el parámetro ?type= de la URL. Otros
     tópicos (p. ej. notificaciones de prueba) se ignoran. */
  const url = new URL(request.url);
  const topic = String(body.type ?? body.topic ?? url.searchParams.get("type") ?? "");
  if (topic !== "orders" && topic !== "order") {
    return Response.json({ received: true, ignored: true });
  }
  const data = body.data as Record<string, unknown> | undefined;
  const orderId =
    typeof data?.id === "string"
      ? data.id
      : String(data?.id ?? url.searchParams.get("data.id") ?? "");
  if (!orderId) {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }

  const signature = request.headers.get("x-signature");
  const requestId = request.headers.get("x-request-id");
  const valid = await verifyWebhookSignature(
    config.webhookSecret,
    signature,
    requestId,
    orderId,
  );
  if (!valid) {
    return Response.json(
      { error: "invalid_signature", message: "Firma del webhook inválida." },
      { status: 401 },
    );
  }

  const service = createServiceClient();
  if (!service) {
    return Response.json(
      { error: "not_configured", message: "Falta la clave de servicio de Supabase." },
      { status: 503 },
    );
  }

  /* La order se vuelve a leer desde la API (nunca se confía en el
     cuerpo). Se lee antes de la comprobación de duplicado: en un
     reintento el efecto se vuelve a aplicar de forma segura. El id
     se normaliza a mayúsculas solo para esta relectura: el
     simulador del panel puede mandar el data.id en minúsculas y la
     API solo conoce el id real en mayúsculas (ORDTST...). La firma
     ya se verificó arriba con el data.id tal como llegó. */
  let order: OrderInfo;
  try {
    order = await provider.getOrder(normalizeOrderId(orderId));
  } catch {
    return Response.json(
      { error: "provider_error", message: "No se pudo leer la order." },
      { status: 502 },
    );
  }

  const parsed = parseExternalReference(order.externalReference);
  const userId = parsed?.userId ?? "";
  const plan = parsed?.plan ?? null;

  /* Una fila de evento por order (mp_order_id único): el primer
     aviso la crea y los siguientes actualizan estado y raw, así
     el historial refleja el último estado conocido sin duplicar. */
  const { data: existing } = await service
    .from("payment_events")
    .select("id")
    .eq("mp_order_id", order.id)
    .maybeSingle();

  const eventRow = {
    mp_order_id: order.id,
    mp_payment_id: order.paymentId,
    user_id: userId || null,
    plan,
    status: order.status,
    amount: order.amount,
    currency: order.currency || "MXN",
    raw: order.raw,
  };
  if (!existing) {
    const { error: eventError } = await service
      .from("payment_events")
      .insert(eventRow);
    if (eventError && !String(eventError.message).includes("duplicate")) {
      return Response.json(
        { error: "server_error", message: "No se pudo registrar el evento." },
        { status: 500 },
      );
    }
  } else {
    const { error: eventError } = await service
      .from("payment_events")
      .update(eventRow)
      .eq("mp_order_id", order.id);
    if (eventError) {
      return Response.json(
        { error: "server_error", message: "No se pudo registrar el evento." },
        { status: 500 },
      );
    }
  }

  const applied = await applyOrderEffect(service, order, userId, plan);
  if (!applied.ok) {
    return Response.json(
      { error: "server_error", message: "No se pudo aplicar el pago. Se reintentará." },
      { status: 500 },
    );
  }

  return Response.json({ received: true, duplicate: !!existing });
}
