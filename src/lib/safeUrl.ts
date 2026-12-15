/* URLs seguras para contenido que viene de usuarios .
   React escapa el texto, pero un `href`/`src` con un esquema raro
   (`data:text/html`, `javascript:`) sí se puede clicar: por eso las
   URLs que el usuario (o un admin) guardan en la base se validan al
   renderizar, además de al guardar. */

const SUPABASE_STORAGE_RE =
  /^https:\/\/[a-z0-9-]+\.supabase\.co\//i;

/** Enlace externo: solo `https://` (ni `javascript:`, ni `data:`,
 *  ni `//host`, ni rutas relativas que resuelvan raro). */
export function isSafeExternalUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return /^https:\/\//i.test(url.trim());
}

/** Imagen (avatar/banner): solo del Storage de Supabase, `data:image/`
 *  o `blob:` (vista previa local). Todo lo demás (incluido
 *  `data:image/svg+xml` externo o un `http:` cualquiera) no se
 *  renderiza: la CSP ya lo bloquearía, pero aquí no se llega a pedir. */
export function isSafeImageUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const u = url.trim();
  return (
    SUPABASE_STORAGE_RE.test(u) ||
    /^data:image\//i.test(u) ||
    /^blob:/i.test(u)
  );
}

/** `url("...")` de CSS con la URL entre comillas y escapada: sin
 *  esto un `"` o `)` en la URL podría romper la declaración. */
export function cssUrl(url: string): string {
  return `url("${url.replace(/["\\]/g, (c) => `\\${c}`)}")`;
}
