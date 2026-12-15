/* Cliente de Supabase para el servidor (Server Components, Server
   Actions y Route Handlers). Lee las mismas variables públicas que el
   cliente del navegador y guarda la sesión en cookies con @supabase/ssr.
   Si faltan las variables, NO rompe
   el build: avisa una sola vez en consola y usa valores neutros; las
   llamadas fallarán en tiempo de ejecución hasta que se pongan las
   variables reales en .env.local.
   NUNCA uses aquí la service_role key: solo la anon key pública. */

import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

let warned = false;

export async function createClient(): Promise<SupabaseClient> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if ((!url || !anonKey) && !warned) {
    warned = true;
    console.warn(
      "[Supabase] Faltan NEXT_PUBLIC_SUPABASE_URL y/o NEXT_PUBLIC_SUPABASE_ANON_KEY. " +
        "Sin ellas el cliente usa valores neutros y las llamadas no funcionarán.",
    );
  }

  const cookieStore = await cookies();

  return createServerClient(
    url ?? "https://placeholder.supabase.co",
    anonKey ?? "placeholder-anon-key",
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // setAll se llama desde un Server Component: las cookies no se
            // pueden escribir ahí; el middleware se encarga de refrescarlas.
          }
        },
      },
    },
  );
}
