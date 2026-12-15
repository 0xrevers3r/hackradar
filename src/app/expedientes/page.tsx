/* /expedientes (Server Component): resuelve ?demo=1 y pasa los datos
   (incluido el plan, que decide el bloqueo) al contenido interactivo. */

import { Suspense } from "react";
import type { Metadata } from "next";
import { ExpedientesContent } from "@/components/ExpedientesContent";
import { getDemoData, isDemoSearchParams } from "@/lib/demo";

async function ExpedientesLoader(props: PageProps<"/expedientes">) {
  const searchParams = await props.searchParams;
  const demo = isDemoSearchParams(searchParams) ? getDemoData() : null;
  return <ExpedientesContent demo={demo} />;
}

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Expedientes · HackRadar" };

export const instant = false;

export default function Page(props: PageProps<"/expedientes">) {
  return (
    <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>
      <ExpedientesLoader {...props} />
    </Suspense>
  );
}
