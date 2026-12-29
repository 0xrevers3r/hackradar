"use client";

/* Tarjeta "Siguiente paso" de Aprender para Inicio (Fase 1 front).
   Lee progreso real del servidor: caso en curso más reciente o
   siguiente lección desbloqueada sin completar. En demo muestra el
   caso modelo de ejemplo. Sin sesión no se muestra (Inicio ya trae
   su tarjeta de bienvenida). Estudiar no da XP. */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { useDemoMode } from "@/lib/demo-mode";
import { isSupabaseConfigured } from "@/components/localProfile";
import {
  getTrainingClient,
  levelDbToLabel,
  loadTrainingLessons,
  loadTrainingProgress,
  loadTrainingTaskProgress,
} from "@/lib/training";

type Step = {
  title: string;
  level: string;
  duration: string;
  href: string;
  state: "continuar" | "empezar";
  done: number;
  total: number;
};

export function NextLearningStep() {
  const isDemo = useDemoMode();
  const [configured] = useState(() => isSupabaseConfigured());
  const [step, setStep] = useState<Step | null>(null);
  const [loading, setLoading] = useState(!isDemo && configured);
  const [error, setError] = useState("");
  const [allDone, setAllDone] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    if (isDemo || !configured) return;
    setLoading(true);
    setError("");
    try {
      const supabase = getTrainingClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setStep(null);
        return;
      }
      const [lessons, progress, tasks] = await Promise.all([
        loadTrainingLessons(supabase),
        loadTrainingProgress(supabase, user.id),
        loadTrainingTaskProgress(supabase, user.id),
      ]);
      const units = (id: string, totalSteps: number, taskCount: number) => ({
        done:
          (progress[id]?.steps_completed ?? 0) + (tasks[id]?.length ?? 0),
        total: totalSteps + taskCount,
      });
      const completed = new Set(
        Object.values(progress)
          .filter((row) => row.status === "completado")
          .map((row) => row.lesson_id),
      );
      const inProgress = lessons
        .filter((lesson) => {
          const row = progress[lesson.id];
          return row && row.status !== "completado" &&
            units(lesson.id, lesson.total_steps, lesson.tasks.length).done > 0;
        })
        .sort((a, b) => {
          const ta = progress[a.id]?.last_task_at ?? progress[a.id]?.updated_at ?? "";
          const tb = progress[b.id]?.last_task_at ?? progress[b.id]?.updated_at ?? "";
          return tb.localeCompare(ta);
        })[0];
      const next =
        inProgress ??
        lessons.find((lesson, index) => {
          if (completed.has(lesson.id)) return false;
          const prev = lessons[index - 1];
          return !(
            prev &&
            prev.course_id === lesson.course_id &&
            !completed.has(prev.id)
          );
        });
      if (!next) {
        setAllDone(lessons.length > 0);
        setStep(null);
        return;
      }
      const { done, total } = units(next.id, next.total_steps, next.tasks.length);
      setStep({
        title: next.title,
        level: levelDbToLabel(next.level) ?? "Principiante",
        duration: `${next.duration_minutes} min`,
        href: `/aprender?leccion=${encodeURIComponent(next.slug)}`,
        state: inProgress ? "continuar" : "empezar",
        done,
        total,
      });
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "No se pudo cargar tu siguiente paso de Aprender.",
      );
    } finally {
      setLoading(false);
    }
  }, [isDemo, configured]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!cancelled) await load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load, reloadKey]);

  if (isDemo) {
    return (
      <section className="card next-step" aria-label="Siguiente paso en Aprender">
        <p className="learning-eyebrow">Siguiente paso · Aprender</p>
        <h2>Caso Heartbleed (CVE-2014-0160)</h2>
        <p className="next-step-meta">Nivel Principiante · 15 min · Demostración</p>
        <Link href="/aprender?demo=1&leccion=caso-heartbleed" className="btn accent next-step-cta">
          <Icon name="book" size={18} />
          Empezar el caso
        </Link>
      </section>
    );
  }
  if (!configured) return null;
  if (loading) {
    return (
      <section className="card next-step" aria-label="Siguiente paso en Aprender">
        <p className="learning-eyebrow">Siguiente paso · Aprender</p>
        <p className="hint" role="status">Cargando tu avance…</p>
      </section>
    );
  }
  if (error) {
    return (
      <section className="card next-step" aria-label="Siguiente paso en Aprender">
        <p className="learning-eyebrow">Siguiente paso · Aprender</p>
        <p className="hint" role="status">{error}</p>
        <button
          type="button"
          className="btn ghost small next-step-cta"
          onClick={() => setReloadKey((key) => key + 1)}
        >
          Reintentar
        </button>
      </section>
    );
  }
  if (allDone) {
    return (
      <section className="card next-step" aria-label="Siguiente paso en Aprender">
        <p className="learning-eyebrow">Aprender</p>
        <h2>Completaste todo lo publicado</h2>
        <p className="next-step-meta">Nuevos casos por nivel van en camino.</p>
        <Link href="/aprender" className="btn ghost next-step-cta">
          <Icon name="book" size={18} />
          Ver mi ruta
        </Link>
      </section>
    );
  }
  if (!step) return null;
  const percent = step.total > 0 ? Math.round((step.done / step.total) * 100) : 0;
  return (
    <section className="card next-step" aria-label="Siguiente paso en Aprender">
      <p className="learning-eyebrow">
        {step.state === "continuar" ? "Continúa donde te quedaste" : "Siguiente paso · Aprender"}
      </p>
      <h2>{step.title}</h2>
      <p className="next-step-meta">
        Nivel {step.level} · {step.duration}
        {step.state === "continuar" ? ` · Paso ${step.done} de ${step.total}` : ""}
      </p>
      {step.state === "continuar" ? (
        <div
          className="learning-progress"
          role="progressbar"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Avance ${percent} por ciento`}
        >
          <span style={{ width: `${percent}%` }} />
        </div>
      ) : null}
      <Link href={step.href} className="btn accent next-step-cta">
        <Icon name="book" size={18} />
        {step.state === "continuar" ? "Continuar donde me quedé" : "Empezar ahora"}
      </Link>
    </section>
  );
}
