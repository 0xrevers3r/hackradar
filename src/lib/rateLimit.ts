/* ============================================================================
   HackRadar — límite de peticiones en memoria (auditoría 2026-12-09).
   Ventana deslizante por clave (usuario o IP): si en la ventana ya hubo
   `limit` peticiones, la siguiente se rechaza (429) hasta que caduque
   la más antigua. Es defensa en profundidad, no un cortafuegos:
   en Vercel cada instancia del servidor lleva su propio contador, así
   que un atacante distribuido puede superar el límite global; el
   límite real por usuario lo pone Mercado Pago y Supabase Auth en sus
   servidores. No se guarda nada en disco ni en la base.
   ========================================================================== */

const buckets = new Map<string, number[]>();

/* Evita que el mapa crezca sin límite: si hay demasiadas claves, se
   tira la mitad más antigua. */
function prune(): void {
  if (buckets.size <= 1000) return;
  const keys = [...buckets.keys()];
  for (const key of keys.slice(0, Math.floor(keys.length / 2))) {
    buckets.delete(key);
  }
}

/** Devuelve true si la petición supera el límite y debe rechazarse. */
export function rateLimited(
  key: string,
  limit: number,
  windowMs: number,
): boolean {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return true;
  }
  hits.push(now);
  buckets.set(key, hits);
  prune();
  return false;
}
