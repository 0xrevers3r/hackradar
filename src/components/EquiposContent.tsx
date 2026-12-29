/* Equipos: crear y buscar equipos, administrar miembros con roles y
   habilidades.
   En línea (Supabase, con anon key y RLS): lectura pública de
   `teams` y `team_members`; crear equipo, unirse, salir, agregar por
   handle, cambiar roles y borrar exigen sesión (si no la hay, se
   redirige a /login?next=/equipos). El creador queda como líder.
   Sin conexión con el servidor, las acciones avisan que nada se guarda.
   En demo: equipo 0xReversers. */

"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, EmptyState, SectionHeader } from "@/components/ui";
import { BackendNotice } from "@/components/BackendNotice";
import { TeamCard, type TeamMemberView, type TeamView } from "@/components/TeamCard";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import type { DemoData, DemoTeam } from "@/lib/demo";
import type { Team, TeamMember } from "@/lib/types";

interface MemberProfile {
  id: string;
  handle: string;
  display_name: string;
  avatar_color: string;
  skills: string[];
}

/** Mensaje legible para un error de Supabase (sin tecnicismos). */
function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : "";
  if (/row-level security|permission denied|not authorized/i.test(msg)) {
    return "No tienes permiso para hacer eso.";
  }
  if (/duplicate key|already exists/i.test(msg)) {
    return "Esa persona ya es miembro del equipo.";
  }
  if (/Failed to fetch|NetworkError|network/i.test(msg)) {
    return "No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.";
  }
  return "Algo falló al guardar. Inténtalo de nuevo.";
}

/** DemoTeam -> vista que entiende TeamCard (sin cambios visuales). */
function demoTeamToView(t: DemoTeam): TeamView {
  return {
    id: t.id,
    name: t.name,
    description: t.desc,
    looking: t.looking,
    mine: t.mine,
    isMember: t.mine,
    canJoin: false,
    members: t.members.map((m, i) => ({
      key: `local-${i}`,
      name: m.name,
      handle: "",
      roleLabel: m.role,
      roleValue:
        m.role === "Líder" || m.role === "Capitán" ? "lider" : "miembro",
      skills: m.skills,
      color: "",
      isMe: false,
    })),
  };
}

export function EquiposContent({ demo }: { demo: DemoData | null }) {
  const router = useRouter();
  const { user } = useSessionUser();
  const demoMode = demo !== null;
  const configured = isSupabaseConfigured();
  const online = configured && !demoMode;

  /* ------------------------- Modo demo / local ------------------------- */
  const [localTeams, setLocalTeams] = useState<DemoTeam[]>(
    demo?.teams ?? [],
  );

  /* --------------------------- Modo en línea --------------------------- */
  const [serverTeams, setServerTeams] = useState<Team[]>([]);
  const [serverMembers, setServerMembers] = useState<TeamMember[]>([]);
  const [profiles, setProfiles] = useState<Record<string, MemberProfile>>({});
  const [loading, setLoading] = useState(false);

  const [query, setQuery] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [looking, setLooking] = useState(false);
  const [notice, setNotice] = useState("");

  const loadOnline = useCallback(async () => {
    const supabase = createClient();
    setLoading(true);
    try {
      const { data: teamsData, error: teamsError } = await supabase
        .from("teams")
        .select("id,name,description,created_by,created_at,updated_at")
        .order("created_at", { ascending: false });
      if (teamsError) throw teamsError;
      const teams = (teamsData ?? []) as Team[];
      const teamIds = teams.map((t) => t.id);
      let members: TeamMember[] = [];
      if (teamIds.length > 0) {
        const { data: membersData, error: membersError } = await supabase
          .from("team_members")
          .select("id,team_id,user_id,role,joined_at")
          .in("team_id", teamIds)
          .order("joined_at", { ascending: true });
        if (membersError) throw membersError;
        members = (membersData ?? []) as TeamMember[];
      }
      const userIds = Array.from(
        new Set([
          ...members.map((m) => m.user_id),
          ...teams.map((t) => t.created_by),
        ]),
      );
      let byId: Record<string, MemberProfile> = {};
      if (userIds.length > 0) {
        const { data: profilesData, error: profilesError } = await supabase
          .from("profiles_public")
          .select("id,handle,display_name,avatar_color,skills")
          .in("id", userIds);
        if (profilesError) throw profilesError;
        byId = Object.fromEntries(
          ((profilesData ?? []) as MemberProfile[]).map((p) => [p.id, p]),
        );
      }
      setServerTeams(teams);
      setServerMembers(members);
      setProfiles(byId);
    } catch (err) {
      setNotice(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!online) return;
    async function loadInitial() {
      await loadOnline();
    }
    void loadInitial();
  }, [online, loadOnline]);

  function requireLogin(): boolean {
    if (!user) {
      router.push("/login?next=/equipos");
      return false;
    }
    return true;
  }

  /* --------------------- Acciones demo / local --------------------- */
  function createLocalTeam() {
    const n = name.trim();
    if (!n) {
      setNotice("El equipo necesita nombre.");
      return;
    }
    setLocalTeams((prev) => [
      {
        id: `local-${Date.now()}`,
        name: n,
        desc: desc.trim(),
        looking,
        mine: true,
        members: [],
      },
      ...prev,
    ]);
    setName("");
    setDesc("");
    setLooking(false);
    setShowForm(false);
    setNotice(
      demoMode
        ? "Equipo creado (solo en esta demostración: no se guarda)."
        : "Equipo creado solo en esta pantalla: sin conexión con el servidor se pierde al recargar.",
    );
  }

  function addLocalMember(
    teamId: string,
    member: { name: string; role: string; skills: string[] },
  ) {
    setLocalTeams((prev) =>
      prev.map((t) =>
        t.id === teamId ? { ...t, members: [...t.members, member] } : t,
      ),
    );
    setNotice(
      demoMode
        ? "Miembro agregado (solo en esta demostración: no se guarda)."
        : "Miembro agregado solo en esta pantalla: sin conexión con el servidor se pierde al recargar.",
    );
  }

  function removeLocalMember(teamId: string, key: string) {
    const index = parseInt(key.replace("local-", ""), 10);
    if (Number.isNaN(index)) return;
    setLocalTeams((prev) =>
      prev.map((t) =>
        t.id === teamId
          ? { ...t, members: t.members.filter((_, i) => i !== index) }
          : t,
      ),
    );
  }

  function deleteLocalTeam(teamId: string) {
    setLocalTeams((prev) => prev.filter((t) => t.id !== teamId));
    setNotice(
      demoMode
        ? "Equipo eliminado (solo en esta demostración: no se guarda)."
        : "Equipo eliminado solo en esta pantalla.",
    );
  }

  /* ----------------------- Acciones en línea ----------------------- */
  async function createOnlineTeam() {
    if (!requireLogin() || !user) return;
    const n = name.trim();
    if (!n) {
      setNotice("El equipo necesita nombre.");
      return;
    }
    const supabase = createClient();
    try {
      const { data: teamData, error: teamError } = await supabase
        .from("teams")
        .insert({ name: n, description: desc.trim(), created_by: user.id })
        .select("id")
        .single();
      if (teamError) throw teamError;
      const teamId = (teamData as { id: string }).id;
      const { error: memberError } = await supabase
        .from("team_members")
        .insert({ team_id: teamId, user_id: user.id, role: "lider" });
      if (memberError) throw memberError;
      setName("");
      setDesc("");
      setShowForm(false);
      setNotice("Equipo creado y guardado en el servidor. Eres su líder.");
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  async function joinTeam(teamId: string) {
    if (!requireLogin() || !user) return;
    const supabase = createClient();
    try {
      const { error } = await supabase
        .from("team_members")
        .insert({ team_id: teamId, user_id: user.id, role: "miembro" });
      if (error) throw error;
      setNotice("Te uniste al equipo.");
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  async function leaveTeam(teamId: string) {
    if (!user) return;
    const supabase = createClient();
    try {
      const { error } = await supabase
        .from("team_members")
        .delete()
        .eq("team_id", teamId)
        .eq("user_id", user.id);
      if (error) throw error;
      setNotice("Saliste del equipo.");
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  async function removeOnlineMember(teamId: string, memberKey: string) {
    const supabase = createClient();
    try {
      const { error } = await supabase
        .from("team_members")
        .delete()
        .eq("id", memberKey)
        .eq("team_id", teamId);
      if (error) throw error;
      setNotice("Miembro quitado del equipo.");
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  async function setOnlineRole(
    teamId: string,
    memberKey: string,
    role: "lider" | "miembro",
  ) {
    const supabase = createClient();
    try {
      const { error } = await supabase
        .from("team_members")
        .update({ role })
        .eq("id", memberKey)
        .eq("team_id", teamId);
      if (error) throw error;
      setNotice(
        role === "lider"
          ? "Esa persona ahora es líder del equipo."
          : "Esa persona ahora es miembro del equipo.",
      );
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  async function addOnlineMemberByHandle(
    teamId: string,
    handle: string,
    role: "lider" | "miembro",
  ) {
    if (!user) return;
    const supabase = createClient();
    try {
      const clean = handle.trim().replace(/^@/, "").toLowerCase();
      const { data: found, error: findError } = await supabase
        .from("profiles_public")
        .select("id,handle")
        .eq("handle", clean)
        .maybeSingle();
      if (findError) throw findError;
      if (!found) {
        setNotice(`No existe ningún usuario con el handle @${clean}.`);
        return;
      }
      const { error } = await supabase.from("team_members").insert({
        team_id: teamId,
        user_id: (found as { id: string }).id,
        role,
      });
      if (error) throw error;
      setNotice(`@${clean} se agregó al equipo.`);
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  async function deleteOnlineTeam(teamId: string) {
    const supabase = createClient();
    try {
      const { error } = await supabase.from("teams").delete().eq("id", teamId);
      if (error) throw error;
      setNotice("Equipo eliminado del servidor.");
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  /* --------------------------- Vista unida --------------------------- */
  const onlineViews: TeamView[] = online
    ? serverTeams.map((t) => {
        const members: TeamMemberView[] = serverMembers
          .filter((m) => m.team_id === t.id)
          .map((m) => {
            const p = profiles[m.user_id];
            return {
              key: m.id,
              name: p?.display_name || p?.handle || "Usuario",
              handle: p?.handle ?? "",
              roleLabel: m.role === "lider" ? "Líder" : "Miembro",
              roleValue: m.role,
              skills: Array.isArray(p?.skills) ? p.skills : [],
              color: p?.avatar_color ?? "",
              isMe: user?.id === m.user_id,
            };
          });
        return {
          id: t.id,
          name: t.name,
          description: t.description,
          looking: false,
          mine: user?.id === t.created_by,
          isMember: members.some((m) => m.isMe),
          canJoin: !!user && !members.some((m) => m.isMe),
          members,
        };
      })
    : [];

  const views: TeamView[] = online
    ? onlineViews
    : localTeams.map(demoTeamToView);

  const q = query.trim().toLowerCase();
  const shown = views.filter((t) => {
    if (!q) return true;
    const hay = (
      t.name +
      " " +
      t.description +
      " " +
      t.members
        .map((m) => `${m.name} ${m.handle} ${m.roleLabel} ${m.skills.join(" ")}`)
        .join(" ")
    ).toLowerCase();
    return hay.includes(q);
  });

  function createTeam() {
    if (online) void createOnlineTeam();
    else createLocalTeam();
  }

  return (
    <>
      <SectionHeader
        title="Equipos"
        desc="Crea y busca equipos: miembros, roles y habilidades."
        actions={
          <Button variant="accent" ariaExpanded={showForm} onClick={() => setShowForm((v) => !v)}>
            + Crear equipo
          </Button>
        }
      />
      {!online ? <BackendNotice /> : null}
      {notice ? <div className="notice" role="status">{notice}</div> : null}

      <div className="card">
        {showForm ? (
          <>
            <label htmlFor="tName">Nombre del equipo *</label>
            <input
              id="tName"
              type="text"
              maxLength={50}
              placeholder="Ej. NullByte"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <label htmlFor="tDesc">Descripción</label>
            <textarea
              id="tDesc"
              maxLength={300}
              placeholder="En qué compiten, qué buscan, cómo trabajan…"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
            {!online ? (
              <label
                style={{
                  display: "flex",
                  gap: ".5rem",
                  alignItems: "center",
                  fontWeight: 600,
                }}
              >
                <input
                  type="checkbox"
                  checked={looking}
                  onChange={(e) => setLooking(e.target.checked)}
                  style={{ width: "1.5rem", height: "1.5rem" }}
                />
                Estamos buscando integrantes
              </label>
            ) : null}
            <div className="form-actions">
              <Button onClick={createTeam}>Crear equipo</Button>
            </div>
          </>
        ) : null}
        <label htmlFor="teamSearch">Buscar equipo o habilidad</label>
        <input
          id="teamSearch"
          type="search"
          placeholder="Ej. forense, web, nombre del equipo…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {online && loading && views.length === 0 ? (
        <p className="hint" role="status">Cargando equipos…</p>
      ) : views.length === 0 ? (
        <EmptyState
          icon="🛡️"
          title="Aún no hay equipos"
          text="Crea el tuyo o registra el de tu comunidad: miembros, roles y habilidades en una sola tarjeta, para que todos sepan quién sabe hacer qué."
          action={{ label: "Crear mi equipo", onClick: () => setShowForm(true) }}
          secondaryAction={{ label: "Ver hackatones", href: "/hackatones" }}
        />
      ) : shown.length === 0 ? (
        <EmptyState
          icon="🔍"
          title="Nada coincide con tu búsqueda"
          text="Prueba con otra palabra: un rol (web, forense), una habilidad o el nombre del equipo."
          action={{ label: "Limpiar búsqueda", onClick: () => setQuery("") }}
        />
      ) : (
        <div className="card-grid">
          {shown.map((t) => (
            <TeamCard
              key={t.id}
              team={t}
              mode={online ? "online" : "demo"}
              onJoin={online ? joinTeam : undefined}
              onLeave={online ? leaveTeam : undefined}
              onRemoveMember={online ? removeOnlineMember : removeLocalMember}
              onSetRole={online ? setOnlineRole : undefined}
              onAddMember={online ? undefined : addLocalMember}
              onAddMemberByHandle={online ? addOnlineMemberByHandle : undefined}
              onDelete={online ? deleteOnlineTeam : deleteLocalTeam}
            />
          ))}
        </div>
      )}
    </>
  );
}
