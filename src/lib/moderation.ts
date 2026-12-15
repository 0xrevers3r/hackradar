import type {
  ModerationActionType,
  ProfileRole,
  ReportReason,
  ReportResolution,
  ReportStatus,
  ReportTargetType,
} from "@/lib/types";

export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: "spam", label: "Spam o publicidad engañosa" },
  { value: "acoso", label: "Acoso o amenazas" },
  { value: "estafa", label: "Estafa o fraude" },
  { value: "suplantacion", label: "Suplantación de identidad" },
  { value: "contenido_ilegal", label: "Contenido ilegal o peligroso" },
  { value: "otro", label: "Otro motivo" },
];

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  spam: "Spam",
  acoso: "Acoso",
  estafa: "Estafa",
  suplantacion: "Suplantación",
  contenido_ilegal: "Contenido ilegal",
  otro: "Otro",
};

export const REPORT_TARGET_LABELS: Record<ReportTargetType, string> = {
  post: "Publicación",
  comment: "Comentario",
  user: "Cuenta",
  message: "Mensaje directo",
  community_post: "Publicación de comunidad",
  reel: "Reel",
  story: "Historia",
};

export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  pendiente: "Pendiente",
  en_revision: "En revisión",
  resuelto: "Resuelto",
  descartado: "Descartado",
};

export const REPORT_RESOLUTION_LABELS: Record<ReportResolution, string> = {
  sin_accion: "Sin acción",
  contenido_borrado: "Contenido borrado",
  advertencia: "Advertencia",
  suspension: "Suspensión",
  baneo: "Baneo",
};

export const MODERATION_ACTION_LABELS: Record<ModerationActionType, string> = {
  advertencia: "Advertencia",
  suspension: "Suspensión",
  baneo: "Baneo",
  desbaneo: "Desbaneo",
  contenido_borrado: "Contenido borrado",
  reporte_descartado: "Reporte descartado",
  rol_cambiado: "Rol cambiado",
  invitacion_creada: "Invitación creada",
  invitacion_aceptada: "Invitación aceptada",
  invitacion_rechazada: "Invitación rechazada",
  invitacion_revocada: "Invitación revocada",
  poder_admin_otorgado: "Poder de nombrar admins otorgado",
  poder_admin_retirado: "Poder de nombrar admins retirado",
  clave_panel_reseteada: "Clave del panel restablecida",
};

export function isModeratorRole(role: ProfileRole | null | undefined): boolean {
  return role === "moderador" || role === "admin";
}

export function isBanActive(
  bannedUntil: string | null | undefined,
  now = Date.now(),
): boolean {
  if (!bannedUntil) return false;
  if (bannedUntil === "infinity") return true;
  const until = Date.parse(bannedUntil);
  return Number.isFinite(until) && until > now;
}

export function banUntilLabel(bannedUntil: string | null | undefined): string {
  if (!bannedUntil) return "sin fecha";
  if (bannedUntil === "infinity") return "de forma permanente";
  const date = new Date(bannedUntil);
  if (Number.isNaN(date.getTime())) return "hasta una fecha no válida";
  return `hasta el ${new Intl.DateTimeFormat("es-MX", {
    dateStyle: "long",
    timeStyle: "short",
  }).format(date)}`;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return !!value && UUID_RE.test(value);
}
