/* Vista estándar de "página no encontrada".
   La usa src/app/not-found.tsx (404 real de Next) y también
   /moderacion cuando quien entra no es moderador/admin: el panel
   responde exactamente igual que una ruta que no existe, sin
   confirmar que la ruta existe. */

import { EmptyState } from "@/components/ui";

export function NotFoundView() {
  return (
    <EmptyState
      icon="—"
      title="Página no encontrada"
      text="La página que buscas no existe o se movió de lugar."
      action={{ label: "Volver al inicio", href: "/" }}
    />
  );
}
