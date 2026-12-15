/* /reels — feed vertical de videos cortos 9:16.
   Server Component: lee ?demo=1 y pasa los datos demo ya resueltos
   al ReelsFeed (Client Component). Sin demo, el feed arranca vacío. */

import { Suspense } from "react";
import type { Metadata } from "next";
import { SectionHeader } from "@/components/ui";
import { ReelsFeed } from "@/components/ReelsFeed";
import { getDemoData, isDemoSearchParams } from "@/lib/demo";

async function ReelsLoader(props: PageProps<"/reels">) {
  const searchParams = await props.searchParams;
  const demo = isDemoSearchParams(searchParams) ? getDemoData() : null;
  return <ReelsFeed demo={demo} />;
}

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Reels · HackRadar" };

export const instant = false;

export default function ReelsPage(props: PageProps<"/reels">) {
  return (
    <>
      <SectionHeader
        title="Reels"
        desc="Videos cortos verticales de la comunidad: ciberseguridad, IA, hacking, CTF, redes y forense."
      />
      <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>
        <ReelsLoader {...props} />
      </Suspense>
    </>
  );
}
