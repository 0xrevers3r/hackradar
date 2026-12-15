/* /descargar — Server Component: presentación y descarga de la APK
   Android de HackRadar (para probar con amigos, fuera de tiendas).
   El enlace vive en una sola constante (src/lib/androidApp.ts):
   vacía = «APK en preparación» con botón deshabilitado; con la URL
   pública pegada, el botón se activa sin tocar esta página.
   Con ?demo=1 renderiza igual (el AppShell muestra la insignia
   DEMO); el estado del botón refleja siempre la constante real. */

import type { Metadata } from "next";
import BrandLogo from "@/components/BrandLogo";
import { Icon, type IconName } from "@/components/Icon";
import { SectionHeader } from "@/components/ui";
import {
  ANDROID_APK_URL,
  ANDROID_MIN_API,
  ANDROID_MIN_VERSION,
  ANDROID_PACKAGE,
  ANDROID_SIZE_LABEL,
  ANDROID_VERSION_CODE,
  ANDROID_VERSION_NAME,
  isAndroidApkAvailable,
} from "@/lib/androidApp";
import { isDemoSearchParams } from "@/lib/demo";

export const metadata: Metadata = {
  title: "Descargar app · HackRadar",
  description:
    "Descarga la app Android de HackRadar: muro, mensajes, comunidades y CTF en tu teléfono, con tu misma cuenta.",
};

/* La página lee searchParams (?demo=1): sin esto Next.js 16
   (Cache Components) se queja en prerender, igual que en /planes. */
export const instant = false;

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  {
    icon: "home",
    title: "Un muro rápido y directo",
    text: "Publicaciones, reels e historias de la comunidad en una línea de tiempo ágil, pensada para leer y publicar desde el teléfono.",
  },
  {
    icon: "chat",
    title: "Mensajes en tiempo real",
    text: "Conversaciones con solicitudes, presencia en línea, «escribiendo…» y notas efímeras, sin recargar la página.",
  },
  {
    icon: "users",
    title: "Comunidad y eventos",
    text: "Comunidades, páginas, equipos y hackatones con asistencia y recordatorios: la parte social de HackRadar, con identidad propia.",
  },
  {
    icon: "flag",
    title: "Arcade CTF y laboratorio",
    text: "Retos, rachas de aprendizaje y terminal de práctica para competir y entrenar entre publicación y publicación.",
  },
];

const STEPS = [
  {
    title: "Descarga la APK",
    text: "Toca el botón de descarga desde tu teléfono Android. El archivo se guarda en tu carpeta de Descargas.",
  },
  {
    title: "Permite la instalación",
    text: "Como no viene de una tienda, Android pedirá permitir instalaciones desde tu navegador. Actívalo solo para esta descarga y solo si el archivo salió de esta página.",
  },
  {
    title: "Abre el archivo e instala",
    text: "Toca la APK descargada y confirma la instalación. Si Play Protect muestra un aviso, revisa que el nombre sea HackRadar y continúa con «Instalar de todas formas».",
  },
  {
    title: "Entra con tu cuenta",
    text: "Abre HackRadar e inicia sesión con la misma cuenta de la web: tu perfil, mensajes y progreso son los mismos.",
  },
];

export default async function Page(props: PageProps<"/descargar">) {
  const sp = await props.searchParams;
  const demo = isDemoSearchParams(sp);
  const available = isAndroidApkAvailable();

  return (
    <>
      <SectionHeader
        title="Descargar app"
        desc="HackRadar en tu teléfono Android: la misma comunidad, mensajes y retos de la web, en una app ligera para probar con amigos."
      />

      <section className="dl-hero" aria-label="App Android de HackRadar">
        <div className="dl-hero-copy">
          <p className="dl-eyebrow">
            <BrandLogo className="dl-eyebrow-logo" />
            HackRadar para Android
          </p>
          <h2>Tu comunidad hacker, en el bolsillo.</h2>
          <p className="dl-lead">
            Una combinación con identidad propia: el muro ágil de una red
            social moderna, mensajes en tiempo real, comunidades y eventos,
            y el arcade de CTF y laboratorio que ya conoces. La app carga
            HackRadar en vivo, así que cada mejora de la web llega a tu
            teléfono sin esperar actualizaciones de tienda.
          </p>

          <div className="dl-actions">
            {available ? (
              <a
                className="btn accent dl-download"
                href={ANDROID_APK_URL}
                rel="noopener noreferrer"
              >
                <Icon name="download" size={20} />
                Descargar APK · v{ANDROID_VERSION_NAME}
              </a>
            ) : (
              <button
                type="button"
                className="btn accent dl-download"
                disabled
                aria-describedby="dl-preparing"
              >
                <Icon name="download" size={20} />
                APK en preparación
              </button>
            )}
            <p className="hint" id="dl-preparing" role="status">
              {available
                ? "Descarga directa, sin tienda de apps. Revisa los pasos de instalación aquí abajo."
                : "La primera APK todavía se está preparando. En cuanto esté lista, el botón de descarga se activa en esta misma página."}
            </p>
            {demo ? (
              <p className="hint">
                Vista de demostración: el botón refleja el estado real de la
                descarga.
              </p>
            ) : null}
          </div>

          <dl className="dl-meta">
            <div>
              <dt>Versión</dt>
              <dd>
                {ANDROID_VERSION_NAME} ({ANDROID_VERSION_CODE})
              </dd>
            </div>
            <div>
              <dt>Android mínimo</dt>
              <dd>
                {ANDROID_MIN_VERSION} · API {ANDROID_MIN_API}
              </dd>
            </div>
            <div>
              <dt>Tamaño</dt>
              <dd>{ANDROID_SIZE_LABEL}</dd>
            </div>
            <div>
              <dt>Paquete</dt>
              <dd className="mono">{ANDROID_PACKAGE}</dd>
            </div>
          </dl>
        </div>

        {/* Teléfono decorativo: maqueta del muro, sin datos reales. */}
        <div className="dl-phone" aria-hidden="true">
          <div className="dl-phone-notch" />
          <div className="dl-phone-head">
            <BrandLogo className="dl-phone-logo" />
            <span>
              Hack<span className="dl-dim">Radar</span>
            </span>
            <span className="dl-phone-dot" />
          </div>
          <div className="dl-phone-tabs">
            <span className="active">Para ti</span>
            <span>Comunidad</span>
            <span>CTF</span>
          </div>
          <div className="dl-phone-post">
            <span className="dl-avatar" />
            <div>
              <span className="dl-bar strong" />
              <span className="dl-bar" />
              <span className="dl-bar short" />
            </div>
          </div>
          <div className="dl-phone-card">
            <Icon name="flag" size={18} />
            <div>
              <b>Reto CTF de la semana</b>
              <span>Terminal incluida · suma a tu racha</span>
            </div>
          </div>
          <div className="dl-phone-post">
            <span className="dl-avatar alt" />
            <div>
              <span className="dl-bar strong" />
              <span className="dl-bar" />
            </div>
          </div>
          <div className="dl-phone-nav">
            <Icon name="home" size={19} />
            <Icon name="compass" size={19} />
            <span className="dl-phone-create">
              <Icon name="plus" size={18} />
            </span>
            <Icon name="chat" size={19} />
            <Icon name="user" size={19} />
          </div>
        </div>
      </section>

      <section aria-label="Qué trae la app">
        <div className="dl-grid">
          {FEATURES.map((f) => (
            <article key={f.title} className="card dl-feature">
              <span className="dl-feature-icon">
                <Icon name={f.icon} size={21} />
              </span>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="card dl-steps" aria-label="Cómo instalarla">
        <h3>Cómo instalarla</h3>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="dl-step-num" aria-hidden="true">
                {i + 1}
              </span>
              <div>
                <b>{s.title}</b>
                <p>{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="card flat dl-notes" aria-label="Antes de instalar">
        <h3>Antes de instalar</h3>
        <ul>
          <li>
            <b>Solo desde esta página.</b> Si alguien te pasa la APK por otro
            lado, no la instales: vuelve aquí y descárgala de nuevo.
          </li>
          <li>
            <b>Aviso de origen desconocido.</b> Android y Play Protect avisan
            con cualquier app fuera de tienda; es esperado en esta etapa de
            prueba con amigos.
          </li>
          <li>
            <b>Necesita internet.</b> La app carga HackRadar en vivo: sin
            conexión no hay muro, mensajes ni retos.
          </li>
          <li>
            <b>La misma cuenta.</b> Entras con tu usuario de siempre; no se
            crea una cuenta nueva ni se pierde tu progreso.
          </li>
          <li>
            <b>Sin funciones nativas inventadas.</b> Por ahora no hay
            notificaciones push ni modo sin conexión: es la web completa, en
            una app ligera y a pantalla completa.
          </li>
        </ul>
      </section>
    </>
  );
}
