/* /mensajes (Server Component): resuelve ?demo=1 y pasa los datos
   al contenido interactivo. */

import { Suspense } from "react";
import { MensajesContent } from "@/components/MensajesContent";
import { getDemoData, isDemoSearchParams } from "@/lib/demo";

async function MensajesLoader(props: PageProps<"/mensajes">) {
  const searchParams = await props.searchParams;
  const demo = isDemoSearchParams(searchParams) ? getDemoData() : null;
  return <MensajesContent demo={demo} />;
}

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense>. */
export const instant = false;

export default function Page(props: PageProps<"/mensajes">) {
  return (
    <Suspense>
      <MensajesLoader {...props} />
    </Suspense>
  );
}
