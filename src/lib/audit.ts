/* ============================================================================
   HackRadar — registro de auditoría (Fase 6).
   La app no tiene backend propio: el registro vive en la tabla
   `audit_log` de Supabase (migración 005_audit.sql) y lo escribe el
   cliente con la anon key. Es un registro de apoyo, no una prueba
   forense: un cliente puede mentir, así que los eventos críticos de
   Auth (inicios de sesión, cambios de contraseña, MFA) también
   quedan en el registro del panel de Supabase (Authentication →
   Logs), que sí es de servidor. Aquí solo se guardan eventos de
   cuenta del usuario que los provoca; RLS impide leer los de otros
   (SELECT propio o admin) y nadie puede modificar ni borrar filas.
   Si no hay proyecto Supabase configurado, no se escribe nada y la
   app sigue funcionando: el fallo nunca rompe el flujo.
   ========================================================================== */

import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";

export type AuditEvent =
  | "login"
  | "logout"
  | "logout_all"
  | "password_reset_request"
  | "password_changed"
  | "mfa_enrolled"
  | "mfa_unenrolled"
  | "email_resend";

/** Escribe un evento de auditoría sin bloquear al usuario.
 *  Nunca lanza: si falla (sin proyecto, sin red), se ignora. */
export async function logAuditEvent(
  event: AuditEvent,
  detail?: Record<string, unknown>,
): Promise<void> {
  try {
    if (!isSupabaseConfigured()) return;
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    await supabase.from("audit_log").insert({
      user_id: user.id,
      event,
      detail: detail ?? {},
    });
  } catch {
    /* El registro de auditoría nunca debe romper el flujo. */
  }
}
