/* Perfiles públicos de demostración (?demo=1).
   Viven aparte de demo.ts para no mezclar este trabajo con los datos
   que otras secciones ya consumen. Solo se usan cuando la URL trae
   demo=1; nunca aparecen en el flujo normal. */

import type { DemoData, DemoPost, DemoReel } from "@/lib/demo";

export interface DemoPublicHackathon {
  id: string;
  title: string;
  dateLabel: string;
  place: string;
  status: "asistire" | "interesa";
}

export interface DemoPublicAchievement {
  id: string;
  title: string;
  detail: string;
  dateLabel: string;
}

export interface DemoPublicProfile {
  id: string;
  handle: string;
  name: string;
  bio: string;
  headline: string;
  city: string;
  school: string;
  team: string;
  skills: string[];
  accountType: string;
  status: string;
  statusMsg: string;
  planLabel: string;
  color: string;
  photo: string;
  banner: string;
  bannerColor: string;
  visibility: "public" | "companies" | "private";
  founderRank: string | null;
  xp: number;
  streak: number;
  joinedLabel: string;
  followers: number;
  following: number;
  ctfSolves: number;
  followingByMe: boolean;
  suspended?: boolean;
  posts: DemoPost[];
  reels: DemoReel[];
  hackathons: DemoPublicHackathon[];
  achievements: DemoPublicAchievement[];
}

const H = 3600000;
const D = 86400000;

function demoPost(
  id: string,
  text: string,
  ageMs: number,
  category: string,
  reactions: Record<string, number> = {},
): DemoPost {
  return {
    id,
    text,
    ts: Date.now() - ageMs,
    type: "post",
    category,
    reactions,
    myReactions: [],
    img: "",
    saved: false,
    collectionId: null,
    parentId: null,
    pageId: null,
    comments: [],
  };
}

function demoPoster(title: string, subtitle: string, color: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280">` +
    `<rect width="720" height="1280" fill="${color}"/>` +
    `<polygon points="330,520 330,660 450,590" fill="#FAFAFA"/>` +
    `<text x="360" y="760" font-family="Inter, sans-serif" font-size="58" font-weight="bold" fill="#FAFAFA" text-anchor="middle">${title}</text>` +
    `<text x="360" y="830" font-family="Inter, sans-serif" font-size="30" fill="#D4D4D8" text-anchor="middle">${subtitle}</text>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function getDemoPublicProfiles(demo: DemoData): DemoPublicProfile[] {
  const founderPosts = demo.posts.filter((p) => !p.pageId);
  return [
    {
      id: "demo-user-0xjuarez",
      handle: demo.profile.handle,
      name: demo.profile.name,
      bio: demo.profile.bio,
      headline: "Pentester · Fundador de DevSecurityMX",
      city: "Puebla, México",
      school: "",
      team: "0xReversers",
      skills: ["Pentesting web", "CTF", "Forense", "Red team"],
      accountType: "Personal",
      status: demo.profile.status,
      statusMsg: demo.profile.statusMsg,
      planLabel: demo.profile.plan,
      color: demo.profile.color,
      photo: demo.profile.photo,
      banner: demo.profile.banner,
      bannerColor: demo.profile.bannerColor,
      visibility: "public",
      founderRank: "Pionero",
      xp: demo.xp,
      streak: demo.streak.count,
      joinedLabel: "diciembre de 2026",
      followers: 128,
      following: demo.following.length,
      ctfSolves: 24,
      followingByMe: false,
      posts: founderPosts,
      reels: demo.reels,
      hackathons: [
        {
          id: "demo-h1",
          title: "Hackatón CDMX 2026",
          dateLabel: "12 dic 2026",
          place: "Ciudad de México",
          status: "asistire",
        },
      ],
      achievements: [
        {
          id: "demo-ach-founder",
          title: "Pionero",
          detail: "Primeras cuentas de HackRadar.",
          dateLabel: "diciembre de 2026",
        },
        {
          id: "demo-ach-web101",
          title: "CTF · Web 101",
          detail: "Reto resuelto · 100 XP",
          dateLabel: "esta semana",
        },
      ],
    },
    {
      id: "demo-user-fati",
      handle: "fati",
      name: "Fati",
      bio: "Me interesa la privacidad de datos de salud y aprender ciberseguridad sin humo.",
      headline: "Salud digital · privacidad",
      city: "Puebla, México",
      school: "",
      team: "",
      skills: ["Privacidad", "Datos de salud", "Concientización"],
      accountType: "Personal",
      status: "Disponible",
      statusMsg: "Aprendiendo lo básico de seguridad",
      planLabel: "Gratis",
      color: "#be185d",
      photo: "",
      banner: "",
      bannerColor: "#3c141e",
      visibility: "public",
      founderRank: null,
      xp: 450,
      streak: 4,
      joinedLabel: "diciembre de 2026",
      followers: 18,
      following: 9,
      ctfSolves: 3,
      followingByMe: true,
      posts: [
        demoPost(
          "demo-fati-p1",
          "Hoy aprendí por qué un expediente clínico nunca debería viajar sin cifrado. La privacidad también es seguridad. #privacidad",
          6 * H,
          "Ciberseguridad",
          { "👍": 11 },
        ),
        demoPost(
          "demo-fati-p2",
          "Pregunta para la comunidad: ¿qué gestor de contraseñas recomiendan para alguien que apenas empieza?",
          2 * D,
          "General",
          { "💻": 4 },
        ),
      ],
      reels: [],
      hackathons: [
        {
          id: "demo-h2",
          title: "Hackathon Puebla",
          dateLabel: "17 ene 2027",
          place: "Puebla",
          status: "interesa",
        },
      ],
      achievements: [
        {
          id: "demo-fati-ach1",
          title: "Primer CTF guiado",
          detail: "Ruta de aprendizaje completada.",
          dateLabel: "esta semana",
        },
      ],
    },
    {
      id: "demo-user-anon-ctf",
      handle: "anon_ctf",
      name: "Anon CTF",
      bio: "CTF, forense y divulgación responsable. Sin PoCs públicos.",
      headline: "CTF · Forense · OSINT",
      city: "Ciudad de México",
      school: "",
      team: "Equipo CTF",
      skills: ["Forense", "OSINT", "Web"],
      accountType: "Personal",
      status: "Enfocado en un CTF",
      statusMsg: "Preparando el reto del fin de semana",
      planLabel: "Gratis",
      color: "#0e7490",
      photo: "",
      banner: "",
      bannerColor: "#0C0F14",
      visibility: "companies",
      founderRank: null,
      xp: 1800,
      streak: 9,
      joinedLabel: "noviembre de 2026",
      followers: 86,
      following: 31,
      ctfSolves: 17,
      followingByMe: false,
      posts: [
        demoPost(
          "demo-anon-p1",
          "Writeup corto: antes de tocar una imagen forense, documenta hash, hora y cadena de custodia. El orden evita perder evidencia. #forense",
          9 * H,
          "Forense",
          { "👍": 19, "🚩": 3 },
        ),
        demoPost(
          "demo-anon-p2",
          "Un hallazgo confirmado no necesita PoC público para aportar: severidad, impacto y crédito responsable bastan en el tablero.",
          3 * D,
          "Ciberseguridad",
          { "👍": 14 },
        ),
      ],
      reels: [
        {
          id: "demo-anon-r1",
          title: "Cadena de custodia en 40 segundos",
          category: "Forense",
          ai: false,
          src: "",
          poster: demoPoster("Forense", "Cadena de custodia", "#164e63"),
          dur: "0:40",
          ts: Date.now() - 2 * D,
          views: 74,
          likes: 21,
          liked: false,
          comments: [],
        },
      ],
      hackathons: [
        {
          id: "demo-h1",
          title: "Hackatón CDMX 2026",
          dateLabel: "12 dic 2026",
          place: "Ciudad de México",
          status: "asistire",
        },
      ],
      achievements: [
        {
          id: "demo-anon-ach1",
          title: "CTF · Forense: el USB perdido",
          detail: "Reto resuelto · 200 XP",
          dateLabel: "la semana pasada",
        },
      ],
    },
    {
      id: "demo-user-equipoctf",
      handle: "equipoctf",
      name: "Equipo CTF",
      bio: "Equipo de práctica para competencias CTF y hackatones en México.",
      headline: "Equipo CTF · Puebla y CDMX",
      city: "Puebla, México",
      school: "",
      team: "Equipo CTF",
      skills: ["Web", "Cripto", "Forense", "Pwn"],
      accountType: "Comunidad",
      status: "Buscando equipo",
      statusMsg: "Buscamos una persona de cripto",
      planLabel: "Gratis",
      color: "#3A4479",
      photo: "",
      banner: "",
      bannerColor: "#27272a",
      visibility: "public",
      founderRank: null,
      xp: 1200,
      streak: 6,
      joinedLabel: "noviembre de 2026",
      followers: 54,
      following: 22,
      ctfSolves: 12,
      followingByMe: false,
      posts: [
        demoPost(
          "demo-equipo-p1",
          "Abrimos un lugar para el próximo CTF: buscamos a alguien que disfrute cripto y explique su proceso al equipo.",
          12 * H,
          "CTF",
          { "👾": 8 },
        ),
      ],
      reels: [],
      hackathons: [
        {
          id: "demo-h2",
          title: "Hackathon Puebla",
          dateLabel: "17 ene 2027",
          place: "Puebla",
          status: "asistire",
        },
      ],
      achievements: [],
    },
    {
      id: "demo-user-cuentanueva",
      handle: "cuentanueva",
      name: "Cuenta nueva",
      bio: "Acabo de llegar a HackRadar y quiero entrar a mi primer CTF.",
      headline: "Principiante · CTF",
      city: "",
      school: "",
      team: "",
      skills: ["Linux básico"],
      accountType: "Personal",
      status: "Estudiando",
      statusMsg: "Ruta principiante de Aprender",
      planLabel: "Gratis",
      color: "#52525b",
      photo: "",
      banner: "",
      bannerColor: "#27272a",
      visibility: "public",
      founderRank: null,
      xp: 0,
      streak: 1,
      joinedLabel: "diciembre de 2026",
      followers: 1,
      following: 3,
      ctfSolves: 0,
      followingByMe: false,
      posts: [
        demoPost(
          "demo-nueva-p1",
          "Hola, comunidad. ¿Por dónde empiezan si quieren jugar su primer CTF sin frustrarse?",
          45 * 60000,
          "CTF",
          { "👍": 2 },
        ),
      ],
      reels: [],
      hackathons: [],
      achievements: [],
    },
    {
      id: "demo-user-privada",
      handle: "perfil_privado",
      name: "Perfil privado",
      bio: "Este texto no debe verse en el perfil público demo.",
      headline: "Cuenta de prueba de privacidad",
      city: "Puebla, México",
      school: "",
      team: "",
      skills: ["Privacidad"],
      accountType: "Personal",
      status: "No molestar",
      statusMsg: "",
      planLabel: "Gratis",
      color: "#3f3f46",
      photo: "",
      banner: "",
      bannerColor: "#18181b",
      visibility: "private",
      founderRank: null,
      xp: 100,
      streak: 2,
      joinedLabel: "diciembre de 2026",
      followers: 4,
      following: 4,
      ctfSolves: 1,
      followingByMe: false,
      posts: [
        demoPost(
          "demo-privada-p1",
          "Publicación que no debe mostrarse si el perfil es privado.",
          H,
          "General",
        ),
      ],
      reels: [],
      hackathons: [],
      achievements: [],
    },
    {
      id: "demo-user-suspendida",
      handle: "cuenta_suspendida",
      name: "Cuenta suspendida",
      bio: "Este texto no debe verse mientras la cuenta demo está suspendida.",
      headline: "Cuenta de prueba de moderación",
      city: "",
      school: "",
      team: "",
      skills: [],
      accountType: "Personal",
      status: "No molestar",
      statusMsg: "",
      planLabel: "Gratis",
      color: "#52525b",
      photo: "",
      banner: "",
      bannerColor: "#18181b",
      visibility: "public",
      founderRank: null,
      xp: 0,
      streak: 0,
      joinedLabel: "diciembre de 2026",
      followers: 0,
      following: 0,
      ctfSolves: 0,
      followingByMe: false,
      suspended: true,
      posts: [
        demoPost(
          "demo-suspendida-p1",
          "Publicación que no debe mostrarse en una cuenta suspendida.",
          H,
          "General",
        ),
      ],
      reels: [],
      hackathons: [],
      achievements: [],
    },
  ];
}

export function getDemoPublicProfile(
  demo: DemoData,
  handle: string,
): DemoPublicProfile | null {
  const clean = handle.trim().replace(/^@+/, "").toLowerCase();
  return (
    getDemoPublicProfiles(demo).find(
      (profile) => profile.handle.toLowerCase() === clean,
    ) ?? null
  );
}
