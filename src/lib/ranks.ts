/* Rangos y niveles de HackRadar — mismos valores de la app vieja
   (hackradar-web/index.html). El rango máximo es Súper Hacker (2,500 XP). */

export const LEVELS = [0, 100, 250, 450, 700, 1000, 1400, 1900, 2500, 3200];

export interface Rank {
  name: string;
  xp: number;
  desc: string;
}

export const RANKS: Rank[] = [
  { name: "Novato", xp: 0, desc: "Acabas de llegar. Publica, aprende y resuelve tu primer reto." },
  { name: "Aprendiz", xp: 100, desc: "Ya tienes ritmo: actividad constante en la comunidad." },
  { name: "Explorador", xp: 250, desc: "Pruebas guías, CTF y equipos. Empiezas a especializarte." },
  { name: "Hacker", xp: 450, desc: "Resuelves, publicas writeups y aportas a tu equipo." },
  { name: "Hacker Avanzado", xp: 700, desc: "Dominas varias categorías y ayudas a otros a avanzar." },
  { name: "Élite", xp: 1000, desc: "Actividad alta y sostenida. Referente dentro de tu comunidad." },
  { name: "Maestro Hacker", xp: 1600, desc: "A un paso de la cima: constancia, retos y writeups de nivel." },
  { name: "Súper Hacker", xp: 2500, desc: "El estatus máximo de HackRadar. Solo se llega con constancia real." },
];

export function rankInfo(xp: number) {
  let idx = 0;
  for (let i = 0; i < RANKS.length; i++) {
    if (xp >= RANKS[i].xp) idx = i;
  }
  const cur = RANKS[idx];
  const next = RANKS[idx + 1] ?? null;
  return {
    idx,
    cur,
    next,
    isTop: !next,
    pct: next ? Math.round(((xp - cur.xp) / (next.xp - cur.xp)) * 100) : 100,
  };
}

export function levelInfo(xp: number) {
  let lvl = 1;
  for (let i = 0; i < LEVELS.length; i++) {
    if (xp >= LEVELS[i]) lvl = i + 1;
  }
  const cur = LEVELS[lvl - 1] ?? 0;
  const next = LEVELS[lvl] ?? null;
  return {
    lvl,
    cur,
    next,
    pct: next ? Math.round(((xp - cur) / (next - cur)) * 100) : 100,
  };
}
