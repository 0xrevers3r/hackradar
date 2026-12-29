/* Planes y apoyo.
   Modelo final: para usuarios todo es gratis, con todas las
   funciones desbloqueadas; no hay niveles de usuario ni nada que
   pagar para usar HackRadar. Apoyar es voluntario en Buy Me a
   Coffee (sostiene alojamiento y mantenimiento, no desbloquea
   nada porque ya está todo desbloqueado). Solo las cuentas de
   organizador pagan, con Mercado Pago (Checkout Pro): el pago se
   hace en Mercado Pago y la activación es automática por webhook
   al aprobarse.
   En demo, canjear puntos solo vive en memoria. */

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { refTierInfo, REF_TIERS } from "@/components/ProfileHeader";
import { SUPPORT_URL } from "@/lib/support";
import { PLAN_NAMES, type PaidPlanId } from "@/lib/payments/types";
import { createClient } from "@/lib/supabase/client";

const FREE_FEATURES = [
  "Muro, comentarios, reacciones, historias, reels y writeups",
  "Crear y publicar hackatones, y registrarte en hackatones y CTF",
  "Salas normales y privadas, equipos y comunidades",
  "Expedientes: subir CTF, Sherlocks, máquinas y proyectos raros",
  "Terminal simulada, Git, laboratorios y preparación estructurada para CPTS",
  "Estadísticas de tu perfil, tu panel y tus equipos",
  "Mensajes, guardados, racha, niveles, rangos, puntos y referidos",
];

const REWARDS = [
  { name: "Insignia exclusiva de perfil", cost: 150 },
  { name: "Tema visual exclusivo", cost: 250 },
];

const ORGANIZER_ROWS: Array<{
  type: string;
  price: string;
  includes: string;
  plan: PaidPlanId | null;
}> = [
  { type: "Empresas", price: "$749 MXN", includes: "Eventos ilimitados, salas privadas y panel de organizador", plan: "organizador_empresa" },
  { type: "Escuelas privadas", price: "$349 MXN", includes: "Eventos para su alumnado y salas privadas", plan: "organizador_escuela" },
  { type: "Comunidades", price: "$199 MXN", includes: "Eventos comunitarios y salas privadas", plan: "organizador_comunidad" },
  { type: "Escuelas públicas y gobierno", price: "Gratis", includes: "Sin costo, con verificación de la institución", plan: null },
];

export function PlanTable({
  points,
  referrals,
  refCode,
  demo = false,
  cobro,
}: {
  points?: number;
  referrals?: number;
  refCode?: string;
  /** Resultado del regreso del checkout (?cobro=exito|fallo|pendiente). */
  cobro?: string;
  /** En demo los cambios viven solo en memoria. */
  demo?: boolean;
}) {
  const router = useRouter();
  const [pts, setPts] = useState<number>(points ?? 0);
  const [redemptions, setRedemptions] = useState<{ name: string; cost: number; date: string }[]>([]);
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [payingPlan, setPayingPlan] = useState<PaidPlanId | null>(null);
  const [payError, setPayError] = useState("");
  const [activeOrganizer, setActiveOrganizer] = useState<{
    plan: string;
    expiresAt: string | null;
  } | null>(null);

  /* Plan de organizador activo de la sesión, si lo hay: se lee del
     perfil propio (RLS) para mostrarlo y no vender dos veces sin
     avisar. En demo no se consulta nada. */
  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user || cancelled) return;
        const { data } = await supabase
          .from("profiles")
          .select("plan,plan_expires_at")
          .eq("id", user.id)
          .maybeSingle();
        if (cancelled || !data) return;
        const plan = String(data.plan ?? "");
        const expiresAt = (data.plan_expires_at as string | null) ?? null;
        if (
          plan.startsWith("organizador_") &&
          (!expiresAt || new Date(expiresAt).getTime() > Date.now())
        ) {
          setActiveOrganizer({ plan, expiresAt });
        }
      } catch {
        /* Sin sesión o sin backend: simplemente no se muestra. */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [demo]);

  async function payOrganizer(plan: PaidPlanId) {
    if (demo) {
      setPayError("En la demostración no se cobra nada.");
      return;
    }
    setPayError("");
    setPayingPlan(plan);
    try {
      const res = await fetch("/api/payments/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        checkout_url?: string;
        message?: string;
      };
      if (res.status === 401) {
        router.push("/?next=/planes");
        return;
      }
      if (!res.ok || !data.checkout_url) {
        setPayError(
          data.message ?? "No se pudo crear el pago. Inténtalo de nuevo.",
        );
        setPayingPlan(null);
        return;
      }
      window.location.assign(data.checkout_url);
    } catch {
      setPayError("No se pudo crear el pago. Revisa tu conexión e inténtalo de nuevo.");
      setPayingPlan(null);
    }
  }

  const hasReferralData = typeof points === "number" && typeof referrals === "number";
  const rt = refTierInfo(referrals ?? 0);
  const refLink = refCode ? `hackradar://registro?ref=${refCode}` : "";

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
        <h3 style={{ fontSize: "1rem", marginBottom: ".4rem" }}>
          Para usuarios: todo gratis
        </h3>
        <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: "0 0 .8rem" }}>
          <b>$0, para siempre.</b> Todas las funciones están desbloqueadas
          para cualquier cuenta registrada: no hay niveles de usuario ni
          funciones reservadas para quien pague.
        </p>
        <ul
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            display: "flex",
            flexDirection: "column",
            gap: ".45rem",
            fontSize: ".92rem",
          }}
        >
          {FREE_FEATURES.map((f) => (
            <li
              key={f}
              style={{ display: "flex", gap: ".55rem", alignItems: "flex-start" }}
            >
              <Icon name="check" size={16} />
              <span>{f}</span>
            </li>
          ))}
        </ul>
        <p className="hint" style={{ margin: ".9rem 0 0" }}>
          HackRadar es de código abierto y gratuito completo para la
          comunidad. Si quieres, puedes apoyar voluntariamente en Buy Me
          a Coffee: tu apoyo sostiene el alojamiento y el mantenimiento
          de la instancia oficial. Apoyar no desbloquea nada, porque ya
          está todo desbloqueado, y no apoyar no te quita ninguna función.
        </p>
        <div
          className="form-actions"
          style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}
        >
          <a
            className="btn accent"
            href={SUPPORT_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            Apoyar en Buy Me a Coffee
          </a>
          {!demo ? (
            <Button href="/registro" variant="ghost">
              Crear cuenta gratis
            </Button>
          ) : null}
        </div>
        {notice ? <p className="notice" role="status">{notice}</p> : null}
      </Card>

      <Card>
        <h3 style={{ fontSize: "1rem", marginBottom: ".4rem" }}>
          Cuentas de organizador (por mes)
        </h3>
        <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: "0 0 .8rem" }}>
          Solo los organizadores pagan. Para quien organiza hackatones, CTF y programas de seguridad con su comunidad.
        </p>
        <div className="table-scroll" style={{ overflowX: "auto" }}>
          <table className="plan-table" style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Tipo de organizador</th>
                <th style={thStyle}>Precio mensual</th>
                <th style={thStyle}>Incluye</th>
                <th style={thStyle}>Contratar</th>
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
                  <td style={tdStyle}>
                    {r.plan ? (
                      <Button
                        size="small"
                        variant="accent"
                        disabled={payingPlan !== null}
                        onClick={() => payOrganizer(r.plan as PaidPlanId)}
                      >
                        {payingPlan === r.plan
                          ? "Creando pago…"
                          : "Pagar con Mercado Pago"}
                      </Button>
                    ) : (
                      <span className="hint">Con verificación</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint table-scroll-hint">
          Desliza a la derecha para ver precio e incluye de cada organizador.
        </p>
        <p className="hint">
          Los planes de organizador se cobran con Mercado Pago: pagas en
          su checkout y tu cuenta de organizador se activa
          automáticamente al aprobarse el pago, por 30 días. Al vencer,
          vuelves a pagar para renovar. Las escuelas públicas y de
          gobierno son gratis con verificación de la institución, sin
          botón de pago. HackRadar nunca ve ni guarda datos de tu
          tarjeta.
        </p>
        {cobro === "exito" ? (
          <p className="notice" role="status">
            Pago recibido por Mercado Pago. Si ya se aprobó, tu plan de
            organizador se activa automáticamente en unos momentos;
            recarga esta página para verlo.
          </p>
        ) : cobro === "pendiente" ? (
          <p className="notice" role="status">
            Tu pago quedó pendiente en Mercado Pago. Cuando se apruebe,
            el plan se activa automáticamente.
          </p>
        ) : cobro === "fallo" ? (
          <p className="notice" role="status">
            El pago no se completó y no se activó ningún plan. Puedes
            intentarlo de nuevo cuando quieras.
          </p>
        ) : null}
        {activeOrganizer ? (
          <p className="notice" role="status">
            Ya tienes activo el plan{" "}
            {PLAN_NAMES[activeOrganizer.plan as PaidPlanId] ??
              activeOrganizer.plan}
            {activeOrganizer.expiresAt
              ? ` hasta el ${new Date(activeOrganizer.expiresAt).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" })}`
              : ""}
            . Si pagas de nuevo el mismo plan, se renueva por 30 días
            desde hoy.
          </p>
        ) : null}
        {payError ? (
          <p className="notice" role="alert">
            {payError}
          </p>
        ) : null}
      </Card>

      {hasReferralData ? (
        <Card>
          <h3 style={{ fontSize: "1rem" }}>Referidos y puntos</h3>
          <p style={{ color: "var(--ink2)", fontSize: ".92rem" }}>
            Comparte tu enlace con amigos. Cuando alguien <b>crea su cuenta con tu enlace</b>,
            el canje es <b>automático</b>: sumas <b>100 puntos</b> al instante, sin registrar
            nada a mano, y avanzas en el rango de referidos, una escalera aparte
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
          </div>
          <p style={{ margin: ".7rem 0 0", fontSize: ".92rem" }}>
            Tu rango de referidos: <span className="rank-badge">{rt.cur.name}</span>
            {rt.next ? (
              <span style={{ color: "var(--ink2)" }}>
                {" "}
                · Te faltan {rt.next.count - rt.count} referidos para {rt.next.name}.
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
                    {tier.count} referido{tier.count > 1 ? "s" : ""}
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
              {!demo ? " El canje se confirma directamente con el equipo de HackRadar." : ""}
            </p>
          )}
        </Card>
      ) : null}
    </>
  );
}
