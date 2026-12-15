/* Puerta de la raíz (/): decide entre bienvenida y feed según la
   sesión. Vive aquí (y no en page.tsx, que es Server Component)
   porque la sesión de Supabase se lee en el navegador.
   - Con sesión, o con ?demo=1: el feed de siempre (HomeContent).
   - Sin sesión y sin demo: solo la bienvenida (Welcome).
   - Mientras la sesión se resuelve: un cargando neutro, nunca la
     bienvenida seguida del feed (sin parpadeo). En demo no se
     espera a la sesión: el feed demo no la necesita. */

"use client";

import { useSearchParams } from "next/navigation";
import { HomeContent } from "@/components/HomeContent";
import Welcome from "@/components/Welcome";
import { useDemoMode } from "@/lib/demo-mode";
import { useSessionUser } from "@/components/useSessionUser";
import type { DemoData } from "@/lib/demo";

export function HomeGate({ demo }: { demo: DemoData | null }) {
  const isDemo = useDemoMode();
  const { user, loading } = useSessionUser();
  const searchParams = useSearchParams();

  /* Sesión aún sin resolver (y no es demo): cargando neutro. */
  if (!isDemo && loading) {
    return (
      <p
        className="hint"
        role="status"
        style={{ textAlign: "center", marginTop: "4rem" }}
      >
        Cargando HackRadar…
      </p>
    );
  }

  if (isDemo || user) {
    return <HomeContent demo={demo} />;
  }

  return (
    <Welcome
      next={searchParams.get("next")}
      aviso={searchParams.get("aviso")}
    />
  );
}
