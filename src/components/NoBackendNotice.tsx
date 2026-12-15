/* Aviso honesto para las acciones que necesitan servidor.
   HackRadar es 100% en línea: sin conexión con el servidor no se
   guarda nada de lo que se publique, suba o siga desde estas
   secciones. Se muestra al intentar la acción (no como texto fijo
   en la vista), para no ensuciar el flujo normal. */

export function NoBackendNotice({ text }: { text?: string }) {
  return (
    <p className="notice" role="status">
      {text ??
        "Sin conexión con el servidor: HackRadar es 100% en línea y esto no se guarda. Revisa tu conexión e inténtalo de nuevo."}
    </p>
  );
}
