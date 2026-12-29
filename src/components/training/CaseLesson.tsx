"use client";

/* Caso de Aprender (Fase 0): pestañas Caso / Evidencia / Terminal /
   Respuesta en teléfono; en escritorio, caso y evidencia junto a la
   terminal. En modo servidor todo se valida en el servidor
   (submit_training_command / submit_training_task /
   request_training_hint); las respuestas nunca llegan al navegador.
   En demo la validación es local con el material de ejemplo. */

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "@/components/Icon";
import {
  loadTrainingCaseClosure,
  requestTrainingHint,
  submitTrainingCommand,
  submitTrainingTask,
  type TrainingCaseClosure,
  type TrainingLesson,
} from "@/lib/training";

export interface DemoCaseAnswers {
  commands: { command: string; output: string; hints: string[] }[];
  taskAnswers: Record<string, string>;
  taskHints: Record<string, string[]>;
  closure: TrainingCaseClosure;
}

type Tab = "caso" | "evidencia" | "terminal" | "respuesta";
const TABS: { id: Tab; label: string }[] = [
  { id: "caso", label: "Caso" },
  { id: "evidencia", label: "Evidencia" },
  { id: "terminal", label: "Terminal" },
  { id: "respuesta", label: "Respuesta" },
];

interface Props {
  lesson: TrainingLesson;
  mode: "server" | "demo";
  initialSteps: number;
  initialTasksDone: string[];
  initialCompleted: boolean;
  demo?: DemoCaseAnswers;
  onProgress: (steps: number, completed: boolean) => void;
  onTaskDone: (taskId: string, completed: boolean) => void;
}

export function CaseLesson({
  lesson,
  mode,
  initialSteps,
  initialTasksDone,
  initialCompleted,
  demo,
  onProgress,
  onTaskDone,
}: Props) {
  const [tab, setTab] = useState<Tab>("caso");
  const [steps, setSteps] = useState(initialSteps);
  const [tasksDone, setTasksDone] = useState<string[]>(initialTasksDone);
  const [completed, setCompleted] = useState(initialCompleted);
  const [entries, setEntries] = useState<
    { command: string; output: string; accepted: boolean }[]
  >([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [hintsShown, setHintsShown] = useState<Record<string, string[]>>({});
  const [closure, setClosure] = useState<TrainingCaseClosure | null>(
    initialCompleted && mode === "demo" && demo ? demo.closure : null,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const outputRef = useRef<HTMLDivElement>(null);

  const terminalDone = steps >= lesson.total_steps;
  const totalTasks = lesson.tasks.length;


  useEffect(() => {
    if (!completed || closure || mode === "demo") return;
    loadTrainingCaseClosure(lesson.id)
      .then(setClosure)
      .catch((e) =>
        setError(e instanceof Error ? e.message : "No se pudo cargar el cierre."),
      );
  }, [completed, closure, mode, demo, lesson.id]);

  useEffect(() => {
    outputRef.current?.scrollTo({ top: outputRef.current.scrollHeight });
  }, [entries]);

  function finishIfDone(nextSteps: number, nextTasks: string[]) {
    const done =
      nextSteps >= lesson.total_steps && nextTasks.length >= totalTasks;
    if (done) {
      setCompleted(true);
      if (mode === "demo" && demo) setClosure(demo.closure);
    }
    return done;
  }

  async function runCommand(event: FormEvent) {
    event.preventDefault();
    const command = input.trim().replace(/\s+/g, " ");
    if (!command || busy || terminalDone) return;
    setBusy(true);
    setError("");
    try {
      let accepted: boolean;
      let output: string;
      let nextSteps = steps;
      let serverCompleted = false;
      if (mode === "demo" && demo) {
        const expected = demo.commands[steps];
        accepted = command === expected?.command;
        output = accepted
          ? expected.output
          : "Comando no reconocido en este entorno. Revisa la evidencia o pide una pista.";
        if (accepted) nextSteps = steps + 1;
      } else {
        const result = await submitTrainingCommand(lesson.id, command);
        accepted = result.accepted;
        output = accepted
          ? (result.output ?? "")
          : "Comando no reconocido en este entorno. Revisa la evidencia o pide una pista.";
        nextSteps = result.stepsCompleted;
        serverCompleted = result.completed;
      }
      setEntries((prev) => [...prev, { command, output, accepted }]);
      setInput("");
      setSteps(nextSteps);
      const done = serverCompleted || finishIfDone(nextSteps, tasksDone);
      onProgress(nextSteps, done);
      if (accepted && nextSteps >= lesson.total_steps && totalTasks > tasksDone.length) {
        setTab("respuesta");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo validar el comando.");
    } finally {
      setBusy(false);
    }
  }

  async function sendTask(taskId: string) {
    const answer = answers[taskId];
    if (!answer || busy || tasksDone.includes(taskId)) return;
    setBusy(true);
    setError("");
    try {
      let accepted: boolean;
      let serverCompleted = false;
      if (mode === "demo" && demo) {
        accepted = demo.taskAnswers[taskId] === answer;
      } else {
        const result = await submitTrainingTask(lesson.id, taskId, answer);
        accepted = result.accepted;
        serverCompleted = result.completed;
      }
      if (!accepted) {
        setFeedback((prev) => ({
          ...prev,
          [taskId]: "No es la respuesta correcta. Revisa la evidencia e inténtalo de nuevo.",
        }));
        return;
      }
      const nextTasks = [...tasksDone, taskId];
      setTasksDone(nextTasks);
      setFeedback((prev) => ({ ...prev, [taskId]: "Correcto." }));
      const done = serverCompleted || finishIfDone(steps, nextTasks);
      onTaskDone(taskId, done);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo validar la respuesta.");
    } finally {
      setBusy(false);
    }
  }

  async function askHint(key: string) {
    setError("");
    try {
      let hint = "";
      if (mode === "demo" && demo) {
        const all = key.startsWith("terminal:")
          ? (demo.commands[Number(key.split(":")[1])]?.hints ?? [])
          : (demo.taskHints[key.split(":")[1]] ?? []);
        const used = hintsShown[key]?.length ?? 0;
        if (used >= all.length) throw new Error("Ya no quedan pistas para este paso.");
        hint = all[used];
      } else {
        hint = (await requestTrainingHint(lesson.id, key)).hint;
      }
      setHintsShown((prev) => ({
        ...prev,
        [key]: [...(prev[key] ?? []), hint],
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo pedir la pista.");
    }
  }

  const hintBlock = (key: string) => (
    <div className="case-hints">
      {(hintsShown[key] ?? []).map((hint, i) => (
        <p key={i} className="case-hint-text">
          Pista {i + 1}: {hint}
        </p>
      ))}
      <button type="button" className="btn ghost small case-touch" onClick={() => void askHint(key)}>
        Pedir pista
      </button>
    </div>
  );

  return (
    <section id="lab-terminal" className="card case-lesson" aria-label={`Caso ${lesson.title}`}>
      <div className="learning-section-heading">
        <div>
          <p className="learning-eyebrow">
            Caso · Nivel {lesson.level} · {lesson.duration_minutes} min
          </p>
          <h2>{lesson.title}</h2>
        </div>
        <span className="tag">
          Terminal {Math.min(steps, lesson.total_steps)}/{lesson.total_steps} · Respuestas{" "}
          {tasksDone.length}/{totalTasks}
        </span>
      </div>
      <p className="learning-note">{lesson.objective}</p>
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}

      <div className="case-tabs" role="tablist" aria-label="Partes del caso">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`case-tab${tab === t.id ? " active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="case-layout">
        <div className="case-col">
          <article className={`case-panel${tab === "caso" ? " active" : ""}`} aria-label="Caso">
            <h3>Hechos reales</h3>
            <p>{lesson.context}</p>
            <h3>Escenario de práctica</h3>
            <p>{lesson.scenario}</p>
            <h3>Requisitos</h3>
            <p>{lesson.requirements}</p>
            <h3>Fuentes oficiales</h3>
            <ul className="learning-link-list">
              {lesson.sources.map((source) => (
                <li key={source.url}>
                  <a href={source.url} target="_blank" rel="noreferrer">
                    {source.name}
                  </a>
                </li>
              ))}
            </ul>
          </article>

          <article className={`case-panel${tab === "evidencia" ? " active" : ""}`} aria-label="Evidencia">
            <p className="case-practice-mark">
              <Icon name="folder" size={16} /> Material de práctica: archivos
              ficticios creados para este caso.
            </p>
            {lesson.evidence.map((file) => (
              <div key={file.name} className="case-evidence-file">
                <h3 className="mono">{file.name}</h3>
                <pre>{file.body}</pre>
              </div>
            ))}
          </article>
        </div>

        <div className="case-col">
          <article className={`case-panel${tab === "terminal" ? " active" : ""}`} aria-label="Terminal">
            <div className="learning-terminal">
              <div className="learning-terminal-bar">
                <span>hackradar-lab · terminal simulada</span>
                <span>{mode === "server" ? "validación en servidor" : "sesión demo"}</span>
              </div>
              <div className="learning-terminal-output" aria-live="polite" ref={outputRef}>
                <p className="learning-terminal-welcome">
                  Terminal de práctica. No ejecuta comandos reales; solo acepta
                  los comandos de lectura del caso.
                </p>
                {entries.map((entry, i) => (
                  <div key={i} className="learning-terminal-entry">
                    <p>
                      <span>$</span> {entry.command}
                    </p>
                    <pre className={entry.accepted ? "" : "error"}>{entry.output}</pre>
                  </div>
                ))}
                {terminalDone ? (
                  <p className="learning-terminal-success">
                    Terminal completa. Sigue con la pestaña Respuesta.
                  </p>
                ) : null}
              </div>
              {!terminalDone ? (
                <form className="learning-terminal-form case-terminal-form" onSubmit={runCommand}>
                  <label htmlFor="case-command">
                    <span aria-hidden="true">$</span> Comando
                  </label>
                  <input
                    id="case-command"
                    ref={inputRef}
                    className="mono"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onFocus={() =>
                      window.setTimeout(
                        () => inputRef.current?.scrollIntoView({ block: "center" }),
                        250,
                      )
                    }
                    placeholder="Escribe el siguiente comando"
                  />
                  <button type="submit" className="btn accent case-touch" disabled={!input.trim() || busy}>
                    {busy ? "Validando…" : "Ejecutar"}
                  </button>
                </form>
              ) : null}
            </div>
            {!terminalDone && lesson.suggested_commands.length > 0 ? (
              <div className="case-chips" aria-label="Comandos sugeridos">
                {lesson.suggested_commands.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    className="case-chip mono"
                    onClick={() => {
                      setInput(chip);
                      inputRef.current?.focus();
                    }}
                  >
                    {chip}
                  </button>
                ))}
              </div>
            ) : null}
            {!terminalDone ? hintBlock(`terminal:${steps}`) : null}
          </article>

          <article className={`case-panel${tab === "respuesta" ? " active" : ""}`} aria-label="Respuesta">
            {lesson.tasks.map((task) => {
              const done = tasksDone.includes(task.id);
              return (
                <fieldset key={task.id} className="case-task" disabled={done}>
                  <legend>
                    {task.title} {done ? "· Correcto" : ""}
                  </legend>
                  <p>{task.prompt}</p>
                  <div className="case-options">
                    {task.options.map((option) => (
                      <label key={option.id} className="case-option">
                        <input
                          type="radio"
                          name={`task-${task.id}`}
                          value={option.id}
                          checked={answers[task.id] === option.id}
                          onChange={() =>
                            setAnswers((prev) => ({ ...prev, [task.id]: option.id }))
                          }
                        />
                        <span>{option.label}</span>
                      </label>
                    ))}
                  </div>
                  {feedback[task.id] ? (
                    <p className="learning-note" role="status">
                      {feedback[task.id]}
                    </p>
                  ) : null}
                  {!done ? (
                    <button
                      type="button"
                      className="btn accent small case-touch"
                      disabled={!answers[task.id] || busy}
                      onClick={() => void sendTask(task.id)}
                    >
                      Enviar respuesta
                    </button>
                  ) : null}
                  {!done ? hintBlock(`task:${task.id}`) : null}
                </fieldset>
              );
            })}
          </article>
        </div>
      </div>

      {completed ? (
        <article className="learning-cve-report case-closure">
          <p className="learning-eyebrow">
            <Icon name="award" size={16} /> Caso completado
            {mode === "demo" ? " · demostración, nada se guardó" : " · insignia registrada en tu cuenta"}
          </p>
          <h3>Explicación final</h3>
          <p>{closure?.explanation ?? "Cargando explicación…"}</p>
          <h3>Mitigación</h3>
          <p>{closure?.mitigation ?? ""}</p>
          <ul className="learning-link-list">
            {(closure?.sources ?? lesson.sources).map((source) => (
              <li key={source.url}>
                <a href={source.url} target="_blank" rel="noreferrer">
                  {source.name}
                </a>
              </li>
            ))}
          </ul>
          <p className="learning-note">
            Estudiar da progreso e insignias, no XP: el XP sigue saliendo solo
            de resolver y publicar retos CTF.
          </p>
        </article>
      ) : null}
    </section>
  );
}
