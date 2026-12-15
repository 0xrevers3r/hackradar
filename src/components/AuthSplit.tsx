/* Layout de acceso estilo Facebook clásico (2011): dos columnas.
   Izquierda: marca HackRadar + frase + gráfico de red/radar propio
   (SVG en línea, paleta zinc, sin imágenes externas ni emojis).
   Derecha: el formulario, que llega como children.
   En móvil (<900px) se apila: marca arriba, formulario abajo.
   Variante `boxed` (bienvenida de la raíz): TODO vive dentro de
   un solo cuadro con borde — marca, gráfico, qué se puede hacer,
   acceso temprano y formulario — con un divisor vertical entre
   las dos columnas en PC. En móvil el cuadro se apila en orden:
   marca, formulario, resto (gráfico, lista y acceso temprano).
   El componente no sabe nada de Auth: no importa Supabase, no lee
   rutas ni estados; solo coloca el formulario junto a la marca. */

"use client";

import type { ReactNode } from "react";
import BrandLogo from "@/components/BrandLogo";
import "./AuthSplit.css";

type AuthSplitProps = {
  /* Título opcional de la columna izquierda, debajo del tagline
     (por ejemplo, la frase de valor del login). */
  title?: string;
  /* Contenido extra de la columna izquierda, debajo del gráfico
     (por ejemplo, la lista de puntos de valor del login). En la
     variante normal queda oculto en móvil para que el formulario
     quepa sin scroll; en la variante de cuadro único se ve
     siempre, porque el escaparate de la plataforma debe leerse
     con texto, no solo con el gráfico. */
  side?: ReactNode;
  /* Texto corto que se ve SIEMPRE, también en móvil, debajo de
     `side` (por ejemplo, el acceso temprano de la bienvenida:
     en móvil es el gancho que vende la comunidad). */
  earlyAccess?: ReactNode;
  /* Cuadro único: todo el contenido dentro de una sola tarjeta
     con borde (bienvenida de la raíz). Sin esto, marca y
     formulario van sueltos, como en el registro. */
  boxed?: boolean;
  children: ReactNode;
};

/* Gráfico propio de red/radar: anillos concéntricos con barrido,
   nodos unidos por líneas y un nodo central. Todo en zinc
   (tokens --border-2, --muted, --text): nada de imágenes externas,
   nada de emojis. Decorativo: aria-hidden. */
function RadarGraph() {
  return (
    <svg
      className="auth-split-graphic"
      viewBox="0 0 480 320"
      aria-hidden="true"
      focusable="false"
    >
      <g fill="none" stroke="var(--border-2)" strokeWidth="1">
        <circle cx="240" cy="160" r="52" />
        <circle cx="240" cy="160" r="104" />
        <circle cx="240" cy="160" r="148" strokeDasharray="3 6" />
        <line x1="240" y1="160" x2="240" y2="12" />
        <line x1="240" y1="160" x2="368" y2="88" />
        <line x1="240" y1="160" x2="368" y2="232" />
        <line x1="240" y1="160" x2="240" y2="308" />
        <line x1="240" y1="160" x2="112" y2="232" />
        <line x1="240" y1="160" x2="112" y2="88" />
      </g>
      {/* Líneas entre nodos: la red, no solo el radar. */}
      <g fill="none" stroke="var(--border-2)" strokeWidth="1">
        <line x1="112" y1="88" x2="368" y2="88" />
        <line x1="112" y1="88" x2="112" y2="232" />
        <line x1="368" y1="88" x2="368" y2="232" />
        <line x1="112" y1="232" x2="240" y2="308" />
        <line x1="368" y1="232" x2="240" y2="308" />
        <line x1="112" y1="88" x2="176" y2="262" />
        <line x1="368" y1="88" x2="304" y2="262" />
      </g>
      {/* Barrido del radar: gira despacio; se detiene con
          prefers-reduced-motion (ver AuthSplit.css). */}
      <g className="auth-split-sweep">
        <line
          x1="240"
          y1="160"
          x2="240"
          y2="12"
          stroke="var(--muted)"
          strokeWidth="1.5"
        />
        <circle cx="240" cy="12" r="4" fill="var(--muted)" />
      </g>
      {/* Nodos de la red. */}
      <g stroke="var(--border-2)" strokeWidth="1.5">
        <circle cx="112" cy="88" r="9" fill="var(--surface)" />
        <circle cx="368" cy="88" r="9" fill="var(--surface)" />
        <circle cx="112" cy="232" r="9" fill="var(--surface)" />
        <circle cx="368" cy="232" r="9" fill="var(--surface)" />
        <circle cx="240" cy="308" r="7" fill="var(--surface)" />
        <circle cx="176" cy="262" r="6" fill="var(--muted)" stroke="none" />
        <circle cx="304" cy="262" r="6" fill="var(--muted)" stroke="none" />
        <circle cx="240" cy="12" r="6" fill="var(--surface)" />
      </g>
      {/* Nodo central: el radar. */}
      <circle cx="240" cy="160" r="11" fill="var(--text)" />
      <circle cx="240" cy="160" r="4" fill="var(--surface)" />
    </svg>
  );
}

export default function AuthSplit({ title, side, earlyAccess, boxed, children }: AuthSplitProps) {
  return (
    <div className={`auth-split${boxed ? " auth-split--box" : ""}`}>
      <div className="auth-split-brand">
        <p className="auth-split-logo">
          <BrandLogo className="auth-split-logo-img" />
          <span className="auth-split-logo-word">
            Hack<span>Radar</span>
          </span>
        </p>
        <p className="auth-split-tagline">La comunidad hacker de México</p>
        {title ? <h2 className="auth-split-title">{title}</h2> : null}
      </div>
      <div className="auth-split-form">{children}</div>
      {side || earlyAccess ? (
        <div className="auth-split-rest">
          <RadarGraph />
          {side ? <div className="auth-split-side">{side}</div> : null}
          {earlyAccess ? <div className="auth-split-early">{earlyAccess}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
