/* Banner de perfil — agente frontend 3.
   Foto si la hay; si no, el color elegido con uno de los 5 diseños
   (rejilla, terminal, circuito, ondas, puntos), dibujados como SVG
   en el momento sobre el color, sin archivos externos. El diseño por
   defecto es "rejilla": sutil, en zinc, sin letras gigantes (Fase 5
   del prompt de mejoras). El color por defecto también es zinc
   (#27272a): el índigo #3A4479 queda solo para quien lo elija o para
   la foto demo del fundador. Todo el texto usa Inter, nunca mono. */

import type { BannerDesign } from "@/components/localProfile";
import { cssUrl, isSafeImageUrl } from "@/lib/safeUrl";

function svgUri(svg: string): string {
  return (
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(svg).replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/'/g, "%27")
  );
}

/** Patrón SVG del diseño, en blanco semitransparente sobre
 *  transparente (el color va en background-color). */
function patternUri(design: BannerDesign): string {
  const W = "rgba(255,255,255,0.16)";
  const W2 = "rgba(255,255,255,0.32)";
  let inner = "";
  if (design === "rejilla") {
    inner =
      '<defs><pattern id="p" width="26" height="26" patternUnits="userSpaceOnUse">' +
      `<path d="M26 0H0V26" fill="none" stroke="${W}" stroke-width="1"/>` +
      "</pattern></defs><rect width=\"480\" height=\"160\" fill=\"url(#p)\"/>";
  } else if (design === "terminal") {
    /* Texto de terminal en Inter (regla: solo Inter en toda la app). */
    inner =
      `<text x="18" y="38" font-family="Inter, sans-serif" font-size="15" fill="${W2}">$ whoami</text>` +
      `<text x="18" y="72" font-family="Inter, sans-serif" font-size="15" fill="${W}">$ nmap -sV 192.168.1.0/24</text>` +
      `<text x="18" y="106" font-family="Inter, sans-serif" font-size="15" fill="${W}">$ ./ctf --flag</text>` +
      `<text x="18" y="140" font-family="Inter, sans-serif" font-size="15" fill="${W2}">$ ▊</text>`;
  } else if (design === "circuito") {
    inner =
      `<g fill="none" stroke="${W}" stroke-width="2">` +
      "<path d=\"M20 30h90v60h70\"/><path d=\"M20 120h60v-40h110\"/>" +
      "<path d=\"M300 20v50h90\"/><path d=\"M300 140h80v-50h60\"/>" +
      "<path d=\"M180 90v50h-60\"/></g>" +
      `<g fill="${W2}">` +
      "<circle cx=\"180\" cy=\"30\" r=\"4\"/><circle cx=\"180\" cy=\"90\" r=\"4\"/>" +
      "<circle cx=\"390\" cy=\"70\" r=\"4\"/><circle cx=\"440\" cy=\"90\" r=\"4\"/>" +
      "<circle cx=\"120\" cy=\"80\" r=\"4\"/><circle cx=\"300\" cy=\"140\" r=\"4\"/></g>";
  } else if (design === "ondas") {
    inner =
      `<g fill="none" stroke="${W}" stroke-width="2">` +
      "<path d=\"M0 50 Q 60 20 120 50 T 240 50 T 360 50 T 480 50\"/>" +
      "<path d=\"M0 85 Q 60 55 120 85 T 240 85 T 360 85 T 480 85\"/>" +
      "<path d=\"M0 120 Q 60 90 120 120 T 240 120 T 360 120 T 480 120\"/></g>";
  } else {
    /* puntos */
    let dots = "";
    for (let y = 18; y < 160; y += 26) {
      for (let x = 18; x < 480; x += 26) {
        dots += `<circle cx="${x}" cy="${y}" r="2.2" fill="${W}"/>`;
      }
    }
    inner = dots;
  }
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="160">${inner}</svg>`,
  );
}

export function ProfileBanner({
  photo = "",
  color = "",
  design = "rejilla",
  height = 150,
}: {
  photo?: string;
  color?: string;
  design?: BannerDesign;
  height?: number;
}) {
  const base = color || "#27272a";
  /* La foto viene de `profiles.banner_url`, columna que el propio
     usuario puede actualizar por llamada directa (la subida por la
     UI pasa por Storage, pero el UPDATE directo no). Solo se acepta
     una imagen del Storage de Supabase, `data:image/` o `blob:` de
     vista previa; cualquier otra URL cae al diseño de color
     . La URL va entre comillas y escapada. */
  const safePhoto = photo && isSafeImageUrl(photo) ? photo : "";
  const style: React.CSSProperties = safePhoto
    ? {
        backgroundImage: cssUrl(safePhoto),
        backgroundSize: "cover",
        backgroundPosition: "center",
      }
    : {
        backgroundColor: base,
        backgroundImage: `url("${patternUri(design)}")`,
        backgroundSize: "cover",
      };
  return (
    <div
      aria-hidden="true"
      style={{
        height,
        borderRadius: 12,
        border: "1px solid var(--border)",
        overflow: "hidden",
        ...style,
      }}
    />
  );
}
