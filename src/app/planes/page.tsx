/* /planes — Server Component: tabla comparativa, organizadores y
   referidos. Con ?demo=1 el plan actual es el Avanzado del fundador
   y se muestran sus puntos y referidos; sin demo, PlanTable lee el
   plan real de la sesión en el navegador y lo resalta. */

import { SectionHeader } from "@/components/ui";
import type { Metadata } from "next";
import { PlanTable } from "@/components/PlanTable";
import { getDemoData, isDemoSearchParams } from "@/lib/demo";

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Planes · HackRadar" };

export const instant = false;

export default async function Page(props: PageProps<"/planes">) {
  const sp = await props.searchParams;
  const demo = isDemoSearchParams(sp) ? getDemoData() : null;

  return (
    <>
      <SectionHeader
        title="Planes"
        desc="El gratuito sigue completo para la comunidad; apoyar es voluntario en Buy Me a Coffee y los organizadores pagan con Mercado Pago."
      />
      <PlanTable
        initialPlan={demo ? demo.profile.plan : null}
        points={demo ? demo.points : undefined}
        referrals={demo ? demo.referrals : undefined}
        referralsPaid={demo ? demo.referralsPaid : undefined}
        refCode={demo ? demo.refCode : undefined}
        demo={Boolean(demo)}
      />
    </>
  );
}
