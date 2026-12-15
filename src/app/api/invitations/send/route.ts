/* POST /api/invitations/send — crear una invitación de
   administrador/moderador y enviar el código por correo.
   Flujo, en orden:
   1. Solo con sesión (401 sin ella) y con límite en memoria de
      20 intentos/hora por usuario (defensa adicional; el límite
      autoritativo de 10 invitaciones/hora vive en la base).
   2. Cuerpo JSON { destination, role }: `destination` es el correo
      o el @handle de la persona invitada y `role` es "admin" o
      "moderador". La invitación la crea la RPC
      `create_admin_invitation` CON LA SESIÓN del usuario: solo
      puede llamarla quien tiene el poder de nombrar administradores
      y con el panel desbloqueado; esa comprobación no se duplica
      aquí.
   3. El correo de entrega se resuelve SOLO en el servidor: si el
      destino escrito era un correo, es ese mismo correo; si era un
      @handle, se pide a la RPC `admin_invitation_delivery_email`
      (migración 022, ejecutable solo por service_role) y ese correo
      NUNCA se devuelve al navegador.
   4. El código aleatorio llega por correo vía Resend (fetch nativo,
      sin paquete). Si el correo se envió, la respuesta NO trae el
      código. Si falta configuración, no hay correo de entrega o
      Resend falla, la invitación ya creada no se pierde: se responde
      200 con el código de respaldo UNA vez para entregarlo a mano.
   Variables de entorno necesarias (sin valores en el repo):
   - RESEND_API_KEY: clave de Resend para enviar el correo.
   - INVITE_FROM_EMAIL: remitente verificado en Resend, p. ej.
     "HackRadar <invitaciones@tu-dominio>".
   - NEXT_PUBLIC_APP_URL: URL pública de la app para el enlace del
     correo (vía `getAppUrl()`).
   - SUPABASE_SERVICE_ROLE_KEY: solo para resolver el correo de
     entrega cuando se invita por @handle (ver
     `src/lib/supabase/service.ts`); sin ella, invitar por correo
     sigue funcionando y por @handle se devuelve el código de
     respaldo.
   Nunca se registra en consola el código, el correo destino, la
   API key ni el cuerpo de respuesta de Resend: como mucho el
   estado HTTP genérico. */

import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { rateLimited } from "@/lib/rateLimit";
import { getAppUrl } from "@/lib/appUrl";
import { buildInvitationEmail } from "@/lib/server/invitationEmail";
import type { CreatedAdminInvitation, InvitableRole } from "@/lib/types";

type EmailStatus = "sent" | "not_configured" | "no_delivery_email" | "send_failed";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* Mensajes de la RPC que ya están escritos para el usuario (en
   español, sin detalles internos): se pueden devolver tal cual.
   Cualquier otro error de la base se sustituye por un mensaje
   genérico para no filtrar internos. */
const SAFE_RPC_MESSAGES: Record<string, number> = {
  "permiso denegado: no tienes el poder de nombrar administradores": 403,
  "panel bloqueado: escribe tu clave de 15 dígitos en /moderacion para desbloquear el panel antes de esta acción": 403,
  "rol no válido: administrador o moderador": 400,
  "escribe el correo o el @handle de la persona invitada": 400,
  "ese correo no parece válido": 400,
  "no existe una cuenta con ese @handle: revisa que esté bien escrito": 400,
  "no puedes invitarte a ti mismo": 400,
  "esa cuenta está suspendida: no se le puede invitar": 400,
  "esa cuenta ya es administradora": 400,
  "esa cuenta ya es administradora: invitarla a moderador la degradaría": 400,
  "esa cuenta ya es moderadora": 400,
  "ya hay una invitación pendiente para esa persona con ese rol: revócala primero si quieres crear otra": 400,
};

/* Traduce el error de `create_admin_invitation` a un estado HTTP y
   un mensaje en español seguros: 403 si falta permiso o el panel
   está bloqueado, 429 si la base aplica su límite de invitaciones
   por hora, 400 para el resto de rechazos conocidos. */
function mapRpcError(error: { code?: string; message?: string }): {
  status: number;
  message: string;
} {
  const raw = (error.message ?? "").trim();
  const known = SAFE_RPC_MESSAGES[raw];
  if (known) return { status: known, message: raw };
  if (
    /l[ií]mite|demasiad|rate.?limit/i.test(raw) &&
    /invitaci|hora/i.test(raw)
  ) {
    return {
      status: 429,
      message:
        "Alcanzaste el límite de invitaciones por hora. Inténtalo de nuevo más tarde.",
    };
  }
  if (error.code === "42501" || raw.startsWith("permiso denegado")) {
    return {
      status: 403,
      message: "No tienes permiso para crear invitaciones de administrador.",
    };
  }
  if (raw.startsWith("panel bloqueado")) {
    return {
      status: 403,
      message:
        "El panel está bloqueado: desbloquéalo con tu clave antes de invitar.",
    };
  }
  return {
    status: 400,
    message: "No se pudo crear la invitación. Revisa el destino e inténtalo de nuevo.",
  };
}

/* Configuración de Resend: ambas variables presentes y sin saltos
   de línea (un salto en el remitente permitiría inyectar cabeceras
   de correo). Si algo falta o no es válido, se trata como no
   configurado y la ruta devuelve el código de respaldo. */
function getResendConfig(): { apiKey: string; from: string } | null {
  const apiKey = (process.env.RESEND_API_KEY ?? "").trim();
  const from = (process.env.INVITE_FROM_EMAIL ?? "").trim();
  if (!apiKey || !from) return null;
  if (/[\s]/.test(apiKey)) return null;
  if (/[\r\n]/.test(from) || from.length > 320 || !from.includes("@")) {
    return null;
  }
  return { apiKey, from };
}

/* Envía el correo con Resend. Devuelve true solo si Resend aceptó
   el envío (2xx). La Idempotency-Key es el id de la invitación:
   reintentar esta ruta no crea invitaciones nuevas, y si el envío
   se repitiera con la misma clave Resend no manda dos correos. */
async function sendWithResend(args: {
  apiKey: string;
  from: string;
  to: string;
  invitationId: string;
  subject: string;
  text: string;
  html: string;
}): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${args.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": args.invitationId,
      },
      body: JSON.stringify({
        from: args.from,
        to: [args.to],
        subject: args.subject,
        text: args.text,
        html: args.html,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      /* Solo el estado HTTP: el cuerpo puede traer detalles del
         proveedor y nunca debe salir en logs ni en la respuesta. */
      console.warn(
        `[invitations/send] Resend respondió con estado ${res.status}; se devuelve el código de respaldo.`,
      );
      return false;
    }
    return true;
  } catch {
    console.warn(
      "[invitations/send] No se pudo contactar a Resend; se devuelve el código de respaldo.",
    );
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json(
      { error: "Inicia sesión para crear una invitación." },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "Petición inválida: se espera un cuerpo JSON." },
      { status: 400 },
    );
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json(
      { error: "Petición inválida: se espera un cuerpo JSON." },
      { status: 400 },
    );
  }
  const { destination, role } = body as Record<string, unknown>;
  if (typeof destination !== "string" || destination.trim() === "") {
    return Response.json(
      { error: "Escribe el correo o el @handle de la persona invitada." },
      { status: 400 },
    );
  }
  const dest = destination.trim();
  if (dest.length > 254) {
    return Response.json(
      { error: "El destino es demasiado largo (máximo 254 caracteres)." },
      { status: 400 },
    );
  }
  if (role !== "admin" && role !== "moderador") {
    return Response.json(
      { error: "Rol no válido: administrador o moderador." },
      { status: 400 },
    );
  }
  const inviteRole: InvitableRole = role;

  /* 20 intentos por hora y usuario: defensa adicional en memoria.
     El límite autoritativo (10 invitaciones/hora) lo aplica la
     base; este solo frena ráfagas contra esta ruta. */
  if (rateLimited(`invitation-send:${user.id}`, 20, 60 * 60 * 1000)) {
    return Response.json(
      {
        error:
          "Demasiados intentos de invitación. Inténtalo de nuevo en una hora.",
      },
      { status: 429 },
    );
  }

  /* La RPC decide si quien llama puede nombrar administradores y si
     el panel está desbloqueado; aquí solo se traduce su respuesta. */
  const { data, error } = await supabase.rpc("create_admin_invitation", {
    p_destination: dest,
    p_role: inviteRole,
  });
  if (error) {
    const mapped = mapRpcError(error);
    return Response.json({ error: mapped.message }, { status: mapped.status });
  }
  const created = data as CreatedAdminInvitation | null;
  if (
    !created ||
    typeof created.id !== "string" ||
    typeof created.code !== "string" ||
    created.code === ""
  ) {
    return Response.json(
      { error: "No se pudo crear la invitación. Inténtalo de nuevo." },
      { status: 500 },
    );
  }

  /* Misma regla que el SQL para distinguir correo de @handle: hay
     una @ después del primer carácter (así "@handle" es handle y
     "persona@correo" es correo). */
  const destinationIsEmail = dest.slice(1).includes("@");

  /* Datos que sí salen al navegador. `invitee_email` solo se
     devuelve si el destino escrito era ese correo; el correo
     resuelto desde un @handle nunca sale del servidor. */
  const base = {
    id: created.id,
    role: created.role ?? inviteRole,
    invitee_handle: created.invitee_handle ?? null,
    invitee_email: destinationIsEmail ? dest.toLowerCase() : null,
    has_account: Boolean(created.has_account),
    expires_at: created.expires_at ?? null,
  };

  const fallback = (status: Exclude<EmailStatus, "sent">, message: string) =>
    Response.json({
      ...base,
      code: created.code,
      email_sent: false,
      email_status: status,
      email_message: message,
    });

  const config = getResendConfig();
  if (!config) {
    return fallback(
      "not_configured",
      "La invitación se creó, pero el envío de correo no está configurado. Entrega este código manualmente; se muestra una sola vez.",
    );
  }

  /* Correo de entrega, solo en el servidor. */
  let deliveryEmail: string | null = null;
  if (destinationIsEmail) {
    deliveryEmail = dest.toLowerCase();
  } else {
    const service = createServiceClient();
    if (service) {
      const { data: resolved, error: resolveError } = await service.rpc(
        "admin_invitation_delivery_email",
        { p_invitation_id: created.id },
      );
      if (!resolveError && typeof resolved === "string") {
        const candidate = resolved.trim().toLowerCase();
        if (candidate.length <= 254 && EMAIL_RE.test(candidate)) {
          deliveryEmail = candidate;
        }
      }
    }
  }
  if (!deliveryEmail) {
    return fallback(
      "no_delivery_email",
      "La invitación se creó, pero no se pudo obtener un correo de entrega. Entrega este código manualmente; se muestra una sola vez.",
    );
  }

  const email = buildInvitationEmail({
    role: base.role,
    code: created.code,
    expiresAt: created.expires_at ?? "",
    appUrl: getAppUrl(),
    hasAccount: base.has_account,
  });
  const sent = await sendWithResend({
    apiKey: config.apiKey,
    from: config.from,
    to: deliveryEmail,
    invitationId: created.id,
    subject: email.subject,
    text: email.text,
    html: email.html,
  });
  if (!sent) {
    return fallback(
      "send_failed",
      "La invitación se creó, pero el correo no se pudo enviar. Entrega este código manualmente; se muestra una sola vez.",
    );
  }

  /* Correo enviado: el código NO viaja en la respuesta. */
  return Response.json({
    ...base,
    email_sent: true,
    email_status: "sent" satisfies EmailStatus,
  });
}
