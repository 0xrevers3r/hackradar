/* Aviso honesto que acompaña a toda acción sin conexión con el
   servidor: HackRadar es 100% en línea, así que sin conexión nada
   de lo que se haga en la vista se guarda. */

export function BackendNotice({ text }: { text?: string }) {
  return (
    <div className="notice" role="status">
      {text ??
        "Sin conexión con el servidor: HackRadar es 100% en línea, así que lo que hagas aquí no se guarda. Revisa tu conexión e inténtalo de nuevo."}
    </div>
  );
}
