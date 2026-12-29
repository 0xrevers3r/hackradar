/* Navegación de HackRadar — mismos grupos y secciones de la app vieja
   (hackradar-web/index.html, NAV_GROUPS y SECTIONS).
   La etiqueta de /explorar es "Explorar" (en la app vieja se llamaba
   "Descubrir"); la ruta es /explorar. Iconos: Comunidades usa "users"
   (dos personas) y Equipos "team" (tres), nunca el mismo; CVE usa
   "bug" (nunca un sol); Salas usa "messages" (chat, no hay
   videollamada). */

import type { IconName } from "@/components/Icon";

export interface NavSection {
  id: string;
  name: string;
  href: string;
  icon: IconName;
}

export interface NavGroup {
  label: string;
  ids: string[];
}

export const SECTIONS: NavSection[] = [
  { id: "inicio", name: "Inicio", href: "/", icon: "home" },
  { id: "reels", name: "Reels", href: "/reels", icon: "film" },
  { id: "explorar", name: "Explorar", href: "/explorar", icon: "compass" },
  { id: "aprender", name: "Aprender", href: "/aprender", icon: "book" },
  { id: "hackatones", name: "Hackatones", href: "/hackatones", icon: "trophy" },
  { id: "ctf", name: "CTF", href: "/ctf", icon: "flag" },
  { id: "expedientes", name: "Expedientes", href: "/expedientes", icon: "folder" },
  { id: "comunidades", name: "Comunidades", href: "/comunidades", icon: "users" },
  { id: "paginas", name: "Páginas", href: "/paginas", icon: "page" },
  { id: "salas", name: "Salas", href: "/salas", icon: "messages" },
  { id: "mensajes", name: "Mensajes", href: "/mensajes", icon: "chat" },
  { id: "equipos", name: "Equipos", href: "/equipos", icon: "team" },
  { id: "cve", name: "CVE", href: "/cve", icon: "bug" },
  { id: "perfil", name: "Mi perfil", href: "/perfil", icon: "user" },
  { id: "panel", name: "Mi panel", href: "/panel", icon: "dashboard" },
  { id: "guardados", name: "Guardados", href: "/guardados", icon: "bookmark" },
  { id: "ajustes", name: "Ajustes", href: "/ajustes", icon: "gear" },
  { id: "planes", name: "Planes", href: "/planes", icon: "gem" },
  { id: "descargar", name: "Descargar app", href: "/descargar", icon: "download" },
  { id: "legal", name: "Políticas y legal", href: "/legal", icon: "shield" },
  /* Moderación NO es una sección de navegación: el panel es solo
     para el equipo y está oculto a propósito (2026-12-11). Se entra
     desde la entrada discreta de Ajustes (solo moderador/admin) o
     por URL directa; para el resto /moderacion responde 404. */
];

export const NAV_GROUPS: NavGroup[] = [
  { label: "Principal", ids: ["inicio", "reels", "explorar", "aprender"] },
  { label: "Competir", ids: ["hackatones", "ctf", "expedientes"] },
  { label: "Comunidad", ids: ["comunidades", "paginas", "salas", "mensajes", "equipos", "cve"] },
  { label: "Mi cuenta", ids: ["perfil", "guardados", "ajustes", "planes", "descargar", "legal"] },
];

export function sectionById(id: string): NavSection | undefined {
  return SECTIONS.find((s) => s.id === id);
}

/* Barra inferior móvil (Fase 1 front): Inicio · Aprender · + (crear) ·
   Mensajes · Perfil. El "+" no es una sección: es un botón que abre
   la hoja de crear. "Más" ya no es una página (/mas): es una hoja
   (bottom sheet) con el resto de secciones agrupadas igual que el
   sidebar de PC; MORE_PAGE_IDS excluye lo que ya está en la barra. */
export const BOTTOM_NAV_IDS = ["inicio", "aprender", "mensajes", "perfil"];

export const MORE_PAGE_IDS = SECTIONS.map((s) => s.id).filter(
  (id) => !BOTTOM_NAV_IDS.includes(id),
);

/* Acciones de la hoja de crear (botón "+" de la barra inferior).
   Cada una lleva a su sección, donde vive el formulario
   correspondiente; no inventan flujos nuevos. */
export interface CreateAction {
  id: string;
  name: string;
  href: string;
  icon: IconName;
}

export const CREATE_ACTIONS: CreateAction[] = [
  { id: "publicacion", name: "Publicación", href: "/", icon: "edit" },
  { id: "historia", name: "Historia", href: "/historias", icon: "image" },
  { id: "reel", name: "Reel", href: "/reels", icon: "film" },
  { id: "reto", name: "Reto CTF", href: "/ctf", icon: "flag" },
  { id: "cve", name: "Hallazgo CVE", href: "/cve", icon: "bug" },
];
