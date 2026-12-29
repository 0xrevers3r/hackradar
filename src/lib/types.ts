/* =====================================================================
   Tipos TypeScript de las entidades de HackRadar (Supabase).
   Reflejan las migraciones de supabase/migrations/ (001_base.sql,
   002_new_tables.sql, 003_rls.sql). Los ids de usuario son el id de
   Supabase Auth (`auth.users.id`); `Profile.id` ES ese id.
   Las fechas llegan como cadenas ISO 8601.
   ===================================================================== */

/** Id de usuario = id de Supabase Auth = id del perfil. */
export type UserId = string;

/* free = usuario (todo gratis). basico/medio/avanzado son los
   planes de usuario viejos, ya no se venden; organizador_* son
   los únicos planes de pago actuales. */
export type PlanId =
  | "free"
  | "basico"
  | "medio"
  | "avanzado"
  | "organizador_empresa"
  | "organizador_escuela"
  | "organizador_comunidad";

export type AccountType = "personal" | "empresa" | "escuela" | "comunidad";

export type ProfileVisibility = "public" | "companies" | "private";

export type ProfileRole = "usuario" | "moderador" | "admin";

export type FounderRank = "Pionero" | "Impulsor" | "Fundador Premium";

/** Rango máximo: Súper Hacker (2,500 XP). Ver src/lib/ranks.ts. */
export type RankName =
  | "Novato"
  | "Aprendiz"
  | "Explorador"
  | "Hacker"
  | "Hacker Avanzado"
  | "Élite"
  | "Maestro Hacker"
  | "Súper Hacker";

/** Rango secreto Fantasma 0-Day: no es un rango normal; se guarda aparte. */
export type SecretRank = "Fantasma 0-Day";

export interface Profile {
  id: UserId;
  handle: string;
  display_name: string;
  bio: string;
  avatar_color: string;
  avatar_url: string | null;
  headline: string;
  city: string;
  school: string;
  team: string;
  skills: string[];
  availability: string;
  availability_message: string;
  status: string;
  cover_color: string;
  account_type: AccountType;
  visibility: ProfileVisibility;
  role: ProfileRole;
  xp: number;
  points: number;
  streak_days: number;
  level: number;
  rank: string;
  founder_rank: FounderRank | null;
  plan: PlanId;
  plan_expires_at: string | null;
  referral_code: string | null;
  referred_by: UserId | null;
  secret_rank_visible: boolean;
  banner_url: string | null;
  banner_color: string;
  banned_until: string | null;
  ban_reason: string | null;
  banned_by: UserId | null;
  banned_at: string | null;
  created_at: string;
  updated_at: string;
}

/* ------------------------------- Feed ------------------------------- */

export type PostType = "post" | "corta" | "writeup";

export interface Post {
  id: string;
  author_id: UserId;
  body: string;
  /** Formato: post normal, corto (≤280 caracteres) o writeup. */
  post_type: PostType;
  category: string;
  image_url: string | null;
  /** Hilo: id del post al que responde (null si es post raíz). */
  parent_id: string | null;
  /** Repost: id del post original (null si no es repost). */
  repost_of_id: string | null;
  /** Cita: id del post citado (null si no es cita). */
  quote_of_id: string | null;
  /** Post publicado en el muro de una página (null si es personal). */
  page_id: string | null;
  created_at: string;
  updated_at: string;
}

/** Post con los datos del autor y contadores (como los devolvía el
 *  backend portable en GET /api/posts). */
export interface PostWithAuthor extends Post {
  author_handle: string;
  author_display_name: string;
  author_avatar_color: string;
  comments_count: number;
  reactions: Record<string, number>;
}

export interface Comment {
  id: string;
  post_id: string;
  author_id: UserId;
  body: string;
  created_at: string;
  updated_at: string;
}

export interface Reaction {
  id: string;
  post_id: string;
  user_id: UserId;
  emoji: string;
  created_at: string;
}

export interface Follow {
  id: string;
  follower_id: UserId;
  following_id: UserId;
  created_at: string;
}

/* ------------------------------ Equipos ----------------------------- */

export interface Team {
  id: string;
  name: string;
  description: string;
  created_by: UserId;
  created_at: string;
  updated_at: string;
}

export type TeamMemberRole = "miembro" | "lider";

export interface TeamMember {
  id: string;
  team_id: string;
  user_id: UserId;
  role: TeamMemberRole;
  joined_at: string;
}

/* ------------------------ Salas de reuniones ------------------------ */

export interface Room {
  id: string;
  name: string;
  description: string;
  created_by: UserId;
  is_public: boolean;
  created_at: string;
  updated_at: string;
}

export interface RoomMessage {
  id: string;
  room_id: string;
  author_id: UserId;
  body: string;
  created_at: string;
}

export type RoomTaskStatus = "pendiente" | "en_progreso" | "hecho";

export interface RoomTask {
  id: string;
  room_id: string;
  title: string;
  description: string;
  assigned_to: UserId | null;
  status: RoomTaskStatus;
  created_by: UserId;
  created_at: string;
  updated_at: string;
}

/* ------------------------- Aprender: guías -------------------------- */

export type GuideDifficulty = "principiante" | "intermedio" | "avanzado";

export interface GuideStep {
  title: string;
  content: string;
}

export interface Guide {
  id: string;
  title: string;
  description: string;
  difficulty: GuideDifficulty;
  category: string;
  steps: GuideStep[];
  order_index: number;
  created_at: string;
  updated_at: string;
}

export interface GuideStepProgress {
  id: string;
  user_id: UserId;
  guide_id: string;
  step_index: number;
  completed_at: string;
}

export interface GuidedCtf {
  id: string;
  title: string;
  description: string;
  difficulty: GuideDifficulty;
  order_index: number;
  created_at: string;
  updated_at: string;
}

export type GuidedProgressStatus = "en_progreso" | "completado";

export interface GuidedProgress {
  id: string;
  user_id: UserId;
  guided_ctf_id: string;
  status: GuidedProgressStatus;
  completed_at: string | null;
}

/* ------------------------------ CTF --------------------------------- */

export type CtfDifficulty = "facil" | "medio" | "dificil";

/**
 * Reto CTF tal como lo ve el cliente: SIN `flag_hash`.
 * La lectura pública usa la vista `ctf_challenges_public`
 * (ver 003_rls.sql); la flag se comprueba con `verify_ctf_flag()`.
 */
export interface CtfChallenge {
  id: string;
  title: string;
  description: string;
  category: string;
  difficulty: CtfDifficulty;
  /** XP que otorga resolverlo (10–1000). */
  points: number;
  created_by: UserId;
  is_guided: boolean;
  created_at: string;
  updated_at: string;
}

/** Reto con contador de soluciones (como GET /api/ctf/challenges). */
export interface CtfChallengeWithSolves extends CtfChallenge {
  solves_count: number;
}

export interface CtfSolve {
  id: string;
  challenge_id: string;
  user_id: UserId;
  solved_at: string;
}

/** Fila de un reto resuelto con los datos del reto (GET /api/ctf/solves/me). */
export interface CtfSolveWithChallenge extends CtfSolve {
  title: string;
  category: string;
  difficulty: CtfDifficulty;
  points: number;
}

/* --------------------------- Hackatones ----------------------------- */

export interface Hackathon {
  id: string;
  title: string;
  description: string;
  starts_at: string | null;
  ends_at: string | null;
  location: string;
  url: string | null;
  created_at: string;
  updated_at: string;
}

export interface HackathonResult {
  id: string;
  hackathon_id: string;
  user_id: UserId;
  team_id: string | null;
  place: number | null;
  prize: string | null;
  created_at: string;
}

/** Asistencia a un hackatón (migración 013): confirmar asistencia
 *  ('asistire'), marcar interés ('interesa') y recordatorio in-app.
 *  Una fila por usuario y hackatón. El recordatorio es solo una
 *  marca: no hay envío de correos ni notificaciones push. */
export type HackathonAttendanceStatus = "asistire" | "interesa";

export interface HackathonAttendance {
  id: string;
  hackathon_id: string;
  user_id: UserId;
  status: HackathonAttendanceStatus;
  remind: boolean;
  created_at: string;
  updated_at: string;
}

/* ----------------------- CVE colaborativo --------------------------- */
/* Sin PoCs, por divulgación responsable (ver 001_base.sql). */

export type CveSeverity = "baja" | "media" | "alta" | "critica";

export type CveStatus = "en_revision" | "confirmado" | "publicado" | "descartado";

export interface CveFinding {
  id: string;
  title: string;
  description: string;
  severity: CveSeverity;
  cwe: string;
  status: CveStatus;
  reporter_id: UserId;
  vendor: string;
  reported_at: string;
  created_at: string;
  updated_at: string;
}

/** Hallazgo con los datos del reportero (como GET /api/cve). */
export interface CveFindingWithReporter extends CveFinding {
  reporter_handle: string;
  reporter_display_name: string;
}

/* ----------------------- Referidos y canjes ------------------------- */

export interface Referral {
  id: string;
  referrer_id: UserId;
  referred_id: UserId;
  code: string;
  paid_at_registration: boolean;
  /** +100 al registrarse, +200 si paga al registrarse. */
  points_awarded: number;
  created_at: string;
}

export interface Redemption {
  id: string;
  user_id: UserId;
  /** Puntos gastados: 150 / 250 / 450. */
  points_spent: number;
  /** Ej. "1 mes gratis". */
  reward: string;
  created_at: string;
}

/* ----------------- Solicitudes, oportunidades, miembros ------------- */

export type ApplicationType =
  | "organizador_empresa"
  | "organizador_escuela"
  | "organizador_comunidad"
  | string;

export type ApplicationStatus = "pendiente" | "aprobada" | "rechazada";

export interface Application {
  id: string;
  user_id: UserId;
  type: ApplicationType;
  status: ApplicationStatus;
  details: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface Opportunity {
  id: string;
  title: string;
  description: string;
  company: string;
  type: string;
  location: string;
  url: string | null;
  created_at: string;
  updated_at: string;
}

export type CompanyRequestStatus =
  | "pendiente"
  | "en_proceso"
  | "resuelta"
  | "descartada";

export interface CompanyRequest {
  id: string;
  company_name: string;
  contact_email: string;
  message: string;
  status: CompanyRequestStatus;
  created_at: string;
}

export interface Member {
  id: string;
  organization: string;
  user_id: UserId;
  role: string;
  joined_at: string;
}

/* ---------------------------- Mensajes ------------------------------ */

export interface Conversation {
  id: string;
  created_by: UserId | null;
  created_at: string;
  updated_at: string;
}

export type ConversationParticipantState =
  | "accepted"
  | "pending"
  | "declined";

export interface ConversationParticipant {
  id: string;
  conversation_id: string;
  user_id: UserId;
  last_read_at: string | null;
  state: ConversationParticipantState;
  responded_at: string | null;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: UserId;
  body: string;
  read_at: string | null;
  created_at: string;
}

/** Conversación con participantes, último mensaje y no leídos
 *  (como GET /api/messages/conversations del backend portable). */
export interface ConversationWithDetails extends Conversation {
  participants: {
    user_id: UserId;
    handle: string;
    display_name: string;
    avatar_color: string;
    last_read_at: string | null;
  }[];
  last_message: {
    id: string;
    sender_id: UserId;
    body: string;
    created_at: string;
  } | null;
  unread_count: number;
}

/* ---------------- Actividad diaria y documentos legales ------------- */

export interface ActivityDay {
  id: string;
  user_id: UserId;
  activity_date: string;
  xp_earned: number;
}

export type LegalDocument =
  | "terminos"
  | "aviso_privacidad"
  | "cookies"
  | "seguridad"
  | "divulgacion_responsable";

export interface LegalAcceptance {
  id: string;
  user_id: UserId;
  document: LegalDocument | string;
  version: string;
  accepted_at: string;
}

/* ------------------- Historias, Reels, Páginas ---------------------- */
/* Tablas nuevas de 002_new_tables.sql (multiformato). */

export interface Story {
  id: string;
  author_id: UserId;
  body: string;
  bg_color: string;
  image_url: string | null;
  created_at: string;
  /** Creación + 24 horas. */
  expires_at: string;
}

export interface Reel {
  id: string;
  author_id: UserId;
  title: string;
  description: string;
  category: string;
  /** Vídeo vertical MP4/WebM/MOV, hasta 13 MB. */
  video_url: string;
  poster_url: string | null;
  duration_seconds: number | null;
  /** Insignia "Hecho con IA". */
  ai_generated: boolean;
  created_at: string;
  updated_at: string;
}

/** Reel con contadores (las vistas son únicas por cuenta). */
export interface ReelWithCounts extends Reel {
  views: number;
  likes: number;
  liked: boolean;
}

export interface ReelView {
  id: string;
  reel_id: string;
  viewer_id: UserId;
  viewed_at: string;
}

export interface ReelLike {
  id: string;
  reel_id: string;
  user_id: UserId;
  created_at: string;
}

export type PageType = "empresa" | "escuela" | "comunidad" | "personal";

export interface Page {
  id: string;
  owner_id: UserId;
  name: string;
  slug: string;
  type: PageType;
  description: string;
  avatar_url: string | null;
  banner_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface PageFollow {
  id: string;
  page_id: string;
  user_id: UserId;
  created_at: string;
}

/* ------------------------- Comunidades ------------------------------ */

export interface Community {
  id: string;
  name: string;
  topic: string;
  description: string;
  created_by: UserId;
  is_public: boolean;
  avatar_color: string;
  created_at: string;
  updated_at: string;
}

export type CommunityMemberRole = "miembro" | "moderador" | "administrador";

export interface CommunityMember {
  id: string;
  community_id: string;
  user_id: UserId;
  role: CommunityMemberRole;
  joined_at: string;
}

export interface CommunityPost {
  id: string;
  community_id: string;
  author_id: UserId;
  body: string;
  image_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface CommunityMessage {
  id: string;
  community_id: string;
  author_id: UserId;
  body: string;
  created_at: string;
}

/* --------------------- Colecciones y guardados ---------------------- */

export interface Collection {
  id: string;
  owner_id: UserId;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

/** Un guardado apunta a un post O a un reel (exactamente uno). */
export interface SavedPost {
  id: string;
  user_id: UserId;
  collection_id: string | null;
  post_id: string | null;
  reel_id: string | null;
  saved_at: string;
}

/* ---------------------------- Moderación ---------------------------- */

export type ReportTargetType =
  | "post"
  | "comment"
  | "user"
  | "message"
  | "community_post"
  | "reel"
  | "story";

export type ReportReason =
  | "spam"
  | "acoso"
  | "estafa"
  | "suplantacion"
  | "contenido_ilegal"
  | "otro";

export type ReportStatus = "pendiente" | "en_revision" | "resuelto" | "descartado";

export type ReportResolution =
  | "sin_accion"
  | "contenido_borrado"
  | "advertencia"
  | "suspension"
  | "baneo";

export interface Report {
  id: string;
  reporter_id: UserId;
  target_type: ReportTargetType;
  target_id: string;
  target_user_id: UserId;
  reason: ReportReason;
  details: string;
  content_snapshot: string;
  status: ReportStatus;
  resolution: ReportResolution | null;
  resolved_by: UserId | null;
  resolved_at: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
}

export type ModerationActionType =
  | "advertencia"
  | "suspension"
  | "baneo"
  | "desbaneo"
  | "contenido_borrado"
  | "reporte_descartado"
  | "rol_cambiado"
  | "invitacion_creada"
  | "invitacion_aceptada"
  | "invitacion_rechazada"
  | "invitacion_revocada"
  | "poder_admin_otorgado"
  | "poder_admin_retirado"
  | "clave_panel_reseteada";

export interface ModerationAction {
  id: string;
  actor_id: UserId;
  target_user_id: UserId;
  action: ModerationActionType;
  reason: string;
  until: string | null;
  report_id: string | null;
  created_at: string;
}

/* -------- Invitaciones de administrador/moderador (019 + 022) --------
   Formas seguras que devuelven las RPC/ruta API: nunca incluyen el
   hash del código. El código en claro solo viaja al correo del
   invitado; a la UI de quien invita solo llega como respaldo una vez
   si el correo no está configurado o no pudo enviarse. */

export type InvitableRole = "admin" | "moderador";

export interface AdminAppointmentContext {
  has_power: boolean;
  is_primary: boolean;
}

export interface AdminAppointmentPower {
  power_user_id: UserId;
  power_handle: string | null;
  power_display_name: string | null;
  power_is_primary: boolean;
  power_granted_by_handle: string | null;
  power_granted_at: string;
  power_effective: boolean;
}

export interface AdminInvitationPending {
  invitation_id: string;
  invitation_role: InvitableRole;
  invitation_handle: string | null;
  invitation_email: string | null;
  invitation_has_account: boolean;
  invitation_invited_by_handle: string | null;
  invitation_created_at: string;
  invitation_expires_at: string;
  invitation_failed_attempts: number;
}

export interface MyAdminInvitation {
  invitation_id: string;
  invitation_role: InvitableRole;
  invitation_invited_by_handle: string | null;
  invitation_created_at: string;
  invitation_expires_at: string;
}

export type AdminInvitationEmailStatus =
  | "sent"
  | "not_configured"
  | "no_delivery_email"
  | "send_failed";

export interface CreatedAdminInvitation {
  id: string;
  /** Solo viene como respaldo si el correo no salió; si se envió, la
      ruta API no devuelve el código al navegador de quien invita. */
  code?: string;
  role: InvitableRole;
  invitee_handle: string | null;
  /** Solo si quien invita escribió ese correo; si invitó por handle,
      la ruta no expone el correo de la cuenta. */
  invitee_email: string | null;
  has_account: boolean;
  expires_at: string;
  email_sent: boolean;
  email_status: AdminInvitationEmailStatus;
  email_message?: string;
}
