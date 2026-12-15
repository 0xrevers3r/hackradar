/* /comunidades — comunidades por tema, con muro y chat propios.
   Server Component: lee ?demo=1 y pasa los datos demo ya resueltos
   al ComunidadesContent (Client Component). Sin demo, la lista arranca vacía. */

import { Suspense } from "react";
import type { Metadata } from "next";
import { SectionHeader } from "@/components/ui";
import { ComunidadesContent } from "@/components/ComunidadesContent";
import { getDemoData, isDemoSearchParams } from "@/lib/demo";

async function ComunidadesLoader(props: PageProps<"/comunidades">) {
  const searchParams = await props.searchParams;
  const demo = isDemoSearchParams(searchParams) ? getDemoData() : null;
  return <ComunidadesContent demo={demo} />;
}

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Comunidades · HackRadar" };

export const instant = false;

export default function ComunidadesPage(props: PageProps<"/comunidades">) {
  return (
    <>
      <SectionHeader
        title="Comunidades"
        desc="Comunidades por tema, cada una con sus publicaciones y su chat."
      />
      <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>
        <ComunidadesLoader {...props} />
      </Suspense>
    </>
  );
}
