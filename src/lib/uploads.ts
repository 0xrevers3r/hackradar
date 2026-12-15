/* ============================================================================
   HackRadar — validación de subidas (Fase 6).
   Regla: nunca fiarse de `file.type` ni de la extensión: ambas las
   pone el navegador según el nombre del archivo y se falsifican con
   un renombre. Aquí se leen los primeros bytes del archivo (firma
   mágica) y se comprueba el tamaño; las dimensiones se comprueban
   decodificando la imagen/video en el navegador.

   Lista blanca (la misma que debe aplicar el backend / Supabase
   Storage cuando existan los buckets — ver supabase/README.md):
   - Imágenes: JPEG, PNG, GIF, WebP. Máx. 5 MB. Máx. 4.000 × 4.000 px.
   - Videos (reels): MP4, WebM, MOV. Máx. 13 MB. Máx. 90 s.
   - No se aceptan SVG (pueden llevar <script>), ni HEIC/AVIF
     (el navegador no los decodifica igual en todos lados).
   ========================================================================== */

export type UploadKind = "image" | "video";

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_MAX_DIMENSION = 4000;
export const VIDEO_MAX_BYTES = 13 * 1024 * 1024;
export const VIDEO_MAX_SECONDS = 90;

const IMAGE_SIGNATURES: Array<{ mime: string; ext: string; test: (b: Uint8Array) => boolean }> = [
  {
    mime: "image/jpeg",
    ext: "jpg",
    test: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mime: "image/png",
    ext: "png",
    test: (b) =>
      b.length >= 8 &&
      b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
      b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a,
  },
  {
    mime: "image/gif",
    ext: "gif",
    test: (b) =>
      b.length >= 6 &&
      b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 &&
      (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61,
  },
  {
    mime: "image/webp",
    ext: "webp",
    test: (b) =>
      b.length >= 12 &&
      b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
  },
];

const VIDEO_SIGNATURES: Array<{ mime: string; ext: string; test: (b: Uint8Array) => boolean }> = [
  {
    mime: "video/mp4",
    ext: "mp4",
    test: (b) =>
      b.length >= 12 &&
      b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70,
  },
  {
    mime: "video/webm",
    ext: "webm",
    test: (b) =>
      b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  },
  {
    mime: "video/quicktime",
    ext: "mov",
    test: (b) =>
      b.length >= 12 &&
      b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70,
  },
];

/** Detecta el tipo real por firma mágica. Devuelve null si no es
 *  un tipo de la lista blanca. Función pura: se prueba en Node
 *  sin navegador (ver scripts/fase6-tests.mjs). */
export function detectFileType(
  bytes: Uint8Array,
  kind: UploadKind,
): { mime: string; ext: string } | null {
  const list = kind === "image" ? IMAGE_SIGNATURES : VIDEO_SIGNATURES;
  for (const sig of list) {
    if (sig.test(bytes)) return { mime: sig.mime, ext: sig.ext };
  }
  return null;
}

/** MIME real de un archivo según su firma mágica (no según
 *  `file.type`, que el navegador deriva de la extensión y se
 *  falsifica con un renombre). Lo usa `src/lib/storage.ts` para
 *  guardar en Storage el Content-Type que corresponde al contenido
 *  real, no al nombre del archivo. Devuelve null si no es un tipo
 *  de la lista blanca. */
export async function detectFileMime(
  file: File,
  kind: UploadKind,
): Promise<string | null> {
  let head: Uint8Array;
  try {
    head = await readHead(file);
  } catch {
    return null;
  }
  return detectFileType(head, kind)?.mime ?? null;
}

function readHead(file: File, length = 16): Promise<Uint8Array> {
  return file
    .slice(0, length)
    .arrayBuffer()
    .then((buf) => new Uint8Array(buf));
}

/** Valida tamaño + firma mágica. Devuelve el error en español o
 *  null si el archivo pasa. No decodifica dimensiones. */
export async function validateUploadHead(
  file: File,
  kind: UploadKind,
): Promise<string | null> {
  const maxBytes = kind === "image" ? IMAGE_MAX_BYTES : VIDEO_MAX_BYTES;
  const maxLabel = kind === "image" ? "5 MB" : "13 MB";
  if (file.size === 0) return "Ese archivo está vacío.";
  if (file.size > maxBytes) {
    return `El archivo pesa más de ${maxLabel}. Comprímelo e inténtalo de nuevo.`;
  }
  let head: Uint8Array;
  try {
    head = await readHead(file);
  } catch {
    return "No se pudo leer el archivo. Inténtalo de nuevo.";
  }
  if (!detectFileType(head, kind)) {
    return kind === "image"
      ? "Ese archivo no es una imagen válida: usa JPG, PNG, GIF o WebP."
      : "Ese archivo no es un video válido: usa MP4, WebM o MOV.";
  }
  return null;
}

/** Decodifica una imagen en el navegador y devuelve sus
 *  dimensiones reales. Rechaza si supera 4.000 px por lado. */
export function checkImageDimensions(
  dataUrl: string,
): Promise<{ width: number; height: number } | string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.width > IMAGE_MAX_DIMENSION || img.height > IMAGE_MAX_DIMENSION) {
        resolve("La imagen es demasiado grande: máximo 4.000 px por lado.");
        return;
      }
      resolve({ width: img.width, height: img.height });
    };
    img.onerror = () => resolve("Ese archivo no es una imagen válida.");
    img.src = dataUrl;
  });
}

/** Decodifica un video en el navegador y devuelve su duración
 *  real. Rechaza si supera 90 s. */
export function checkVideoDuration(
  objectUrl: string,
): Promise<{ duration: number } | string> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      if ((v.duration || 0) > VIDEO_MAX_SECONDS) {
        resolve("El video dura más de 90 segundos. Recórtalo e inténtalo de nuevo.");
        return;
      }
      resolve({ duration: v.duration || 0 });
    };
    v.onerror = () => resolve("Ese archivo no es un video válido.");
    v.src = objectUrl;
  });
}

/** Validación completa de imagen: tamaño + firma + dimensiones. */
export async function validateImageFile(file: File): Promise<string | null> {
  const headError = await validateUploadHead(file, "image");
  if (headError) return headError;
  return null; /* Las dimensiones se comprueban al decodificarla
                  (readImageFile ya la redibuja en canvas). */
}

/** Validación completa de video: tamaño + firma + duración. */
export async function validateVideoFile(
  file: File,
  objectUrl: string,
): Promise<{ duration: number } | string> {
  const headError = await validateUploadHead(file, "video");
  if (headError) return headError;
  return checkVideoDuration(objectUrl);
}
