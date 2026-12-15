/* /ajustes — Server Component: resuelve ?demo=1 y pasa los datos a
   la vista de cliente (el formulario completo). */

import { getDemoData, isDemoSearchParams } from "@/lib/demo";
import { AjustesView } from "@/components/AjustesView";

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense>. */
export const instant = false;

export default async function Page(props: PageProps<"/ajustes">) {
  const sp = await props.searchParams;
  const demo = isDemoSearchParams(sp) ? getDemoData() : null;
  return <AjustesView demo={demo} />;
}
