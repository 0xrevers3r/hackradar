/* /historias — riel y visor de historias de 24 h.
   Ruta sin entrada propia en el menú (como en la app vieja, donde las
   historias viven en el riel de Inicio): se llega desde Inicio o por
   URL directa. Server Component: lee ?demo=1 y pasa los datos demo ya
   resueltos al HistoriasContent (Client Component). Sin demo, el riel
   arranca vacío.
   Nota: no usa PageProps<"/historias"> porque los tipos de rutas
   generados aún no incluyen esta ruta nueva; el build los regenera. */

import { Suspense } from "react";
import type { Metadata } from "next";
import { SectionHeader } from "@/components/ui";
import { HistoriasContent } from "@/components/HistoriasContent";
import { getDemoData, isDemoSearchParams } from "@/lib/demo";

type HistoriasPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function HistoriasLoader(props: HistoriasPageProps) {
  const searchParams = await props.searchParams;
  const demo = isDemoSearchParams(searchParams) ? getDemoData() : null;
  return <HistoriasContent demo={demo} />;
}

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Historias · HackRadar" };

export const instant = false;

export default function HistoriasPage(props: HistoriasPageProps) {
  return (
    <>
      <SectionHeader
        title="Historias"
        desc="Historias de 24 horas: un texto corto, una foto o las dos cosas. Se borran solas al vencer."
      />
      <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>
        <HistoriasLoader {...props} />
      </Suspense>
    </>
  );
}
