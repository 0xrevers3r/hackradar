/* POST /api/account/delete — eliminar la cuenta del usuario que llama.
   Flujo, en orden:
   1. Solo con sesión (la sesión se lee de las cookies con la anon key).
      Sin sesión: 401. Sin proyecto Supabase configurado: 503.
   2. El cuerpo debe traer { "confirm": true }: sin esa confirmación
      explícita no se borra nada. Límite: 3 intentos por hora y usuario.
   3. Se borran las filas del usuario en las tablas (perfil,
      publicaciones, comentarios, reacciones, seguimientos, guardados,
      mensajes, equipos, salas, comunidades, páginas, reels,
      historias, CTF, progreso de TrainingHub, suscripción y demás).
      Las conversaciones solo se borran si, tras quitar al usuario,
      no queda ningún participante: los mensajes del otro participante
      son suyos y no se tocan. Lo que el usuario creó y es contenido
      oficial (guías, hackatones, cursos) queda publicado sin autor.
   4. Si la service_role key está configurada en el servidor
      (SUPABASE_SERVICE_ROLE_KEY), el borrado se hace con ella (pasa
      por encima de RLS y borra también lo que el cliente no puede:
      soluciones de CTF, progreso e intentos de TrainingHub y
      suscripción) y luego se borra el usuario de Auth con
      `auth.admin.deleteUser`, lo que además borra en cascada lo que
      quedara. Sin service_role, el borrado se hace con la sesión del
      usuario y RLS: se borra casi todo, pero quedan pendientes las
      filas que RLS no deja borrar al cliente (soluciones de CTF,
      progreso e intentos de TrainingHub, suscripción); esas quedan
      listadas en la respuesta y en la solicitud registrada.
   5. Sin service_role (o si falló el borrado de Auth), se deja una
      fila en `account_deletion_requests` (migración 010) para que el
      administrador borre el acceso desde el panel de Supabase
      (Authentication → Users) y limpie lo que quedara. La respuesta
      lo dice con honestidad: `authDeleted: false` y
      `deletionRequested: true`.
   6. Se registra el evento `account_deleted` en `audit_log` antes de
      borrar el usuario de Auth (después, su user_id pasaría a NULL).
   La service_role NUNCA sale de esta ruta: se lee solo de variables
   de entorno del servidor (ver `src/lib/supabase/service.ts`) y no
   se guarda en el repo. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient as createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { rateLimited } from "@/lib/rateLimit";
import {
  initialPendingTables,
  isDataDeleted,
} from "@/lib/accountDeletion";

/* Tabla y columna por las que se identifica al usuario. Dos
   eliminaciones por tabla cuando el usuario aparece en dos columnas
   (follows, referrals). El orden va de hijos a padres: primero lo que
   cuelga de un post o una conversación, al final el perfil. */
const USER_ROWS: Array<{ table: string; column: string }> = [
  { table: "saved_posts", column: "user_id" },
  { table: "reel_likes", column: "user_id" },
  { table: "reel_views", column: "viewer_id" },
  { table: "collections", column: "owner_id" },
  { table: "reels", column: "author_id" },
  { table: "stories", column: "author_id" },
  { table: "community_messages", column: "author_id" },
  { table: "community_posts", column: "author_id" },
  { table: "community_members", column: "user_id" },
  { table: "page_follows", column: "user_id" },
  { table: "pages", column: "owner_id" },
  { table: "follows", column: "follower_id" },
  { table: "follows", column: "following_id" },
  { table: "reactions", column: "user_id" },
  { table: "comments", column: "author_id" },
  { table: "posts", column: "author_id" },
  { table: "room_tasks", column: "created_by" },
  { table: "room_messages", column: "author_id" },
  { table: "rooms", column: "created_by" },
  { table: "team_members", column: "user_id" },
  { table: "teams", column: "created_by" },
  { table: "ctf_solves", column: "user_id" },
  { table: "ctf_challenges", column: "created_by" },
  { table: "guided_progress", column: "user_id" },
  { table: "guide_step_progress", column: "user_id" },
  { table: "hackathon_results", column: "user_id" },
  { table: "cve_findings", column: "reporter_id" },
  { table: "referrals", column: "referrer_id" },
  { table: "referrals", column: "referred_id" },
  { table: "redemptions", column: "user_id" },
  { table: "applications", column: "user_id" },
  { table: "members", column: "user_id" },
  { table: "activity_days", column: "user_id" },
  { table: "legal_acceptances", column: "user_id" },
  { table: "training_progress", column: "user_id" },
  { table: "training_attempts", column: "user_id" },
  { table: "training_profiles", column: "user_id" },
  { table: "subscriptions", column: "user_id" },
  { table: "messages", column: "sender_id" },
  { table: "conversation_participants", column: "user_id" },
  { table: "profiles", column: "id" },
];

const STORAGE_BUCKETS = [
  "avatars",
  "banners",
  "post-images",
  "reel-videos",
  "reel-posters",
];

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  /* Sin confirmación explícita no se borra nada: el cliente pide
     doble confirmación antes de llamar aquí. `body` puede ser
     `null` (JSON válido): leer `body.confirm` sin comprobarlo
     rompía con TypeError fuera del try/catch (500). */
  if (!body || typeof body !== "object" || body.confirm !== true) {
    return Response.json(
      { error: "confirmation_required", message: "Falta la confirmación para eliminar la cuenta." },
      { status: 400 },
    );
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json(
      { error: "unauthorized", message: "Inicia sesión para eliminar tu cuenta." },
      { status: 401 },
    );
  }
  const userId = user.id;

  /* 3 intentos por hora y usuario: borrar una cuenta no se reintenta
     como un pago; si algo falla, el usuario lo vuelve a intentar
     después o el administrador lo procesa. */
  if (rateLimited(`account-delete:${userId}`, 3, 60 * 60 * 1000)) {
    return Response.json(
      { error: "rate_limited", message: "Demasiados intentos. Inténtalo de nuevo en una hora." },
      { status: 429 },
    );
  }

  const service = createServiceClient();
  /* Con service_role se borra todo (pasa por encima de RLS); sin
     ella, con la sesión del usuario y RLS (migración 010 añade las
     políticas DELETE propias que faltaban). */
  const db: SupabaseClient = (service ?? supabase) as SupabaseClient;

  /* Conversaciones: antes de quitar al usuario, se anotan las que
     quedarían vacías para borrarlas después. Borrar una conversación
     borra en cascada sus mensajes, así que solo se borran las que
     quedan sin participantes: los mensajes del otro participante son
     suyos y no se tocan. */
  const emptyConversations: string[] = [];
  try {
    const { data: parts } = await db
      .from("conversation_participants")
      .select("conversation_id")
      .eq("user_id", userId);
    const convIds = [...new Set((parts ?? []).map((p) => String(p.conversation_id)))];
    for (const convId of convIds) {
      const { count } = await db
        .from("conversation_participants")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", convId);
      if ((count ?? 0) <= 1) emptyConversations.push(convId);
    }
  } catch {
    /* Si no se puede leer la lista, no se borra ninguna conversación:
       las filas del participante sí se borran abajo. */
  }

  /* Borrado de las filas del usuario, tabla por tabla. Un fallo en
     una tabla no frena las demás: se anota y se sigue. Sin
     service_role, las tablas que RLS no deja borrar al cliente
     (ctf_solves, training_progress, training_attempts,
     subscriptions) nacen ya como pendientes: su DELETE borra cero
     filas sin dar error, así que esperar al error las daría por
     borradas sin estarlo. */
  const pendingTables: string[] = initialPendingTables(Boolean(service));
  for (const { table, column } of USER_ROWS) {
    const { error } = await db.from(table).delete().eq(column, userId);
    if (error && !pendingTables.includes(table)) pendingTables.push(table);
  }
  for (const convId of emptyConversations) {
    const { error } = await db.from("conversations").delete().eq("id", convId);
    if (error && !pendingTables.includes("conversations")) {
      pendingTables.push("conversations");
    }
  }

  /* Archivos propios en Storage (foto, banner, imágenes de posts,
     vídeos de reels): solo con service_role; si falla, no frena la
     baja (los archivos quedan huérfanos y se limpian desde el panel). */
  if (service) {
    for (const bucket of STORAGE_BUCKETS) {
      try {
        /* Paginado: con un solo `list(limit: 100)` solo se borraban
           los primeros 100 archivos del bucket y el resto quedaba
           huérfano. Se listan todas las páginas antes de borrar. */
        const paths: string[] = [];
        let offset = 0;
        const PAGE = 100;
        for (;;) {
          const { data: files } = await service.storage
            .from(bucket)
            .list(userId, { limit: PAGE, offset });
          const page = files ?? [];
          for (const f of page) paths.push(`${userId}/${f.name}`);
          if (page.length < PAGE) break;
          offset += PAGE;
        }
        if (paths.length > 0) {
          await service.storage.from(bucket).remove(paths);
        }
      } catch {
        /* Limpieza de archivos: mejor esfuerzo, no frena la baja. */
      }
    }
  }

  /* Solicitud pendiente para el administrador: solo si el acceso de
     Auth no se va a borrar aquí (sin service_role) o si el borrado
     de Auth falla abajo. Se prepara antes de borrar Auth: después,
     `user_id` ya no existiría como referencia. */
  const needsAdmin = !service;

  /* Registro de auditoría (antes de borrar el usuario de Auth: su
     `user_id` pasaría a NULL). Mejor esfuerzo: nunca frena la baja. */
  try {
    await db.from("audit_log").insert({
      user_id: userId,
      event: "account_deleted",
      detail: {
        service_role_configured: Boolean(service),
        pending_tables: pendingTables,
      },
    });
  } catch {
    /* El registro de auditoría nunca debe romper la baja. */
  }

  /* Borrado del usuario de Auth: solo con service_role. Es lo que
     cierra el acceso (contraseña, sesiones, MFA) y borra en cascada
     lo que quedara en las tablas. */
  let authDeleted = false;
  let authError = "";
  if (service) {
    const { error } = await service.auth.admin.deleteUser(userId);
    if (error) {
      authError = error.message;
    } else {
      authDeleted = true;
    }
  }

  /* Sin service_role, o si falló el borrado de Auth: se deja la
     solicitud registrada para que el administrador la procese. */
  let deletionRequested = false;
  if (needsAdmin || !authDeleted) {
    const { error } = await db.from("account_deletion_requests").insert({
      user_id: userId,
      email: user.email ?? "",
      handle: String(user.user_metadata?.handle ?? ""),
      status: "pendiente",
      detail: {
        reason: needsAdmin
          ? "sin service_role configurada en el servidor"
          : `fallo al borrar el usuario de Auth: ${authError}`,
        pending_tables: pendingTables,
        auth_deleted: authDeleted,
      },
    });
    deletionRequested = !error;
  }

  return Response.json({
    ok: true,
    /* Solo es true si no quedó ninguna tabla pendiente: sin
       service_role quedan las que RLS no deja borrar al cliente. */
    dataDeleted: isDataDeleted(pendingTables),
    authDeleted,
    deletionRequested,
    pendingTables,
  });
}
