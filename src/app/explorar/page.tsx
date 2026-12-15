/* /explorar — buscador y tendencias de la comunidad.
   Server Component: lee ?demo=1 y pasa los datos demo ya resueltos
   al ExplorarContent (Client Component). Sin demo, todo arranca vacío. */

import { Suspense } from "react";
import type { Metadata } from "next";
import { SectionHeader } from "@/components/ui";
import { ExplorarContent } from "@/components/ExplorarContent";
import { getDemoData, isDemoSearchParams } from "@/lib/demo";

async function ExplorarLoader(props: PageProps<"/explorar">) {
  const searchParams = await props.searchParams;
  const demo = isDemoSearchParams(searchParams) ? getDemoData() : null;
  /* ?q= viene del buscador de la columna derecha del Inicio. */
  const q = typeof searchParams.q === "string" ? searchParams.q : "";
  return <ExplorarContent demo={demo} initialQuery={q} />;
}

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Explorar · HackRadar" };

export const instant = false;

export default function ExplorarPage(props: PageProps<"/explorar">) {
  return (
    <>
      <SectionHeader
        title="Explorar"
        desc="Busca personas, publicaciones y comunidades, y mira las tendencias de tu comunidad."
      />
      <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>
        <ExplorarLoader {...props} />
      </Suspense>
    </>
  );
}
