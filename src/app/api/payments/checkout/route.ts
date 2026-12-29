/* POST /api/payments/checkout — crea la order de Mercado Pago
   (Checkout Pro, API de Orders) para un plan de organizador.
   Requiere sesión (401 sin ella). Sin credenciales de Mercado Pago
   devuelve 503 { error: "not_configured" }. Nunca cobra nada por sí
   misma: devuelve el checkout_url de Mercado Pago, donde paga el
   organizador. La suscripción queda en 'pending' con su
   mp_order_id hasta que el webhook confirme la order procesada.
   Para usuarios todo es gratis: aquí solo se venden los planes de
   organizador (empresa/escuela privada/comunidad). */

import { createClient } from "@/lib/supabase/server";
import { getPaymentsConfig } from "@/lib/payments/config";
import { getPaymentsProvider } from "@/lib/payments/index";
import { isPaidPlan } from "@/lib/payments/types";
import { rateLimited } from "@/lib/rateLimit";

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json(
      {
        error: "unauthorized",
        message: "Inicia sesión para pagar un plan de organizador.",
      },
      { status: 401 },
    );
  }

  /* Límite rápido en memoria por usuario (por instancia): frena la
     ráfaga inmediata. El límite que manda es el conteo en BD de
     abajo, porque el de memoria se reinicia por instancia. */
  if (rateLimited(`checkout:${user.id}`, 5, 10 * 60 * 1000)) {
    return Response.json(
      {
        error: "rate_limited",
        message: "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.",
      },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "bad_request", message: "Petición inválida." },
      { status: 400 },
    );
  }
  const plan = (body as Record<string, unknown>)?.plan;
  if (!isPaidPlan(plan)) {
    return Response.json(
      { error: "bad_request", message: "Plan de organizador inválido." },
      { status: 400 },
    );
  }

  const config = getPaymentsConfig();
  const provider = getPaymentsProvider();
  if (!config || !provider) {
    return Response.json(
      {
        error: "not_configured",
        message:
          "El pago aún no está activo: falta configurar Mercado Pago. No se cobró nada.",
      },
      { status: 503 },
    );
  }

  /* Límite autoritativo en BD: máximo 5 suscripciones 'pending'
     creadas en los últimos 10 minutos por usuario. Cada checkout
     crea una order en Mercado Pago y una fila pending; sin esto,
     con varias instancias el límite en memoria se multiplica y se
     puede agotar la cuota de la API. RLS deja ver las propias. */
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count, error: countError } = await supabase
    .from("subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .eq("status", "pending")
    .gte("created_at", since);
  if (countError) {
    console.error("[checkout] No se pudo contar pendientes:", countError.message);
    return Response.json(
      { error: "server_error", message: "No se pudo registrar el pago. Inténtalo de nuevo." },
      { status: 500 },
    );
  }
  if ((count ?? 0) >= 5) {
    return Response.json(
      {
        error: "rate_limited",
        message: "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.",
      },
      { status: 429 },
    );
  }

  /* La URL pública de la app (URLs de retorno del checkout) debe
     venir de configuración. En producción nunca se usa el origen
     de la petición: el header Host lo pone quien llama y un
     atacante podría desviar el retorno a su dominio. En
     desarrollo se admite el origen local. */
  const appUrl = config.appUrl;
  if (!appUrl && process.env.NODE_ENV === "production") {
    return Response.json(
      {
        error: "not_configured",
        message:
          "El pago aún no está activo: falta la URL pública de la app. No se cobró nada.",
      },
      { status: 503 },
    );
  }
  const checkoutOrigin = appUrl || new URL(request.url).origin;
  try {
    const order = await provider.createOrder({
      plan,
      userId: user.id,
      email: user.email ?? null,
      appUrl: checkoutOrigin,
    });
    /* Comprobante en 'pending' con el mp_order_id: el webhook lo
       pasa a 'active' al confirmar la order procesada. RLS solo
       permite crear 'pending' propio. Si el INSERT falla no se
       devuelve el checkout_url: sin fila, el pago no tendría a
       qué suscripción aplicarse (la order sin pagar expira). */
    const { error } = await supabase.from("subscriptions").insert({
      user_id: user.id,
      plan,
      status: "pending",
      mp_order_id: order.orderId,
    });
    if (error) {
      console.error("[checkout] No se pudo guardar la pendiente:", error.message);
      return Response.json(
        { error: "server_error", message: "No se pudo registrar el pago. Inténtalo de nuevo." },
        { status: 500 },
      );
    }
    return Response.json({
      checkout_url: order.checkoutUrl,
      order_id: order.orderId,
    });
  } catch (e) {
    /* Mensaje genérico al cliente: el error del proveedor puede
       traer detalles internos que no deben salir del servidor. */
    console.error(
      "[checkout] No se pudo crear la order:",
      e instanceof Error ? e.message : e,
    );
    return Response.json(
      {
        error: "provider_error",
        message: "No se pudo crear el pago. Inténtalo de nuevo.",
      },
      { status: 502 },
    );
  }
}
