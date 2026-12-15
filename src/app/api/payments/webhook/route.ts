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
      aplicar (la activación es reintentable: si un fallo transitorio
      de BD dejó el plan sin activar, el reintento de Mercado Pago
      lo activa en vez de devolver `duplicate` y perderlo).
   5. Solo `status=approved` activa el plan: suscripción a 'active'
      (30 días) + `profiles.plan` y `plan_expires_at`. Cualquier otro
      estado solo queda registrado en `payment_events`. Además el
      importe debe ser el del plan y en MXN: un pago aprobado por otro
      importe no activa nada (queda registrado para revisarlo). Si un
      UPDATE de activación falla, se devuelve 500 para que Mercado
      Pago reintente (antes se devolvía 200 y la activación se perdía).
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
import { isPaidPlan, PLAN_PRICES_MXN } from "@/lib/payments/types";
import type { PaymentInfo } from "@/lib/payments/types";
import { rateLimited } from "@/lib/rateLimit";
import { createServiceClient } from "@/lib/supabase/service";
import type { SupabaseClient } from "@supabase/supabase-js";

/* Aplica el efecto de un pago ya verificado y re-leído: activar el
   plan si está aprobado (con importe y moneda correctos) o revocarlo
   si se reembolsó o se contracargó. Devuelve ok=false si un UPDATE
   falló (el llamador responde 500 para que Mercado Pago reintente).
   La activación es idempotente: solo pasa de 'pending' a 'active',
   así que re-aplicarla no duplica nada. */
async function applyPaymentEffect(
  service: SupabaseClient,
  payment: PaymentInfo,
  userId: string,
  plan: string | null,
): Promise<{ ok: boolean }> {
  if (payment.status === "approved" && userId && plan) {
    /* El pago debe ser por el importe del plan y en MXN: sin esto,
       un pago aprobado por otro importe (o en otra moneda) activaría
       el plan igual. El evento ya quedó registrado arriba, así que
       el cobro no se pierde: solo no activa el plan y se revisa. */
    const expectedAmount = PLAN_PRICES_MXN[plan as keyof typeof PLAN_PRICES_MXN];
    if (payment.currency !== "MXN" || payment.amount < expectedAmount) {
      console.error(
        "[webhook] Pago aprobado con importe incorrecto:",
        `pago=${payment.id} plan=${plan} importe=${payment.amount} ${payment.currency} esperado=${expectedAmount} MXN`,
      );
      return { ok: true };
    }
    const now = new Date();
    const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const { error: subError } = await service
      .from("subscriptions")
      .update({
        status: "active",
        mp_payment_id: payment.id,
        current_period_start: now.toISOString(),
        current_period_end: end.toISOString(),
      })
      .eq("user_id", userId)
      .eq("plan", plan)
      .eq("status", "pending");
    if (subError) {
      console.error("[webhook] No se pudo activar la suscripción:", subError.message);
      return { ok: false };
    }
    const { error: profError } = await service
      .from("profiles")
      .update({ plan, plan_expires_at: end.toISOString() })
      .eq("id", userId);
    if (profError) {
      console.error("[webhook] No se pudo activar el plan del perfil:", profError.message);
      return { ok: false };
    }
  }

  if (
    (payment.status === "refunded" || payment.status === "charged_back") &&
    payment.id
  ) {
    /* Revocar solo la suscripción que activó ESE pago (no cualquier
       suscripción del usuario): el mp_payment_id la identifica. */
    const { data: sub } = await service
      .from("subscriptions")
      .select("id,user_id,plan")
      .eq("mp_payment_id", payment.id)
      .eq("status", "active")
      .maybeSingle();
    if (sub) {
      const { error: subError } = await service
        .from("subscriptions")
        .update({ status: "cancelled" })
        .eq("id", sub.id);
      if (subError) {
        console.error("[webhook] No se pudo cancelar la suscripción reembolsada:", subError.message);
        return { ok: false };
      }
      /* El perfil solo vuelve a 'free' si no queda otra suscripción
         activa del mismo plan (p. ej. el usuario volvió a pagar con
         otro pago después del reembolso). */
      const { data: otherActive } = await service
        .from("subscriptions")
        .select("id")
        .eq("user_id", sub.user_id)
        .eq("plan", sub.plan)
        .eq("status", "active")
        .limit(1);
      if (!otherActive || otherActive.length === 0) {
        const { error: profError } = await service
          .from("profiles")
          .update({ plan: "free", plan_expires_at: null })
          .eq("id", sub.user_id)
          .eq("plan", sub.plan);
        if (profError) {
          console.error("[webhook] No se pudo revocar el plan del perfil:", profError.message);
          return { ok: false };
        }
      }
    }
  }

  return { ok: true };
}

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
