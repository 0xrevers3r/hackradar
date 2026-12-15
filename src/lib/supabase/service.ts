/* Cliente de Supabase con la service_role key — SOLO para el servidor.
   Se usa únicamente en el webhook de pagos (`/api/payments/webhook`)
   y en el borrado de cuenta (`/api/account/delete`): el webhook no
   tiene sesión de usuario y debe actualizar la suscripción y el plan
   de OTRO usuario, algo que RLS no permite con la anon key; el
   borrado usa la service_role para borrar lo que RLS no deja borrar
   al cliente y para borrar el usuario de Auth. La service_role pasa
   por encima de RLS, así que este cliente NUNCA se importa desde un
   Client Component ni desde ninguna otra ruta. Si falta
   `SUPABASE_SERVICE_ROLE_KEY`, devuelve null y el webhook responde
   503 (Mercado Pago reintenta la notificación). */

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";

export function createServiceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!url || !serviceKey || url.includes("placeholder")) return null;
  return createSupabaseClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
