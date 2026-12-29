/* Hackatones: lista, asistencia, equipos participantes y resultados.
   En línea (Supabase, con anon key y RLS): lectura pública de
   `hackathons` y `hackathon_results`; crear hackatón y registrar el
   propio resultado exigen sesión (si no la hay, se redirige a
   /login?next=/hackatones). Solo el creador (o un admin) borra el
   hackatón; cada quien borra solo su resultado.
   Asistencia (migración 013, tabla `hackathon_attendance`): cada
   usuario confirma asistencia ('asistire') o interés ('interesa')
   y puede activar un recordatorio in-app ('remind'); los contadores
   salen de la tabla y se actualizan en vivo por Realtime. Filtros:
   Próximos / Mis eventos / Pasados. "Tus próximos eventos" lista
   los próximos a los que asistirás con recordatorio y los días que
   faltan. Sin conexión con el servidor, las acciones avisan que
   nada se guarda.
   En demo: Hackatón CDMX 2026 (asistirás) y Hackathon Puebla. */

"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, EmptyState, SectionHeader } from "@/components/ui";
import { BackendNotice } from "@/components/BackendNotice";
import {
  HackathonCard,
  type HackathonAttendanceInfo,
  type HackathonView,
} from "@/components/HackathonCard";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import { daysUntilLabel, fmtDate } from "@/components/format";
import { subscribeToHackathonAttendance } from "@/lib/realtime";
import type { DemoData, DemoHackathon } from "@/lib/demo";
import type {
  Hackathon,
  HackathonAttendance,
  HackathonAttendanceStatus,
  HackathonResult,
  Team,
} from "@/lib/types";

/** Fila de hackathons con su creador (la migración 004 añadió
 *  `created_by`; el tipo de src/lib/types.ts aún no lo trae). */
type HackathonRow = Hackathon & { created_by: string | null };

/** Mensaje legible para un error de Supabase (sin tecnicismos). */
function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : "";
  if (/row-level security|permission denied|not authorized/i.test(msg)) {
    return "No tienes permiso para hacer eso.";
  }
  if (/Failed to fetch|NetworkError|network/i.test(msg)) {
    return "No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.";
  }
  return "Algo falló al guardar. Inténtalo de nuevo.";
}

/** "2026-12-12T10:00:00Z" -> "12 dic 2026". */
function dateLabelOf(iso: string | null): string {
  if (!iso) return "Fecha por definir";
  return fmtDate(iso.slice(0, 10));
}

type LocalHackathon = DemoHackathon & {
  teams: string[];
  results: string;
  status: HackathonAttendanceStatus | null;
  remind: boolean;
};

function toLocal(demo: DemoData | null): LocalHackathon[] {
  return (demo?.hackathons ?? []).map((h) => ({
    ...h,
    teams: [],
    results: "",
    status: h.joined ? "asistire" : null,
    remind: false,
  }));
}

/** Asistencia demo, coherente con el estado local (sin Supabase):
 *  solo yo cuento; si asisto, aparezco como "Tú". */
function localAttendance(h: LocalHackathon): HackathonAttendanceInfo {
  return {
    going: h.status === "asistire" ? 1 : 0,
    interested: h.status === "interesa" ? 1 : 0,
    myStatus: h.status,
    myRemind: h.remind,
    attendees:
      h.status === "asistire"
        ? [{ handle: "tú", displayName: "Tú", avatarColor: "", isMe: true }]
        : [],
    attendeesTotal: h.status === "asistire" ? 1 : 0,
    busy: false,
  };
}

function localToView(h: LocalHackathon): HackathonView & {
  attendance: HackathonAttendanceInfo;
} {
  return {
    id: h.id,
    title: h.name,
    description: h.desc,
    dateLabel: h.date ? fmtDate(h.date) : "Fecha por definir",
    location: h.place,
    url: null,
    mine: !!h.mine,
    joined: h.status === "asistire",
    resultsText: h.results,
    teams: h.teams,
    results: [],
    attendance: localAttendance(h),
  };
}

/** ¿El hackatón ya pasó? Sin fechas, se considera próximo. */
function isPastHackathon(startsAt: string | null, endsAt: string | null): boolean {
  const end = endsAt ?? startsAt;
  if (!end) return false;
  const t = Date.parse(end);
  if (Number.isNaN(t)) return false;
  return t < Date.now();
}

export function HackatonesContent({ demo }: { demo: DemoData | null }) {
  const router = useRouter();
  const { user } = useSessionUser();
  const demoMode = demo !== null;
  const configured = isSupabaseConfigured();
  const online = configured && !demoMode;

  /* ------------------------- Modo demo / local ------------------------- */
  const [localHackathons, setLocalHackathons] = useState<LocalHackathon[]>(
    () => toLocal(demo),
  );

  /* --------------------------- Modo en línea --------------------------- */
  const [serverHackathons, setServerHackathons] = useState<HackathonRow[]>(
    [],
  );
  const [serverResults, setServerResults] = useState<HackathonResult[]>([]);
  const [teamNames, setTeamNames] = useState<Record<string, string>>({});
  const [resultHandles, setResultHandles] = useState<Record<string, string>>(
    {},
  );
  const [myTeams, setMyTeams] = useState<{ id: string; name: string }[]>([]);
  const [serverAttendance, setServerAttendance] = useState<
    HackathonAttendance[]
  >([]);
  const [attendeeProfiles, setAttendeeProfiles] = useState<
    Record<
      string,
      { handle: string; display_name: string; avatar_color: string }
    >
  >({});
  const [attendanceBusy, setAttendanceBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<"proximos" | "mios" | "pasados">(
    "proximos",
  );
  const [loading, setLoading] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [place, setPlace] = useState("");
  const [url, setUrl] = useState("");
  const [desc, setDesc] = useState("");
  const [notice, setNotice] = useState("");

  const loadOnline = useCallback(async () => {
    const supabase = createClient();
    setLoading(true);
    try {
      const { data: hackData, error: hackError } = await supabase
        .from("hackathons")
        .select(
          "id,title,description,starts_at,ends_at,location,url,created_by,created_at,updated_at",
        )
        .order("starts_at", { ascending: false, nullsFirst: false });
      if (hackError) throw hackError;
      const hacks = (hackData ?? []) as HackathonRow[];
      const { data: resData, error: resError } = await supabase
        .from("hackathon_results")
        .select("id,hackathon_id,user_id,team_id,place,prize,created_at")
        .order("created_at", { ascending: false });
      if (resError) throw resError;
      const results = (resData ?? []) as HackathonResult[];
      const { data: teamsData, error: teamsError } = await supabase
        .from("teams")
        .select("id,name");
      if (teamsError) throw teamsError;
      const names: Record<string, string> = {};
      for (const t of (teamsData ?? []) as Pick<Team, "id" | "name">[]) {
        names[t.id] = t.name;
      }
      const userIds = Array.from(new Set(results.map((r) => r.user_id)));
      let handles: Record<string, string> = {};
      if (userIds.length > 0) {
        const { data: profData, error: profError } = await supabase
          .from("profiles_public")
          .select("id,handle")
          .in("id", userIds);
        if (profError) throw profError;
        handles = Object.fromEntries(
          ((profData ?? []) as { id: string; handle: string }[]).map((p) => [
            p.id,
            p.handle,
          ]),
        );
      }
      setServerHackathons(hacks);
      setServerResults(results);
      setTeamNames(names);
      setResultHandles(handles);
    } catch (err) {
      setNotice(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  /* Asistencia en línea: todas las filas de `hackathon_attendance`
     + los perfiles de quienes asisten, para los contadores y la
     lista de asistentes. Se recarga sola por Realtime. */
  const loadAttendance = useCallback(async () => {
    const supabase = createClient();
    try {
      const { data: attData, error: attError } = await supabase
        .from("hackathon_attendance")
        .select("id,hackathon_id,user_id,status,remind,created_at,updated_at")
        .order("created_at", { ascending: true });
      if (attError) throw attError;
      const rows = (attData ?? []) as HackathonAttendance[];
      const userIds = Array.from(new Set(rows.map((r) => r.user_id)));
      let profiles: Record<
        string,
        { handle: string; display_name: string; avatar_color: string }
      > = {};
      if (userIds.length > 0) {
        const { data: profData, error: profError } = await supabase
          .from("profiles_public")
          .select("id,handle,display_name,avatar_color")
          .in("id", userIds);
        if (profError) throw profError;
        profiles = Object.fromEntries(
          (
            (profData ?? []) as {
              id: string;
              handle: string;
              display_name: string;
              avatar_color: string;
            }[]
          ).map((p) => [p.id, p]),
        );
      }
      setServerAttendance(rows);
      setAttendeeProfiles(profiles);
    } catch {
      /* Sin asistencia no se rompe la página: los contadores
         quedan en cero hasta la próxima carga. */
    }
  }, []);

  const loadMyTeams = useCallback(async (userId: string) => {
    const supabase = createClient();
    try {
      const { data: memberData, error: memberError } = await supabase
        .from("team_members")
        .select("team_id")
        .eq("user_id", userId);
      if (memberError) throw memberError;
      const ids = ((memberData ?? []) as { team_id: string }[]).map(
        (m) => m.team_id,
      );
      if (ids.length === 0) {
        setMyTeams([]);
        return;
      }
      const { data: teamsData, error: teamsError } = await supabase
        .from("teams")
        .select("id,name")
        .in("id", ids)
        .order("name", { ascending: true });
      if (teamsError) throw teamsError;
      setMyTeams(
        (teamsData ?? []) as { id: string; name: string }[],
      );
    } catch {
      setMyTeams([]);
    }
  }, []);

  useEffect(() => {
    if (!online) return;
    async function loadInitial() {
      await loadOnline();
      await loadAttendance();
    }
    void loadInitial();
  }, [online, loadOnline, loadAttendance]);

  /* Realtime: cualquier cambio de asistencia (mío o de otros)
     recarga los contadores y las listas. */
  useEffect(() => {
    if (!online) return;
    return subscribeToHackathonAttendance(() => void loadAttendance());
  }, [online, loadAttendance]);

  useEffect(() => {
    if (!online || !user) return;
    const userId = user.id;
    async function loadTeams() {
      await loadMyTeams(userId);
    }
    void loadTeams();
  }, [online, user, loadMyTeams]);

  function requireLogin(): boolean {
    if (!user) {
      router.push("/login?next=/hackatones");
      return false;
    }
    return true;
  }

  /* --------------------- Acciones demo / local --------------------- */
  function setAttendanceLocal(
    id: string,
    status: HackathonAttendanceStatus | null,
  ) {
    setLocalHackathons((prev) =>
      prev.map((h) =>
        h.id === id
          ? {
              ...h,
              status,
              joined: status === "asistire",
              remind: status === "asistire" ? h.remind : false,
            }
          : h,
      ),
    );
    setNotice(
      demoMode
        ? "Asistencia actualizada (solo en esta demostración: no se guarda)."
        : "Asistencia actualizada solo en esta pantalla: sin conexión con el servidor se pierde al recargar.",
    );
  }

  function toggleRemindLocal(id: string) {
    setLocalHackathons((prev) =>
      prev.map((h) =>
        h.id === id && h.status === "asistire"
          ? { ...h, remind: !h.remind }
          : h,
      ),
    );
  }

  function addTeam(id: string, team: string) {
    setLocalHackathons((prev) =>
      prev.map((h) =>
        h.id === id ? { ...h, teams: [...h.teams, team] } : h,
      ),
    );
  }

  function saveResult(id: string, result: string) {
    setLocalHackathons((prev) =>
      prev.map((h) => (h.id === id ? { ...h, results: result.trim() } : h)),
    );
    setNotice(
      demoMode
        ? "Resultado guardado (solo en esta demostración: no se guarda)."
        : "Resultado guardado solo en esta pantalla: sin conexión con el servidor se pierde al recargar.",
    );
  }

  function deleteLocalHackathon(id: string) {
    setLocalHackathons((prev) => prev.filter((h) => h.id !== id));
    setNotice(
      demoMode
        ? "Hackatón eliminado (solo en esta demostración: no se guarda)."
        : "Hackatón eliminado solo en esta pantalla.",
    );
  }

  function createLocalHackathon() {
    const n = name.trim();
    if (!n) {
      setNotice("Ponle nombre al hackatón.");
      return;
    }
    setLocalHackathons((prev) => [
      {
        id: `local-${Date.now()}`,
        name: n,
        date,
        place: place.trim(),
        desc: desc.trim(),
        joined: false,
        mine: true,
        teams: [],
        results: "",
        status: null,
        remind: false,
      },
      ...prev,
    ]);
    setName("");
    setDate("");
    setPlace("");
    setDesc("");
    setShowForm(false);
    setNotice(
      demoMode
        ? "Hackatón guardado (solo en esta demostración: no se guarda)."
        : "Hackatón guardado solo en esta pantalla: sin conexión con el servidor se pierde al recargar.",
    );
  }

  /* ----------------------- Acciones en línea ----------------------- */
  async function createOnlineHackathon() {
    if (!requireLogin() || !user) return;
    const n = name.trim();
    if (!n) {
      setNotice("Ponle nombre al hackatón.");
      return;
    }
    /* La URL del sitio solo puede ser https:// (la BD también lo
       exige con un CHECK, migración 014): un `data:text/html` o
       `javascript:` guardado aquí se renderizaría como enlace para
       todos los usuarios. */
    const rawUrl = url.trim();
    if (rawUrl !== "" && !/^https:\/\//i.test(rawUrl)) {
      setNotice("La URL del hackatón debe empezar por https://.");
      return;
    }
    const supabase = createClient();
    try {
      const { error } = await supabase.from("hackathons").insert({
        title: n,
        description: desc.trim(),
        starts_at: startsAt === "" ? null : new Date(startsAt).toISOString(),
        ends_at: endsAt === "" ? null : new Date(endsAt).toISOString(),
        location: place.trim(),
        url: rawUrl === "" ? null : rawUrl,
        created_by: user.id,
      });
      if (error) throw error;
      setName("");
      setStartsAt("");
      setEndsAt("");
      setPlace("");
      setUrl("");
      setDesc("");
      setShowForm(false);
      setNotice("Hackatón publicado en el servidor.");
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  async function registerOnlineResult(
    hackathonId: string,
    input: { place: number | null; prize: string; teamId: string | null },
  ) {
    if (!requireLogin() || !user) return;
    const supabase = createClient();
    try {
      const { error } = await supabase.from("hackathon_results").insert({
        hackathon_id: hackathonId,
        user_id: user.id,
        team_id: input.teamId,
        place: input.place,
        prize: input.prize === "" ? null : input.prize,
      });
      if (error) throw error;
      setNotice("Tu resultado quedó registrado.");
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  async function deleteOnlineResult(
    _hackathonId: string,
    resultId: string,
  ) {
    const supabase = createClient();
    try {
      const { error } = await supabase
        .from("hackathon_results")
        .delete()
        .eq("id", resultId)
        .eq("user_id", user?.id ?? "");
      if (error) throw error;
      setNotice("Tu resultado se borró.");
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  async function deleteOnlineHackathon(id: string) {
    const supabase = createClient();
    try {
      const { error } = await supabase
        .from("hackathons")
        .delete()
        .eq("id", id)
        .eq("created_by", user?.id ?? "");
      if (error) throw error;
      setNotice("Hackatón eliminado del servidor.");
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  /* Asistencia en línea: una fila por usuario y hackatón. El upsert
     solo manda `status` (sin `remind`): al cambiar de estado no se
     pierde el recordatorio, y al crear la fila `remind` nace en
     false por el valor por defecto de la tabla. */
  async function setAttendanceOnline(
    hackathonId: string,
    status: HackathonAttendanceStatus | null,
  ) {
    if (!requireLogin() || !user) return;
    const supabase = createClient();
    setAttendanceBusy(hackathonId);
    try {
      if (status === null) {
        const { error } = await supabase
          .from("hackathon_attendance")
          .delete()
          .eq("hackathon_id", hackathonId)
          .eq("user_id", user.id);
        if (error) throw error;
        setNotice("Quitaste tu asistencia.");
      } else {
        const { error } = await supabase
          .from("hackathon_attendance")
          .upsert(
            {
              hackathon_id: hackathonId,
              user_id: user.id,
              status,
            },
            { onConflict: "user_id,hackathon_id" },
          );
        if (error) throw error;
        setNotice(
          status === "asistire"
            ? "Confirmaste tu asistencia."
            : "Marcaste que te interesa.",
        );
      }
      await loadAttendance();
    } catch (err) {
      setNotice(friendlyError(err));
    } finally {
      setAttendanceBusy(null);
    }
  }

  async function toggleRemindOnline(hackathonId: string) {
    if (!requireLogin() || !user) return;
    const mine = serverAttendance.find(
      (r) => r.hackathon_id === hackathonId && r.user_id === user.id,
    );
    if (!mine || mine.status !== "asistire") return;
    const supabase = createClient();
    setAttendanceBusy(hackathonId);
    try {
      const { error } = await supabase
        .from("hackathon_attendance")
        .update({ remind: !mine.remind })
        .eq("id", mine.id);
      if (error) throw error;
      setNotice(
        mine.remind
          ? "Recordatorio desactivado."
          : "Te lo recordaremos en “Tus próximos eventos”.",
      );
      await loadAttendance();
    } catch (err) {
      setNotice(friendlyError(err));
    } finally {
      setAttendanceBusy(null);
    }
  }

  /* --------------------------- Vista unida --------------------------- */
  type HackathonViewWithMeta = HackathonView & {
    attendance: HackathonAttendanceInfo;
    startsAt: string | null;
    endsAt: string | null;
  };

  function attendanceInfoFor(hackathonId: string): HackathonAttendanceInfo {
    const rows = serverAttendance.filter(
      (r) => r.hackathon_id === hackathonId,
    );
    const going = rows.filter((r) => r.status === "asistire");
    const interested = rows.filter((r) => r.status === "interesa");
    const mine = rows.find((r) => r.user_id === user?.id);
    return {
      going: going.length,
      interested: interested.length,
      myStatus: mine?.status ?? null,
      myRemind: mine?.remind ?? false,
      attendees: going.slice(0, 8).map((r) => {
        const p = attendeeProfiles[r.user_id];
        return {
          handle: p?.handle ?? "usuario",
          displayName: p?.display_name ?? p?.handle ?? "usuario",
          avatarColor: p?.avatar_color ?? "",
          isMe: r.user_id === user?.id,
        };
      }),
      attendeesTotal: going.length,
      busy: attendanceBusy === hackathonId,
    };
  }

  const onlineViews: HackathonViewWithMeta[] = online
    ? serverHackathons.map((h) => ({
        id: h.id,
        title: h.title,
        description: h.description,
        dateLabel: dateLabelOf(h.starts_at),
        location: h.location,
        url: h.url,
        mine: user?.id === h.created_by,
        joined: false,
        resultsText: "",
        teams: [],
        results: serverResults
          .filter((r) => r.hackathon_id === h.id)
          .map((r) => ({
            id: r.id,
            userHandle: resultHandles[r.user_id] ?? "usuario",
            teamName: r.team_id ? (teamNames[r.team_id] ?? null) : null,
            place: r.place,
            prize: r.prize,
            mine: user?.id === r.user_id,
          })),
        attendance: attendanceInfoFor(h.id),
        startsAt: h.starts_at,
        endsAt: h.ends_at,
      }))
    : [];

  const views: HackathonViewWithMeta[] = online
    ? onlineViews
    : localHackathons.map((h) => ({
        ...localToView(h),
        startsAt: h.date ? h.date : null,
        endsAt: null,
      }));

  const filteredViews = views.filter((v) => {
    if (filter === "mios") return v.attendance.myStatus !== null;
    if (filter === "pasados")
      return isPastHackathon(v.startsAt, v.endsAt);
    return !isPastHackathon(v.startsAt, v.endsAt);
  });

  /* Próximos: el más cercano primero; el resto conserva el orden
     del servidor (más reciente primero). */
  const sortedViews =
    filter === "proximos"
      ? [...filteredViews].sort((a, b) => {
          if (!a.startsAt) return 1;
          if (!b.startsAt) return -1;
          return Date.parse(a.startsAt) - Date.parse(b.startsAt);
        })
      : filteredViews;

  /* Tus próximos eventos: asistirás + recordatorio activado,
     ordenados por fecha (el más cercano primero). */
  const myUpcomingReminders = [...views]
    .filter(
      (v) =>
        v.attendance.myStatus === "asistire" &&
        v.attendance.myRemind &&
        !isPastHackathon(v.startsAt, v.endsAt),
    )
    .sort((a, b) => {
      if (!a.startsAt) return 1;
      if (!b.startsAt) return -1;
      return Date.parse(a.startsAt) - Date.parse(b.startsAt);
    });

  function createHackathon() {
    if (online) void createOnlineHackathon();
    else createLocalHackathon();
  }

  return (
    <>
      <SectionHeader
        title="Hackatones"
        desc="Explora, inscríbete y lleva tus equipos y resultados en un solo lugar."
        actions={
          <Button variant="accent" ariaExpanded={showForm} onClick={() => setShowForm((v) => !v)}>
            + Nuevo hackatón
          </Button>
        }
      />
      {!online ? <BackendNotice /> : null}
      {notice ? <div className="notice" role="status">{notice}</div> : null}

      {showForm ? (
        <div className="card">
          <label htmlFor="hName">Nombre del hackatón *</label>
          <input
            id="hName"
            type="text"
            maxLength={70}
            placeholder="Ej. Hackatón CDMX 2026"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {online ? (
            <>
              <label htmlFor="hStarts">Inicio</label>
              <input
                id="hStarts"
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
              />
              <label htmlFor="hEnds">Fin</label>
              <input
                id="hEnds"
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
              />
            </>
          ) : (
            <>
              <label htmlFor="hDate">Fecha</label>
              <input
                id="hDate"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </>
          )}
          <label htmlFor="hPlace">Lugar o modalidad</label>
          <input
            id="hPlace"
            type="text"
            maxLength={60}
            placeholder="Ej. Presencial en Puebla / En línea"
            value={place}
            onChange={(e) => setPlace(e.target.value)}
          />
          {online ? (
            <>
              <label htmlFor="hUrl">Sitio web (opcional)</label>
              <input
                id="hUrl"
                type="url"
                maxLength={200}
                placeholder="https://…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </>
          ) : null}
          <label htmlFor="hDesc">Descripción</label>
          <textarea
            id="hDesc"
            maxLength={300}
            placeholder="Duración, temas, premios…"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
          <div className="form-actions">
            <Button onClick={createHackathon}>Guardar hackatón</Button>
          </div>
        </div>
      ) : null}

      <div
        style={{
          display: "flex",
          gap: ".5rem",
          flexWrap: "wrap",
          marginBottom: "1rem",
        }}
        role="group"
        aria-label="Filtrar hackatones"
      >
        <Button
          size="small"
          variant={filter === "proximos" ? "accent" : "ghost"}
          ariaPressed={filter === "proximos"}
          onClick={() => setFilter("proximos")}
        >
          Próximos
        </Button>
        <Button
          size="small"
          variant={filter === "mios" ? "accent" : "ghost"}
          ariaPressed={filter === "mios"}
          onClick={() => setFilter("mios")}
        >
          Mis eventos
        </Button>
        <Button
          size="small"
          variant={filter === "pasados" ? "accent" : "ghost"}
          ariaPressed={filter === "pasados"}
          onClick={() => setFilter("pasados")}
        >
          Pasados
        </Button>
      </div>

      {myUpcomingReminders.length > 0 ? (
        <div className="card">
          <h3 style={{ fontSize: "1rem", margin: "0 0 .5rem" }}>
            Tus próximos eventos
          </h3>
          <p className="hint" style={{ margin: "0 0 .5rem" }}>
            Hackatones a los que asistirás y con recordatorio activado.
          </p>
          {myUpcomingReminders.map((h) => {
            const days = daysUntilLabel(h.startsAt);
            return (
              <div
                key={h.id}
                style={{
                  display: "flex",
                  gap: ".6rem",
                  alignItems: "center",
                  padding: ".45rem 0",
                  borderTop: "1px solid var(--border)",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ fontSize: ".95rem" }}>{h.title}</b>
                  <div style={{ color: "var(--muted)", fontSize: ".85rem" }}>
                    {h.dateLabel}
                    {h.location ? ` · ${h.location}` : ""}
                  </div>
                </div>
                {days ? <span className="tag accent">{days}</span> : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {online && loading && views.length === 0 ? (
        <p className="hint" role="status">Cargando hackatones…</p>
      ) : sortedViews.length === 0 ? (
        <EmptyState
          icon="🏆"
          title={
            filter === "mios"
              ? "No tienes eventos todavía"
              : filter === "pasados"
                ? "Aún no hay hackatones pasados"
                : "Aún no hay hackatones"
          }
          text={
            filter === "mios"
              ? "Cuando confirmes asistencia o interés en un hackatón, aparecerá aquí."
              : filter === "pasados"
                ? "Cuando un hackatón termine, quedará aquí con sus resultados."
                : "Aquí llevarás los hackatones que organices o en los que participes: asistencia, tu equipo y el resultado final, todo en su tarjeta."
          }
          action={
            filter === "proximos"
              ? { label: "Publicar un hackatón", onClick: () => setShowForm(true) }
              : { label: "Ver próximos", onClick: () => setFilter("proximos") }
          }
          secondaryAction={
            filter === "proximos"
              ? { label: "Buscar equipo", href: "/equipos" }
              : { label: "Publicar un hackatón", onClick: () => setShowForm(true) }
          }
        />
      ) : (
        sortedViews.map((h) => (
          <HackathonCard
            key={h.id}
            hackathon={h}
            mode={online ? "online" : "demo"}
            onAddTeam={online ? undefined : addTeam}
            onSaveResult={online ? undefined : saveResult}
            onDelete={online ? deleteOnlineHackathon : deleteLocalHackathon}
            loggedIn={online ? !!user : true}
            myTeams={myTeams}
            onRegisterResult={online ? registerOnlineResult : undefined}
            onDeleteResult={online ? deleteOnlineResult : undefined}
            attendance={h.attendance}
            onSetAttendance={
              online ? setAttendanceOnline : setAttendanceLocal
            }
            onToggleRemind={
              online ? toggleRemindOnline : toggleRemindLocal
            }
          />
        ))
      )}
    </>
  );
}
