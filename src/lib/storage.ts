/* =====================================================================
   HackRadar — subidas a Supabase Storage (integración en línea).
   =====================================================================
   Los buckets y sus políticas los crea la migración 007_online.sql
   (buckets públicos: lectura para todos, escritura solo autenticado
   y solo en su propia carpeta). La validación del archivo (tamaño +
   firma mágica) NO se duplica aquí: se reutiliza `src/lib/uploads.ts`.

   La ruta (`path`) DEBE empezar por el id de Auth del usuario
   (por ejemplo `<uid>/avatar.jpg`): la política de Storage solo
   permite subir a la propia carpeta. Si la ruta no empieza por el
   id del usuario con sesión, la subida se rechaza aquí con un
   mensaje claro en vez de fallar en el servidor con un error RLS.
   ===================================================================== */

import { createClient } from "@/lib/supabase/client";
import { detectFileMime, validateUploadHead } from "@/lib/uploads";

/** Nombres de los buckets creados por 007_online.sql. */
export const STORAGE_BUCKETS = {
  AVATARS: "avatars",
  POST_IMAGES: "post-images",
  REEL_VIDEOS: "reel-videos",
  REEL_POSTERS: "reel-posters",
  BANNERS: "banners",
} as const;

export type StorageBucket =
  (typeof STORAGE_BUCKETS)[keyof typeof STORAGE_BUCKETS];

/** Bucket de vídeos (reels): el resto de buckets son de imágenes. */
function isVideoBucket(bucket: string): boolean {
  return bucket === STORAGE_BUCKETS.REEL_VIDEOS;
}

/**
 * Sube un archivo a Storage con el cliente del navegador (anon key
 * + RLS) y devuelve su URL pública. Valida antes el archivo con
 * `validateUploadHead` (tamaño + firma mágica, ver
 * `src/lib/uploads.ts`). Lanza un Error en español si el archivo
 * no pasa la validación, si la ruta no es la carpeta propia o si
 * la subida falla. No crea carpetas ni sobrescribe: si el archivo
 * ya existe en esa ruta, la subida falla y hay que cambiar el nombre.
 */
export async function uploadToStorage(
  bucket: string,
  path: string,
  file: File,
): Promise<string> {
  const kind = isVideoBucket(bucket) ? "video" : "image";
  const validationError = await validateUploadHead(file, kind);
  if (validationError) throw new Error(validationError);
  /* Content-Type según el contenido real (firma mágica), no según
     `file.type` (que el navegador deriva de la extensión del nombre
     y se falsifica con un renombre): un archivo con nombre .html y
     contenido PNG no debe guardarse como text/html en un bucket
     público. La validación ya pasó, así que la detección no puede
     fallar; si lo hiciera, se usa file.type como respaldo. */
  const detectedMime = await detectFileMime(file, kind);

  const supabase = createClient();

  // La política de Storage exige que la primera carpeta sea el id
  // del usuario. Si hay sesión y la ruta no la cumple, se rechaza
  // aquí con un mensaje claro (si no hay sesión, la subida fallará
  // en el servidor por RLS, como debe ser).
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user && path.split("/")[0] !== user.id) {
      throw new Error(
        "La ruta de subida debe empezar por tu id de usuario.",
      );
    }
  } catch (e) {
    if (e instanceof Error && e.message.includes("tu id de usuario")) {
      throw e;
    }
    /* Sin sesión o sin poder leerla: la subida lo dirá en el servidor. */
  }

  const { data, error } = await supabase.storage
    .from(bucket)
    .upload(path, file, {
      upsert: false,
      contentType: detectedMime ?? file.type,
    });
  if (error || !data) {
    throw new Error(
      error?.message ?? "No se pudo subir el archivo. Inténtalo de nuevo.",
    );
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from(bucket).getPublicUrl(data.path);
  return publicUrl;
}

/**
 * Borra el objeto de Storage detrás de una URL pública de este
 * proyecto (`.../storage/v1/object/public/<bucket>/<ruta>`).
 * Se llama al borrar/moderar contenido y al reemplazar avatar o
 * banner, para que lo borrado no siga accesible por URL (A6).
 * Nunca lanza: si la URL no es de Storage o el borrado falla, el
 * contenido ya se borró de la base y no se debe tumbar la acción.
 * La política de 027 permite borrar lo propio y, con el panel
 * desbloqueado, lo ajeno al moderar.
 */
export function parseStoragePublicUrl(
  url: string | null | undefined,
): { bucket: string; path: string } | null {
  if (!url) return null;
  const marker = "/storage/v1/object/public/";
  const idx = url.indexOf(marker);
  if (idx < 0) return null;
  const rest = url.slice(idx + marker.length).split("?")[0];
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const bucket = rest.slice(0, slash);
  if (!(Object.values(STORAGE_BUCKETS) as string[]).includes(bucket)) {
    return null;
  }
  let path: string;
  try {
    path = decodeURIComponent(rest.slice(slash + 1));
  } catch {
    return null;
  }
  if (!path || path.includes("..")) return null;
  return { bucket, path };
}

export async function removeFromStorageUrl(
  url: string | null | undefined,
): Promise<void> {
  const parsed = parseStoragePublicUrl(url);
  if (!parsed) return;
  try {
    await createClient().storage.from(parsed.bucket).remove([parsed.path]);
  } catch {
    /* El objeto queda huérfano; lo recoge la limpieza programada. */
  }
}
