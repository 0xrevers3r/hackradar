/* Correo de invitación de administrador/moderador de HackRadar.
   Builder puro: recibe los datos ya resueltos en el servidor y
   devuelve { subject, text, html } listos para enviar (lo usa
   `POST /api/invitations/send` con Resend). No lee variables de
   entorno, no hace peticiones y no guarda nada: el código en claro
   solo vive en el correo que se envía y, si el envío falla, en la
   respuesta única de respaldo de esa ruta.
   Variables relacionadas (las lee la ruta, no este archivo):
   RESEND_API_KEY, INVITE_FROM_EMAIL, NEXT_PUBLIC_APP_URL (vía
   `getAppUrl()`, para el enlace `appUrl`) y
   SUPABASE_SERVICE_ROLE_KEY (solo para resolver el correo de
   entrega cuando se invita por @handle).
   Identidad sobria en zinc, sin imágenes externas ni fuentes
   remotas: todo el estilo va en línea para que se vea igual en
   cualquier cliente de correo. */

import type { InvitableRole } from "@/lib/types";

export interface InvitationEmailInput {
  role: InvitableRole;
  code: string;
  expiresAt: string;
  appUrl: string;
  hasAccount: boolean;
}

export interface InvitationEmail {
  subject: string;
  text: string;
  html: string;
}

/* Todo valor interpolado en el HTML pasa por aquí: el código, el
   enlace y la fecha nunca deben poder romper el marcado ni inyectar
   etiquetas en el correo. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* Fecha de caducidad legible en es-MX (hora del centro de México,
   donde está la comunidad). Si la fecha no es válida se devuelve
   null y el correo solo dice que caduca en 48 horas. */
function formatExpiry(expiresAt: string): string | null {
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat("es-MX", {
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "America/Mexico_City",
    }).format(date);
  } catch {
    return null;
  }
}

export function buildInvitationEmail(
  input: InvitationEmailInput,
): InvitationEmail {
  const roleLabel = input.role === "admin" ? "administrador" : "moderador";
  const expiry = formatExpiry(input.expiresAt);
  const expiryLine = expiry
    ? `El código caduca en 48 horas, el ${expiry} (hora del centro de México).`
    : "El código caduca en 48 horas.";
  const accountStep = input.hasAccount
    ? "Inicia sesión en HackRadar con tu cuenta."
    : "Regístrate en HackRadar con este mismo correo (el que recibió la invitación).";

  const subject = `Invitación para ser ${roleLabel} de HackRadar`;

  const text = [
    "HackRadar",
    "",
    `Te invitaron a ser ${roleLabel} de HackRadar.`,
    "",
    "Tu código de invitación es:",
    "",
    `    ${input.code}`,
    "",
    expiryLine,
    "",
    "Para aceptar:",
    `1. Entra a HackRadar: ${input.appUrl}`,
    `2. ${accountStep}`,
    "3. Se abrirá un panel temporal de invitación: escribe el código y acepta.",
    "",
    "No compartas este código con nadie: quien lo tenga podría aceptar la invitación en tu lugar. Solo se puede usar una vez.",
    "",
    "Si no esperabas esta invitación, ignora este correo: sin el código no se concede ningún acceso y la invitación caduca sola.",
  ].join("\n");

  const safeCode = escapeHtml(input.code);
  const safeUrl = escapeHtml(input.appUrl);
  const safeRole = escapeHtml(roleLabel);
  const safeExpiry = escapeHtml(expiryLine);
  const safeAccountStep = escapeHtml(accountStep);
  const safeSubject = escapeHtml(subject);

  const html = [
    "<!DOCTYPE html>",
    '<html lang="es">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${safeSubject}</title>`,
    "</head>",
    '<body style="margin:0;padding:0;background-color:#f4f4f5;">',
    '<div style="display:none;max-height:0;overflow:hidden;">',
    `Tu código para ser ${safeRole} de HackRadar caduca en 48 horas.`,
    "</div>",
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f5;padding:32px 16px;">',
    "<tr>",
    '<td align="center">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:12px;">',
    "<tr>",
    '<td style="padding:32px 32px 8px 32px;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;">',
    '<p style="margin:0 0 24px 0;font-size:15px;font-weight:700;letter-spacing:0.08em;color:#18181b;">HACKRADAR</p>',
    `<h1 style="margin:0 0 12px 0;font-size:20px;line-height:1.35;font-weight:600;color:#18181b;">Te invitaron a ser ${safeRole} de HackRadar</h1>`,
    '<p style="margin:0 0 24px 0;font-size:15px;line-height:1.6;color:#3f3f46;">Tu código de invitación es:</p>',
    `<p style="margin:0 0 16px 0;padding:16px;background-color:#18181b;border-radius:8px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:22px;font-weight:700;letter-spacing:0.12em;color:#fafafa;">${safeCode}</p>`,
    `<p style="margin:0 0 24px 0;font-size:14px;line-height:1.6;color:#71717a;">${safeExpiry}</p>`,
    '<p style="margin:0 0 8px 0;font-size:15px;line-height:1.6;color:#3f3f46;">Para aceptar:</p>',
    '<ol style="margin:0 0 24px 0;padding-left:20px;font-size:15px;line-height:1.7;color:#3f3f46;">',
    `<li>Entra a HackRadar: <a href="${safeUrl}" style="color:#18181b;text-decoration:underline;">${safeUrl}</a></li>`,
    `<li>${safeAccountStep}</li>`,
    "<li>Se abrirá un panel temporal de invitación: escribe el código y acepta.</li>",
    "</ol>",
    `<p style="margin:0 0 24px 0;text-align:center;"><a href="${safeUrl}" style="display:inline-block;padding:12px 24px;background-color:#18181b;border-radius:8px;font-size:15px;font-weight:600;color:#fafafa;text-decoration:none;">Entrar a HackRadar</a></p>`,
    '<p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#3f3f46;">No compartas este código con nadie: quien lo tenga podría aceptar la invitación en tu lugar. Solo se puede usar una vez.</p>',
    '<p style="margin:0 0 24px 0;font-size:14px;line-height:1.6;color:#71717a;">Si no esperabas esta invitación, ignora este correo: sin el código no se concede ningún acceso y la invitación caduca sola.</p>',
    "</td>",
    "</tr>",
    "</table>",
    '<p style="margin:16px 0 0 0;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:12px;color:#a1a1aa;">HackRadar — comunidad de seguridad</p>',
    "</td>",
    "</tr>",
    "</table>",
    "</body>",
    "</html>",
  ].join("\n");

  return { subject, text, html };
}
