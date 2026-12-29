/* /planes — Server Component: todo gratis para usuarios con apoyo
   voluntario, organizadores y referidos. Con ?demo=1 se muestran
   los puntos y referidos de la demostración. */

import { SectionHeader } from "@/components/ui";
import type { Metadata } from "next";
import { PlanTable } from "@/components/PlanTable";
import { getDemoData, isDemoSearchParams } from "@/lib/demo";

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Planes y apoyo · HackRadar" };

export const instant = false;

export default async function Page(props: PageProps<"/planes">) {
  const sp = await props.searchParams;
  const demo = isDemoSearchParams(sp) ? getDemoData() : null;

  return (
    <>
      <SectionHeader
        title="Planes y apoyo"
        desc="Para usuarios todo es gratis, con todas las funciones desbloqueadas. Apoyar es voluntario en Buy Me a Coffee; solo los organizadores pagan, con Mercado Pago."
      />
      <PlanTable
        cobro={typeof sp.cobro === "string" ? sp.cobro : undefined}
        points={demo ? demo.points : undefined}
        referrals={demo ? demo.referrals : undefined}
        refCode={demo ? demo.refCode : undefined}
        demo={Boolean(demo)}
      />
    </>
  );
}
