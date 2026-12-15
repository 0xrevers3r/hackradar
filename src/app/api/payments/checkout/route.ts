/* POST /api/payments/checkout — crea la preferencia de Mercado Pago.
   Requiere sesión (401 sin ella). Sin credenciales de Mercado Pago
   devuelve 503 { error: "not_configured" }: la UI de Planes lo
   traduce a "el pago aún no está activo". Nunca cobra nada por sí
   misma: solo devuelve la URL del checkout de Mercado Pago, donde
   paga el usuario. La suscripción queda en estado 'pending' hasta
   que el webhook confirme el pago. */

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
      { error: "unauthorized", message: "Inicia sesión para pagar un plan." },
      { status: 401 },
    );
  }

  /* Límite por usuario: crear preferencias es una acción manual
     (1-2 veces por compra); 5 en 10 minutos frena el spam de
     preferencias y de filas 'pending' sin molestar a nadie. */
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
      { error: "bad_request", message: "Plan inválido." },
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

  /* La URL pública de la app (para las URLs de regreso y el webhook)
     debe venir de configuración. En producción nunca se usa el
     origen de la petición: el header Host lo pone quien llama y un
     atacante podría desviar los `back_urls` y el `notification_url`
     a su dominio. En desarrollo se admite el origen local. */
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
  const checkoutUrl = appUrl || new URL(request.url).origin;
  try {
    const preference = await provider.createPreference({
      plan,
      userId: user.id,
      email: user.email ?? null,
      appUrl: checkoutUrl,
    });
    /* Comprobante en 'pending': el webhook lo pasa a 'active' al
       confirmar el pago. RLS solo permite crear 'pending' propio. */
    const { error } = await supabase.from("subscriptions").insert({
      user_id: user.id,
      plan,
      status: "pending",
      mp_preference_id: preference.preferenceId,
    });
    if (error) {
      return Response.json(
        { error: "server_error", message: "No se pudo registrar el pago. Inténtalo de nuevo." },
        { status: 500 },
      );
    }
    return Response.json({
      init_point: preference.initPoint,
      preference_id: preference.preferenceId,
    });
  } catch (e) {
    /* Mensaje genérico al cliente: el error del proveedor puede
       traer detalles internos (ids, motivos de Mercado Pago) que no
       deben salir del servidor. El detalle queda en el log. */
    console.error(
      "[checkout] No se pudo crear la preferencia:",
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
