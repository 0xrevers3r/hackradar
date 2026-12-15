/* /moderacion (panel de moderación, oculto a propósito).
   No está en la navegación de nadie: se entra desde la entrada
   discreta de Ajustes (solo moderador/admin) o por URL directa.
   Para quien no sea del equipo —con o sin sesión, con o sin
   ?demo=1— la vista responde como una página que no existe (404):
   aquí ya no hay datos demo, porque mostrar el panel de ejemplo a
   cualquiera revelaba que el panel existe. El acceso real lo
   verifica la vista contra el rol del perfil y, en el servidor,
   las políticas y RPC de las migraciones 015/016.
   PanelKeyGate (migración 021) envuelve al panel: confirmado el
   rol de equipo y el segundo factor TOTP si está enrolado, pide la
   clave única de 15 dígitos de cada miembro antes de montar el
   panel y cargar la cola. */

import { ModeracionView } from "@/components/ModeracionView";
import { PanelKeyGate } from "@/components/PanelKeyGate";

export default function Page() {
  return (
    <PanelKeyGate>
      <ModeracionView />
    </PanelKeyGate>
  );
}
