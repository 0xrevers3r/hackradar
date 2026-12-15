/* Vitrina pública del perfil (solo lectura) — agente frontend 3.
   Todo lo que se edita vive en Ajustes; aquí solo se ve cómo queda
   el perfil en la comunidad: banner, avatar, nombre, handle, bio,
   titular, equipo, ciudad, escuela, habilidades, nivel, estatus,
   racha, rangos (incluidos los especiales de cupo limitado), plan y
   visibilidad ante empresas.
   El rango secreto "Fantasma 0-Day" NUNCA muestra sus requisitos:
   solo aparece su insignia cuando ya se consiguió y su dueño eligió
   mostrarlo; mientras no, no se menciona ni su nombre. */

import { Avatar, Button, Card } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { ProfileBanner } from "@/components/ProfileBanner";
import { levelInfo, rankInfo, RANKS } from "@/lib/ranks";
import { plural } from "@/components/format";
import type { BannerDesign } from "@/components/localProfile";

export interface ProfileViewModel {
  name: string;
  handle: string;
  bio: string;
  headline: string;
  team: string;
  city: string;
  school: string;
  skills: string[];
  accountType: string;
  status: string;
  statusMsg: string;
  plan: string;
  color: string;
  photo: string;
  banner: string;
  bannerColor: string;
  bannerDesign: BannerDesign;
  visibleToCompanies: boolean;
  xp: number;
  points: number;
  streakCount: number;
  streakDays: string[];
  userNumber: number | null;
  paidNumber: number | null;
  signupPaidNumber: number | null;
  paidAtSignup: boolean;
  /** Rango de fundador guardado en `profiles.founder_rank`
   *  (Pionero | Impulsor | Fundador Premium), si el servidor lo asignó. */
  founderRank: string | null;
  referrals: number;
  referralsPaid: number;
  secretUnlocked: boolean;
  secretPublic: boolean;
}

export const REF_TIERS = [
  { name: "Sin rango de referidos", count: 0 },
  { name: "Difusor", count: 1 },
  { name: "Conector", count: 3 },
  { name: "Embajador", count: 5 },
  { name: "Embajador Élite", count: 10 },
  { name: "Leyenda Comunitaria", count: 20 },
];

export function refTierInfo(referralsPaid: number) {
  let idx = 0;
  for (let i = 0; i < REF_TIERS.length; i++) {
    if (referralsPaid >= REF_TIERS[i].count) idx = i;
  }
  return { idx, cur: REF_TIERS[idx], next: REF_TIERS[idx + 1] ?? null, count: referralsPaid };
}

export function specialBadges(vm: ProfileViewModel) {
  /* Un rango especial se gana por número de registro/pago o porque
     el servidor lo asignó en `profiles.founder_rank`. */
  const byRank = (name: string) => vm.founderRank === name;
  const detailFor = (name: string, numDetail: string) =>
    byRank(name) ? `Rango asignado en tu cuenta: ${name}.` : numDetail;
  return [
    {
      id: "pionero",
      name: "Pionero",
      limit: "Primeros 500 registros",
      desc: "Para las primeras 500 personas que se registraron en HackRadar.",
      earned: !!(vm.userNumber && vm.userNumber <= 500) || byRank("Pionero"),
      detail: detailFor(
        "Pionero",
        vm.userNumber
          ? `Tu n.º de registro: ${vm.userNumber}`
          : "Sin n.º de registro asignado todavía.",
      ),
    },
    {
      id: "impulsor",
      name: "Impulsor",
      limit: "Primeros 200 que pagaron",
      desc: "Para las primeras 200 personas que pagaron cualquier plan o suscripción.",
      earned: !!(vm.paidNumber && vm.paidNumber <= 200) || byRank("Impulsor"),
      detail: detailFor(
        "Impulsor",
        vm.paidNumber
          ? `Tu n.º entre pagadores: ${vm.paidNumber}`
          : "Sin n.º de pagador asignado todavía.",
      ),
    },
    {
      id: "fundador-premium",
      name: "Fundador Premium",
      limit: "Primeros 100 · registro + pago",
      desc: "Para las primeras 100 personas que se registraron y pagaron una suscripción en ese mismo registro.",
      earned:
        !!(vm.paidAtSignup && vm.signupPaidNumber && vm.signupPaidNumber <= 100) ||
        byRank("Fundador Premium"),
      detail: detailFor(
        "Fundador Premium",
        vm.signupPaidNumber
          ? `Tu n.º en registro+pago: ${vm.signupPaidNumber}`
          : "Sin n.º de registro+pago asignado todavía.",
      ),
    },
  ];
}

function toISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

/** Tira de la semana (lunes a domingo): días con actividad marcada. */
function WeekStrip({ days }: { days: string[] }) {
  const now = new Date();
  const dow = (now.getDay() + 6) % 7; /* lunes = 0 */
  const monday = new Date(now);
  monday.setDate(now.getDate() - dow);
  const labels = ["L", "M", "X", "J", "V", "S", "D"];
  const today = toISODate(now);
  return (
    <div style={{ display: "flex", gap: ".4rem", marginTop: ".7rem" }}>
      {labels.map((label, i) => {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        const ds = toISODate(d);
        const done = days.includes(ds);
        const isToday = ds === today;
        return (
          <div key={label} style={{ flex: 1, textAlign: "center" }}>
            <div
              style={{
                height: "2.2rem",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 8,
                border: `1px solid ${isToday ? "var(--text)" : "var(--border)"}`,
                background: done ? "var(--accent)" : "var(--surface-2)",
                color: done ? "var(--accent-ink)" : "var(--text)",
                fontWeight: 700,
                fontSize: ".85rem",
              }}
            >
              {done ? "✓" : d.getDate()}
            </div>
            <span style={{ fontSize: "0.8125rem", color: "var(--muted)" }}>{label}</span>
          </div>
        );
      })}
    </div>
  );
}

export function ProfileHeader({ vm }: { vm: ProfileViewModel }) {
  const rk = rankInfo(vm.xp);
  const lvl = levelInfo(vm.xp);
  const rt = refTierInfo(vm.referralsPaid);
  const badges = specialBadges(vm);
  const earnedChips = badges.filter((b) => b.earned).map((b) => b.name);
  const activeToday = vm.streakDays.includes(toISODate(new Date()));

  return (
    <>
      <Card>
        <ProfileBanner
          photo={vm.photo}
          color={vm.bannerColor}
          design={vm.bannerDesign}
        />
        <div style={{ marginTop: "-2rem", padding: "0 .35rem", position: "relative" }}>
          <Avatar name={vm.name} photo={vm.photo} color={vm.color} size="lg" />
        </div>
        <div style={{ marginTop: ".55rem" }}>
          <h2 style={{ fontSize: "1.3rem" }}>{vm.name || "Todavía no tienes nombre"}</h2>
          {vm.headline ? (
            <p style={{ margin: ".2rem 0 0", color: "var(--ink2)", fontSize: ".95rem" }}>
              {vm.headline}
            </p>
          ) : null}
          <div style={{ color: "var(--ink3)", fontSize: ".88rem", marginTop: ".2rem" }}>
            {vm.handle ? `@${vm.handle} · ` : ""}
            Plan {vm.plan} · Nivel {lvl.lvl}
            {vm.accountType && vm.accountType !== "Personal" ? ` · ${vm.accountType}` : ""}
          </div>
          <div
            style={{
              marginTop: ".45rem",
              display: "flex",
              gap: ".4rem",
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <span className={`rank-badge${rk.isTop ? " top" : ""}`}>{rk.cur.name}</span>
            {earnedChips.map((name) => (
              <span key={name} className="tag accent">
                {name}
              </span>
            ))}
            {rt.idx > 0 ? <span className="tag">Referidos: {rt.cur.name}</span> : null}
            {vm.secretUnlocked && vm.secretPublic ? (
              /* Fase 5: el rango secreto también es zinc. Nunca muestra
                 sus requisitos (regla intacta). */
              <span className="tag accent">
                Fantasma 0-Day
              </span>
            ) : null}
          </div>
          <div
            style={{
              marginTop: ".35rem",
              display: "flex",
              alignItems: "center",
              gap: ".45rem",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 10,
                height: 10,
                borderRadius: "50%",
                background: "var(--blue)",
                flex: "none",
              }}
            />
            <b style={{ fontSize: ".92rem" }}>{vm.status}</b>
            {vm.statusMsg ? (
              <span style={{ color: "var(--ink2)", fontSize: ".92rem" }}>
                — {vm.statusMsg}
              </span>
            ) : null}
          </div>
        </div>
        {vm.bio ? <p style={{ color: "var(--ink2)", margin: ".8rem 0 0" }}>{vm.bio}</p> : null}

        {(vm.team || vm.city || vm.school || vm.skills.length > 0) && (
          <div
            style={{
              marginTop: ".8rem",
              display: "flex",
              flexDirection: "column",
              gap: ".35rem",
              fontSize: ".9rem",
              color: "var(--ink2)",
            }}
          >
            {vm.team ? (
              <span style={{ display: "flex", gap: ".45rem", alignItems: "center" }}>
                <Icon name="users" size={16} /> Equipo: {vm.team}
              </span>
            ) : null}
            {vm.city ? (
              <span style={{ display: "flex", gap: ".45rem", alignItems: "center" }}>
                <Icon name="pin" size={16} /> {vm.city}
              </span>
            ) : null}
            {vm.school ? (
              <span style={{ display: "flex", gap: ".45rem", alignItems: "center" }}>
                <Icon name="school" size={16} /> {vm.school}
              </span>
            ) : null}
            {vm.skills.length > 0 ? (
              <span style={{ display: "flex", gap: ".45rem", alignItems: "flex-start" }}>
                <span style={{ flex: "none", marginTop: 2 }}>
                  <Icon name="zap" size={16} />
                </span>
                <span className="chips">
                  {vm.skills.map((s) => (
                    <span key={s} className="tag">
                      {s}
                    </span>
                  ))}
                </span>
              </span>
            ) : null}
          </div>
        )}

        <p style={{ fontSize: ".875rem", fontWeight: 600, margin: ".85rem 0 0" }}>
          Progreso a {rk.next ? rk.next.name : "la cima"} · {vm.xp} XP
        </p>
        <div className="xpbar">
          <i style={{ width: `${rk.pct}%` }} />
        </div>
        <p className="hint">
          {rk.next
            ? `Te faltan ${rk.next.xp - vm.xp} XP para ser ${rk.next.name}.`
            : "Llegaste a Súper Hacker, el estatus máximo de HackRadar."}
        </p>
        <p className="hint" style={{ marginTop: ".4rem" }}>
          {vm.visibleToCompanies
            ? "Tu perfil es visible para empresas que buscan talento en HackRadar."
            : "Tu perfil no es visible para empresas. Puedes cambiarlo en Ajustes."}
        </p>
      </Card>

      <Card>
        <h3 style={{ fontSize: "1rem" }}>Escalera de estatus</h3>
        <p style={{ color: "var(--ink2)", fontSize: ".9rem", margin: ".3rem 0 .4rem" }}>
          Subes con XP, y el XP solo se gana en CTF: resolviendo retos y publicando
          problemas. Publicar, comentar o estudiar activa tu racha, pero no da puntos.
          El máximo es <b>Súper Hacker</b>.
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: ".35rem" }}>
          {RANKS.map((r, i) => {
            const unlocked = vm.xp >= r.xp;
            const isCur = i === rk.idx;
            return (
              <div
                key={r.name}
                style={{
                  display: "flex",
                  gap: ".6rem",
                  alignItems: "center",
                  padding: ".45rem .6rem",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: isCur ? "var(--accent-soft)" : "var(--surface)",
                  opacity: unlocked ? 1 : 0.55,
                }}
              >
                <Icon name={unlocked ? "check" : "lock"} size={15} />
                <span style={{ flex: 1, fontWeight: isCur ? 700 : 500 }}>
                  {r.name}
                  {isCur ? " · Tu estatus actual" : ""}
                </span>
                <span className="tag">{r.xp} XP</span>
              </div>
            );
          })}
        </div>
      </Card>

      <div
        style={{
          display: "grid",
          gap: "1rem",
          gridTemplateColumns: "repeat(auto-fit, minmax(16rem, 1fr))",
        }}
      >
        <Card>
          <h3 style={{ fontSize: "1rem" }}>
            <span style={{ display: "inline-flex", verticalAlign: "-3px", marginRight: ".35rem" }}>
              <Icon name="flame" size={17} />
            </span>
            Racha automática
          </h3>
          <div className="stat-row" style={{ marginTop: ".5rem" }}>
            <div className="stat">
              <b>{vm.streakCount}</b>
              <span>Días de racha</span>
            </div>
            <div className="stat">
              <b>{vm.streakDays.length}</b>
              <span>Días totales</span>
            </div>
          </div>
          <WeekStrip days={vm.streakDays} />
          <p style={{ margin: ".8rem 0 0", fontSize: ".92rem" }}>
            {activeToday ? (
              <b>Hoy ya está activada.</b>
            ) : (
              <b>Hoy aún no se activa.</b>
            )}{" "}
            {activeToday
              ? "Tu actividad de hoy ya contó."
              : "Publica algo, escribe un writeup, avanza una guía o resuelve un reto y se enciende sola."}
          </p>
          <p className="hint">
            Sin botón de check-in: la racha se activa sola con tu primera actividad del
            día. Si un día no haces nada, la racha vuelve a empezar.
          </p>
        </Card>

        <Card>
          <h3 style={{ fontSize: "1rem" }}>Mi panel</h3>
          <p style={{ margin: ".35rem 0 0", color: "var(--ink2)", fontSize: ".92rem" }}>
            Tienes <b style={{ color: "var(--text)" }}>{plural(vm.points, "punto", "puntos")}</b> canjeables
            en Planes, <b style={{ color: "var(--text)" }}>{plural(vm.referrals, "referido", "referidos")}</b> y{" "}
            <b style={{ color: "var(--text)" }}>{plural(vm.referralsPaid, "referido que pagó", "referidos que pagaron")}</b>{" "}
            (rango de referidos:{" "}
            <b style={{ color: "var(--text)" }}>{rt.cur.name}</b>).
          </p>
          <div className="form-actions">
            <Button href="/panel" size="small">
              Ver mi panel completo
            </Button>
          </div>
        </Card>
      </div>

      <Card>
        <h3 style={{ fontSize: "1rem" }}>Rangos especiales · cupo limitado</h3>
        <p style={{ color: "var(--ink2)", fontSize: ".9rem", margin: ".3rem 0 .8rem" }}>
          Estos no se ganan con XP: se asignan una sola vez, por orden de llegada. Tu
          número de registro se asignó solo cuando creaste tu cuenta, y tu número de
          pago se asigna solo la primera vez que pagas un plan. No hay nada que anotar
          a mano: si te toca, el rango se activa solo.
        </p>
        <div
          style={{
            display: "grid",
            gap: ".7rem",
            gridTemplateColumns: "repeat(auto-fit, minmax(15rem, 1fr))",
          }}
        >
          {badges.map((b) => (
            <div
              key={b.id}
              style={{
                border: "1px solid var(--border)",
                borderRadius: 12,
                padding: ".8rem",
                background: b.earned ? "var(--accent-soft)" : "var(--surface)",
              }}
            >
              <h4 style={{ margin: 0, fontSize: ".95rem" }}>
                {b.earned ? "✓ " : ""}
                {b.name}
              </h4>
              <div className="rowtags">
                <span className="tag">{b.limit}</span>
                {b.earned ? (
                  <span className="tag accent">Conseguido</span>
                ) : (
                  <span className="tag">Aún no</span>
                )}
              </div>
              <p style={{ fontSize: ".88rem", color: "var(--ink2)", margin: ".5rem 0 0" }}>
                {b.desc}
              </p>
              <p style={{ fontSize: ".82rem", color: "var(--muted)", margin: ".35rem 0 0" }}>
                {b.detail}
              </p>
            </div>
          ))}
        </div>
      </Card>

      <div className="form-actions">
        <Button href="/ajustes" variant="accent">
          <Icon name="gear" size={16} /> Personalizar en Ajustes
        </Button>
      </div>
    </>
  );
}
