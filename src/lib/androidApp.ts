/* =====================================================================
   App Android de HackRadar (APK para probar con amigos).

   ÚNICO lugar donde se configura la descarga: cuando la APK esté
   compilada y subida (p. ej. a un bucket público de Supabase
   Storage), pega aquí su URL pública en ANDROID_APK_URL y el botón
   de /descargar se activa solo. Mientras esté vacía, la página
   muestra «APK en preparación» con el botón deshabilitado: nunca un
   enlace roto disfrazado de descarga.

   La APK carga la web en vivo (ANDROID_APP_WEB_URL), así que
   necesita internet y las mejoras de la web se reflejan sin pasar
   por una tienda de apps.
   ===================================================================== */

/** URL pública de la APK. Vacía = aún no publicada (botón apagado). */
export const ANDROID_APK_URL =
  "https://kvolcfyxekyvycloqkne.supabase.co/storage/v1/object/public/descargas/hackradar-2.0.apk";

export const ANDROID_VERSION_NAME = "2.0";
export const ANDROID_VERSION_CODE = 8;
export const ANDROID_PACKAGE = "com.devsecuritymx.hackradar";
export const ANDROID_MIN_VERSION = "7.0";
export const ANDROID_MIN_API = 24;
/** Tamaño honesto: aún no hay APK compilada que medir. */
export const ANDROID_SIZE_LABEL = "Menos de 1 MB";
export const ANDROID_APP_WEB_URL = "https://hackradarmx.vercel.app/";

/** ¿Hay una APK descargable? Solo con una URL https real pegada. */
export function isAndroidApkAvailable(): boolean {
  return /^https:\/\/\S+$/.test(ANDROID_APK_URL.trim());
}
