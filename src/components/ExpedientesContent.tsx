/* Expedientes: archivo de logros raros (CTF, Sherlocks, proyectos).
   SOLO planes Medio y Avanzado: con plan Free o Básico —o sin sesión
   que permita comprobar el plan— se muestra el bloqueo con honestidad
   y el enlace a Planes. En demo el plan es Avanzado, así que el
   archivo se abre con el writeup HackTheBox — Cap.
   En línea (Supabase, con anon key y RLS): NO hay tabla de
   expedientes ni formulario de subida; el archivo se deriva de lo
   que el usuario ya hizo: sus hallazgos en `cve_findings`, sus
   resultados en `hackathon_results` y sus retos resueltos en
   `ctf_solves` (con los datos del reto desde la vista pública
   `ctf_challenges_public`, sin flag_hash). Sin Supabase configurado
   se mantiene el bloqueo honesto de antes. */

"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, EmptyState, SectionHeader } from "@/components/ui";
import { BackendNotice } from "@/components/BackendNotice";
import { ExpedienteCard, RARE_KINDS } from "@/components/ExpedienteCard";
import { placeLabel } from "@/components/HackathonCard";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import type { DemoData, DemoExpediente } from "@/lib/demo";
import type {
  CtfSolve,
  CveFinding,
  HackathonResult,
  PlanId,
} from "@/lib/types";

export const EXP_KINDS = [
  "CTF",
  "Sherlock",
  "Máquina",
  "Writeup externo",
  "Proyecto raro",
  "Zero-day",
  "IA hackeada",
  "Investigación",
  "Otro",
];
const EXP_DIFFS = ["Baja", "Media", "Alta", "Extrema"];

const PLAN_RANK: Record<string, number> = {
  Free: 0,
  "Básico": 1,
  Medio: 2,
  Avanzado: 3,
};

const PLAN_LABEL: Record<string, string> = {
  free: "Free",
  basico: "Básico",
  medio: "Medio",
  avanzado: "Avanzado",
};

function severityToDifficulty(sev: string): string {
  if (sev === "critica") return "Extrema";
  if (sev === "alta") return "Alta";
  if (sev === "baja") return "Baja";
  return "Media";
}

function ctfDifficultyToLabel(diff: string): string {
  if (diff === "facil") return "Baja";
  if (diff === "dificil") return "Alta";
  return "Media";
}

export function ExpedientesContent({ demo }: { demo: DemoData | null }) {
  const { user, loading: sessionLoading } = useSessionUser();
  const demoMode = demo !== null;
  const configured = isSupabaseConfigured();
  const online = configured && !demoMode;

  /* ------------------------- Modo demo / local ------------------------- */
  const [exps, setExps] = useState<DemoExpediente[]>(
    demo?.expedientes ?? [],
  );
  const [showForm, setShowForm] = useState(false);
  const [kind, setKind] = useState(EXP_KINDS[0]);
  const [title, setTitle] = useState("");
  const [platform, setPlatform] = useState("");
  const [difficulty, setDifficulty] = useState(EXP_DIFFS[1]);
  const [date, setDate] = useState("");
  const [desc, setDesc] = useState("");
  const [notice, setNotice] = useState("");

  /* --------------------------- Modo en línea --------------------------- */
  const [planId, setPlanId] = useState<PlanId | null>(null);
  const [planChecked, setPlanChecked] = useState(false);
  const [derived, setDerived] = useState<DemoExpediente[]>([]);
  const [loading, setLoading] = useState(false);

  const loadDerived = useCallback(async (userId: string) => {
    const supabase = createClient();
    setLoading(true);
    try {
      const out: DemoExpediente[] = [];
      const { data: cveData, error: cveError } = await supabase
        .from("cve_findings")
        .select("id,title,description,severity,vendor,reported_at")
        .eq("reporter_id", userId)
        .order("reported_at", { ascending: false });
      if (cveError) throw cveError;
      for (const f of (cveData ?? []) as Pick<
        CveFinding,
        "id" | "title" | "description" | "severity" | "vendor" | "reported_at"
      >[]) {
        out.push({
          id: `cve-${f.id}`,
          kind: "CVE",
          title: f.title,
          platform: f.vendor,
          difficulty: severityToDifficulty(f.severity),
          date: f.reported_at.slice(0, 10),
          desc: f.description,
          ts: new Date(f.reported_at).getTime(),
        });
      }
      const { data: resData, error: resError } = await supabase
        .from("hackathon_results")
        .select("id,hackathon_id,place,prize,created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });
      if (resError) throw resError;
      const results = (resData ?? []) as Pick<
        HackathonResult,
        "id" | "hackathon_id" | "place" | "prize" | "created_at"
      >[];
      const hackIds = Array.from(new Set(results.map((r) => r.hackathon_id)));
      let hackById: Record<string, { title: string; location: string }> = {};
      if (hackIds.length > 0) {
        const { data: hackData, error: hackError } = await supabase
          .from("hackathons")
          .select("id,title,location")
          .in("id", hackIds);
        if (hackError) throw hackError;
        hackById = Object.fromEntries(
          (
            (hackData ?? []) as {
              id: string;
              title: string;
              location: string;
            }[]
          ).map((h) => [h.id, h]),
        );
      }
      for (const r of results) {
        const h = hackById[r.hackathon_id];
        if (!h) continue;
        out.push({
          id: `hack-${r.id}`,
          kind: "Hackatón",
          title: h.title,
          platform: h.location,
          difficulty: "Media",
          date: r.created_at.slice(0, 10),
          desc: [
            r.place !== null ? placeLabel(r.place) : null,
            r.prize ? `Premio: ${r.prize}` : null,
          ]
            .filter(Boolean)
            .join(" · "),
          ts: new Date(r.created_at).getTime(),
        });
      }
      const { data: solveData, error: solveError } = await supabase
        .from("ctf_solves")
        .select("id,challenge_id,solved_at")
        .eq("user_id", userId)
        .order("solved_at", { ascending: false });
      if (solveError) throw solveError;
      const solves = (solveData ?? []) as Pick<
        CtfSolve,
        "id" | "challenge_id" | "solved_at"
      >[];
      const challengeIds = Array.from(
        new Set(solves.map((s) => s.challenge_id)),
      );
      let challengeById: Record<
        string,
        { title: string; category: string; difficulty: string; points: number }
      > = {};
      if (challengeIds.length > 0) {
        const { data: chData, error: chError } = await supabase
          .from("ctf_challenges_public")
          .select("id,title,category,difficulty,points")
          .in("id", challengeIds);
        if (chError) throw chError;
        challengeById = Object.fromEntries(
          (
            (chData ?? []) as {
              id: string;
              title: string;
              category: string;
              difficulty: string;
              points: number;
            }[]
          ).map((c) => [c.id, c]),
        );
      }
      for (const s of solves) {
        const c = challengeById[s.challenge_id];
        if (!c) continue;
        out.push({
          id: `ctf-${s.id}`,
          kind: "CTF",
          title: c.title,
          platform: c.category,
          difficulty: ctfDifficultyToLabel(c.difficulty),
          date: s.solved_at.slice(0, 10),
          desc: `${c.points} puntos · Reto resuelto en HackRadar.`,
          ts: new Date(s.solved_at).getTime(),
        });
      }
      out.sort((a, b) => b.ts - a.ts);
      setDerived(out);
    } catch {
      setDerived([]);
      setNotice(
        "No se pudo cargar tu archivo. Revisa tu conexión e inténtalo de nuevo.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!online || sessionLoading || !user) return;
    const userId = user.id;
    let mounted = true;
    async function checkPlan() {
      const supabase = createClient();
      try {
        const { data } = await supabase
          .from("profiles")
          .select("plan")
          .eq("id", userId)
          .maybeSingle();
        if (!mounted) return;
        setPlanId((data as { plan: PlanId } | null)?.plan ?? "free");
        setPlanChecked(true);
      } catch {
        if (!mounted) return;
        setPlanId("free");
        setPlanChecked(true);
      }
    }
    void checkPlan();
    return () => {
      mounted = false;
    };
  }, [online, user, sessionLoading]);

  useEffect(() => {
    if (!online || !planChecked || !user) return;
    if (planId !== "medio" && planId !== "avanzado") return;
    const userId = user.id;
    async function loadInitial() {
      await loadDerived(userId);
    }
    void loadInitial();
  }, [online, planChecked, planId, user, loadDerived]);

  /* ------------------------------ Plan ------------------------------ */
  const plan: string | null = demoMode
    ? (demo?.profile.plan ?? null)
    : online
      ? planChecked
        ? (PLAN_LABEL[planId ?? "free"] ?? "Free")
        : null
      : null;
  const unlocked =
    plan !== null && (PLAN_RANK[plan] ?? 0) >= PLAN_RANK.Medio;
  /* En línea el plan aún no se comprobó: no se decide todavía.
     Sin sesión y con la sesión ya resuelta, no hay nada que
     esperar: se muestra el bloqueo con el botón de login. */
  const deciding =
    online && !planChecked && (sessionLoading || user !== null);

  function createExpediente() {
    const t = title.trim();
    if (!t) {
      setNotice("El expediente necesita título.");
      return;
    }
    setExps((prev) => [
      {
        id: `local-${Date.now()}`,
        kind,
        title: t,
        platform: platform.trim(),
        difficulty,
        date: date || new Date().toISOString().slice(0, 10),
        desc: desc.trim(),
        ts: Date.now(),
      },
      ...prev,
    ]);
    setTitle("");
    setPlatform("");
    setDesc("");
    setDate("");
    setKind(EXP_KINDS[0]);
    setDifficulty(EXP_DIFFS[1]);
    setShowForm(false);
    setNotice(
      demoMode
        ? "Expediente guardado (solo en esta demostración: no se guarda)."
        : "Expediente guardado solo en esta pantalla: sin conexión con el servidor se pierde al recargar.",
    );
  }

  if (deciding) {
    return (
      <>
        <SectionHeader
          title="Expedientes"
          desc={demoMode ? "Sube tus CTF, Sherlocks, máquinas y proyectos: tu archivo personal de práctica y rareza." : "Tu archivo personal se forma con tus retos CTF resueltos, hallazgos CVE y resultados de hackatón."}
        />
        <p className="hint">Comprobando tu plan…</p>
      </>
    );
  }

  if (!unlocked) {
    return (
      <>
        <SectionHeader
          title="Expedientes"
          desc="Sube tus CTF, Sherlocks, máquinas y proyectos: tu archivo personal de práctica y rareza."
        />
        <div className="card">
          <h3 style={{ fontSize: "1.05rem" }}>
            Expedientes es de los planes Medio y Avanzado
          </h3>
          <p style={{ color: "var(--muted)", fontSize: ".93rem" }}>
            Aquí es donde subes lo que resuelves y construyes fuera de la
            app: competencias <b>CTF</b>, <b>Sherlocks</b> de investigación,
            máquinas de laboratorio, writeups externos y tus proyectos más
            extraños. Cada subida activa tu racha y queda guardada como tu
            portafolio.
          </p>
          <div className="rowtags">
            {EXP_KINDS.map((k) => (
              <span key={k} className="tag">
                {k}
              </span>
            ))}
          </div>
          <p style={{ color: "var(--muted)", fontSize: ".93rem" }}>
            Con <b>Free</b> y <b>Básico</b> el archivo permanece cerrado. Al
            pasar a <b>Medio</b> o <b>Avanzado</b> se abre el formulario
            completo.
            {online && !user
              ? " Inicia sesión para comprobar tu plan."
              : online && user
                ? ` Tu plan actual es ${plan}.`
                : plan === null
                  ? " Ahora mismo no hay sesión iniciada, así que no se puede comprobar tu plan: la conexión con Supabase aún no está."
                  : ` Tu plan actual es ${plan}.`}
          </p>
          <div className="form-actions">
            {online && !user ? (
              <Button href="/login?next=/expedientes">Iniciar sesión</Button>
            ) : null}
            <Button href="/planes" variant="accent">
              Ver planes Medio y Avanzado
            </Button>
          </div>
        </div>
        {exps.length > 0 ? (
          <div className="card flat">
            <h3 style={{ fontSize: "1rem" }}>
              Ya tienes {exps.length} expediente{exps.length > 1 ? "s" : ""}{" "}
              guardado{exps.length > 1 ? "s" : ""}
            </h3>
            <p className="hint">
              Siguen guardados. Vuelven a mostrarse completos en cuanto tu
              plan sea Medio o Avanzado.
            </p>
          </div>
        ) : null}
      </>
    );
  }

  const shown = online ? derived : exps;
  const rareCount = shown.filter((e) => RARE_KINDS.includes(e.kind)).length;

  return (
    <>
      <SectionHeader
        title="Expedientes"
        desc="Sube tus CTF, Sherlocks, máquinas y proyectos: tu archivo personal de práctica y rareza."
        actions={
          demoMode ? (
            <Button variant="accent" ariaExpanded={showForm} onClick={() => setShowForm((v) => !v)}>
              + Subir expediente
            </Button>
          ) : undefined
        }
      />
      {!online ? <BackendNotice /> : null}
      {notice ? <div className="notice" role="status">{notice}</div> : null}

      <div className="card">
        <div className="stat-row">
          <div className="stat">
            <b>{shown.length}</b>
            <span>Expedientes</span>
          </div>
          <div className="stat">
            <b>{shown.filter((e) => e.kind === "CTF").length}</b>
            <span>CTF</span>
          </div>
          <div className="stat">
            <b>{shown.filter((e) => e.kind === "Sherlock").length}</b>
            <span>Sherlocks</span>
          </div>
          <div className="stat">
            <b>{rareCount}</b>
            <span>Proyectos raros</span>
          </div>
        </div>
        <p className="hint" style={{ margin: ".6rem 0 0" }}>
          Plan {plan} · Lo raro pesa más en tu portafolio: un proyecto raro,
          una IA hackeada o un zero-day dicen mucho más de ti que diez
          máquinas fáciles.
          {online
            ? " Tu archivo se forma solo con tus hallazgos CVE, tus resultados de hackatón y tus retos CTF resueltos."
            : ""}
        </p>
      </div>

      {showForm && demoMode ? (
        <div className="card">
          <label htmlFor="eKind">Tipo de expediente *</label>
          <select
            id="eKind"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            {EXP_KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <label htmlFor="eTitle">Título *</label>
          <input
            id="eTitle"
            type="text"
            maxLength={90}
            placeholder="Ej. Sherlock: rastreo del correo de phishing / CTF Web: inyección en el login"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <label htmlFor="ePlatform">Plataforma u origen</label>
          <input
            id="ePlatform"
            type="text"
            maxLength={60}
            placeholder="Ej. Hack The Box, TryHackMe, laboratorio propio…"
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
          />
          <label htmlFor="eDiff">Dificultad</label>
          <select
            id="eDiff"
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value)}
          >
            {EXP_DIFFS.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
          <label htmlFor="eDate">Fecha en que lo resolviste o subiste</label>
          <input
            id="eDate"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
          <label htmlFor="eDesc">¿Qué hiciste y qué aprendiste?</label>
          <textarea
            id="eDesc"
            maxLength={700}
            placeholder="Resumen honesto: el enfoque, el momento clave y la lección. Si es un zero-day o un hallazgo, descríbelo SIN pasos de explotación y solo si ya lo reportaste de forma responsable."
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
          <div className="form-actions">
            <Button onClick={createExpediente}>Guardar expediente</Button>
          </div>
        </div>
      ) : null}

      {online && loading && shown.length === 0 ? (
        <p className="hint" role="status">Cargando tu archivo…</p>
      ) : shown.length === 0 ? (
        <EmptyState
          icon="🗂️"
          title="Tu archivo está vacío"
          text={
            online
              ? "Tu archivo se forma solo con tu actividad real: retos CTF resueltos, hallazgos CVE reportados y resultados de hackatón. Empieza resolviendo un reto."
              : "Sube tu primer expediente: el último CTF que jugaste, un Sherlock que resolviste, una máquina que dominaste o ese proyecto raro del que nadie más habla. Todo suma a tu portafolio."
          }
          action={
            online
              ? { label: "Resolver un reto CTF", href: "/ctf" }
              : { label: "Subir mi primer expediente", onClick: () => setShowForm(true) }
          }
          secondaryAction={
            online
              ? { label: "Registrar un hallazgo CVE", href: "/cve" }
              : { label: "Ver CTF", href: "/ctf?demo=1" }
          }
        />
      ) : (
        shown.map((e) => <ExpedienteCard key={e.id} exp={e} />)
      )}
    </>
  );
}
