/* Handles reservados de la marca y el equipo.
   Espejo de `public.is_reserved_handle()` (migración 016): la barrera
   de verdad está en la base de datos (trigger sobre profiles.handle);
   esta lista solo sirve para dar el error claro en el formulario
   antes de enviar. Si cambia la lista en SQL, cambia también aquí.
   Normalización igual que en SQL: minúsculas y sin guiones bajos,
   guiones ni puntos ('hack_radar' = 'HackRadar' = 'hack.radar'). */

const RESERVED_HANDLES = new Set([
  "hackradar",
  "hackradarmx",
  "hackradarmxweb",
  "admin",
  "administrador",
  "moderador",
  "moderacion",
  "soporte",
  "staff",
  "oficial",
  "devsecuritymx",
  "0xrevers3r",
  "0xjuarez",
  "jesjuarez590",
]);

export function normalizeHandle(handle: string): string {
  return handle.toLowerCase().replace(/[._-]/g, "");
}

export function isReservedHandle(handle: string): boolean {
  return RESERVED_HANDLES.has(normalizeHandle(handle.trim().replace(/^@/, "")));
}

export const RESERVED_HANDLE_MESSAGE =
  "Ese apodo está reservado para el equipo de HackRadar. Elige otro.";

/** Formato de apodo válido, el mismo que pide /registro: de 3 a 20
 *  caracteres, solo letras minúsculas, números y guion bajo. Se
 *  comprueba sobre el apodo ya pasado a minúsculas. */
export function isValidHandleFormat(handle: string): boolean {
  return /^[a-z0-9_]{3,20}$/.test(handle);
}

export const HANDLE_FORMAT_MESSAGE =
  "El apodo debe tener de 3 a 20 caracteres: solo letras minúsculas, números y guion bajo (ej. 0xusuario).";
