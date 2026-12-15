/* Callback de Supabase Auth (Fase 6).
   Supabase envía los enlaces de confirmación de correo y de
   recuperación de contraseña con un `?code=...` (PKCE). Esta ruta
   lo canjea por una sesión con el cliente de servidor (que guarda
   la sesión en cookies) y redirige a `?next=...`. Sin esta ruta,
   los enlaces de correo no iniciarían sesión en el App Router.
   Si el enlace caducó o ya se usó, Supabase redirige aquí con
   `?error=...` (o no hay `code`): se va a /login?aviso=enlace y
   es el login el que explica qué pasó y qué hacer. */

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/* Solo rutas internas: un `next` externo, vacío o `//otro-sitio`
   se ignora y se va a /perfil. Sin esto, un enlace de correo
   manipulado podría sacar al usuario de la app. */
function safeNext(raw: string | null): string {
  if (raw && raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return "/perfil";
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = safeNext(searchParams.get("next"));

  if (searchParams.get("error") || !code) {
    return NextResponse.redirect(`${origin}/login?aviso=enlace`);
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(`${origin}/login?aviso=enlace`);
  }
  /* El canje deja la sesión de recuperación en cookies: al llegar
     a /restablecer, el cliente del navegador ya la ve y la página
     muestra el formulario de la contraseña nueva. */
  return NextResponse.redirect(`${origin}${next}`);
}
