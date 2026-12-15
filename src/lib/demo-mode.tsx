/* Hook para leer ?demo=1 en Client Components.
   (Vive aparte de src/lib/demo.ts porque ese módulo es neutro y se usa
   también desde Server Components; un módulo con "use client" no se
   puede llamar desde el servidor.)
   Nota: useSearchParams() exige un límite <Suspense> arriba. El layout
   ya envuelve el shell en <Suspense>, así que este hook es seguro en
   cualquier página dentro del layout. */

"use client";

import { useSearchParams } from "next/navigation";

export function useDemoMode(): boolean {
  const params = useSearchParams();
  return params.get("demo") === "1";
}
