/* Perfil del usuario (este navegador) — agente frontend 3.
   HackRadar es 100% en línea: en modo servidor el perfil vive en
   la tabla `profiles` de Supabase y Guardar escribe ahí (ver
   `localToProfilePayload`); lo que se guarda en localStorage
   (`hackradar-profile`) es solo una copia de trabajo en este
   navegador: la semilla del formulario de Ajustes y el único sitio
   donde persiste `bannerDesign`, que aún no tiene columna en el
   servidor (ver la nota en `profileToLocal`). La elección de
   cookies (`hackradar-cookie-consent`) también vive aquí, como
   corresponde a una preferencia del navegador.
   Sin verde, ámbar ni naranja en las paletas (Fase 5 del prompt de
   mejoras): se quitaron el verde y el ámbar de los colores de avatar. */

import type { Post, Profile } from "@/lib/types";

export type BannerDesign = "rejilla" | "terminal" | "circuito" | "ondas" | "puntos";

export const BANNER_DESIGNS: { id: BannerDesign; name: string; desc: string }[] = [
  { id: "rejilla", name: "Rejilla", desc: "Cuadrícula sutil en zinc" },
  { id: "terminal", name: "Terminal", desc: "Líneas de comando" },
  { id: "circuito", name: "Circuito", desc: "Pistas y nodos" },
  { id: "ondas", name: "Ondas", desc: "Ondas suaves" },
  { id: "puntos", name: "Puntos", desc: "Puntos en rejilla" },
];

export const STATUS_PRESETS = [
  "Disponible",
  "Enfocado en un CTF",
  "Buscando equipo",
  "Estudiando",
  "En competencia",
  "No molestar",
];

export const AVATAR_COLORS: { value: string; name: string }[] = [
  { value: "", name: "Por defecto" },
  { value: "#b91c1c", name: "Rojo" },
  { value: "#0e7490", name: "Turquesa" },
  { value: "#1d4ed8", name: "Azul" },
  { value: "#be185d", name: "Rosa" },
  { value: "#3A4479", name: "Índigo" },
  { value: "#3f3f46", name: "Gris oscuro" },
];

export const BANNER_COLORS: { value: string; name: string }[] = [
  { value: "", name: "Por defecto" },
  { value: "#0C0F14", name: "Marino" },
  { value: "#3A4479", name: "Índigo" },
  { value: "#27272a", name: "Zinc oscuro" },
  { value: "#52525b", name: "Zinc" },
  { value: "#1d4ed8", name: "Azul" },
  { value: "#0e7490", name: "Turquesa" },
  { value: "#b91c1c", name: "Rojo oscuro" },
  { value: "#be185d", name: "Rosa oscuro" },
];

export const ACCOUNT_TYPES = ["Personal", "Empresa", "Escuela", "Comunidad"];

/** Campos del perfil que se editan en Ajustes y se muestran en /perfil.
 *  Los que no existen en los datos demo (titular, equipo, ciudad,
 *  escuela, habilidades, visibilidad ante empresas, tipo de cuenta)
 *  llegan vacíos por defecto y solo aparecen cuando se rellenan. */
export interface LocalProfile {
  name: string;
  handle: string;
  bio: string;
  /** Titular: frase corta bajo el nombre (ej. "Pentester · CTF"). */
  headline: string;
  team: string;
  city: string;
  school: string;
  skills: string[];
  accountType: string;
  status: string;
  statusMsg: string;
  color: string;
  photo: string;
  banner: string;
  bannerColor: string;
  bannerDesign: BannerDesign;
  /** ¿El perfil es visible para empresas que buscan talento? */
  visibleToCompanies: boolean;
  /** Si el rango secreto se muestra en el perfil cuando se consigue. */
  secretPublic: boolean;
  plan: string;
}

export const EMPTY_LOCAL_PROFILE: LocalProfile = {
  name: "",
  handle: "",
  bio: "",
  headline: "",
  team: "",
  city: "",
  school: "",
  skills: [],
  accountType: "Personal",
  status: "Disponible",
  statusMsg: "",
  color: "",
  photo: "",
  banner: "",
  bannerColor: "",
  bannerDesign: "rejilla",
  visibleToCompanies: false,
  secretPublic: false,
  plan: "Gratis",
};

export const PROFILE_KEY = "hackradar-profile";
export const COOKIE_KEY = "hackradar-cookie-consent";

export type CookieChoice = "all" | "essential";

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* Sin almacenamiento local: los cambios solo duran esta visita. */
  }
}

function removeStorage(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* Sin almacenamiento local: nada que borrar. */
  }
}

export function loadLocalProfile(): Partial<LocalProfile> {
  const raw = readStorage(PROFILE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Partial<LocalProfile>;
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    /* Datos locales corruptos: se ignoran, no se rompe la página. */
  }
  return {};
}

export function saveLocalProfile(p: Partial<LocalProfile>): void {
  const prev = loadLocalProfile();
  writeStorage(PROFILE_KEY, JSON.stringify({ ...prev, ...p }));
}

export function clearLocalProfile(): void {
  removeStorage(PROFILE_KEY);
}

export function loadCookieConsent(): CookieChoice | null {
  const raw = readStorage(COOKIE_KEY);
  return raw === "all" || raw === "essential" ? raw : null;
}

export function saveCookieConsent(v: CookieChoice | null): void {
  if (v) writeStorage(COOKIE_KEY, v);
  else removeStorage(COOKIE_KEY);
}

/* ------------------------- Perfil del servidor ----------------------- */
/** ¿Hay proyecto Supabase configurado? Los valores placeholder de
 *  `.env.example` cuentan como NO configurado, para que login/
 *  registro no finjan que funcionan cuando faltan las variables
 *  reales. En producción (Vercel) el proyecto `hackradar-mx` está
 *  configurado; sin variables la app no guarda nada en el servidor. */
export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  if (!url || !key) return false;
  if (url.includes("placeholder") || key === "placeholder-anon-key") return false;
  return true;
}

/** Enlace a /login con vuelta a la ruta actual (gating de escritura:
 *  sin sesión, el contenido público se lee, pero escribir pide entrar). */
export function loginHref(next: string): string {
  return `/login?next=${encodeURIComponent(next)}`;
}

/* ------------------------- Perfil del servidor ----------------------- */
/* La tabla `profiles` es la fuente de verdad en modo servidor (ver
   supabase/migrations/001_base.sql). El diseño del banner NO tiene
   columna en el servidor: `bannerDesign` sigue viviendo solo en
   este navegador (localStorage) hasta que una migración añada
   `profiles.banner_design`; es el único campo del perfil sin
   sincronizar. Para usuarios todo es gratis: `profiles.plan` queda
   como columna histórica y ya no bloquea ninguna función. */

/* Todo gratis para usuarios: sea cual sea el valor histórico de
   `profiles.plan`, la etiqueta que se muestra es siempre la misma. */
export function planIdToLabel(plan: string): string {
  void plan;
  return "Gratis";
}

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  personal: "Personal",
  empresa: "Empresa",
  escuela: "Escuela",
  comunidad: "Comunidad",
};

const ACCOUNT_TYPE_IDS: Record<string, string> = {
  Personal: "personal",
  Empresa: "empresa",
  Escuela: "escuela",
  Comunidad: "comunidad",
};

/** Fila de `profiles` → forma local que usan Perfil y Ajustes. */
export function profileToLocal(p: Profile): Partial<LocalProfile> {
  return {
    name: p.display_name,
    handle: p.handle,
    bio: p.bio,
    headline: p.headline,
    team: p.team,
    city: p.city,
    school: p.school,
    skills: p.skills ?? [],
    accountType: ACCOUNT_TYPE_LABELS[p.account_type] ?? "Personal",
    status: p.availability || p.status || "Disponible",
    statusMsg: p.availability_message,
    color: p.avatar_color,
    photo: p.avatar_url ?? "",
    banner: p.banner_url ?? "",
    bannerColor: p.cover_color,
    visibleToCompanies: p.visibility === "companies",
    secretPublic: p.secret_rank_visible,
    plan: planIdToLabel(p.plan),
  };
}

/** Formulario de Ajustes → carga para upsert en `profiles`.
 *  Solo los campos que se editan en Ajustes: nunca rol, XP,
 *  puntos, racha ni rangos (esos los asigna el servidor). */
export function localToProfilePayload(
  form: LocalProfile & { skillsText?: string },
  skills: string[],
  userId: string,
): Record<string, unknown> {
  return {
    id: userId,
    display_name: form.name,
    handle: form.handle,
    bio: form.bio,
    headline: form.headline,
    team: form.team,
    city: form.city,
    school: form.school,
    skills,
    availability: form.status,
    availability_message: form.statusMsg,
    status: form.status,
    avatar_color: form.color,
    avatar_url: form.photo || null,
    cover_color: form.bannerColor,
    banner_url: form.banner || null,
    account_type: ACCOUNT_TYPE_IDS[form.accountType] ?? "personal",
    visibility: form.visibleToCompanies ? "companies" : "public",
    secret_rank_visible: form.secretPublic,
  };
}

function toISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

/** Racha desde los días con actividad (`activity_days`): días
 *  consecutivos contando hacia atrás desde hoy (o desde ayer si hoy
 *  aún no hay actividad). Devuelve el conteo y las fechas. */
export function streakFromActivityDays(dates: string[]): {
  count: number;
  days: string[];
} {
  const set = new Set(dates);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const cursor = new Date(today);
  if (!set.has(toISODate(cursor))) cursor.setDate(cursor.getDate() - 1);
  let count = 0;
  while (set.has(toISODate(cursor))) {
    count += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return { count, days: [...set].sort().reverse().slice(0, 400) };
}

/** Datos reales del usuario para Perfil y Panel (modo servidor).
 *  - XP derivada de `ctf_solves`: se suman los puntos de los retos
 *    resueltos, leídos por la vista pública `ctf_challenges_public`
 *    (la tabla `ctf_challenges` no se puede leer desde el cliente).
 *  - Racha desde `activity_days`.
 *  Nunca lanza: si una consulta falla, ese dato queda en cero/vacío
 *  y `error` lo indica para avisar en la vista. */
export interface ServerProfileStats {
  posts: Post[];
  xp: number;
  activityDates: string[];
  teamsCount: number;
  findingsCount: number;
  referrals: number;
  referralsPaid: number;
  error: string | null;
}

export async function fetchServerProfileStats(
  supabase: import("@supabase/supabase-js").SupabaseClient,
  userId: string,
): Promise<ServerProfileStats> {
  const stats: ServerProfileStats = {
    posts: [],
    xp: 0,
    activityDates: [],
    teamsCount: 0,
    findingsCount: 0,
    referrals: 0,
    referralsPaid: 0,
    error: null,
  };
  const fail = (msg: string) => {
    if (!stats.error) stats.error = msg;
  };
  try {
    const { data: posts, error } = await supabase
      .from("posts")
      .select(
        "id, author_id, body, post_type, category, image_url, parent_id, repost_of_id, quote_of_id, page_id, created_at, updated_at",
      )
      .eq("author_id", userId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) fail("No se pudieron cargar tus publicaciones.");
    else stats.posts = (posts ?? []) as unknown as Post[];
  } catch {
    fail("No se pudieron cargar tus publicaciones.");
  }
  try {
    const { data: solves, error } = await supabase
      .from("ctf_solves")
      .select("challenge_id")
      .eq("user_id", userId);
    if (error) {
      fail("No se pudo cargar tu XP de CTF.");
    } else {
      const ids = (solves ?? []).map((s) => s.challenge_id as string);
      if (ids.length > 0) {
        const { data: challenges, error: chError } = await supabase
          .from("ctf_challenges_public")
          .select("id, points")
          .in("id", ids);
        if (chError) fail("No se pudo cargar tu XP de CTF.");
        else
          stats.xp = (challenges ?? []).reduce(
            (sum, c) => sum + (Number(c.points) || 0),
            0,
          );
      }
    }
  } catch {
    fail("No se pudo cargar tu XP de CTF.");
  }
  try {
    const { data: days, error } = await supabase
      .from("activity_days")
      .select("activity_date")
      .eq("user_id", userId)
      .order("activity_date", { ascending: false })
      .limit(400);
    if (error) fail("No se pudo cargar tu racha.");
    else stats.activityDates = (days ?? []).map((d) => d.activity_date as string);
  } catch {
    fail("No se pudo cargar tu racha.");
  }
  try {
    const { count, error } = await supabase
      .from("team_members")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId);
    if (error) fail("No se pudieron cargar tus equipos.");
    else stats.teamsCount = count ?? 0;
  } catch {
    fail("No se pudieron cargar tus equipos.");
  }
  try {
    const { count, error } = await supabase
      .from("cve_findings")
      .select("id", { count: "exact", head: true })
      .eq("reporter_id", userId);
    if (error) fail("No se pudieron cargar tus hallazgos.");
    else stats.findingsCount = count ?? 0;
  } catch {
    fail("No se pudieron cargar tus hallazgos.");
  }
  try {
    const { data: refs, error } = await supabase
      .from("referrals")
      .select("paid_at_registration")
      .eq("referrer_id", userId);
    if (error) fail("No se pudieron cargar tus referidos.");
    else {
      stats.referrals = refs?.length ?? 0;
      stats.referralsPaid = (refs ?? []).filter((r) => r.paid_at_registration).length;
    }
  } catch {
    fail("No se pudieron cargar tus referidos.");
  }
  return stats;
}
