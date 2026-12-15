/* /perfil — Server Component: resuelve ?demo=1 y pasa los datos a
   la vista de cliente (pestañas, sesión). */

import { getDemoData, isDemoSearchParams } from "@/lib/demo";
import type { Metadata } from "next";
import { ProfileView } from "@/components/ProfileView";

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Mi perfil · HackRadar" };

export const instant = false;

export default async function Page(props: PageProps<"/perfil">) {
  const sp = await props.searchParams;
  const demo = isDemoSearchParams(sp) ? getDemoData() : null;
  return <ProfileView demo={demo} />;
}
