/* /panel (Mi panel) — Server Component: resuelve ?demo=1 y pasa los
   datos a la vista de cliente. En la app vieja el panel era una
   tarjeta dentro de /perfil; aquí es su propia ruta, en el grupo
   "Mi cuenta" del menú. */

import { getDemoData, isDemoSearchParams } from "@/lib/demo";
import type { Metadata } from "next";
import { PanelView } from "@/components/PanelView";

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Mi panel · HackRadar" };

export const instant = false;

export default async function Page(props: PageProps<"/panel">) {
  const sp = await props.searchParams;
  const demo = isDemoSearchParams(sp) ? getDemoData() : null;
  return <PanelView demo={demo} />;
}
