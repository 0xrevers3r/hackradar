"use client";

import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useDemoMode } from "@/lib/demo-mode";
import {
  isSupabaseConfigured,
  loginHref,
  streakFromActivityDays,
} from "@/components/localProfile";
import {
  getTrainingClient,
  levelDbToLabel,
  levelLabelToDb,
  loadTrainingActivityDates,
  loadTrainingBadges,
  loadTrainingTaskProgress,
  loadTrainingLessons,
  loadTrainingProfile,
  loadTrainingProgress,
  saveTrainingProfile,
  submitTrainingCommand,
  todayMexicoCity,
  type TrainingBadge,
  type TrainingLesson,
  type TrainingProgressRow,
} from "@/lib/training";
import type { Lab } from "@/lib/training-demo";
import { CaseLesson } from "@/components/training/CaseLesson";
import { Icon } from "@/components/Icon";

type Level = "Principiante" | "Intermedio" | "Avanzado" | "Experto";
/* Los ids de objetivo son los mismos en la UI y en `training_profiles`. */
type Goal = "linux" | "web" | "forense" | "certificaciones";
type LearningState = {
  level: Level | null;
  goals: Goal[];
  completed: string[];
  streak: number;
  lastCompletedDate: string | null;
};

/* Ids de los laboratorios de ejemplo (sin respuestas): para validar
   el progreso guardado y arrancar la selección sin cargar el módulo
   de demo. Los comandos esperados viven en `src/lib/training-demo.ts`
   y solo se cargan con import dinámico (ver `demoLabs` abajo). */
const DEMO_LAB_IDS = [
  "caso-heartbleed",
  "caso-shellshock",
  "caso-log4shell",
  "caso-eternalblue",
  "linux-basics",
  "git-review",
  "log4shell-review",
  "apache-review",
  "moveit-review",
];

/** Laboratorio vacío mientras carga el material de demo/local. */
const EMPTY_LAB: Lab = {
  id: "",
  title: "",
  category: "",
  level: "Principiante",
  duration: "",
  objective: "",
  commands: [],
};

type TerminalEntry = {
  command: string;
  output: string;
  accepted: boolean;
};

const STORAGE_KEY = "hackradar-learning-v1";
const STORAGE_UNAVAILABLE = "__hackradar_storage_unavailable__";
const LEVELS: Level[] = ["Principiante", "Intermedio", "Avanzado", "Experto"];
const GOALS: { id: Goal; label: string }[] = [
  { id: "linux", label: "Linux y terminal" },
  { id: "web", label: "Seguridad web y CTF" },
  { id: "forense", label: "Forense y análisis" },
  { id: "certificaciones", label: "Certificaciones" },
];

const EMPTY_STATE: LearningState = {
  level: null,
  goals: [],
  completed: [],
  streak: 0,
  lastCompletedDate: null,
};



const GOAL_BY_CATEGORY: Record<string, Goal> = {
  Linux: "linux",
  Git: "forense",
  "CVE · Aplicaciones": "web",
  "CVE · Servidores web": "web",
  "CVE · Transferencia de archivos": "forense",
};

/* Lección del servidor → forma que pinta la UI. Los comandos
   esperados NO vienen del servidor (la vista pública no los trae):
   `commands` solo marca cuántos pasos tiene la lección; la
   validación de cada comando la hace la API. */
function lessonToLab(lesson: TrainingLesson): Lab {
  return {
    id: lesson.id,
    title: lesson.title,
    category: lesson.category,
    level: levelDbToLabel(lesson.level) ?? "Principiante",
    duration: `${lesson.duration_minutes} min`,
    objective: lesson.objective,
    commands: Array.from({ length: lesson.total_steps }, () => ({
      command: "",
      output: "",
    })),
    hints: lesson.hints,
    report: lesson.cve_report ?? undefined,
    courseId: lesson.course_id,
    topic: lesson.topic || lesson.category,
    slug: lesson.slug,
  };
}

let cachedSnapshot: string | null = null;
const learningSubscribers = new Set<() => void>();

function getLearningSnapshot() {
  if (cachedSnapshot !== null) return cachedSnapshot;
  try {
    cachedSnapshot = localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    cachedSnapshot = STORAGE_UNAVAILABLE;
  }
  return cachedSnapshot;
}

function subscribeToLearning(listener: () => void) {
  learningSubscribers.add(listener);
  const onStorage = () => {
    cachedSnapshot = null;
    for (const subscriber of learningSubscribers) subscriber();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    learningSubscribers.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function publishLearningState(next: LearningState) {
  const snapshot = JSON.stringify(next);
  cachedSnapshot = snapshot;
  let saved = true;
  try {
    localStorage.setItem(STORAGE_KEY, snapshot);
  } catch {
    saved = false;
  }
  for (const subscriber of learningSubscribers) subscriber();
  return saved;
}

function isLevel(value: unknown): value is Level {
  return typeof value === "string" && LEVELS.includes(value as Level);
}

function todayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function previousDayKey(key: string) {
  const date = new Date(`${key}T12:00:00`);
  date.setDate(date.getDate() - 1);
  return todayKey(date);
}

function parseLearningState(value: unknown): LearningState | null {
  if (!value || typeof value !== "object") return null;
  const stored = value as Record<string, unknown>;
  if (
    stored.level !== null &&
    stored.level !== undefined &&
    !isLevel(stored.level)
  ) {
    return null;
  }
  if (!Array.isArray(stored.goals) || !Array.isArray(stored.completed)) {
    return null;
  }
  const goals = stored.goals.filter((goal): goal is Goal =>
    GOALS.some((item) => item.id === goal),
  );
  const completed = stored.completed.filter(
    (id): id is string =>
      typeof id === "string" && DEMO_LAB_IDS.includes(id),
  );
  return {
    level: isLevel(stored.level) ? stored.level : null,
    goals,
    completed,
    streak:
      typeof stored.streak === "number" && Number.isFinite(stored.streak)
        ? Math.max(0, Math.floor(stored.streak))
        : 0,
    lastCompletedDate:
      typeof stored.lastCompletedDate === "string"
        ? stored.lastCompletedDate
        : null,
  };
}

export function TrainingHub() {
  const snapshot = useSyncExternalStore(
    subscribeToLearning,
    getLearningSnapshot,
    () => "",
  );
  const learning = useMemo(() => {
    if (!snapshot || snapshot === STORAGE_UNAVAILABLE) return EMPTY_STATE;
    try {
      return parseLearningState(JSON.parse(snapshot) as unknown) ?? EMPTY_STATE;
    } catch {
      return EMPTY_STATE;
    }
  }, [snapshot]);
  const [draftLevel, setDraftLevel] = useState<Level>("Principiante");
  const [draftGoals, setDraftGoals] = useState<Goal[]>(["web"]);
  const [profileEditing, setProfileEditing] = useState<boolean | null>(null);
  const [writeWarning, setWriteWarning] = useState("");
  const [selectedIdState, setSelectedId] = useState(DEMO_LAB_IDS[0]);
  const [selectionTouched, setSelectionTouched] = useState(false);
  const [terminalInput, setTerminalInput] = useState("");
  const [terminalEntries, setTerminalEntries] = useState<TerminalEntry[]>([]);

  /* Modo de datos: demo (?demo=1) manda sobre todo; con proyecto
     Supabase configurado el contenido, el progreso y la racha viven
     en el servidor (ver src/lib/training.ts); sin proyecto, todo
     sigue en localStorage como antes. */
  const isDemo = useDemoMode();
  const [configured] = useState(() => isSupabaseConfigured());
  const mode = isDemo ? "demo" : configured ? "server" : "local";
  const [serverLoading, setServerLoading] = useState(mode === "server");
  const [serverError, setServerError] = useState("");
  const [serverUserId, setServerUserId] = useState<string | null>(null);
  const [serverLessons, setServerLessons] = useState<TrainingLesson[]>([]);
  const [serverProgress, setServerProgress] = useState<
    Record<string, TrainingProgressRow>
  >({});
  const [serverProfile, setServerProfile] = useState<{
    level: Level | null;
    goals: Goal[];
  } | null>(null);
  const [activityDates, setActivityDates] = useState<string[]>([]);
  const [taskProgress, setTaskProgress] = useState<Record<string, string[]>>({});
  const [badges, setBadges] = useState<TrainingBadge[]>([]);
  const [demoCase, setDemoCase] = useState<unknown>(null);
  const [commandError, setCommandError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [levelFilter, setLevelFilter] = useState<"Todos" | Level>("Todos");
  const [topicFilter, setTopicFilter] = useState("Todos");
  const [reloadKey, setReloadKey] = useState(0);
  const searchParams = useSearchParams();
  const requestedLesson = searchParams.get("leccion");

  /* Modo servidor: cursos y lecciones desde Supabase (vista pública,
     sin comandos esperados), progreso, perfil de aprendizaje y días
     de actividad. Sin sesión no se lee nada: la pantalla pide entrar. */
  useEffect(() => {
    if (mode !== "server") return;
    let cancelled = false;
    (async () => {
      setServerLoading(true);
      setServerError("");
      try {
        const supabase = getTrainingClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (cancelled) return;
        if (!user) {
          setServerUserId(null);
          return;
        }
        setServerUserId(user.id);
        const [lessons, progress, profile, dates, tasks, userBadges] =
          await Promise.all([
            loadTrainingLessons(supabase),
            loadTrainingProgress(supabase, user.id),
            loadTrainingProfile(supabase, user.id),
            loadTrainingActivityDates(supabase, user.id),
            loadTrainingTaskProgress(supabase, user.id),
            loadTrainingBadges(supabase, user.id),
          ]);
        setTaskProgress(tasks);
        setBadges(userBadges);
        if (cancelled) return;
        setServerLessons(lessons);
        setServerProgress(progress);
        if (profile) {
          const level = levelDbToLabel(profile.level);
          const goals = profile.goals.filter((goal): goal is Goal =>
            GOALS.some((item) => item.id === goal),
          );
          setServerProfile({ level, goals });
          /* El formulario de ruta arranca con el perfil del servidor. */
          setDraftLevel(level ?? "Principiante");
          setDraftGoals(goals.length ? goals : ["web"]);
        }
        setActivityDates(dates);
        if (lessons.length > 0) {
          setSelectedId((current) =>
            lessons.some((lesson) => lesson.id === current)
              ? current
              : lessons[0].id,
          );
        }
      } catch (e) {
        if (!cancelled) {
          setServerError(
            e instanceof Error
              ? e.message
              : "No se pudo cargar el contenido del servidor.",
          );
        }
      } finally {
        if (!cancelled) setServerLoading(false);
      }
    })().catch(() => {
      if (!cancelled) {
        setServerError("No se pudo cargar el contenido del servidor.");
        setServerLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode, reloadKey]);

  /* Material de ejemplo (demo/local): se carga con import dinámico
     SOLO cuando el modo no es servidor. El módulo
     `src/lib/training-demo.ts` contiene los comandos esperados de
     los laboratorios de ejemplo: si se importara de forma estática,
     las respuestas irían en el bundle de producción y cualquiera
     las leería en DevTools. En modo servidor nunca se pide este
     chunk: las respuestas solo las conoce el servidor. */
  const [demoLabs, setDemoLabs] = useState<Lab[] | null>(null);
  useEffect(() => {
    if (mode === "server") return;
    let alive = true;
    void import("@/lib/training-demo")
      .then((m) => {
        if (alive) {
          setDemoLabs(m.LABS);
          setDemoCase(m.DEMO_CASES);
        }
      })
      .catch(() => {
        if (alive) setDemoLabs([]);
      });
    return () => {
      alive = false;
    };
  }, [mode]);

  /* Laboratorios según el modo: del servidor o el material fijo
     (demo y local). El material fijo sigue siendo el mismo de antes.
     La lista de demo se memoiza: sin esto, `demoLabs ?? []` crearía
     un array nuevo en cada render y los `useMemo` que dependen de
     `labs` se recalcularían siempre. */
  const serverLabs = useMemo(
    () => serverLessons.map(lessonToLab),
    [serverLessons],
  );
  const demoLabsList = useMemo(() => demoLabs ?? [], [demoLabs]);
  const labs = mode === "server" ? serverLabs : demoLabsList;
  const serverCompletedIds = useMemo(
    () =>
      Object.values(serverProgress)
        .filter((row) => row.status === "completado")
        .map((row) => row.lesson_id),
    [serverProgress],
  );
  const completedIds =
    mode === "server" ? serverCompletedIds : learning.completed;
  const profileLevel =
    mode === "server" ? (serverProfile?.level ?? null) : learning.level;
  const profileGoals =
    mode === "server" ? (serverProfile?.goals ?? []) : learning.goals;
  /* Racha del servidor: días consecutivos en `activity_days`
     (estudiar no da XP; la racha es actividad verificada). */
  const serverStreak = useMemo(
    () => streakFromActivityDays(activityDates),
    [activityDates],
  );
  const streak = mode === "server" ? serverStreak.count : learning.streak;
  const completedToday =
    mode === "server"
      ? activityDates.includes(todayMexicoCity())
      : learning.lastCompletedDate === todayKey();
  const editingProfile = profileEditing ?? !profileLevel;
  /* Orden bloqueante (solo servidor): la lección N+1 no se abre sin
     completar la N. En demo/local todas están abiertas, como antes. */
  const lockedIds = useMemo(() => {
    if (mode !== "server") return new Set<string>();
    const locked = new Set<string>();
    for (let i = 1; i < labs.length; i++) {
      if (
        labs[i].courseId &&
        labs[i].courseId === labs[i - 1].courseId &&
        !completedIds.includes(labs[i - 1].id)
      ) {
        locked.add(labs[i].id);
      }
    }
    return locked;
  }, [mode, labs, completedIds]);

  /* Enlace directo ?leccion=<slug>: Inicio manda aquí al caso en
     curso o siguiente. Hasta que la persona elija otra tarjeta, la
     selección efectiva es la pedida si existe y no está bloqueada. */
  const requestedTarget = requestedLesson
    ? labs.find(
        (lab) => lab.slug === requestedLesson || lab.id === requestedLesson,
      )
    : undefined;
  const selectedId =
    !selectionTouched && requestedTarget && !lockedIds.has(requestedTarget.id)
      ? requestedTarget.id
      : selectedIdState;
  const selectedLab = labs.find((lab) => lab.id === selectedId) ?? EMPTY_LAB;
  /* En el servidor el paso actual lo decide el progreso guardado,
     no las entradas de esta sesión. */
  const currentStep =
    mode === "server"
      ? (serverProgress[selectedLab.id]?.steps_completed ?? 0)
      : terminalEntries.filter((entry) => entry.accepted).length;
  const selectedIsComplete =
    mode === "server"
      ? serverProgress[selectedLab.id]?.status === "completado" ||
        currentStep >= selectedLab.commands.length
      : currentStep >= selectedLab.commands.length ||
        learning.completed.includes(selectedLab.id);
  const completedCount = completedIds.length;
  const recommendedLevel = profileLevel ?? "Principiante";
  function persist(next: LearningState) {
    const saved = publishLearningState(next);
    setWriteWarning(
      saved
        ? ""
        : "No se pudo guardar en este dispositivo. El avance se perderá al cerrar la página.",
    );
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === "server") {
      if (!serverUserId) return;
      try {
        await saveTrainingProfile(
          getTrainingClient(),
          serverUserId,
          draftLevel,
          draftGoals,
        );
        setServerProfile({ level: draftLevel, goals: draftGoals });
        setServerError("");
        setProfileEditing(false);
      } catch (e) {
        setServerError(
          e instanceof Error ? e.message : "No se pudo guardar tu ruta.",
        );
      }
      return;
    }
    persist({ ...learning, level: draftLevel, goals: draftGoals });
    setProfileEditing(false);
  }

  function toggleGoal(goal: Goal) {
    setDraftGoals((current) =>
      current.includes(goal)
        ? current.filter((item) => item !== goal)
        : [...current, goal],
    );
  }

  function completeLab(id: string) {
    if (learning.completed.includes(id)) return;
    const today = todayKey();
    const streak =
      learning.lastCompletedDate === today
        ? learning.streak
        : learning.lastCompletedDate === previousDayKey(today)
          ? learning.streak + 1
          : 1;
    persist({
      ...learning,
      completed: [...learning.completed, id],
      streak,
      lastCompletedDate: today,
    });
  }

  function selectLab(id: string) {
    if (lockedIds.has(id)) return;
    const lab = labs.find((item) => item.id === id);
    if (!lab) return;
    setSelectedId(id);
    setSelectionTouched(true);
    setTerminalEntries([]);
    setTerminalInput("");
    setCommandError("");
    window.requestAnimationFrame(() => {
      document
        .getElementById("lab-terminal")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  /* Modo servidor: el comando se valida en la API y solo el servidor
     decide si el paso se completó. Un comando incorrecto no lanza:
     la terminal muestra el mensaje genérico, sin revelar el esperado. */
  async function runCommandOnline(command: string) {
    if (submitting) return;
    setSubmitting(true);
    setCommandError("");
    try {
      const result = await submitTrainingCommand(selectedLab.id, command);
      const entry: TerminalEntry = {
        command,
        output: result.accepted
          ? (result.output ?? "")
          : "Comando no reconocido en este entorno. Revisa el objetivo o abre una pista.",
        accepted: result.accepted,
      };
      setTerminalEntries((prev) => [...prev, entry]);
      setServerProgress((prev) => ({
        ...prev,
        [selectedLab.id]: {
          lesson_id: selectedLab.id,
          steps_completed: result.stepsCompleted,
          status: result.completed ? "completado" : "en_progreso",
          completed_at: result.completed
            ? new Date().toISOString()
            : (prev[selectedLab.id]?.completed_at ?? null),
        },
      }));
      if (result.completed) {
        const today = todayMexicoCity();
        setActivityDates((prev) =>
          prev.includes(today) ? prev : [today, ...prev],
        );
      }
    } catch (e) {
      setCommandError(
        e instanceof Error ? e.message : "No se pudo validar el comando.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function runCommand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const command = terminalInput.trim().replace(/\s+/g, " ");
    if (!command || selectedIsComplete) return;
    if (mode === "server") {
      setTerminalInput("");
      void runCommandOnline(command);
      return;
    }

    const expected = selectedLab.commands[currentStep];
    if (!expected) return;
    const accepted = command === expected.command;
    const entry: TerminalEntry = {
      command,
      output: accepted
        ? expected.output
        : "Comando no reconocido en este entorno. Revisa el objetivo o abre una pista.",
      accepted,
    };
    const nextEntries = [...terminalEntries, entry];
    setTerminalEntries(nextEntries);
    setTerminalInput("");

    if (accepted && currentStep + 1 === selectedLab.commands.length) {
      completeLab(selectedLab.id);
    }
  }

  const visibleLabs = mode === "server" ? labs : [...labs].sort((a, b) => {
    const aMatchesGoal = profileGoals.includes(GOAL_BY_CATEGORY[a.category]);
    const bMatchesGoal = profileGoals.includes(GOAL_BY_CATEGORY[b.category]);
    return Number(bMatchesGoal) - Number(aMatchesGoal);
  });

  /* Avance por laboratorio: pasos de terminal + tareas del caso.
     En demo/local solo se conoce completado o no. */
  function labProgress(lab: Lab): { done: number; total: number } {
    const lesson =
      mode === "server"
        ? serverLessons.find((item) => item.id === lab.id)
        : undefined;
    const total = lab.commands.length + (lesson?.tasks.length ?? 0);
    if (completedIds.includes(lab.id)) return { done: total, total };
    if (mode !== "server") return { done: 0, total };
    return {
      done:
        (serverProgress[lab.id]?.steps_completed ?? 0) +
        (taskProgress[lab.id]?.length ?? 0),
      total,
    };
  }

  /* Continuar donde me quedé: en curso más reciente; si no hay, el
     siguiente desbloqueado sin completar de la ruta. */
  const continueLab = (() => {
    const inProgress = labs
      .filter((lab) => {
        const { done } = labProgress(lab);
        return done > 0 && !completedIds.includes(lab.id);
      })
      .sort((a, b) => {
        const ta =
          serverProgress[a.id]?.last_task_at ??
          serverProgress[a.id]?.updated_at ??
          "";
        const tb =
          serverProgress[b.id]?.last_task_at ??
          serverProgress[b.id]?.updated_at ??
          "";
        return tb.localeCompare(ta);
      })[0];
    return (
      inProgress ??
      labs.find(
        (lab) => !completedIds.includes(lab.id) && !lockedIds.has(lab.id),
      ) ??
      null
    );
  })();
  const continueIsResume = continueLab
    ? labProgress(continueLab).done > 0 &&
      !completedIds.includes(continueLab.id)
    : false;

  const topics = useMemo(
    () =>
      Array.from(
        new Set(labs.map((lab) => lab.topic || lab.category).filter(Boolean)),
      ).sort((a, b) => a.localeCompare(b, "es")),
    [labs],
  );
  const filteredLabs = visibleLabs.filter(
    (lab) =>
      (levelFilter === "Todos" || lab.level === levelFilter) &&
      (topicFilter === "Todos" ||
        (lab.topic || lab.category) === topicFilter),
  );

  /* Caso modelo (Fase 0): lección con contexto del servidor, o el
     caso de ejemplo en demo. Se pinta con pestañas en vez de la
     terminal clásica. */
  const selectedServerLesson =
    mode === "server"
      ? serverLessons.find((lesson) => lesson.id === selectedId)
      : undefined;
  const demoCases = demoCase as Record<string, {
    slug: string; topic: string; badge_slug: string;
    duration_minutes: number; order_index: number;
    context: string; scenario: string; requirements: string;
    evidence: { name: string; body: string }[];
    sources: { name: string; url: string }[];
    suggested: string[];
    commands: { command: string; output: string; hints: string[] }[];
    tasks: TrainingLesson["tasks"];
    taskAnswers: Record<string, string>;
    taskHints: Record<string, string[]>;
    closure: { explanation: string; mitigation: string; sources: { name: string; url: string }[]; badge_slug: string };
  }> | null;
  const demoCaseData = demoCases?.[selectedId] ?? null;
  const caseLesson: TrainingLesson | null =
    selectedServerLesson && selectedServerLesson.context
      ? selectedServerLesson
      : mode !== "server" && demoCaseData
        ? {
            id: demoCaseData.slug, course_id: "demo", slug: demoCaseData.slug,
            title: selectedLab.title, category: selectedLab.category,
            objective: selectedLab.objective, level: levelLabelToDb(selectedLab.level),
            duration_minutes: demoCaseData.duration_minutes, order_index: demoCaseData.order_index,
            total_steps: demoCaseData.commands.length,
            hints: demoCaseData.commands.map((c) => c.hints[0]),
            cve_report: null, context: demoCaseData.context,
            scenario: demoCaseData.scenario,
            requirements: demoCaseData.requirements, topic: demoCaseData.topic,
            evidence: demoCaseData.evidence, sources: demoCaseData.sources,
            suggested_commands: demoCaseData.suggested,
            badge_slug: demoCaseData.badge_slug, tasks: demoCaseData.tasks,
            course_slug: "casos-cve-reales", course_order: -1,
          }
        : null;


  return (
    <div className="learning-hub">
      <header className="learning-hero">
        <p className="learning-eyebrow">Aula de seguridad práctica</p>
        <h1>Aprende con práctica verificable</h1>
        <p>
          Rutas por nivel, una terminal simulada y análisis de vulnerabilidades
          documentadas. Los comandos se ejecutan en un laboratorio aislado, no
          en tu equipo ni contra servicios externos.
        </p>
      </header>

      <section className="learning-stats" aria-label="Tu avance">
        <div className="learning-stat">
          <span>Racha</span>
          <strong>{streak} días</strong>
          <small>
            {completedToday
              ? "Actividad completada hoy"
              : "Completa un laboratorio para registrarla"}
          </small>
        </div>
        <div className="learning-stat">
          <span>Laboratorios</span>
          <strong>{completedCount}/{labs.length}</strong>
          <small>Laboratorios completados</small>
        </div>
        <div className="learning-stat">
          <span>Nivel</span>
          <strong>{profileLevel ?? "Por definir"}</strong>
          <small>La ruta se adapta a tu experiencia</small>
        </div>
      </section>

      {continueLab && labs.length > 0 ? (
        <section className="card next-step" aria-label="Continuar en Aprender">
          <p className="learning-eyebrow">
            {continueIsResume
              ? "Continúa donde te quedaste"
              : "Siguiente paso de tu ruta"}
          </p>
          <h2>{continueLab.title}</h2>
          <p className="next-step-meta">
            Nivel {continueLab.level} · {continueLab.duration}
            {continueIsResume
              ? ` · Paso ${labProgress(continueLab).done} de ${labProgress(continueLab).total}`
              : ""}
          </p>
          {continueIsResume ? (
            <div
              className="learning-progress"
              role="progressbar"
              aria-valuenow={Math.round(
                (labProgress(continueLab).done /
                  Math.max(1, labProgress(continueLab).total)) *
                  100,
              )}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Avance del laboratorio en curso"
            >
              <span
                style={{
                  width: `${Math.round(
                    (labProgress(continueLab).done /
                      Math.max(1, labProgress(continueLab).total)) *
                      100,
                  )}%`,
                }}
              />
            </div>
          ) : null}
          <button
            type="button"
            className="btn accent next-step-cta"
            onClick={() => selectLab(continueLab.id)}
          >
            <Icon name="book" size={18} />
            {continueIsResume ? "Continuar donde me quedé" : "Empezar ahora"}
          </button>
        </section>
      ) : labs.length > 0 && completedCount === labs.length ? (
        <section className="card next-step" aria-label="Ruta completada">
          <p className="learning-eyebrow">Tu ruta</p>
          <h2>Completaste todo lo publicado</h2>
          <p className="next-step-meta">Nuevos casos por nivel van en camino.</p>
        </section>
      ) : null}

      {mode === "server" && badges.length > 0 ? (
        <section className="card case-badges" aria-label="Insignias de estudio">
          <p className="learning-eyebrow">Insignias de estudio</p>
          <div className="case-badge-row">
            {badges.map((badge) => (
              <span
                key={badge.slug}
                className={`case-badge${badge.awarded_at ? " earned" : ""}`}
                title={badge.description}
              >
                <Icon name={badge.icon === "shield" ? "shield" : "award"} size={16} />
                {badge.name}
                {badge.awarded_at ? "" : " · pendiente"}
              </span>
            ))}
          </div>
        </section>
      ) : null}

      {mode === "server" && serverUserId === null && !serverLoading ? null : (
      <section className="card learning-profile">
        <div className="learning-section-heading">
          <div>
            <p className="learning-eyebrow">Personaliza tu ruta</p>
            <h2>{editingProfile ? "¿Qué buscas aprender?" : "Tu perfil de aprendizaje"}</h2>
          </div>
          {!editingProfile ? (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                setDraftLevel(profileLevel ?? "Principiante");
                setDraftGoals(profileGoals.length ? profileGoals : ["web"]);
                setProfileEditing(true);
              }}
            >
              Editar
            </button>
          ) : null}
        </div>

        {editingProfile ? (
          <form onSubmit={saveProfile} className="learning-profile-form">
            <label htmlFor="learning-level">Tu experiencia actual</label>
            <select
              id="learning-level"
              value={draftLevel}
              onChange={(event) => setDraftLevel(event.target.value as Level)}
            >
              {LEVELS.map((level) => (
                <option key={level}>{level}</option>
              ))}
            </select>

            <fieldset className="learning-goals">
              <legend>Elige tus objetivos</legend>
              <div>
                {GOALS.map((goal) => (
                  <label key={goal.id} className="learning-goal">
                    <input
                      type="checkbox"
                      checked={draftGoals.includes(goal.id)}
                      onChange={() => toggleGoal(goal.id)}
                    />
                    {goal.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <button type="submit" className="btn accent">
              Guardar mi ruta
            </button>
          </form>
        ) : (
          <div className="learning-profile-summary">
            <p>
              Nivel <strong>{profileLevel}</strong>
              {profileGoals.length
                ? ` · Objetivos: ${profileGoals
                    .map((goal) => GOALS.find((item) => item.id === goal)?.label)
                    .filter(Boolean)
                    .join(", ")}`
                : ""}
            </p>
          </div>
        )}
      </section>
      )}

      {mode === "server" ? (
        serverUserId === null && !serverLoading ? (
          <p className="notice" role="status">
            Inicia sesión para ver los cursos y guardar tu progreso en el
            servidor.{" "}
            <Link href={loginHref("/aprender")}>Iniciar sesión</Link>
          </p>
        ) : serverError || commandError ? (
          <div className="notice" role="status">
            <p>{serverError || commandError}</p>
            {serverError ? (
              <button
                type="button"
                className="btn ghost small"
                onClick={() => setReloadKey((key) => key + 1)}
              >
                Reintentar
              </button>
            ) : null}
          </div>
        ) : null
      ) : mode === "demo" ? (
        <p className="notice" role="status">
          Demostración: los laboratorios son de ejemplo y nada de lo que
          hagas aquí se guarda.
        </p>
      ) : snapshot === STORAGE_UNAVAILABLE ? (
        <p className="notice" role="status">
          El almacenamiento local no está disponible; el avance solo durará
          mientras esta página permanezca abierta.
        </p>
      ) : snapshot && !parseLearningStateSafe(snapshot) ? (
        <p className="notice" role="status">
          No se pudo leer el progreso guardado. Puedes crear una ruta nueva; el
          registro local no está verificado por servidor.
        </p>
      ) : writeWarning ? (
        <p className="notice" role="status">{writeWarning}</p>
      ) : null}

      <section className="learning-course-section">
        <div className="learning-section-heading">
          <div>
            <p className="learning-eyebrow">Laboratorios</p>
            <h2>Practica dentro del aula</h2>
          </div>
          <span className="tag">
            {mode === "server"
              ? "Progreso verificado en el servidor"
              : mode === "demo"
                ? "Demostración: no se guarda nada"
                : "Progreso guardado en este dispositivo"}
          </span>
        </div>
        <p className="learning-note">
          {mode === "server"
            ? "Cada laboratorio exige completar una secuencia de comandos en la terminal integrada. Cada comando se valida en el servidor: solo el servidor marca el paso como completo y registra tu racha. Estudiar no da XP."
            : mode === "demo"
              ? "Demostración: los laboratorios son de ejemplo y el avance solo vive en esta página; nada se guarda."
              : "Cada laboratorio exige completar una secuencia de comandos en la terminal integrada. Esto evita marcar una casilla sin hacer la práctica; en este modo local no sustituye la validación en servidor."}
        </p>
        {labs.length > 0 ? (
          <div className="learning-route" aria-label="Ruta de aprendizaje por nivel">
            {LEVELS.map((level) => {
              const inLevel = labs.filter((lab) => lab.level === level);
              const doneInLevel = inLevel.filter((lab) =>
                completedIds.includes(lab.id),
              ).length;
              const percent = inLevel.length
                ? Math.round((doneInLevel / inLevel.length) * 100)
                : 0;
              return (
                <button
                  key={level}
                  type="button"
                  className={`learning-route-level${levelFilter === level ? " active" : ""}`}
                  onClick={() =>
                    setLevelFilter(levelFilter === level ? "Todos" : level)
                  }
                  aria-pressed={levelFilter === level}
                >
                  <span className="learning-route-name">{level}</span>
                  <span className="learning-route-count">
                    {inLevel.length
                      ? `${doneInLevel}/${inLevel.length} completados`
                      : "Casos en camino"}
                  </span>
                  <span className="learning-progress" aria-hidden="true">
                    <span style={{ width: `${percent}%` }} />
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
        {labs.length > 0 ? (
          <div className="learning-filters">
            <div className="case-chips" role="group" aria-label="Filtrar por nivel">
              {(["Todos", ...LEVELS] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  className={`chip-btn${levelFilter === level ? " active" : ""}`}
                  onClick={() => setLevelFilter(level)}
                  aria-pressed={levelFilter === level}
                >
                  {level}
                </button>
              ))}
            </div>
            <div className="case-chips" role="group" aria-label="Filtrar por tema">
              {["Todos", ...topics].map((topic) => (
                <button
                  key={topic}
                  type="button"
                  className={`chip-btn${topicFilter === topic ? " active" : ""}`}
                  onClick={() => setTopicFilter(topic)}
                  aria-pressed={topicFilter === topic}
                >
                  {topic}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {mode === "server" && serverLoading ? (
          <p className="notice" role="status">
            Cargando cursos del servidor…
          </p>
        ) : labs.length === 0 ? (
          <div className="notice" role="status">
            <p>Todavía no hay laboratorios publicados en tu ruta.</p>
          </div>
        ) : filteredLabs.length === 0 ? (
          <div className="notice" role="status">
            <p>Ningún laboratorio coincide con esos filtros.</p>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                setLevelFilter("Todos");
                setTopicFilter("Todos");
              }}
            >
              Quitar filtros
            </button>
          </div>
        ) : (
        <div className="learning-lab-grid">
          {filteredLabs.map((lab) => {
            const done = completedIds.includes(lab.id);
            const locked = lockedIds.has(lab.id);
            return (
              <article
                key={lab.id}
                className={`card learning-lab-card${selectedId === lab.id ? " selected" : ""}`}
              >
                <div className="learning-lab-meta">
                  <span className="tag">{lab.category}</span>
                  <span className="tag">Nivel {lab.level}</span>
                  {profileGoals.includes(GOAL_BY_CATEGORY[lab.category]) ? (
                    <span className="tag">Coincide con tu objetivo</span>
                  ) : null}
                  {locked ? (
                    <span className="tag">Completa la lección anterior</span>
                  ) : null}
                </div>
                <h3>{lab.title}</h3>
                <p>{lab.objective}</p>
                {(() => {
                  const { done: doneUnits, total: totalUnits } =
                    labProgress(lab);
                  if (totalUnits === 0) return null;
                  const percent = Math.round((doneUnits / totalUnits) * 100);
                  return (
                    <div className="learning-card-progress">
                      <span>
                        {done
                          ? "Completado"
                          : doneUnits > 0
                            ? `En curso · paso ${doneUnits} de ${totalUnits}`
                            : "Sin empezar"}
                      </span>
                      <span
                        className="learning-progress"
                        role="progressbar"
                        aria-valuenow={percent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={`Avance ${percent} por ciento`}
                      >
                        <span style={{ width: `${percent}%` }} />
                      </span>
                    </div>
                  );
                })()}
                <div className="learning-lab-footer">
                  <small>{lab.duration}</small>
                  <button
                    type="button"
                    className={`btn small${selectedId === lab.id ? " accent" : " ghost"}`}
                    onClick={() => selectLab(lab.id)}
                    disabled={locked}
                    aria-pressed={selectedId === lab.id}
                  >
                    {locked
                      ? "Bloqueado"
                      : done
                        ? "Ver informe"
                        : labProgress(lab).done > 0
                          ? "Continuar"
                          : selectedId === lab.id
                            ? "Abierto abajo"
                            : "Abrir laboratorio"}
                  </button>
                </div>
                {done ? <span className="learning-done">Completado</span> : null}
                {!done && !locked && lab.level === recommendedLevel ? (
                  <span className="learning-recommended">Recomendado para tu nivel</span>
                ) : null}
              </article>
            );
          })}
        </div>
        )}
      </section>

      {caseLesson ? (
        <CaseLesson
          key={`${mode}-${caseLesson.id}`}
          lesson={caseLesson}
          mode={mode === "server" ? "server" : "demo"}
          initialSteps={
            mode === "server"
              ? (serverProgress[caseLesson.id]?.steps_completed ?? 0)
              : 0
          }
          initialTasksDone={
            mode === "server" ? (taskProgress[caseLesson.id] ?? []) : []
          }
          initialCompleted={completedIds.includes(caseLesson.id)}
          demo={
            mode !== "server" && demoCaseData
              ? {
                  commands: demoCaseData.commands,
                  taskAnswers: demoCaseData.taskAnswers,
                  taskHints: demoCaseData.taskHints,
                  closure: demoCaseData.closure,
                }
              : undefined
          }
          onProgress={(steps, completed) => {
            if (mode !== "server") {
              if (completed) completeLab(caseLesson.id);
              return;
            }
            setServerProgress((prev) => ({
              ...prev,
              [caseLesson.id]: {
                lesson_id: caseLesson.id,
                steps_completed: steps,
                status: completed ? "completado" : "en_progreso",
                completed_at: completed
                  ? new Date().toISOString()
                  : (prev[caseLesson.id]?.completed_at ?? null),
              },
            }));
            if (completed) {
              const today = todayMexicoCity();
              setActivityDates((prev) =>
                prev.includes(today) ? prev : [today, ...prev],
              );
              if (serverUserId) {
                void loadTrainingBadges(getTrainingClient(), serverUserId).then(
                  setBadges,
                );
              }
            }
          }}
          onTaskDone={(taskId, completed) => {
            if (mode !== "server") {
              if (completed) completeLab(caseLesson.id);
              return;
            }
            setTaskProgress((prev) => ({
              ...prev,
              [caseLesson.id]: [...(prev[caseLesson.id] ?? []), taskId],
            }));
            if (completed) {
              setServerProgress((prev) => ({
                ...prev,
                [caseLesson.id]: {
                  lesson_id: caseLesson.id,
                  steps_completed: prev[caseLesson.id]?.steps_completed ?? caseLesson.total_steps,
                  status: "completado",
                  completed_at: new Date().toISOString(),
                },
              }));
              if (serverUserId) {
                void loadTrainingBadges(getTrainingClient(), serverUserId).then(
                  setBadges,
                );
              }
            }
          }}
        />
      ) : labs.length > 0 ? (
      <section id="lab-terminal" className="card learning-terminal-card">
        <div className="learning-section-heading">
          <div>
            <p className="learning-eyebrow">Entorno aislado · sin ejecución local</p>
            <h2>{selectedLab.title}</h2>
          </div>
          <span className="tag">
            Paso {Math.min(currentStep, selectedLab.commands.length)}/{selectedLab.commands.length}
          </span>
        </div>
        <p className="learning-note">{selectedLab.objective}</p>
        <div className="learning-terminal" aria-label="Terminal simulada">
          <div className="learning-terminal-bar">
            <span>hackradar-lab</span>
            <span>
              {mode === "server"
                ? "validación en servidor"
                : mode === "demo"
                  ? "sesión demo"
                  : "sesión local"}
            </span>
          </div>
          <div className="learning-terminal-output" aria-live="polite">
            <p className="learning-terminal-welcome">
              Terminal de práctica. Solo se aceptan comandos del ejercicio seleccionado.
            </p>
            {terminalEntries.map((entry, index) => (
              <div key={`${index}-${entry.command}`} className="learning-terminal-entry">
                <p><span>$</span> {entry.command}</p>
                <pre className={entry.accepted ? "" : "error"}>{entry.output}</pre>
              </div>
            ))}
            {selectedIsComplete ? (
              <p className="learning-terminal-success">
                {mode === "server"
                  ? "Laboratorio completado. Tu racha se registró para hoy en el servidor."
                  : mode === "demo"
                    ? "Laboratorio completado. Demostración: nada se guardó."
                    : "Laboratorio completado. Tu racha se registró para hoy en este dispositivo."}
              </p>
            ) : null}
          </div>
          {!selectedIsComplete ? (
            <form className="learning-terminal-form" onSubmit={runCommand}>
              <label htmlFor="lab-command"><span aria-hidden="true">$</span> Comando</label>
              <input
                id="lab-command"
                className="mono"
                autoComplete="off"
                spellCheck={false}
                value={terminalInput}
                onChange={(event) => setTerminalInput(event.target.value)}
                aria-describedby="lab-command-help"
                placeholder="Escribe el siguiente comando"
              />
              <button type="submit" className="btn accent" disabled={!terminalInput.trim() || submitting}>
                {submitting ? "Validando…" : "Ejecutar"}
              </button>
            </form>
          ) : null}
        </div>
        {!selectedIsComplete ? (
          <details className="learning-hint">
            <summary>Ver pista para este paso</summary>
            {/* La pista es siempre genérica: en servidor viene del
               servidor y en demo/local del material de ejemplo. Nunca
               se muestra el comando exacto (antes, en demo/local, la
               pista era el propio comando y revelaba la respuesta). */}
            <span>
              {selectedLab.hints?.[currentStep] ?? selectedLab.objective}
            </span>
          </details>
        ) : selectedLab.report ? (
          <article className="learning-cve-report">
            <p className="learning-eyebrow">Informe del caso · {selectedLab.report.id}</p>
            <h3>{selectedLab.report.title}</h3>
            <dl>
              <dt>Resumen</dt>
              <dd>{selectedLab.report.summary}</dd>
              <dt>Impacto</dt>
              <dd>{selectedLab.report.impact}</dd>
              <dt>Mitigación</dt>
              <dd>{selectedLab.report.remediation}</dd>
            </dl>
            <a href={selectedLab.report.source} target="_blank" rel="noreferrer">
              Consultar ficha oficial en NVD
            </a>
            <p className="learning-note">
              Este laboratorio analiza evidencias ficticias y no reproduce ni
              ejecuta la vulnerabilidad.
            </p>
          </article>
        ) : selectedIsComplete ? (
          <p className="learning-note">
            {mode === "server"
              ? "Completaste la práctica. Tu avance y tu racha están guardados en el servidor."
              : "Completaste la práctica. El historial y la racha se guardan localmente."}
          </p>
        ) : null}
        <p id="lab-command-help" className="learning-note">
          {mode === "server"
            ? "Cada comando se envía al servidor para validarlo; el servidor decide si el paso se completó. No se ejecuta código en tu equipo ni contra servicios externos."
            : "Los comandos se interpretan en una simulación con respuestas preparadas; no se ejecuta código ni se accede a otros sistemas."}
        </p>
      </section>
      ) : null}

      <section className="learning-resource-grid">
        <article className="card">
          <p className="learning-eyebrow">Certificaciones</p>
          <h2>Prepárate con fuentes oficiales</h2>
          <p>
            HackRadar organiza una ruta de estudio; la evaluación y emisión de
            cada certificación pertenecen a su proveedor.
          </p>
          <ul className="learning-link-list">
            <li>
              <a href="https://academy.hackthebox.com/preview/certifications/htb-certified-penetration-testing-specialist" target="_blank" rel="noreferrer">
                HTB Certified Penetration Testing Specialist (CPTS)
              </a>
            </li>
            <li>
              <a href="https://ine.com/learning/certifications" target="_blank" rel="noreferrer">
                Certificaciones de INE
              </a>
            </li>
            <li>
              <a href="https://www.comptia.org/certifications/security" target="_blank" rel="noreferrer">
                CompTIA Security+
              </a>
            </li>
          </ul>
        </article>
        <article className="card">
          <p className="learning-eyebrow">Git y documentación</p>
          <h2>Continúa fuera de HackRadar</h2>
          <p>Referencias oficiales para aprender control de versiones y colaborar en repositorios.</p>
          <ul className="learning-link-list">
            <li><a href="https://git-scm.com/book/es/v2" target="_blank" rel="noreferrer">Libro de Git en español</a></li>
            <li><a href="https://github.com/git/git" target="_blank" rel="noreferrer">Código fuente de Git en GitHub</a></li>
            <li><a href="https://docs.github.com/es" target="_blank" rel="noreferrer">Documentación de GitHub</a></li>
          </ul>
        </article>
      </section>

      <section className="card learning-premium">
        <div>
          <p className="learning-eyebrow">Todo gratis</p>
          <h2>Una ruta clara, sin bloquear nada</h2>
          <p>
            Terminal, Git, análisis de CVE con evidencias sintéticas,
            preparación CPTS estructurada, laboratorios de mayor
            complejidad y seguimiento de ruta: todo está incluido gratis
            para cualquier cuenta registrada, sin niveles de pago.
          </p>
        </div>
        <Link href="/planes" className="btn ghost">
          Ver planes y apoyo
        </Link>
      </section>
    </div>
  );
}

function parseLearningStateSafe(snapshot: string) {
  try {
    return parseLearningState(JSON.parse(snapshot) as unknown);
  } catch {
    return null;
  }
}
