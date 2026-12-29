/* CVE colaborativo: tablero de divulgación responsable.
   REGLA ABSOLUTA: no hay campos ni texto de PoC ni pasos de
   explotación en ningún lugar de esta sección. Solo el hallazgo, su
   severidad, el estado de la divulgación y el crédito.
   En línea (Supabase, con anon key y RLS): lectura pública de
   `cve_findings` en estado revisado (confirmado/publicado); registrar
   un hallazgo y borrarlo exigen sesión (si no la hay, se redirige a
   /login?next=/cve). Todo hallazgo nace en `en_revision`; solo un
   admin cambia el estado (el trigger de la BD lo impone: el
   reportero no puede auto-publicarse). El trigger `cve_reject_poc`
   rechaza en la BD cualquier texto con sección de PoC.
   Sin conexión con el servidor, las acciones avisan que nada se guarda.
   En demo: hallazgo XSS almacenado, sin PoC. */

"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, EmptyState, SectionHeader } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { BackendNotice } from "@/components/BackendNotice";
import {
  CveCard,
  CVE_STATUS,
  SEVERITIES,
  SEVERITY_OPTIONS,
  STATUS_OPTIONS,
  severityLabel,
  statusLabel,
  type CveView,
} from "@/components/CveCard";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import { useSessionUser } from "@/components/useSessionUser";
import { fmtDate } from "@/components/format";
import type { DemoCve, DemoData } from "@/lib/demo";
import type { CveFinding, CveSeverity, CveStatus } from "@/lib/types";

/** Mensaje legible para un error de Supabase (sin tecnicismos). */
function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : "";
  if (/los PoCs no se aceptan/i.test(msg)) {
    return "Ese texto parece incluir una prueba de concepto (PoC): aquí no se aceptan. Describe el hallazgo sin pasos de explotación.";
  }
  if (/row-level security|permission denied|not authorized/i.test(msg)) {
    return "No tienes permiso para hacer eso.";
  }
  if (/Failed to fetch|NetworkError|network/i.test(msg)) {
    return "No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.";
  }
  return "Algo falló al guardar. Inténtalo de nuevo.";
}

function demoCveToView(v: DemoCve): CveView {
  return {
    id: v.id,
    title: v.title,
    description: v.desc,
    severityValue: v.severity,
    severityLabel: v.severity,
    statusValue: v.status,
    statusLabel: v.status,
    vendor: v.product,
    cwe: "",
    reporterLabel: v.credit,
    dateLabel: fmtDate(new Date(v.ts).toISOString().slice(0, 10)),
    mine: !!v.mine,
    canModerate: !!v.mine,
  };
}

export function CveContent({ demo }: { demo: DemoData | null }) {
  const router = useRouter();
  const { user } = useSessionUser();
  const demoMode = demo !== null;
  const configured = isSupabaseConfigured();
  const online = configured && !demoMode;

  /* ------------------------- Modo demo / local ------------------------- */
  const [localCves, setLocalCves] = useState<DemoCve[]>(demo?.cves ?? []);

  /* --------------------------- Modo en línea --------------------------- */
  const [serverCves, setServerCves] = useState<CveFinding[]>([]);
  const [reporterHandles, setReporterHandles] = useState<
    Record<string, string>
  >({});
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [product, setProduct] = useState("");
  const [severity, setSeverity] = useState<CveSeverity>("media");
  const [demoSeverity, setDemoSeverity] = useState(SEVERITIES[2]);
  const [status, setStatus] = useState(CVE_STATUS[0]);
  const [cwe, setCwe] = useState("");
  const [credit, setCredit] = useState("");
  const [desc, setDesc] = useState("");
  const [notice, setNotice] = useState("");

  const loadOnline = useCallback(async () => {
    const supabase = createClient();
    setLoading(true);
    try {
      const { data: cveData, error: cveError } = await supabase
        .from("cve_findings")
        .select(
          "id,title,description,severity,cwe,status,reporter_id,vendor,reported_at,created_at,updated_at",
        )
        .order("created_at", { ascending: false });
      if (cveError) throw cveError;
      const findings = (cveData ?? []) as CveFinding[];
      const reporterIds = Array.from(
        new Set(findings.map((f) => f.reporter_id)),
      );
      let handles: Record<string, string> = {};
      if (reporterIds.length > 0) {
        const { data: profData, error: profError } = await supabase
          .from("profiles_public")
          .select("id,handle")
          .in("id", reporterIds);
        if (profError) throw profError;
        handles = Object.fromEntries(
          ((profData ?? []) as { id: string; handle: string }[]).map((p) => [
            p.id,
            p.handle,
          ]),
        );
      }
      setServerCves(findings);
      setReporterHandles(handles);
    } catch (err) {
      setNotice(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadIsAdmin = useCallback(async (userId: string) => {
    const supabase = createClient();
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      setIsAdmin((data as { role: string } | null)?.role === "admin");
    } catch {
      setIsAdmin(false);
    }
  }, []);

  useEffect(() => {
    if (!online) return;
    async function loadInitial() {
      await loadOnline();
    }
    void loadInitial();
  }, [online, loadOnline]);

  useEffect(() => {
    if (!online || !user) return;
    const userId = user.id;
    async function checkAdmin() {
      await loadIsAdmin(userId);
    }
    void checkAdmin();
  }, [online, user, loadIsAdmin]);

  function requireLogin(): boolean {
    if (!user) {
      router.push("/login?next=/cve");
      return false;
    }
    return true;
  }

  /* --------------------- Acciones demo / local --------------------- */
  function createLocalCve() {
    const t = title.trim();
    if (!t) {
      setNotice("El hallazgo necesita título.");
      return;
    }
    setLocalCves((prev) => [
      {
        id: `local-${Date.now()}`,
        title: t,
        product: product.trim(),
        severity: demoSeverity,
        status,
        credit: credit.trim(),
        desc: desc.trim(),
        ts: Date.now(),
        mine: true,
      },
      ...prev,
    ]);
    setTitle("");
    setProduct("");
    setDemoSeverity(SEVERITIES[2]);
    setStatus(CVE_STATUS[0]);
    setCredit("");
    setDesc("");
    setShowForm(false);
    setNotice(
      demoMode
        ? "Hallazgo registrado (solo en esta demostración: no se guarda)."
        : "Hallazgo registrado solo en esta pantalla: sin conexión con el servidor se pierde al recargar.",
    );
  }

  function updateLocalStatus(id: string, next: string) {
    setLocalCves((prev) =>
      prev.map((v) => (v.id === id ? { ...v, status: next } : v)),
    );
    setNotice(
      demoMode
        ? `Estado actualizado a «${next}» (solo en esta demostración: no se guarda).`
        : `Estado actualizado a «${next}» solo en esta pantalla: sin conexión con el servidor se pierde al recargar.`,
    );
  }

  function deleteLocalCve(id: string) {
    setLocalCves((prev) => prev.filter((v) => v.id !== id));
    setNotice(
      demoMode
        ? "Hallazgo eliminado (solo en esta demostración: no se guarda)."
        : "Hallazgo eliminado solo en esta pantalla.",
    );
  }

  /* ----------------------- Acciones en línea ----------------------- */
  async function createOnlineCve() {
    if (!requireLogin() || !user) return;
    const t = title.trim();
    if (!t) {
      setNotice("El hallazgo necesita título.");
      return;
    }
    const supabase = createClient();
    try {
      const { error } = await supabase.from("cve_findings").insert({
        title: t,
        description: desc.trim(),
        severity,
        cwe: cwe.trim() === "" ? "" : cwe.trim().toUpperCase(),
        vendor: product.trim(),
        reporter_id: user.id,
        /* Sin status: nace en_revision por defecto en la BD. Sin PoC. */
      });
      if (error) throw error;
      setTitle("");
      setProduct("");
      setSeverity("media");
      setCwe("");
      setDesc("");
      setShowForm(false);
      setNotice(
        "Hallazgo registrado en el servidor en estado «En revisión».",
      );
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  async function updateOnlineStatus(id: string, next: string) {
    const supabase = createClient();
    try {
      const { error } = await supabase
        .from("cve_findings")
        .update({ status: next as CveStatus })
        .eq("id", id);
      if (error) throw error;
      setNotice(`Estado actualizado a «${statusLabel(next as CveStatus)}».`);
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  async function deleteOnlineCve(id: string) {
    const supabase = createClient();
    try {
      const { error } = await supabase
        .from("cve_findings")
        .delete()
        .eq("id", id);
      if (error) throw error;
      setNotice("Hallazgo eliminado del servidor.");
      await loadOnline();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  }

  /* --------------------------- Vista unida --------------------------- */
  /* isAdmin solo vale con sesión: sin usuario, un valor viejo no
     debe dar permisos. */
  const adminNow = user ? isAdmin : false;
  const onlineViews: CveView[] = online
    ? serverCves.map((f) => ({
        id: f.id,
        title: f.title,
        description: f.description,
        severityValue: f.severity,
        severityLabel: severityLabel(f.severity),
        statusValue: f.status,
        statusLabel: statusLabel(f.status),
        vendor: f.vendor,
        cwe: f.cwe,
        reporterLabel: reporterHandles[f.reporter_id]
          ? `@${reporterHandles[f.reporter_id]}`
          : "",
        dateLabel: fmtDate(f.reported_at.slice(0, 10)),
        mine: user?.id === f.reporter_id,
        canModerate: user?.id === f.reporter_id || adminNow,
        /* Cambiar el estado es solo de admin (migración 014): el
           reportero ve su hallazgo y puede borrarlo, pero no
           publicarlo él mismo. */
        canChangeStatus: adminNow,
      }))
    : [];

  const views: CveView[] = online
    ? onlineViews
    : localCves.map(demoCveToView);

  const statusOptions = online
    ? STATUS_OPTIONS
    : CVE_STATUS.map((s) => ({ value: s, label: s }));

  function createCve() {
    if (online) void createOnlineCve();
    else createLocalCve();
  }

  function updateStatus(id: string, next: string) {
    if (online) void updateOnlineStatus(id, next);
    else updateLocalStatus(id, next);
  }

  return (
    <>
      <SectionHeader
        title="CVE colaborativo"
        desc="Tablero de hallazgos de la comunidad, con divulgación responsable."
        actions={
          <Button variant="accent" ariaExpanded={showForm} onClick={() => setShowForm((v) => !v)}>
            + Registrar hallazgo
          </Button>
        }
      />
      {/* Fase 5: tarjeta zinc con borde e icono de escudo. */}
      <div className="card cve-notice">
        <Icon name="shield" size={20} />
        <div>
          <h3 style={{ fontSize: "1rem" }}>
            Divulgación responsable, siempre
          </h3>
          <p style={{ margin: ".35rem 0 0", fontSize: ".92rem" }}>
            Primero se reporta al fabricante, se espera la corrección y recién
            entonces se comparte. En este tablero <b>no</b> se publican pruebas
            de concepto (PoC) ni pasos de explotación: solo el hallazgo, su
            severidad, el estado y el crédito.
          </p>
        </div>
      </div>
      {!online ? <BackendNotice /> : null}
      {notice ? <div className="notice" role="status">{notice}</div> : null}

      {showForm ? (
        <div className="card">
          <label htmlFor="vTitle">Título del hallazgo *</label>
          <input
            id="vTitle"
            type="text"
            maxLength={90}
            placeholder="Ej. Subida de archivos sin validación en panel de comentarios"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <label htmlFor="vProduct">Producto y versión afectados</label>
          <input
            id="vProduct"
            type="text"
            maxLength={70}
            placeholder="Ej. helpdesk-web 2.4.1"
            value={product}
            onChange={(e) => setProduct(e.target.value)}
          />
          <label htmlFor="vSev">Severidad</label>
          {online ? (
            <select
              id="vSev"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as CveSeverity)}
            >
              {SEVERITY_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          ) : (
            <select
              id="vSev"
              value={demoSeverity}
              onChange={(e) => setDemoSeverity(e.target.value)}
            >
              {SEVERITIES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          )}
          {online ? (
            <>
              <label htmlFor="vCwe">CWE (opcional)</label>
              <input
                id="vCwe"
                type="text"
                maxLength={16}
                placeholder="Ej. CWE-79"
                value={cwe}
                onChange={(e) => setCwe(e.target.value)}
              />
              <p className="hint" style={{ margin: ".2rem 0 0" }}>
                El hallazgo nace en estado «En revisión»: solo un admin
                cambia el estado después de revisarlo.
              </p>
            </>
          ) : (
            <>
              <label htmlFor="vStatus">Estado de la divulgación</label>
              <select
                id="vStatus"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                {CVE_STATUS.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <label htmlFor="vCredit">Crédito (quién lo encontró)</label>
              <input
                id="vCredit"
                type="text"
                maxLength={50}
                placeholder="Tu nombre o apodo"
                value={credit}
                onChange={(e) => setCredit(e.target.value)}
              />
            </>
          )}
          <label htmlFor="vDesc">
            Descripción breve (sin PoC ni pasos de explotación)
          </label>
          <textarea
            id="vDesc"
            maxLength={500}
            placeholder="Qué componente falla, qué impacto tiene y qué recomendaste. Nada de código de explotación."
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
          <div className="form-actions">
            <Button onClick={createCve}>Guardar hallazgo</Button>
          </div>
        </div>
      ) : null}

      {online && loading && views.length === 0 ? (
        <p className="hint" role="status">Cargando hallazgos…</p>
      ) : views.length === 0 ? (
        <EmptyState
          icon="🐞"
          title="El tablero está vacío"
          text="Aquí se registran las vulnerabilidades que tu comunidad encuentre y reporte de forma responsable: severidad, estado de la divulgación y crédito a quien la halló."
          action={{ label: "Registrar un hallazgo", onClick: () => setShowForm(true) }}
          secondaryAction={{ label: "Aprender divulgación responsable", href: "/aprender" }}
        />
      ) : (
        <div className="card-grid">
          {views.map((v) => (
            <CveCard
              key={v.id}
              cve={v}
              statusOptions={statusOptions}
              onStatusChange={updateStatus}
              onDelete={online ? deleteOnlineCve : deleteLocalCve}
            />
          ))}
        </div>
      )}
    </>
  );
}
