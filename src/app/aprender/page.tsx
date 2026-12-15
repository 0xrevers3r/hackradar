/* /aprender (Server Component). El contenido educativo es fijo, así
   que la página solo renderiza el contenido interactivo. */

import { TrainingHub } from "@/components/TrainingHub";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Aprender · HackRadar" };

export default function Page() {
  return <TrainingHub />;
}
