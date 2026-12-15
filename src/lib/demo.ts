/* =====================================================================
   MODO DEMO (?demo=1) — solo para capturas y pruebas.
   Los datos son los mismos de la app vieja (hackradar-web/index.html,
   función demoSeedData), para que las capturas "antes" sean comparables.
   NUNCA se activa sin ?demo=1: el flujo normal arranca vacío, como
   siempre. Solo el perfil del fundador existe en los datos demo.
   Las imágenes demo se generan en el momento como SVG (data URI), sin
   archivos externos, igual que en la app vieja.

   Este módulo es neutro (sin "use client"): getDemoData() se puede
   llamar desde Server Components y pasar los datos a Client Components.
   El hook useDemoMode() vive aparte en src/lib/demo-mode.tsx.
   ===================================================================== */

/** ¿Unos searchParams de servidor traen demo=1? (uso en Server Components). */
export function isDemoSearchParams(
  searchParams: Record<string, string | string[] | undefined>,
): boolean {
  return searchParams.demo === "1";
}

/* ------------------------------- Tipos ------------------------------- */

export interface DemoComment {
  id: string;
  text: string;
  ts: number;
}

export type PostType = "post" | "corta" | "writeup";

export interface DemoPost {
  id: string;
  text: string;
  ts: number;
  type: PostType;
  category: string;
  reactions: Record<string, number>;
  myReactions: string[];
  img: string;
  saved: boolean;
  collectionId: string | null;
  parentId: string | null;
  pageId: string | null;
  repostOf?: string;
  quoteOf?: string;
  comments: DemoComment[];
}

export interface DemoStory {
  id: string;
  text: string;
  bg: string;
  img: string;
  ts: number;
}

export interface DemoReel {
  id: string;
  title: string;
  category: string;
  ai: boolean;
  src: string;
  poster: string;
  dur: string;
  ts: number;
  views: number;
  likes: number;
  liked: boolean;
  comments: DemoComment[];
}

export interface DemoPage {
  id: string;
  name: string;
  type: string;
  desc: string;
  following: boolean;
  ts: number;
  /** ¿La creó el usuario actual? Solo el dueño ve controles de
   *  edición/borrado sobre el recurso (Fase 4). */
  mine?: boolean;
}

export interface DemoCommunity {
  id: string;
  name: string;
  topic: string;
  desc: string;
  joined: boolean;
  ts: number;
  posts: { id: string; text: string; img: string; ts: number; mine?: boolean }[];
  messages: { id: string; text: string; ts: number; me: boolean }[];
  mine?: boolean;
}

export interface DemoConversation {
  id: string;
  name: string;
  handle: string;
  unread: number;
  updatedAt: number;
  messages: { id: string; text: string; ts: number; me: boolean }[];
  /** Estado de solicitud de mi lado / del otro (017). Sin valor = aceptada. */
  myState?: "accepted" | "pending" | "declined";
  otherState?: "accepted" | "pending" | "declined";
}

export interface DemoHackathon {
  id: string;
  name: string;
  date: string;
  place: string;
  desc: string;
  joined: boolean;
  /** ¿Lo creó el usuario actual? Solo el organizador ve los
   *  formularios de organizador y puede borrarlo (Fase 4). */
  mine?: boolean;
}

export interface DemoCtf {
  id: string;
  name: string;
  date: string;
  desc: string;
  challenges: { id: string; title: string; cat: string; pts: number; solved: boolean }[];
}

export interface DemoRoom {
  id: string;
  name: string;
  private: boolean;
  ts: number;
  messages: { id: string; text: string; ts: number; me: boolean }[];
  tasks: { id: string; text: string; done: boolean }[];
  /** ¿La creó el usuario actual? Solo el creador puede borrarla (Fase 4). */
  mine?: boolean;
}

export interface DemoTeam {
  id: string;
  name: string;
  desc: string;
  looking: boolean;
  mine: boolean;
  members: { name: string; role: string; skills: string[] }[];
}

export interface DemoCve {
  id: string;
  title: string;
  product: string;
  severity: string;
  status: string;
  credit: string;
  desc: string;
  ts: number;
  /** ¿Lo reportó el usuario actual? Solo el reportero cambia el
   *  estado y puede borrarlo (Fase 4). */
  mine?: boolean;
}

export interface DemoExpediente {
  id: string;
  kind: string;
  title: string;
  platform: string;
  difficulty: string;
  date: string;
  desc: string;
  ts: number;
}

export interface DemoData {
  profile: {
    name: string;
    handle: string;
    bio: string;
    status: string;
    statusMsg: string;
    plan: string;
    color: string;
    photo: string;
    banner: string;
    bannerColor: string;
  };
  xp: number;
  points: number;
  streak: { count: number; lastCheck: number; days: string[] };
  userNumber: number;
  refCode: string;
  referrals: number;
  referralsPaid: number;
  following: string[];
  posts: DemoPost[];
  stories: DemoStory[];
  reels: DemoReel[];
  pages: DemoPage[];
  communities: DemoCommunity[];
  collections: { id: string; name: string; ts: number }[];
  conversations: DemoConversation[];
  hackathons: DemoHackathon[];
  ctfEvents: DemoCtf[];
  rooms: DemoRoom[];
  teams: DemoTeam[];
  cves: DemoCve[];
  expedientes: DemoExpediente[];
}

/* -------------------- Imágenes demo (SVG en el momento) -------------------- */

function demoSvgURI(svg: string): string {
  return (
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(svg)
      .replace(/\(/g, "%28")
      .replace(/\)/g, "%29")
      .replace(/'/g, "%27")
  );
}

function demoImg(kind: string): string {
  let svg = "";
  if (kind === "banner") {
    /* Fase 5: banner demo sutil — rejilla zinc sobre degradado oscuro,
       sin franja de color ni letras gigantes; texto pequeño en Inter. */
    let grid = "";
    for (let x = 0; x <= 1080; x += 45) {
      grid += `<line x1="${x}" y1="0" x2="${x}" y2="360"/>`;
    }
    for (let y = 0; y <= 360; y += 45) {
      grid += `<line x1="0" y1="${y}" x2="1080" y2="${y}"/>`;
    }
    svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="360">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0C0F14"/><stop offset="1" stop-color="#27272A"/></linearGradient></defs>' +
      '<rect width="1080" height="360" fill="url(#g)"/>' +
      `<g stroke="rgba(255,255,255,0.10)" stroke-width="1">${grid}</g>` +
      '<text x="48" y="290" font-family="Inter, sans-serif" font-size="44" font-weight="bold" fill="#FAFAFA">HackRadar</text>' +
      '<text x="48" y="328" font-family="Inter, sans-serif" font-size="22" fill="#A1A1AA">La comunidad hacker de México</text>' +
      "</svg>";
  } else if (kind === "post_nmap") {
    const nmapLines = [
      "$ nmap -sV 192.168.1.0/24",
      "Nmap scan report for 192.168.1.1",
      "PORT     STATE  SERVICE",
      "22/tcp   open   ssh",
      "80/tcp   open   http",
      "443/tcp  open   https",
      "",
      "3 hosts up. Escaneo completo en 4.2s",
    ];
    const nmapTxt = nmapLines
      .map(
        (l, i) =>
          `<text x="24" y="${94 + i * 44}" font-family="monospace" font-size="24" fill="${l.charAt(0) === "$" ? "#FAFAFA" : "#D4D4D8"}">${l}</text>`,
      )
      .join("");
    svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500">' +
      '<rect width="800" height="500" fill="#0A0A0C"/>' +
      '<rect width="800" height="44" fill="#27272A"/>' +
      '<text x="18" y="30" font-family="monospace" font-size="22" fill="#D4D4D8">terminal — nmap</text>' +
      nmapTxt +
      "</svg>";
  } else if (kind === "post_setup") {
    svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#181820"/><stop offset="1" stop-color="#0C0F14"/></linearGradient></defs>' +
      '<rect width="800" height="500" fill="url(#g)"/>' +
      '<rect x="40" y="150" width="720" height="200" fill="none" stroke="#3A4479" stroke-width="4"/>' +
      '<text x="400" y="225" font-family="Inter, sans-serif" font-size="58" font-weight="bold" fill="#FAFAFA" text-anchor="middle">Mi setup para CTF</text>' +
      '<text x="400" y="295" font-family="Inter, sans-serif" font-size="32" fill="#A1A1AA" text-anchor="middle">Kali  •  Burp  •  Notas</text>' +
      "</svg>";
  } else if (kind === "reel_nmap") {
    svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3A4479"/><stop offset="1" stop-color="#0C0F14"/></linearGradient></defs>' +
      '<rect width="720" height="1280" fill="url(#g)"/>' +
      '<polygon points="330,540 330,660 430,600" fill="#FAFAFA"/>' +
      '<text x="360" y="740" font-family="Inter, sans-serif" font-size="64" font-weight="bold" fill="#FAFAFA" text-anchor="middle">Nmap en 30 s</text>' +
      '<text x="360" y="820" font-family="Inter, sans-serif" font-size="30" fill="#D4D4D8" text-anchor="middle">Escaneo de red explicado</text>' +
      '<rect x="250" y="880" width="220" height="50" rx="25" fill="#FAFAFA"/>' +
      '<text x="360" y="913" font-family="Inter, sans-serif" font-size="26" font-weight="bold" fill="#09090B" text-anchor="middle">Hecho con IA</text>' +
      "</svg>";
  } else if (kind === "reel_phishing") {
    svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3C141E"/><stop offset="1" stop-color="#0C0F14"/></linearGradient></defs>' +
      '<rect width="720" height="1280" fill="url(#g)"/>' +
      '<polygon points="330,540 330,660 430,600" fill="#FAFAFA"/>' +
      '<text x="360" y="740" font-family="Inter, sans-serif" font-size="72" font-weight="bold" fill="#FAFAFA" text-anchor="middle">Phishing</text>' +
      '<text x="360" y="820" font-family="Inter, sans-serif" font-size="32" fill="#D4D4D8" text-anchor="middle">5 pasos para detectarlo</text>' +
      '<rect x="230" y="880" width="260" height="50" rx="25" fill="#2563EB"/>' +
      '<text x="360" y="913" font-family="Inter, sans-serif" font-size="26" font-weight="bold" fill="#FFFFFF" text-anchor="middle">Ciberseguridad</text>' +
      "</svg>";
  }
  return svg ? demoSvgURI(svg) : "";
}

/* --------------------------- Datos demo --------------------------- */

/** Datos de demostración. Se generan con marcas de tiempo relativas al
 *  momento de la carga, como en la app vieja. Llamar solo cuando
 *  ?demo=1 está activo; en el flujo normal no se usa. */
export function getDemoData(): DemoData {
  const now = Date.now();
  const H = 3600000;
  const M = 60000;
  const days: string[] = [];
  for (let i = 0; i < 12; i++) {
    days.push(new Date(now - i * 86400000).toISOString().slice(0, 10));
  }
  return {
    profile: {
      name: "Jesús Juárez",
      handle: "0xjuarez",
      bio: "Pentester • Fundador de DevSecurityMX • CTF, hackatones y forense",
      status: "Disponible",
      statusMsg: "Practicando para el CTF del fin de semana",
      plan: "Avanzado",
      color: "#3A4479",
      photo: "",
      banner: demoImg("banner"),
      bannerColor: "#3A4479",
    },
    xp: 2600,
    points: 340,
    streak: { count: 12, lastCheck: now, days },
    userNumber: 1,
    refCode: "0XJUAREZ",
    referrals: 3,
    referralsPaid: 1,
    following: ["@fati", "DevSecurityMX"],
    posts: [
      {
        id: "demo-p1",
        text: "Tip rápido: nunca reutilices contraseñas. Usa un gestor y activa el 2FA en todo. #seguridad",
        ts: now - 25 * M,
        type: "corta",
        category: "Ciberseguridad",
        reactions: { "👍": 24, "🚩": 5 },
        myReactions: ["👍"],
        img: "",
        saved: false,
        collectionId: null,
        parentId: null,
        pageId: null,
        comments: [
          { id: "c1", text: "Yo lo aprendí a la mala, ahora todo con 2FA.", ts: now - 20 * M },
          { id: "c2", text: "¿Qué gestor recomiendas?", ts: now - 15 * M },
        ],
      },
      {
        id: "demo-p2",
        text: "Escaneo de red explicado en 20 segundos: así mapeo una red local con nmap antes de cualquier prueba. El video completo está en Reels.",
        ts: now - 2 * H,
        type: "post",
        category: "Hacking",
        reactions: { "💻": 31, "👍": 18 },
        myReactions: [],
        img: demoImg("post_nmap"),
        saved: true,
        collectionId: "demo-col1",
        parentId: null,
        pageId: null,
        comments: [
          { id: "c3", text: "¿Y si el host no responde al ping?", ts: now - 90 * M },
        ],
      },
      {
        id: "demo-p3",
        text: "Mi setup para los CTF del fin de semana: Kali, Burp y muchas notas. ¿Ustedes qué usan?",
        ts: now - 5 * H,
        type: "post",
        category: "CTF",
        reactions: { "👾": 12 },
        myReactions: [],
        img: demoImg("post_setup"),
        saved: false,
        collectionId: null,
        parentId: null,
        pageId: null,
        comments: [],
      },
      {
        id: "demo-p4",
        text: "Hilo: qué hacer si te hackean la cuenta 🧵 1/3",
        ts: now - 7 * H,
        type: "corta",
        category: "Forense",
        reactions: { "👍": 9 },
        myReactions: [],
        img: "",
        saved: false,
        collectionId: null,
        parentId: null,
        pageId: null,
        comments: [],
      },
      {
        id: "demo-p5",
        text: "1. Cambia la contraseña desde otro dispositivo limpio y cierra todas las sesiones.",
        ts: now - 7 * H + 5 * M,
        type: "corta",
        category: "Forense",
        reactions: {},
        myReactions: [],
        img: "",
        saved: false,
        collectionId: null,
        parentId: "demo-p4",
        pageId: null,
        comments: [],
      },
      {
        id: "demo-p6",
        text: "2. Activa el 2FA y revisa los inicios de sesión recientes.",
        ts: now - 7 * H + 10 * M,
        type: "corta",
        category: "Forense",
        reactions: {},
        myReactions: [],
        img: "",
        saved: false,
        collectionId: null,
        parentId: "demo-p4",
        pageId: null,
        comments: [],
      },
      {
        id: "demo-p7",
        text: "",
        ts: now - 3 * H,
        type: "post",
        category: "Hacking",
        reactions: {},
        myReactions: [],
        img: "",
        saved: false,
        collectionId: null,
        parentId: null,
        pageId: null,
        repostOf: "demo-p2",
        comments: [],
      },
      {
        id: "demo-p8",
        text: "Esto es oro, lo guardo para el próximo CTF.",
        ts: now - 4 * H,
        type: "post",
        category: "Hacking",
        reactions: { "👍": 4 },
        myReactions: [],
        img: "",
        saved: false,
        collectionId: null,
        parentId: null,
        pageId: null,
        quoteOf: "demo-p2",
        comments: [],
      },
      {
        id: "demo-p9",
        text: "¡Nuevo curso de pentesting web! Inscripciones abiertas para toda la comunidad. Temario en la página.",
        ts: now - 6 * H,
        type: "post",
        category: "Ciberseguridad",
        reactions: { "👍": 41, "💻": 12 },
        myReactions: [],
        img: "",
        saved: false,
        collectionId: null,
        parentId: null,
        pageId: "demo-page1",
        comments: [],
      },
    ],
    stories: [
      { id: "demo-s1", text: "¡Nuevo reel! Nmap en 30 segundos", bg: "#3A4479", img: "", ts: now - 40 * M },
      { id: "demo-s2", text: "CTF esta noche, ¿quién se apunta?", bg: "#27272a", img: "", ts: now - 2 * H },
      { id: "demo-s3", text: "Tip del día: actualiza tu sistema", bg: "#1e3a5f", img: "", ts: now - 5 * H },
    ],
    reels: [
      {
        id: "demo-r1",
        title: "Nmap en 30 segundos",
        category: "IA",
        ai: true,
        src: "",
        poster: demoImg("reel_nmap"),
        dur: "0:32",
        ts: now - 3 * H,
        views: 128,
        likes: 45,
        liked: false,
        comments: [
          { id: "rc1", text: "Lo probé y sí jala, gracias.", ts: now - 2 * H },
          { id: "rc2", text: "¿La parte 2 para cuándo?", ts: now - 60 * M },
        ],
      },
      {
        id: "demo-r2",
        title: "Phishing: cómo detectarlo en 5 pasos",
        category: "Ciberseguridad",
        ai: false,
        src: "",
        poster: demoImg("reel_phishing"),
        dur: "0:48",
        ts: now - 5 * H,
        views: 96,
        likes: 30,
        liked: true,
        comments: [
          { id: "rc3", text: "El paso 3 me salvó la semana pasada.", ts: now - 4 * H },
        ],
      },
    ],
    pages: [
      {
        id: "demo-page1",
        name: "DevSecurityMX",
        type: "Empresa",
        desc: "Pentesting, red team y formación en ciberseguridad.",
        following: true,
        ts: now - 30 * 86400000,
        mine: true,
      },
    ],
    communities: [
      {
        id: "demo-com1",
        name: "Forense MX",
        topic: "Forense",
        desc: "Análisis forense y respuesta a incidentes.",
        joined: true,
        ts: now - 10 * 86400000,
        /* Comunidad de otra persona: el fundador es miembro, no
           creador (Fase 4: sin controles de edición/borrado). */
        mine: false,
        posts: [
          {
            id: "demo-cp1",
            text: "Reto de la semana: ¿qué artefacto delata primero un borrado en Windows? Respuestas en el chat.",
            img: "",
            ts: now - 3 * H,
            mine: false,
          },
        ],
        messages: [
          { id: "cm1", text: "¡Hola! ¿Alguien ya resolvió el reto de la semana?", ts: now - 2 * H, me: false },
          { id: "cm2", text: "Yo lo terminé anoche, está muy bueno.", ts: now - 90 * M, me: true },
          { id: "cm3", text: "Pista: revisen el USN Journal.", ts: now - 45 * M, me: false },
        ],
      },
      {
        id: "demo-com2",
        name: "CTF Puebla",
        topic: "CTF",
        desc: "Retos y competencias CTF de Puebla.",
        joined: true,
        ts: now - 20 * 86400000,
        /* Comunidad creada por el fundador (Fase 4: con controles
           de dueño en la lista y en el detalle). */
        mine: true,
        posts: [],
        messages: [],
      },
    ],
    collections: [
      { id: "demo-col1", name: "Para leer luego", ts: now - 86400000 },
      { id: "demo-col2", name: "CTF", ts: now - 2 * 86400000 },
    ],
    conversations: [
      {
        id: "demo-conv1",
        name: "Fati",
        handle: "@fati",
        unread: 1,
        updatedAt: now - 30 * M,
        messages: [
          { id: "m1", text: "¿Viste el nuevo reel?", ts: now - 35 * M, me: false },
          { id: "m2", text: "Sí, está buenísimo.", ts: now - 30 * M, me: true },
          { id: "m3", text: "El de phishing me sirvió un montón.", ts: now - 28 * M, me: false },
        ],
      },
      {
        id: "demo-conv-solicitud",
        name: "Cuenta nueva",
        handle: "@cuentanueva",
        unread: 1,
        updatedAt: now - 45 * M,
        myState: "pending",
        otherState: "accepted",
        messages: [
          {
            id: "m-solicitud",
            text: "Hola, vi tu publicación del CTF. ¿Puedo unirme a tu equipo?",
            ts: now - 45 * M,
            me: false,
          },
        ],
      },
      {
        id: "demo-conv2",
        name: "Equipo CTF",
        handle: "@equipoctf",
        unread: 0,
        updatedAt: now - 3 * H,
        messages: [
          { id: "m4", text: "Nos vemos a las 8 para el CTF.", ts: now - 3 * H, me: false },
        ],
      },
    ],
    hackathons: [
      {
        id: "demo-h1",
        name: "Hackatón CDMX 2026",
        date: "2026-12-12",
        place: "Ciudad de México",
        desc: "48 horas de hacking, talleres y premios.",
        joined: true,
        /* Organizado por el fundador (Fase 4: con formularios de
           organizador y borrado). */
        mine: true,
      },
      {
        id: "demo-h2",
        name: "Hackathon Puebla",
        date: "2027-01-17",
        place: "Puebla",
        desc: "Retos de ciberseguridad para estudiantes.",
        joined: false,
        /* De otro organizador (Fase 4: solo lectura + inscribirse). */
        mine: false,
      },
    ],
    ctfEvents: [
      {
        id: "demo-ctf1",
        name: "CTF Navideño",
        date: "2026-12-20",
        desc: "Retos de web, forense y cripto para cerrar el año.",
        challenges: [
          { id: "ch1", title: "Web 101", cat: "Web", pts: 100, solved: true },
          { id: "ch2", title: "Forense: el USB perdido", cat: "Forense", pts: 200, solved: false },
          { id: "ch3", title: "Cripto fácil", cat: "Cripto", pts: 150, solved: false },
        ],
      },
    ],
    rooms: [
      {
        id: "demo-room1",
        name: "Sala de práctica — Web",
        private: false,
        ts: now - 86400000,
        messages: [
          { id: "rm1", text: "Empezamos con el reto de SQLi.", ts: now - 2 * H, me: false },
        ],
        tasks: [
          { id: "t1", text: "Resolver reto de inyección SQL", done: true },
          { id: "t2", text: "Escribir el writeup", done: false },
        ],
        mine: true,
      },
    ],
    teams: [
      {
        id: "demo-team1",
        name: "0xReversers",
        desc: "Equipo de CTF de Puebla.",
        looking: true,
        mine: true,
        members: [{ name: "Jesús Juárez", role: "Capitán", skills: ["Web", "Forense"] }],
      },
    ],
    cves: [
      {
        id: "demo-cve1",
        title: "XSS almacenado en panel de comentarios",
        product: "BlogApp 2.1",
        severity: "Media",
        status: "Reportado",
        credit: "0xjuarez",
        desc: "Reportado de forma responsable al fabricante, sin PoC público.",
        ts: now - 5 * 86400000,
        mine: true,
      },
      {
        id: "demo-cve2",
        title: "SSRF en panel de administración",
        product: "PanelAdmin 1.8",
        severity: "Alta",
        status: "Confirmado",
        credit: "anon_ctf",
        desc: "Reportado de forma responsable al fabricante, sin PoC público.",
        ts: now - 8 * 86400000,
        /* Hallazgo de otra persona (Fase 4: sin cambio de estado ni
           borrado para el fundador). */
        mine: false,
      },
    ],
    expedientes: [
      {
        id: "demo-exp1",
        kind: "CTF",
        title: "HackTheBox — Cap (writeup)",
        platform: "HackTheBox",
        difficulty: "Media",
        date: "2026-11-15",
        desc: "Writeup completo del reto Cap: enumeración, escalada y lecciones.",
        ts: now - 20 * 86400000,
      },
    ],
  };
}

/** Iniciales de un nombre (máx. 2 letras), como avatarContent() en la app vieja. */
export function initialsOf(name: string): string {
  return name
    ? name
        .trim()
        .split(/\s+/)
        .map((w) => w[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "?";
}

/** Texto de "hace cuánto" para marcas de tiempo (español, sin librerías). */
export function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "ahora mismo";
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `hace ${d} d`;
  return new Date(ts).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
}
