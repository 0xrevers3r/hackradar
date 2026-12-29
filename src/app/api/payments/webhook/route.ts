/* POST /api/payments/webhook — notificaciones de Mercado Pago.
   Flujo, en orden:
   1. Solo se atiende `type=payment` con `data.id`.
   2. Se verifica la firma HMAC (`x-signature` + secreto del webhook)
      y su frescura (el `ts` firmado no puede tener más de 5 minutos:
      un aviso válido capturado no se puede reenviar después). Sin
      secreto configurado o firma inválida: 401, no se cree nada.
   3. El pago se vuelve a leer desde la API de Mercado Pago (nunca
      se confía en el cuerpo de la notificación).
   4. Idempotencia: si `payment_events.mp_payment_id` ya existe, el
      evento no se registra dos veces, pero el efecto SÍ se vuelve a
      aplicar de forma segura (ver `src/lib/payments/webhookEffect.ts`):
      cada pago activa como máximo una suscripción, así que un aviso
      repetido de un pago antiguo no activa otra suscripción
      pendiente ni alarga el plan; solo puede reparar el perfil con
      la misma fecha de fin, sin pisar una activación más nueva.
   5. Solo `status=approved` activa el plan: una suscripción
      'pending' a 'active' (30 días) + `profiles.plan` y
      `plan_expires_at`. En una renovación, la activa anterior del
      mismo plan pasa antes a 'expired' (si no, el índice único
      `subscriptions_one_active_idx` rechaza la activación).
      Cualquier otro estado solo queda registrado en
      `payment_events`. Además el importe debe ser el del plan y en
      MXN: un pago aprobado por otro importe no activa nada (queda
      registrado para revisarlo). Si un UPDATE de activación falla,
      se devuelve 500 para que Mercado Pago reintente.
   6. `refunded` / `charged_back` revocan el plan: la suscripción
      activada por ESE pago pasa a 'cancelled' y el perfil vuelve a
      'free' (salvo que el usuario tenga otra suscripción activa del
      mismo plan, pagada con otro pago).
   7. Límite por IP (120/min): frena el bombardeo de firmas inválidas.
   Escribe con la service_role key (ver `src/lib/supabase/service.ts`):
   el webhook no tiene sesión de usuario. Sin ella: 503 y Mercado
   Pago reintentará más tarde. */

import { getPaymentsConfig } from "@/lib/payments/config";
import { getPaymentsProvider } from "@/lib/payments/index";
import { verifyWebhookSignature } from "@/lib/payments/mercadopago";
import { isPaidPlan } from "@/lib/payments/types";
import { applyPaymentEffect } from "@/lib/payments/webhookEffect";
import type { PaymentInfo } from "@/lib/payments/types";
import { rateLimited } from "@/lib/rateLimit";
import { createServiceClient } from "@/lib/supabase/service";

export async function POST(request: Request) {
  /* Límite por IP: Mercado Pago reintenta los avisos, pero 120 por
     minuto y origen sobran; frena el bombardeo de firmas inválidas
     (cada intento cuesta un HMAC). Sin IP visible, un solo cubo. */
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

  /* Las notificaciones de prueba de Mercado Pago no traen pago. */
  if (body.type !== "payment") {
    return Response.json({ received: true, ignored: true });
  }
  const data = body.data as Record<string, unknown> | undefined;
  const paymentId =
    typeof data?.id === "string" ? data.id : String(data?.id ?? "");
  if (!paymentId) {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }

  const signature = request.headers.get("x-signature");
  const requestId = request.headers.get("x-request-id");
  const valid = await verifyWebhookSignature(
    config.webhookSecret,
    signature,
    requestId,
    paymentId,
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

  /* El pago se vuelve a leer desde la API de Mercado Pago (nunca se
     confía en el cuerpo de la notificación). Se lee antes de la
     comprobación de duplicado: si el aviso es un reintento, el
     efecto se vuelve a aplicar (ver punto 4 del encabezado). */
  let payment: PaymentInfo;
  try {
    payment = await provider.getPayment(paymentId);
  } catch {
    return Response.json(
      { error: "provider_error", message: "No se pudo leer el pago." },
      { status: 502 },
    );
  }

  /* external_reference = <user_id>:<plan>:<uuid> (lo puso checkout). */
  const [userId, planRaw] = (payment.externalReference ?? "").split(":");
  const plan = isPaidPlan(planRaw) ? planRaw : null;

  /* Idempotencia: un pago ya registrado no se registra dos veces. */
  const { data: existing } = await service
    .from("payment_events")
    .select("id")
    .eq("mp_payment_id", paymentId)
    .maybeSingle();

  if (!existing) {
    const { error: eventError } = await service.from("payment_events").insert({
      mp_payment_id: payment.id,
      user_id: userId || null,
      plan,
      status: payment.status,
      amount: payment.amount,
      currency: payment.currency,
      raw: payment.raw,
    });
    if (eventError) {
      /* Otro proceso lo registró entre tanto: idempotente, no es error. */
      if (!String(eventError.message).includes("duplicate")) {
        return Response.json(
          { error: "server_error", message: "No se pudo registrar el evento." },
          { status: 500 },
        );
      }
    }
  }

  /* Aplicar el efecto (activar o revocar). Si falla, 500 para que
     Mercado Pago reintente: el reintento cae en la rama de
     duplicado y vuelve a aplicar el efecto. */
  const applied = await applyPaymentEffect(service, payment, userId, plan);
  if (!applied.ok) {
    return Response.json(
      { error: "server_error", message: "No se pudo aplicar el pago. Se reintentará." },
      { status: 500 },
    );
  }

  return Response.json({ received: true, duplicate: !!existing });
}
