/* /guardados — Server Component: resuelve ?demo=1 y pasa los datos a
   la vista de cliente (crear, mover y quitar colecciones). */

import { getDemoData, isDemoSearchParams } from "@/lib/demo";
import type { Metadata } from "next";
import { GuardadosView } from "@/components/GuardadosView";

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Guardados · HackRadar" };

export const instant = false;

export default async function Page(props: PageProps<"/guardados">) {
  const sp = await props.searchParams;
  const demo = isDemoSearchParams(sp) ? getDemoData() : null;
  return <GuardadosView demo={demo} />;
}
