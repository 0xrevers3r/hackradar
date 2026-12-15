/* CTF: competencias, retos por categoría con entrega de bandera,
   ranking por puntos y XP de la sesión.
   Regla: el XP SOLO se gana resolviendo retos (puntos/2 + 10) y
   publicando retos (+50 XP). Estudiar no da XP.
   Modos:
   - ?demo=1: datos de demostración en memoria, como antes.
   - Sin Supabase: todo local en esta pantalla, como antes.
   - Con Supabase: los retos se leen de la vista pública
     `ctf_challenges_public` (sin flag_hash) y las soluciones se
     guardan en `ctf_solves`. Cada bandera se verifica SIEMPRE con la
     función RPC `verify_ctf_flag()`; el hash nunca se compara en el
     cliente. Al resolver con verificación del servidor se registra
     el día en `activity_days` (fecha en America/Mexico_City).
   Las competencias (eventos) no tienen tabla en Supabase: crear una
   sigue siendo solo local, en todos los modos. */

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Avatar, Button, EmptyState, SectionHeader } from "@/components/ui";
import { BackendNotice } from "@/components/BackendNotice";
import { BottomSheet } from "@/components/BottomSheet";
import { CtfCard } from "@/components/CtfCard";
import type { DemoData } from "@/lib/demo";
import { plural } from "@/components/format";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import type { CtfChallenge } from "@/lib/types";

export interface LocalChallenge {
  id: string;
  title: string;
  cat: string;
  pts: number;
  solved: boolean;
  flag?: string;
}

export interface LocalCtf {
  id: string;
  name: string;
  date: string;
  desc: string;
  challenges: LocalChallenge[];
}

/** Evento virtual que agrupa los retos leídos del servidor (no hay
 *  tabla de competencias en Supabase; los retos son una lista plana). */
const SERVER_EVENT_ID = "server";

function toLocal(demo: DemoData | null): LocalCtf[] {
  return (demo?.ctfEvents ?? []).map((ev) => ({
    id: ev.id,
    name: ev.name,
    date: ev.date,
    desc: ev.desc,
    challenges: ev.challenges.map((ch) => ({ ...ch })),
  }));
}

/** Fecha de hoy en America/Mexico_City (AAAA-MM-DD), sin backdating:
 *  siempre es el día actual en ese huso horario. */
function todayMexicoCity(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** Registra el día de actividad con el XP ganado. Si el renglón de
 *  hoy ya existe, acumula. Un fallo aquí no deshace la solución:
 *  solo se avisa en consola. */
async function markActivityDay(
  supabase: SupabaseClient,
  userId: string,
  xp: number,
): Promise<void> {
  const today = todayMexicoCity();
  const { data, error } = await supabase
    .from("activity_days")
    .select("id,xp_earned")
    .eq("user_id", userId)
    .eq("activity_date", today)
    .maybeSingle();
  if (error) {
    console.warn(
      "[HackRadar] No se pudo registrar el día de actividad.",
      error.message,
    );
    return;
  }
  const row = data as { id: string; xp_earned: number } | null;
  if (row) {
    const { error: updError } = await supabase
      .from("activity_days")
      .update({ xp_earned: row.xp_earned + xp })
      .eq("id", row.id);
    if (updError) {
      console.warn(
        "[HackRadar] No se pudo registrar el día de actividad.",
        updError.message,
      );
    }
    return;
  }
  const { error: insError } = await supabase.from("activity_days").insert({
    user_id: userId,
    activity_date: today,
    xp_earned: xp,
  });
  if (insError && insError.code !== "23505") {
    console.warn(
      "[HackRadar] No se pudo registrar el día de actividad.",
      insError.message,
    );
  }
}

/** Contador para ids de retos/competencias solo locales (viven solo
 *  en esta pantalla, así que basta con que sean únicos en la sesión). */
let localIdSeq = 0;
function nextLocalId(): string {
  localIdSeq += 1;
  return `local-${localIdSeq}`;
}

export function CtfContent({ demo }: { demo: DemoData | null }) {
  const router = useRouter();
  const [configured] = useState(() => isSupabaseConfigured());
  const mode = demo ? "demo" : configured ? "server" : "local";
  const [events, setEvents] = useState<LocalCtf[]>(() => toLocal(demo));
  const [loading, setLoading] = useState(mode === "server");
  const [sessionXp, setSessionXp] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [desc, setDesc] = useState("");
  const [notice, setNotice] = useState("");

  /* Modo servidor: retos públicos + mis soluciones. Lectura pública
     permitida sin sesión; las soluciones se cargan solo con sesión. */
  useEffect(() => {
    if (mode !== "server") return;
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("ctf_challenges_public")
        .select(
          "id,title,description,category,difficulty,points,created_by,is_guided,created_at,updated_at",
        )
        .order("created_at", { ascending: false });
      if (cancelled) return;
      if (error) {
        setNotice(
          "No se pudieron cargar los retos del servidor. Intenta recargar la página.",
        );
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as CtfChallenge[];
      let solvedIds = new Set<string>();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        const { data: solves } = await supabase
          .from("ctf_solves")
          .select("challenge_id")
          .eq("user_id", user.id);
        solvedIds = new Set(
          ((solves ?? []) as { challenge_id: string }[]).map(
            (s) => s.challenge_id,
          ),
        );
      }
      if (cancelled) return;
      const serverEvent: LocalCtf = {
        id: SERVER_EVENT_ID,
        name: "Retos de la comunidad",
        date: "",
        desc: "Retos publicados por la comunidad. Cada bandera se verifica en el servidor.",
        challenges: rows.map((r) => ({
          id: r.id,
          title: r.title,
          cat: r.category || "Otro",
          pts: r.points,
          solved: solvedIds.has(r.id),
        })),
      };
      setEvents((prev) => [
        serverEvent,
        ...prev.filter((ev) => ev.id !== SERVER_EVENT_ID),
      ]);
      setLoading(false);
    })().catch(() => {
      if (!cancelled) {
        setNotice(
          "No se pudieron cargar los retos del servidor. Intenta recargar la página.",
        );
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const totalPts = events.reduce(
    (a, ev) =>
      a + ev.challenges.reduce((b, ch) => b + (ch.solved ? ch.pts : 0), 0),
    0,
  );
  const solved = events.reduce(
    (a, ev) => a + ev.challenges.filter((ch) => ch.solved).length,
    0,
  );
  const totalCh = events.reduce((a, ev) => a + ev.challenges.length, 0);
  const ranking = events
    .map((ev) => {
      const solvedCh = ev.challenges.filter((ch) => ch.solved);
      return {
        name: ev.name,
        pts: solvedCh.reduce((a, ch) => a + ch.pts, 0),
        /* XP real de la regla: resolver da la mitad de los puntos + 10. */
        xp: solvedCh.reduce((a, ch) => a + Math.round(ch.pts / 2) + 10, 0),
        solvedCount: solvedCh.length,
      };
    })
    .sort((a, b) => b.pts - a.pts);

  function solve(eventId: string, challengeId: string) {
    let gained = 0;
    setEvents((prev) =>
      prev.map((ev) => {
        if (ev.id !== eventId) return ev;
        return {
          ...ev,
          challenges: ev.challenges.map((ch) => {
            if (ch.id !== challengeId || ch.solved) return ch;
            gained = Math.round(ch.pts / 2) + 10;
            return { ...ch, solved: true };
          }),
        };
      }),
    );
    if (gained > 0) {
      setSessionXp((x) => x + gained);
      setNotice(
        `Reto resuelto: +${gained} XP en esta sesión. Se guardará en tu cuenta cuando Supabase esté conectado.`,
      );
    }
  }

  /* Resolver un reto del servidor: la bandera se verifica con la
     función RPC verify_ctf_flag() (el servidor responde sí/no; el
     hash nunca sale del servidor). Después se guarda la solución en
     ctf_solves y se registra el día en activity_days. */
  async function verifyAndSolve(
    eventId: string,
    challengeId: string,
    flag: string,
  ): Promise<"ok" | "wrong" | "error"> {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      router.push("/login?next=/ctf");
      return "error";
    }
    const { data: ok, error } = await supabase.rpc("verify_ctf_flag", {
      p_challenge_id: challengeId,
      p_flag: flag,
    });
    if (error) return "error";
    if (ok !== true) return "wrong";
    const { error: solveError } = await supabase.from("ctf_solves").insert({
      challenge_id: challengeId,
      user_id: user.id,
    });
    /* 23505 = ya estaba resuelto (doble envío): no es un error. */
    if (solveError && solveError.code !== "23505") return "error";
    const target = events
      .find((ev) => ev.id === eventId)
      ?.challenges.find((ch) => ch.id === challengeId);
    if (!target || target.solved) return "ok";
    const gained = Math.round(target.pts / 2) + 10;
    await markActivityDay(supabase, user.id, gained);
    setEvents((prev) =>
      prev.map((ev) =>
        ev.id === eventId
          ? {
              ...ev,
              challenges: ev.challenges.map((ch) =>
                ch.id === challengeId ? { ...ch, solved: true } : ch,
              ),
            }
          : ev,
      ),
    );
    setSessionXp((x) => x + gained);
    setNotice(
      `Reto resuelto: +${gained} XP en esta sesión. Tu solución quedó guardada en el servidor.`,
    );
    return "ok";
  }

  function addChallenge(
    eventId: string,
    ch: Omit<LocalChallenge, "id" | "solved">,
  ) {
    if (eventId === SERVER_EVENT_ID && mode === "server") {
      void publishServerChallenge(ch);
      return;
    }
    const challenge: LocalChallenge = {
      ...ch,
      id: nextLocalId(),
      solved: false,
    };
    setEvents((prev) =>
      prev.map((ev) =>
        ev.id === eventId
          ? { ...ev, challenges: [...ev.challenges, challenge] }
          : ev,
      ),
    );
    setSessionXp((x) => x + 50);
    setNotice(
      "Reto publicado: +50 XP en esta sesión. Se guardará en tu cuenta cuando Supabase esté conectado.",
    );
  }

  /* Publicar un reto en el servidor: la bandera se guarda solo como
     hash SHA-256 (flag_hash); en el servidor no se puede publicar un
     reto sin bandera, porque nadie podría resolverlo con verificación. */
  async function publishServerChallenge(
    ch: Omit<LocalChallenge, "id" | "solved">,
  ): Promise<void> {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      router.push("/login?next=/ctf");
      return;
    }
    const flag = (ch.flag ?? "").trim();
    if (!flag) {
      setNotice(
        "Para publicar un reto en el servidor, ponle una bandera: es lo que se verifica al resolverlo.",
      );
      return;
    }
    const hashBuffer = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(flag),
    );
    const flagHash = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const { data, error } = await supabase
      .from("ctf_challenges")
      .insert({
        title: ch.title,
        description: "",
        category: ch.cat,
        points: ch.pts,
        flag_hash: flagHash,
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error || !data) {
      setNotice("No se pudo publicar el reto. Intenta de nuevo.");
      return;
    }
    const challenge: LocalChallenge = {
      id: (data as { id: string }).id,
      title: ch.title,
      cat: ch.cat,
      pts: ch.pts,
      solved: false,
    };
    setEvents((prev) =>
      prev.map((ev) =>
        ev.id === SERVER_EVENT_ID
          ? { ...ev, challenges: [challenge, ...ev.challenges] }
          : ev,
      ),
    );
    setSessionXp((x) => x + 50);
    setNotice(
      "Reto publicado: +50 XP en esta sesión. Quedó guardado en el servidor.",
    );
  }

  function createEvent() {
    const n = name.trim();
    if (!n) {
      setNotice("Ponle nombre a la competencia.");
      return;
    }
    setEvents((prev) => [
      { id: nextLocalId(), name: n, date, desc: desc.trim(), challenges: [] },
      ...prev,
    ]);
    setName("");
    setDate("");
    setDesc("");
    setShowForm(false);
    setNotice(
      "Competencia creada solo en esta pantalla: aún no se guarda en el servidor.",
    );
  }

  return (
    <>
      <SectionHeader
        title="CTF"
        desc="Competencias, retos por categoría y tu ranking de puntos. El XP solo se gana resolviendo y publicando retos."
        actions={
          <Button variant="accent" onClick={() => setShowForm((v) => !v)}>
            + Nueva competencia
          </Button>
        }
      />
      {mode === "server" ? null : <BackendNotice />}
      {notice ? <div className="notice">{notice}</div> : null}

      <div className="card">
        <div className="stat-row">
          <div className="stat">
            <b>{totalPts}</b>
            <span>Puntos</span>
          </div>
          <div className="stat">
            <b>
              {solved}/{totalCh}
            </b>
            <span>Retos resueltos</span>
          </div>
          <div className="stat">
            <b>{events.length}</b>
            <span>Competencias</span>
          </div>
          <div className="stat">
            <b>+{sessionXp}</b>
            <span>XP en esta sesión</span>
          </div>
        </div>
        <p className="hint" style={{ margin: ".6rem 0 0" }}>
          Resolver un reto da la mitad de sus puntos + 10 XP; publicar un
          reto da 50 XP. ¿Nunca has jugado un CTF? Empieza con los guiados
          de <Link href="/aprender">Aprender</Link>.
        </p>
      </div>

      {showForm ? (
        <BottomSheet title="Nueva competencia" onClose={() => setShowForm(false)}>
          <label htmlFor="cName">Nombre de la competencia *</label>
          <input
            id="cName"
            type="text"
            maxLength={70}
            placeholder="Ej. CTF Interuniversitario 2026"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <label htmlFor="cDate">Fecha</label>
          <input
            id="cDate"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
          <label htmlFor="cDesc">Descripción</label>
          <textarea
            id="cDesc"
            maxLength={300}
            placeholder="Organizador, modalidad, enlace…"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
          <div className="form-actions">
            <Button onClick={createEvent}>Guardar competencia</Button>
            <Button variant="ghost" onClick={() => setShowForm(false)}>
              Cancelar
            </Button>
          </div>
        </BottomSheet>
      ) : null}

      {loading ? (
        <p className="hint">Cargando retos del servidor…</p>
      ) : events.length === 0 ? (
        <EmptyState
          icon="🚩"
          title="Todavía no hay competencias"
          text="Registra tu primera competencia CTF y agrega sus retos por categoría. Al marcar cada bandera, tus puntos y el ranking se calculan solos. ¿Nunca has jugado un CTF? Empieza con los guiados de Aprender."
          action={{ label: "Ver CTF guiados", href: "/aprender" }}
        />
      ) : (
        <>
          {events.map((ev) => (
            <CtfCard
              key={ev.id}
              event={ev}
              onSolve={solve}
              onAddChallenge={addChallenge}
              onVerifyFlag={
                ev.id === SERVER_EVENT_ID && mode === "server"
                  ? (challengeId, flag) =>
                      verifyAndSolve(ev.id, challengeId, flag)
                  : undefined
              }
              requireFlag={ev.id === SERVER_EVENT_ID && mode === "server"}
            />
          ))}
          <div className="card">
            <div
              style={{
                display: "flex",
                gap: ".6rem",
                alignItems: "center",
                marginBottom: ".6rem",
              }}
            >
              {demo?.profile ? (
                <Avatar
                  name={demo.profile.name}
                  photo={demo.profile.photo}
                  color={demo.profile.color}
                  size="sm"
                />
              ) : null}
              <h3 style={{ fontSize: "1rem", margin: 0 }}>
                Tu ranking por competencia
              </h3>
            </div>
            {ranking.map((r, i) => (
              <div
                key={r.name}
                className="ctf-row"
                style={{
                  display: "flex",
                  gap: ".6rem",
                  alignItems: "center",
                  padding: ".55rem 0",
                  borderTop: i === 0 ? 0 : "1px solid var(--border)",
                }}
              >
                <b style={{ minWidth: "1.6rem" }}>{i + 1}.º</b>
                <span style={{ flex: 1 }}>{r.name}</span>
                <span className="tag">{plural(r.solvedCount, "reto", "retos")}</span>
                <span className="tag">{r.pts} pts</span>
                <b>+{r.xp} XP</b>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
