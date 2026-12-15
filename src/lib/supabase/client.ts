/* Cliente de Supabase para el navegador (Client Components).
   Lee NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY.
   Si faltan las variables, NO rompe
   el build ni la app: avisa una sola vez en consola y usa valores
   neutros; las llamadas fallarán en tiempo de ejecución hasta que
   se pongan las variables reales en .env.local
   (ver .env.example). */

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

let warned = false;

export function createClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if ((!url || !anonKey) && !warned) {
    warned = true;
    console.warn(
      "[Supabase] Faltan NEXT_PUBLIC_SUPABASE_URL y/o NEXT_PUBLIC_SUPABASE_ANON_KEY. " +
        "Sin ellas el cliente usa valores neutros y las llamadas no funcionarán.",
    );
  }

  return createBrowserClient(
    url ?? "https://placeholder.supabase.co",
    anonKey ?? "placeholder-anon-key",
  );
}
