/* /paginas — páginas de empresas, equipos y proyectos, con su muro.
   Server Component: lee ?demo=1 y pasa los datos demo ya resueltos
   al PaginasContent (Client Component). Sin demo, la lista arranca vacía. */

import { Suspense } from "react";
import type { Metadata } from "next";
import { SectionHeader } from "@/components/ui";
import { PaginasContent } from "@/components/PaginasContent";
import { getDemoData, isDemoSearchParams } from "@/lib/demo";

async function PaginasLoader(props: PageProps<"/paginas">) {
  const searchParams = await props.searchParams;
  const demo = isDemoSearchParams(searchParams) ? getDemoData() : null;
  return <PaginasContent demo={demo} />;
}

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Páginas · HackRadar" };

export const instant = false;

export default function PaginasPage(props: PageProps<"/paginas">) {
  return (
    <>
      <SectionHeader
        title="Páginas"
        desc="Páginas de empresas, escuelas y organizaciones, con seguidores y sus publicaciones."
      />
      <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>
        <PaginasLoader {...props} />
      </Suspense>
    </>
  );
}
