/* Borrado de cuenta: tablas que el cliente NO puede borrar por RLS.
   Sin SUPABASE_SERVICE_ROLE_KEY, un DELETE con la sesión del usuario
   sobre estas tablas borra cero filas y NO devuelve error (RLS
   filtra las filas en silencio), así que la ruta de borrado debe
   marcarlas como pendientes desde el inicio en vez de confiar en
   que el DELETE falle. Solo la service_role (que pasa por encima
   de RLS) o el administrador desde el panel pueden limpiarlas. */

export const SERVICE_ONLY_DELETE_TABLES = [
  /* 027 quitó profiles_delete_own (auto-desbaneo A1): sin
     service_role la fila de perfil tampoco se puede borrar. */
  "profiles",
  "ctf_solves",
  "training_progress",
  "training_attempts",
  "subscriptions",
] as const;

/** Pendientes iniciales según haya o no clave de servicio. */
export function initialPendingTables(hasServiceRole: boolean): string[] {
  return hasServiceRole ? [] : [...SERVICE_ONLY_DELETE_TABLES];
}

/** Los datos solo están borrados si no queda ninguna tabla pendiente. */
export function isDataDeleted(pendingTables: string[]): boolean {
  return pendingTables.length === 0;
}
