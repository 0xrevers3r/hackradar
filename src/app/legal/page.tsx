/* /legal — Server Component: lee ?doc=<id> para abrir un documento
   concreto del acordeón (los enlaces de Ajustes y del registro usan
   esta ruta). */

import { LegalView } from "@/components/LegalView";
import type { Metadata } from "next";

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender de que los datos de
   la URL se leyeron fuera de <Suspense fallback={<p className="hint" role="status">Cargando…</p>}>. */
export const metadata: Metadata = { title: "Legal · HackRadar" };

export const instant = false;

export default async function Page(props: PageProps<"/legal">) {
  const sp = await props.searchParams;
  const doc = typeof sp.doc === "string" ? sp.doc : null;
  return <LegalView initialDoc={doc} />;
}
