/* /cve (Server Component): resuelve ?demo=1 y pasa los datos al
   contenido interactivo. */

import { Suspense } from "react";
import type { Metadata } from "next";
import { CveContent } from "@/components/CveContent";
import { getDemoData, isDemoSearchParams } from "@/lib/demo";

async function CveLoader(props: PageProps<"/cve">) {
  const searchParams = await props.searchParams;
  const demo = isDemoSearchParams(searchParams) ? getDemoData() : null;
  return <CveContent demo={demo} />;
}

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "CVE colaborativo · HackRadar" };

export const instant = false;

export default function Page(props: PageProps<"/cve">) {
  return (
    <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>
      <CveLoader {...props} />
    </Suspense>
  );
}
