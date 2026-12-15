/* Inicio (Server Component).
   Lee ?demo=1 de los searchParams del servidor y, solo en ese caso,
   siembra los datos de demostración (src/lib/demo.ts). En el flujo
   normal demo es null y la página arranca vacía, como debe ser.
   La decisión entre bienvenida (sin sesión) y feed (con sesión o
   ?demo=1) vive en HomeGate, un Client Component: la sesión de
   Supabase solo se lee en el navegador.
   La lectura de searchParams va dentro de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}> para no bloquear
   la navegación instantánea (advertencia instant-shell-url-data). */

import { Suspense } from "react";
import type { Metadata } from "next";
import { HomeGate } from "@/components/HomeGate";
import { getDemoData, isDemoSearchParams } from "@/lib/demo";

async function HomeLoader(props: PageProps<"/">) {
  const searchParams = await props.searchParams;
  const demo = isDemoSearchParams(searchParams) ? getDemoData() : null;
  return <HomeGate demo={demo} />;
}

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Inicio · HackRadar" };

export const instant = false;

export default function Home(props: PageProps<"/">) {
  return (
    <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>
      <HomeLoader {...props} />
    </Suspense>
  );
}
