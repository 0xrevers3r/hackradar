/* HackRadar — tema anti-parpadeo.
   Se carga como archivo externo (no inline) para que la CSP pueda
   usar script-src 'self' sin 'unsafe-inline'. Lee el tema guardado
   en localStorage ("hackradar-theme") o el preferido del sistema
   antes de pintar. */
(function () {
  try {
    var t = localStorage.getItem("hackradar-theme");
    if (t) {
      document.documentElement.setAttribute("data-theme", t);
    } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
      document.documentElement.setAttribute("data-theme", "dark");
    }
  } catch (e) {
    /* Sin almacenamiento: se queda el tema claro por defecto. */
  }
})();
