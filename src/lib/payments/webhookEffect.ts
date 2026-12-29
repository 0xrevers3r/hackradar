/* Efecto de un pago de Mercado Pago ya verificado y re-leído desde
   la API del proveedor: activar el plan si está aprobado (con
   importe y moneda correctos) o revocarlo si se reembolsó o se
   contracargó. Lo llama la ruta del webhook con la service_role.

   Idempotencia por pago: cada `mp_payment_id` activa COMO MÁXIMO
   una suscripción. Antes, un aviso repetido de un pago antiguo
   volvía a aplicar el efecto sobre cualquier suscripción
   'pending' del usuario y el plan, alargando la fecha de fin sin
   un pago nuevo. Ahora:
   - Si ya hay una suscripción con ese `mp_payment_id`, el pago ya
     se consumió: no se activa ninguna otra. Si sigue 'active', el
     reintento solo puede REPARAR el perfil (p. ej. si el UPDATE
     del perfil falló la primera vez), con la MISMA fecha de fin
     de esa suscripción y sin pisar una activación más nueva.
   - Si no la hay, se activa una sola suscripción 'pending' (la
     más antigua), marcando antes como 'expired' la activa anterior
     del mismo usuario y plan: el índice único parcial
     `subscriptions_one_active_idx` (migración 006) haría fallar la
     renovación si la anterior siguiera 'active'.

   Devuelve ok=false si un UPDATE falló: la ruta responde 500 para
   que Mercado Pago reintente, y el reintento cae en la rama de
   reparación sin duplicar la activación. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { PLAN_PRICES_MXN } from "./types";
import type { PaymentInfo } from "./types";

interface SubscriptionRow {
  id: string;
  user_id: string;
  plan: string;
  status: string;
  mp_payment_id: string | null;
  current_period_end: string | null;
}

const SUB_COLUMNS = "id,user_id,plan,status,mp_payment_id,current_period_end";

function timeOf(value: string | null | undefined): number {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/* Repara profiles.plan/plan_expires_at desde una suscripción ya
   activa por este pago, sin cambiar su fecha de fin y sin pisar
   una activación más nueva (otra suscripción activa del mismo
   plan con fin posterior, o un perfil que ya vence después). */
async function repairProfileFromSubscription(
  service: SupabaseClient,
  sub: SubscriptionRow,
): Promise<{ ok: boolean }> {
  const { data: others, error: othersError } = await service
    .from("subscriptions")
    .select(SUB_COLUMNS)
    .eq("user_id", sub.user_id)
    .eq("plan", sub.plan)
    .eq("status", "active");
  if (othersError) {
    console.error("[webhook] No se pudo comprobar la suscripción activa:", othersError.message);
    return { ok: false };
  }
  const newer = ((others ?? []) as SubscriptionRow[]).some(
    (other) =>
      other.id !== sub.id &&
      timeOf(other.current_period_end) > timeOf(sub.current_period_end),
  );
  if (newer) return { ok: true };

  const { data: profile, error: profileError } = await service
    .from("profiles")
    .select("plan,plan_expires_at")
    .eq("id", sub.user_id)
    .maybeSingle();
  if (profileError) {
    console.error("[webhook] No se pudo leer el perfil:", profileError.message);
    return { ok: false };
  }
  /* Un perfil que ya vence después de esta suscripción viene de
     una activación más nueva: no se pisa ni se acorta. */
  if (
    profile &&
    profile.plan === sub.plan &&
    timeOf(profile.plan_expires_at as string | null) >
      timeOf(sub.current_period_end)
  ) {
    return { ok: true };
  }

  const { error } = await service
    .from("profiles")
    .update({ plan: sub.plan, plan_expires_at: sub.current_period_end })
    .eq("id", sub.user_id);
  if (error) {
    console.error("[webhook] No se pudo reparar el plan del perfil:", error.message);
    return { ok: false };
  }
  return { ok: true };
}

async function applyApproved(
  service: SupabaseClient,
  payment: PaymentInfo,
  userId: string,
  plan: string,
  now: Date,
): Promise<{ ok: boolean }> {
  /* El pago debe ser por el importe del plan y en MXN: sin esto,
     un pago aprobado por otro importe (o en otra moneda) activaría
     el plan igual. El evento ya quedó registrado en la ruta, así
     que el cobro no se pierde: solo no activa el plan y se revisa. */
  const expectedAmount = PLAN_PRICES_MXN[plan as keyof typeof PLAN_PRICES_MXN];
  if (payment.currency !== "MXN" || payment.amount < expectedAmount) {
    console.error(
      "[webhook] Pago aprobado con importe incorrecto:",
      `pago=${payment.id} plan=${plan} importe=${payment.amount} ${payment.currency} esperado=${expectedAmount} MXN`,
    );
    return { ok: true };
  }

  /* ¿Este pago ya activó una suscripción? Entonces ya se consumió:
     un aviso repetido no activa otra ni alarga el plan. Solo cabe
     reparar el perfil si esa suscripción sigue activa. */
  const { data: already, error: alreadyError } = await service
    .from("subscriptions")
    .select(SUB_COLUMNS)
    .eq("mp_payment_id", payment.id)
    .maybeSingle();
  if (alreadyError) {
    console.error("[webhook] No se pudo comprobar el pago ya aplicado:", alreadyError.message);
    return { ok: false };
  }
  if (already) {
    const sub = already as SubscriptionRow;
    if (sub.status !== "active") return { ok: true };
    return repairProfileFromSubscription(service, sub);
  }

  /* Una sola suscripción pendiente: la más antigua del usuario y
     el plan. Sin pendiente no hay nada que activar con este pago
     (y el perfil no se toca). */
  const { data: pendings, error: pendingError } = await service
    .from("subscriptions")
    .select(SUB_COLUMNS)
    .eq("user_id", userId)
    .eq("plan", plan)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(1);
  if (pendingError) {
    console.error("[webhook] No se pudo buscar la suscripción pendiente:", pendingError.message);
    return { ok: false };
  }
  const pending = ((pendings ?? []) as SubscriptionRow[])[0];
  if (!pending) {
    console.error(
      "[webhook] Pago aprobado sin suscripción pendiente que activar:",
      `pago=${payment.id} usuario=${userId} plan=${plan}`,
    );
    return { ok: true };
  }

  /* Renovación: la activa anterior del mismo usuario y plan pasa a
     'expired' ANTES de activar la nueva, o el índice único parcial
     subscriptions_one_active_idx rechaza la activación. Si la
     activación falla después, el reintento la completa: la
     anterior ya está expirada y la pendiente sigue pendiente. */
  const { error: expireError } = await service
    .from("subscriptions")
    .update({ status: "expired" })
    .eq("user_id", userId)
    .eq("plan", plan)
    .eq("status", "active");
  if (expireError) {
    console.error("[webhook] No se pudo expirar la suscripción anterior:", expireError.message);
    return { ok: false };
  }

  const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const { data: activated, error: subError } = await service
    .from("subscriptions")
    .update({
      status: "active",
      mp_payment_id: payment.id,
      current_period_start: now.toISOString(),
      current_period_end: end.toISOString(),
    })
    .eq("id", pending.id)
    .eq("status", "pending")
    .select(SUB_COLUMNS);
  if (subError) {
    console.error("[webhook] No se pudo activar la suscripción:", subError.message);
    return { ok: false };
  }
  if (!activated || activated.length === 0) {
    /* Otro aviso simultáneo activó esta fila (o la consumió) entre
       la lectura y el UPDATE: el pago ya quedó aplicado una vez.
       Se repara el perfil desde la suscripción que lo tenga. */
    const { data: winner } = await service
      .from("subscriptions")
      .select(SUB_COLUMNS)
      .eq("mp_payment_id", payment.id)
      .maybeSingle();
    if (winner && (winner as SubscriptionRow).status === "active") {
      return repairProfileFromSubscription(service, winner as SubscriptionRow);
    }
    return { ok: true };
  }

  const { error: profError } = await service
    .from("profiles")
    .update({ plan, plan_expires_at: end.toISOString() })
    .eq("id", userId);
  if (profError) {
    /* La suscripción ya quedó activa con este pago: el reintento
       cae en la rama de reparación y arregla el perfil con la
       misma fecha de fin. */
    console.error("[webhook] No se pudo activar el plan del perfil:", profError.message);
    return { ok: false };
  }
  return { ok: true };
}

async function applyRevoked(
  service: SupabaseClient,
  payment: PaymentInfo,
): Promise<{ ok: boolean }> {
  /* Revocar solo la suscripción que activó ESE pago (no cualquier
     suscripción del usuario): el mp_payment_id la identifica. Se
     busca en cualquier estado para que un reintento también repare
     el perfil si la primera vez se canceló la suscripción pero
     falló el UPDATE del perfil. */
  const { data: sub, error: subReadError } = await service
    .from("subscriptions")
    .select(SUB_COLUMNS)
    .eq("mp_payment_id", payment.id)
    .maybeSingle();
  if (subReadError) {
    console.error("[webhook] No se pudo buscar la suscripción a revocar:", subReadError.message);
    return { ok: false };
  }
  if (!sub) return { ok: true };
  const row = sub as SubscriptionRow;
  if (row.status !== "active" && row.status !== "cancelled") {
    return { ok: true };
  }

  if (row.status === "active") {
    const { error: subError } = await service
      .from("subscriptions")
      .update({ status: "cancelled" })
      .eq("id", row.id)
      .eq("status", "active");
    if (subError) {
      console.error("[webhook] No se pudo cancelar la suscripción reembolsada:", subError.message);
      return { ok: false };
    }
  }

  /* El perfil solo vuelve a 'free' si no queda otra suscripción
     activa del mismo plan (p. ej. el usuario volvió a pagar con
     otro pago después del reembolso) y si el perfil no viene de
     una activación más nueva que la revocada. */
  const { data: otherActive, error: otherError } = await service
    .from("subscriptions")
    .select("id")
    .eq("user_id", row.user_id)
    .eq("plan", row.plan)
    .eq("status", "active")
    .limit(1);
  if (otherError) {
    console.error("[webhook] No se pudo comprobar otra suscripción activa:", otherError.message);
    return { ok: false };
  }
  if (otherActive && otherActive.length > 0) return { ok: true };

  const { data: profile, error: profileError } = await service
    .from("profiles")
    .select("plan,plan_expires_at")
    .eq("id", row.user_id)
    .maybeSingle();
  if (profileError) {
    console.error("[webhook] No se pudo leer el perfil a revocar:", profileError.message);
    return { ok: false };
  }
  if (!profile || profile.plan !== row.plan) return { ok: true };
  if (
    timeOf(profile.plan_expires_at as string | null) >
    timeOf(row.current_period_end)
  ) {
    return { ok: true };
  }

  const { error: profError } = await service
    .from("profiles")
    .update({ plan: "free", plan_expires_at: null })
    .eq("id", row.user_id)
    .eq("plan", row.plan);
  if (profError) {
    console.error("[webhook] No se pudo revocar el plan del perfil:", profError.message);
    return { ok: false };
  }
  return { ok: true };
}

export async function applyPaymentEffect(
  service: SupabaseClient,
  payment: PaymentInfo,
  userId: string,
  plan: string | null,
  now: Date = new Date(),
): Promise<{ ok: boolean }> {
  if (payment.status === "approved" && userId && plan) {
    return applyApproved(service, payment, userId, plan, now);
  }
  if (
    (payment.status === "refunded" || payment.status === "charged_back") &&
    payment.id
  ) {
    return applyRevoked(service, payment);
  }
  return { ok: true };
}
