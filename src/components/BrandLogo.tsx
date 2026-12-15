/* Marca de HackRadar en texto: una "R" en un cuadrado zinc, sin
   imagen. El tamaño lo pone la clase de cada consumidor
   (.brand-logo, .auth-split-logo-img, .dl-*-logo); aquí solo va
   la forma. Es decorativa: el nombre ya va en texto al lado. */
export default function BrandLogo({ className }: { className?: string }) {
  return (
    <span className={`brand-mark${className ? ` ${className}` : ""}`} aria-hidden="true">
      R
    </span>
  );
}
