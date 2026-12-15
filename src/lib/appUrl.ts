/* URL pública de la app (H — login y recuperación).
   Los enlaces de correo de Supabase (confirmación de registro y
   recuperación de contraseña) se construyen con esta URL, así que
   NUNCA debe ser localhost en producción: un enlace a localhost
   no abre en el teléfono de nadie y la cuenta queda sin confirmar.
   Orden: NEXT_PUBLIC_APP_URL (sin barra final) si está definida;
   si no, en producción la URL de Vercel; en local, el origen de
   la página (o localhost:3000 en el servidor). */

const PROD_URL = "https://hackradarmx.vercel.app";

export function getAppUrl(): string {
  const fromEnv = (process.env.NEXT_PUBLIC_APP_URL ?? "")
    .trim()
    .replace(/\/+$/, "");
  if (fromEnv) return fromEnv;
  if (process.env.NODE_ENV === "production") return PROD_URL;
  if (typeof window !== "undefined") return window.location.origin;
  return "http://localhost:3000";
}
