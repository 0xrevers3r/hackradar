"use client";

import Image from "next/image";

/* Logo oficial de HackRadar (public/hackradar-logo.jpg): cuadrado
   negro de esquinas redondeadas con la "R" (mitad blanca, mitad
   gris) y la línea azul de pulso/EKG. El archivo se sube al repo
   por web (es binario y el push por snapshot solo admite UTF-8);
   si aún no está en el repo, la imagen se oculta sola para no
   mostrar el icono de imagen rota y queda solo el texto. */
export default function BrandLogo({ className }: { className?: string }) {
  return (
    <Image
      className={className}
      src="/hackradar-logo.jpg"
      alt="HackRadar"
      width={1600}
      height={1600}
      onError={(e) => {
        e.currentTarget.style.display = "none";
      }}
    />
  );
}
