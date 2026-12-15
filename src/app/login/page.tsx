/* /login ya no tiene pantalla propia: la bienvenida de la raíz (/)
   trae el formulario de inicio de sesión. Esta ruta solo redirige
   a / preservando ?next= (vuelta tras entrar) y ?aviso= (p. ej.
   ?aviso=enlace del callback de Supabase cuando el enlace del
   correo caducó o ya se usó). Los enlaces viejos a /login?next=...
   de toda la app siguen funcionando por esta redirección. */

import { redirect } from "next/navigation";

export default async function LoginPage(props: PageProps<"/login">) {
  const searchParams = await props.searchParams;
  const params = new URLSearchParams();
  const next = searchParams.next;
  const aviso = searchParams.aviso;
  if (typeof next === "string" && next) params.set("next", next);
  if (typeof aviso === "string" && aviso) params.set("aviso", aviso);
  const query = params.toString();
  redirect(query ? `/?${query}` : "/");
}
