/* Enmascara un correo para mostrarlo sin exponerlo completo:
   `j***@gmail.com` (primera letra del local + `***` + dominio
   completo). Si el local tiene un solo carácter, `*@dominio`.
   Sirve para que el usuario confirme a qué buzón ir (registro,
   recuperación, reenvío de confirmación) sin que el correo
   completo quede visible en pantalla. Entradas sin `@` o sin
   dominio devuelven `***`: nunca se muestra el valor tal cual. */

export function maskEmail(email: string): string {
  const clean = email.trim();
  const at = clean.indexOf("@");
  if (at <= 0) return "***";
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  if (!domain) return "***";
  if (local.length === 1) return `*@${domain}`;
  return `${local[0]}***@${domain}`;
}
