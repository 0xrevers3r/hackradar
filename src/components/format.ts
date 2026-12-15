/* Ayudas de formato compartidas por las secciones de Competir y
   Comunidad. Sin datos: solo formateo de fechas y presencia. */

/** Plural único de toda la app: `plural(1, "publicación", "publicaciones")`
 *  -> "1 publicación"; `plural(3, ...)` -> "3 publicaciones".
 *  Usarlo en TODOS los textos de conteo (publicaciones, mensajes,
 *  miembros, comentarios, seguidores, retos, vistas, días, puntos…). */
export function plural(n: number, uno: string, otros: string): string {
  return `${n} ${n === 1 ? uno : otros}`;
}

/* Paleta para avatares por usuario (zinc / índigo / azul; nunca verde
   ni naranja). El color se deriva del nombre, así cada usuario tiene
   siempre el mismo. */
const USER_COLORS = [
  "#3A4479",
  "#27272a",
  "#1e3a5f",
  "#0C0F14",
  "#0e7490",
  "#be185d",
  "#4c1d95",
  "#334155",
];

export function colorForName(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return USER_COLORS[h % USER_COLORS.length];
}

const MESES = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];

/** "2026-12-12" -> "12 dic 2026" (como fmtDate en la app vieja). */
export function fmtDate(iso: string): string {
  if (!iso) return "";
  const p = iso.split("-");
  if (p.length !== 3) return iso;
  return `${parseInt(p[2], 10)} ${MESES[parseInt(p[1], 10) - 1] ?? ""} ${p[0]}`;
}

/** Días que faltan para un evento: "Hoy", "Mañana", "Faltan N días".
 *  Devuelve null sin fecha, con fecha inválida o si ya pasó. Acepta
 *  fecha ("2026-12-12") o fecha y hora ISO ("2026-12-12T10:00:00Z"). */
export function daysUntilLabel(iso: string | null): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const days = Math.ceil((t - Date.now()) / 86400000);
  if (days < 0) return null;
  if (days === 0) return "Hoy";
  if (days === 1) return "Mañana";
  return `Faltan ${days} días`;
}

/** Presencia derivada de la última actividad (solo modo demo):
 *  menos de 1 h -> "En línea", menos de 24 h -> "Hoy",
 *  menos de 7 días -> "Esta semana". */
export function presenceLabel(updatedAt: number): string {
  const diff = Date.now() - updatedAt;
  if (diff < 3600000) return "En línea";
  if (diff < 86400000) return "Hoy";
  if (diff < 7 * 86400000) return "Esta semana";
  return new Date(updatedAt).toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
  });
}
