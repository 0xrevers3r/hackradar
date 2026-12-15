/* Tabla de planes — agente frontend 3.
   Comparativa con filas = funciones y columnas = planes (Fase 4 del
   prompt de mejoras): ✓ / — en vez de elementos tachados, plan actual
   resaltado, plan recomendado (Medio) y la leyenda honesta de pago
   (Fase 7: Mercado Pago preparado pero sin activar; el botón "Pagar"
   solo abre el checkout cuando hay credenciales, si no avisa).
   Expedientes solo en Medio/Avanzado. Con sesión real, el plan
   actual se lee de `profiles.plan` (misma sesión y perfil que usa
   el menú) y se resalta; sin sesión se muestra la tabla y se pide
   iniciar sesión. En demo, cambiar de plan y canjear puntos solo
   viven en memoria (como el compositor de Inicio). */

"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { refTierInfo, REF_TIERS } from "@/components/ProfileHeader";
import { planIdToLabel } from "@/components/localProfile";
import { useServerProfile, useSessionUser } from "@/components/useSessionUser";

export interface PlanInfo {
  name: string;
  price: string;
  per: string;
  features: string[];
  locked: string[];
}

export const USER_PLANS: PlanInfo[] = [
  {
    name: "Free",
    price: "$0",
    per: "para siempre",
    features: [
      "Muro, comentarios, reacciones y writeups",
      "Registrarte en hackatones y CTF",
      "Salas normales y equipos",
      "Terminal simulada, Git y laboratorios introductorios de CVE",
      "Racha automática, niveles y escalera de estatus hasta Súper Hacker",
    ],
    locked: [
      "Crear hackatones como organizador",
      "Salas privadas",
      "Expedientes: subir CTF, Sherlocks y proyectos",
      "Soporte prioritario",
      "Preparación estructurada para CPTS y laboratorios avanzados",
    ],
  },
  {
    name: "Básico",
    price: "$49 MXN",
    per: "al mes",
    features: [
      "Todo lo de Free",
      "Crear y publicar hackatones",
      "Insignia de organizador en tu perfil",
    ],
    locked: [
      "Salas privadas",
      "Expedientes: subir CTF, Sherlocks y proyectos",
      "Estadísticas avanzadas de equipo",
      "Preparación estructurada para CPTS y laboratorios avanzados",
    ],
  },
  {
    name: "Medio",
    price: "$99 MXN",
    per: "al mes",
    features: [
      "Todo lo de Básico",
      "Salas privadas para tus equipos",
      "Expedientes: subir CTF, Sherlocks, máquinas y proyectos raros",
      "Estadísticas avanzadas de equipo",
    ],
    locked: [
      "Soporte prioritario",
      "Preparación estructurada para CPTS y laboratorios avanzados",
    ],
  },
  {
    name: "Avanzado",
    price: "$149 MXN",
    per: "al mes",
    features: [
      "Todo lo de Medio",
      "Soporte prioritario",
      "Acceso anticipado a funciones nuevas",
      "Preparación estructurada para CPTS y laboratorios avanzados",
    ],
    locked: [],
  },
];

const RECOMMENDED = "Medio";

const REWARDS = [
  { name: "Insignia exclusiva de perfil", cost: 150 },
  { name: "Tema visual exclusivo", cost: 250 },
  { name: "Un mes de plan Básico", cost: 450 },
];

const ORGANIZER_ROWS = [
  { type: "Empresas", price: "$749 MXN", includes: "Eventos ilimitados, salas privadas y panel de organizador" },
  { type: "Escuelas privadas", price: "$349 MXN", includes: "Eventos para su alumnado y salas privadas" },
  { type: "Comunidades", price: "$199 MXN", includes: "Eventos comunitarios y salas privadas" },
  { type: "Escuelas públicas y gobierno", price: "Gratis", includes: "Sin costo, con verificación de la institución" },
];

/* Funciones de un plan, con herencia resuelta: "Todo lo de X" incluye
   las funciones efectivas de X (y así en cadena). Sin esto, la tabla
   mentía: Medio y Avanzado mostraban "—" en funciones que heredan
   de Básico (p. ej. "Crear y publicar hackatones"). */
function effectiveFeatures(plan: PlanInfo, seen = new Set<string>()): Set<string> {
  const out = new Set<string>();
  if (seen.has(plan.name)) return out;
  seen.add(plan.name);
  for (const f of plan.features) {
    if (f.startsWith("Todo lo de ")) {
      const base = USER_PLANS.find((p) => f === `Todo lo de ${p.name}`);
      if (base) {
        for (const bf of effectiveFeatures(base, seen)) out.add(bf);
        continue;
      }
    }
    out.add(f);
  }
  return out;
}

/* Filas de la tabla: unión de las funciones efectivas de todos los
   planes, sin las filas resumen "Todo lo de X" (ya expandidas) y sin
   los "locked" sueltos, que duplicaban funciones con otro nombre. */
function allFeatures(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const pl of USER_PLANS) {
    for (const f of effectiveFeatures(pl)) {
      if (!seen.has(f)) {
        seen.add(f);
        out.push(f);
      }
    }
  }
  return out;
}

export function PlanTable({
  initialPlan,
  points,
  referrals,
  referralsPaid,
  refCode,
  demo = false,
}: {
  /** Plan actual (null = sin sesión: no se resalta ninguno). */
  initialPlan: string | null;
  points?: number;
  referrals?: number;
  referralsPaid?: number;
  refCode?: string;
  /** En demo los cambios viven solo en memoria. */
  demo?: boolean;
}) {
  /* Plan actual: en demo es el de la demostración (cambiable en
     memoria); en real se lee de la fila `profiles` de la sesión,
     igual que el menú. Antes la página solo pasaba plan en demo y
     en real siempre null, así que con sesión iniciada salía el
     aviso de iniciar sesión y nunca se resaltaba el plan. */
  const [demoCurrent, setDemoCurrent] = useState<string | null>(initialPlan);
  const { user, loading: sessionLoading } = useSessionUser();
  const { profile: serverProfile, loading: profileLoading } = useServerProfile(
    demo ? null : (user?.id ?? null),
  );
  const current = demo
    ? demoCurrent
    : serverProfile
      ? planIdToLabel(serverProfile.plan)
      : null;
  /* Mientras la sesión o el perfil resuelven: estado neutro, sin
     parpadeo del aviso de iniciar sesión. */
  const resolvingPlan = !demo && (sessionLoading || (!!user && profileLoading));
  const [pts, setPts] = useState<number>(points ?? 0);
  const [redemptions, setRedemptions] = useState<{ name: string; cost: number; date: string }[]>([]);
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [payBusy, setPayBusy] = useState<string | null>(null);
  const router = useRouter();

  /* Fase 7 — botón "Pagar" (Mercado Pago, Checkout Pro). Sin sesión
     va al login; sin credenciales configuradas el servidor devuelve
     503 y aquí solo se avisa: no se cobra nada. Con todo configurado
     el navegador va al checkout de Mercado Pago. */
  async function payPlan(name: string) {
    const plan = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    setPayBusy(name);
    setNotice("");
    try {
      const res = await fetch("/api/payments/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      if (res.status === 401) {
        router.push("/login?next=/planes");
        return;
      }
      const data: unknown = await res.json().catch(() => ({}));
      const msg =
        data && typeof data === "object" && "message" in data
          ? String((data as Record<string, unknown>).message)
          : "";
      if (res.status === 503) {
        setNotice(
          msg ||
            "El pago aún no está activo: falta configurar Mercado Pago. No se cobró nada.",
        );
        return;
      }
      if (!res.ok) {
        setNotice(msg || "No se pudo iniciar el pago. Inténtalo de nuevo.");
        return;
      }
      const initPoint =
        data && typeof data === "object" && "init_point" in data
          ? String((data as Record<string, unknown>).init_point)
          : "";
      /* La URL del checkout viene del servidor (respuesta de Mercado
         Pago por TLS): aun así, solo se navega si es un dominio de
         Mercado Pago, por si la respuesta se manipula en el camino. */
      const safeInitPoint =
        /^https:\/\/([a-z0-9-]+\.)*mercadopago\.com(\.mx)?\//.test(initPoint) ||
        /^https:\/\/mpago\.la\//.test(initPoint)
          ? initPoint
          : "";
      if (safeInitPoint) window.location.assign(safeInitPoint);
      else setNotice("No se pudo iniciar el pago. Inténtalo de nuevo.");
    } catch {
      setNotice("No se pudo iniciar el pago. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setPayBusy(null);
    }
  }

  const features = allFeatures();
  const effective = new Map(
    USER_PLANS.map((pl) => [pl.name, effectiveFeatures(pl)] as const),
  );
  const hasReferralData = typeof points === "number" && typeof referrals === "number";
  const rt = refTierInfo(referralsPaid ?? 0);
  const refLink = refCode ? `hackradar://registro?ref=${refCode}` : "";

  function choosePlan(name: string) {
    if (!demo) return;
    setDemoCurrent(name);
    setNotice(
      `Plan ${name} activo en esta demostración. El cobro real aún no está integrado: en la versión real el pago se confirma con el equipo de HackRadar.`,
    );
  }

  function redeem(name: string, cost: number) {
    if (!demo) return;
    if (pts < cost) {
      setNotice("No te alcanzan los puntos.");
      return;
    }
    setPts(pts - cost);
    setRedemptions((prev) => [{ name, cost, date: new Date().toISOString().slice(0, 10) }, ...prev]);
    setNotice(`Canjeado en esta demostración: ${name}.`);
  }

  async function copyRef() {
    if (!refLink) return;
    try {
      await navigator.clipboard.writeText(refLink);
      setCopied(true);
    } catch {
      setNotice(`Tu enlace de referido: ${refLink}`);
    }
  }

  const tableStyle: React.CSSProperties = {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: ".88rem",
  };
  const thStyle: React.CSSProperties = {
    textAlign: "left",
    padding: ".55rem .6rem",
    borderBottom: "1px solid var(--border-2)",
    verticalAlign: "bottom",
  };
  const tdStyle: React.CSSProperties = {
    padding: ".5rem .6rem",
    borderBottom: "1px solid var(--border)",
    verticalAlign: "top",
  };

  return (
    <>
      <Card>
        <div className="table-scroll" style={{ overflowX: "auto" }}>
          <table className="plan-table" style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Función</th>
                {USER_PLANS.map((pl) => {
                  const isCurrent = current === pl.name;
                  const isRec = pl.name === RECOMMENDED;
                  return (
                    <th
                      key={pl.name}
                      style={{
                        ...thStyle,
                        textAlign: "center",
                        background: isCurrent ? "var(--accent-soft)" : undefined,
                      }}
                    >
                      {pl.name}
                      <span style={{ display: "block", fontWeight: 700, marginTop: ".15rem" }}>
                        {pl.price} <small style={{ fontWeight: 500 }}>{pl.per}</small>
                      </span>
                      <span
                        style={{
                          display: "flex",
                          gap: ".3rem",
                          justifyContent: "center",
                          marginTop: ".3rem",
                          flexWrap: "wrap",
                        }}
                      >
                        {isCurrent ? <span className="tag accent">Tu plan actual</span> : null}
                        {isRec ? <span className="tag">Recomendado</span> : null}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {features.map((f) => (
                <tr key={f}>
                  <td style={tdStyle}>{f}</td>
                  {USER_PLANS.map((pl) => {
                    const has = effective.get(pl.name)?.has(f) ?? false;
                    const isCurrent = current === pl.name;
                    return (
                      <td
                        key={pl.name}
                        style={{
                          ...tdStyle,
                          textAlign: "center",
                          background: isCurrent ? "var(--accent-soft)" : undefined,
                          color: has ? "var(--text)" : "var(--muted)",
                        }}
                        aria-label={has ? "Incluido" : "No incluido"}
                      >
                        {has ? "✓" : "—"}
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr>
                <td style={tdStyle}></td>
                {USER_PLANS.map((pl) => {
                  const isCurrent = current === pl.name;
                  return (
                    <td
                      key={pl.name}
                      style={{
                        ...tdStyle,
                        textAlign: "center",
                        background: isCurrent ? "var(--accent-soft)" : undefined,
                      }}
                    >
                      {isCurrent ? (
                        <Button size="small" variant="ghost" disabled>
                          Plan activo
                        </Button>
                      ) : demo ? (
                        <Button size="small" onClick={() => choosePlan(pl.name)}>
                          Usar plan {pl.name}
                        </Button>
                      ) : pl.name === "Free" ? (
                        <Button size="small" href="/registro">
                          Elegir Free
                        </Button>
                      ) : (
                        <Button
                          size="small"
                          onClick={() => payPlan(pl.name)}
                          disabled={payBusy !== null}
                        >
                          {payBusy === pl.name ? "Abriendo el pago…" : `Pagar ${pl.name}`}
                        </Button>
                      )}
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
        {/* En móvil la tabla es más ancha que la pantalla y se desliza:
            el aviso solo se muestra ahí (ver .table-scroll-hint). */}
        <p className="hint table-scroll-hint">
          Desliza a la derecha para ver los cuatro planes.
        </p>
        <p className="hint" style={{ margin: ".8rem 0 0" }}>
          HackRadar va camino a ser de código abierto: los planes de pago
          apoyan el alojamiento y el mantenimiento de la plataforma, y el
          plan gratuito sigue siendo completo para la comunidad.
        </p>
        <p className="hint" style={{ margin: ".8rem 0 0" }}>
          <b>El pago con Mercado Pago está preparado pero sin activar.</b>{" "}
          {demo
            ? "Cambiar de plan en esta demostración solo se registra en memoria."
            : "Hasta que el fundador configure las credenciales, el botón «Pagar» avisa que aún no se puede cobrar y no se cobra nada. Al pagar, se te lleva al checkout seguro de Mercado Pago: HackRadar nunca ve ni guarda datos de tu tarjeta."}{" "}
          Expedientes solo está disponible en Medio y Avanzado.
        </p>
        {notice ? <p className="notice" role="status">{notice}</p> : null}
        {resolvingPlan ? (
          <p className="hint" role="status" style={{ marginTop: ".6rem" }}>
            Cargando tu plan actual…
          </p>
        ) : !demo && !user ? (
          <p className="hint" style={{ marginTop: ".6rem" }}>
            <Link href="/login">Inicia sesión</Link> para ver tu plan actual resaltado.
          </p>
        ) : !demo && user && !current ? (
          <p className="hint" style={{ marginTop: ".6rem" }}>
            Tienes sesión iniciada, pero no pudimos leer tu plan actual.
            Recarga la página para intentarlo de nuevo.
          </p>
        ) : null}
      </Card>

      <Card>
        <h3 style={{ fontSize: "1rem", marginBottom: ".4rem" }}>
          Cuentas de organizador (por mes)
        </h3>
        <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: "0 0 .8rem" }}>
          Para quien organiza hackatones, CTF y programas de seguridad con su comunidad.
        </p>
        <div className="table-scroll" style={{ overflowX: "auto" }}>
          <table className="plan-table" style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Tipo de organizador</th>
                <th style={thStyle}>Precio mensual</th>
                <th style={thStyle}>Incluye</th>
              </tr>
            </thead>
            <tbody>
              {ORGANIZER_ROWS.map((r) => (
                <tr key={r.type}>
                  <td style={tdStyle}>{r.type}</td>
                  <td style={tdStyle}>
                    <b>{r.price}</b>
                  </td>
                  <td style={tdStyle}>{r.includes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint table-scroll-hint">
          Desliza a la derecha para ver precio e incluye de cada organizador.
        </p>
        <p className="hint">
          Los pagos y verificaciones se confirman directamente con el equipo de HackRadar.
        </p>
      </Card>

      {hasReferralData ? (
        <Card>
          <h3 style={{ fontSize: "1rem" }}>Referidos y puntos</h3>
          <p style={{ color: "var(--ink2)", fontSize: ".92rem" }}>
            Comparte tu enlace con amigos. Cuando alguien <b>crea su cuenta con tu enlace</b>,
            el canje es <b>automático</b>: sumas <b>100 puntos</b> al instante, sin registrar
            nada a mano. Si además esa persona <b>paga una suscripción al registrarse</b>,
            sumas <b>200 puntos</b> y avanzas en el rango de referidos, una escalera aparte
            y más baja que la de actividad: Difusor, Conector, Embajador…
          </p>
          {refCode ? (
            <>
              <label htmlFor="refLinkInput">Tu enlace de referido</label>
              <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
                <input
                  id="refLinkInput"
                  type="text"
                  readOnly
                  value={refLink}
                  className="mono"
                  style={{ flex: 1, minWidth: "12rem" }}
                />
                <span aria-live="polite">
                  <Button size="small" variant="ghost" onClick={copyRef}>
                    {copied ? "Copiado" : "Copiar enlace"}
                  </Button>
                </span>
              </div>
              <p className="hint">
                Tu código, por si te lo piden suelto: <b className="mono">{refCode}</b>. Nadie
                puede auto-registrarse referidos: los puntos solo llegan cuando otra cuenta
                se crea con tu enlace.
              </p>
            </>
          ) : null}
          <div className="stat-row" style={{ marginTop: ".9rem" }}>
            <div className="stat">
              <b>{pts}</b>
              <span>Puntos</span>
            </div>
            <div className="stat">
              <b>{referrals}</b>
              <span>Referidos</span>
            </div>
            <div className="stat">
              <b>{referralsPaid}</b>
              <span>Referidos que pagaron</span>
            </div>
          </div>
          <p style={{ margin: ".7rem 0 0", fontSize: ".92rem" }}>
            Tu rango de referidos: <span className="rank-badge">{rt.cur.name}</span>
            {rt.next ? (
              <span style={{ color: "var(--ink2)" }}>
                {" "}
                · Te faltan {rt.next.count - rt.count} referidos de pago para {rt.next.name}.
              </span>
            ) : (
              <span style={{ color: "var(--ink2)" }}>
                {" "}
                · Es el rango de referidos más alto.
              </span>
            )}
          </p>
          <div
            style={{ display: "flex", flexDirection: "column", gap: ".35rem", marginTop: ".6rem" }}
          >
            {REF_TIERS.slice(1).map((tier) => {
              const unlocked = rt.count >= tier.count;
              const isCur = rt.cur.name === tier.name;
              return (
                <div
                  key={tier.name}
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
                  <span style={{ flex: 1, fontWeight: isCur ? 700 : 500 }}>{tier.name}</span>
                  <span className="tag">
                    {tier.count} referido{tier.count > 1 ? "s" : ""} de pago
                  </span>
                </div>
              );
            })}
          </div>
          <hr style={{ border: 0, borderTop: "1px solid var(--border)", margin: "1rem 0" }} />
          <h4 style={{ margin: "0 0 .3rem", fontSize: ".95rem" }}>Canjear puntos</h4>
          {REWARDS.map((r) => {
            const can = demo && pts >= r.cost;
            return (
              <div
                key={r.name}
                style={{
                  display: "flex",
                  gap: ".6rem",
                  alignItems: "center",
                  padding: ".5rem 0",
                  borderTop: "1px solid var(--border)",
                }}
              >
                <span style={{ flex: 1 }}>
                  <b>{r.name}</b>
                </span>
                <span className="tag">{r.cost} pts</span>
                <Button size="small" variant={can ? "default" : "ghost"} disabled={!can} onClick={() => redeem(r.name, r.cost)}>
                  {can ? "Canjear" : pts < r.cost ? `Te faltan ${r.cost - pts} pts` : "Canje no disponible"}
                </Button>
              </div>
            );
          })}
          <hr style={{ border: 0, borderTop: "1px solid var(--border)", margin: "1rem 0" }} />
          <h4 style={{ margin: "0 0 .3rem", fontSize: ".95rem" }}>Mis canjes</h4>
          {redemptions.length ? (
            redemptions.map((r) => (
              <div
                key={`${r.name}-${r.date}`}
                style={{
                  display: "flex",
                  gap: ".6rem",
                  alignItems: "center",
                  padding: ".4rem 0",
                }}
              >
                <span style={{ flex: 1 }}>{r.name}</span>
                <span className="tag">{r.cost} pts</span>
                <span style={{ color: "var(--ink3)", fontSize: ".82rem" }}>{r.date}</span>
              </div>
            ))
          ) : (
            <p className="hint">
              Todavía no canjeas nada. Tus canjes aparecerán aquí.
              {!demo ? " El canje se activa cuando el cobro esté integrado." : ""}
            </p>
          )}
        </Card>
      ) : null}
    </>
  );
}
