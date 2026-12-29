/* Documentos legales de HackRadar — agente frontend 3.
   Textos portados de la app vieja (hackradar-web/index.html,
   legalDocHTML), versión 2026-11-24, con datos reales del proyecto
   (DevSecurityMX, devsecuritymx@gmail.com, +52 221 306 0290, Puebla).
   Adaptación del prompt de mejoras (Fase 3): en pantallas de usuario
   final no queda texto técnico — se dice "contraseña protegida" sin
   nombrar algoritmos ni mecanismos, y "almacenamiento local del
   dispositivo" sin nombrar la API. El fondo legal no cambia.
   Los párrafos admiten **negritas** con esa marca. */

import { Icon } from "@/components/Icon";

export const LEGAL_VERSION = "2026-11-24";
export const LEGAL_UPDATED = "24 de noviembre de 2026";

export interface LegalBlock {
  h?: string;
  p?: string;
  ul?: string[];
  ol?: string[];
  table?: { head: string[]; rows: string[][] };
  callout?: string;
}

export interface LegalDoc {
  id: string;
  name: string;
  /** Resumen corto (una tarjeta por documento). */
  summary: string;
  /** Un solo dato clave de la tarjeta. */
  keyFact: string;
  sections: LegalBlock[];
}

const CONTACT =
  "DevSecurityMX · Puebla, México · devsecuritymx@gmail.com · +52 221 306 0290 · www.devsecuritymx.com";

export const LEGAL_DOCS: LegalDoc[] = [
  {
    id: "privacidad",
    name: "Aviso de Privacidad Integral",
    summary:
      "Tratamos solo los datos que tú nos das para crear tu cuenta y usar la comunidad. No vendemos datos personales. Tienes derechos ARCO (acceso, rectificación, cancelación y oposición).",
    keyFact: "Derechos ARCO: respuesta en máximo 20 días hábiles.",
    sections: [
      {
        p: "Conforme a la Ley Federal de Protección de Datos Personales en Posesión de los Particulares (LFPDPPP) de México. Aplica a HackRadar en su versión web y en su app Android.",
      },
      {
        h: "1. Responsable",
        p: `**${CONTACT}**`,
      },
      {
        p: "DevSecurityMX es el responsable del tratamiento de tus datos personales cuando usas HackRadar con el servidor en línea (web y app). En la app, cuando no hay conexión con el servidor, el tratamiento ocurre **solo en tu dispositivo**, bajo tu control, y DevSecurityMX no recibe esos datos hasta que vuelvas a conectarte e inicies sesión.",
      },
      {
        h: "2. Datos que tratamos",
        ul: [
          "**De cuenta:** nombre, apodo (handle), correo electrónico y contraseña protegida (nunca se guarda en texto plano).",
          "**De perfil:** bio, foto de perfil (si la subes), color de avatar y disponibilidad.",
          "**De actividad:** publicaciones (con sus fotos), writeups, comentarios, reacciones, historias de 24 horas, comunidades (sus publicaciones y chats), colecciones de guardados, banner de perfil, equipos, salas, hackatones, CTF, expedientes, hallazgos CVE que registras, avance en guías, XP, puntos, racha y referidos.",
          "**Técnicos mínimos:** tema (claro/oscuro), tu elección de cookies, versión de políticas que viste y, en la versión web, datos necesarios de sesión y seguridad (por ejemplo, registros de acceso para prevenir abuso).",
        ],
      },
      {
        p: "No pedimos datos sensibles (salud, creencias, opiniones políticas, etc.). No subas datos sensibles tuyos ni de terceros a tu perfil, publicaciones o expedientes.",
      },
      {
        h: "3. Finalidades",
        p: "**Primarias (necesarias):** crear y operar tu cuenta, mostrar tu perfil y tu actividad en la comunidad, guardar tu avance, aplicar rangos y referidos, dar soporte, prevenir fraude y abuso, y cumplir obligaciones legales.",
      },
      {
        p: "**Secundarias (opcionales):** avisarte de novedades de HackRadar y DevSecurityMX y mejorar el servicio con información agregada. Puedes oponerte a las secundarias escribiendo a devsecuritymx@gmail.com; negarte no afecta tu uso del servicio.",
      },
      {
        h: "4. Dónde se guardan — servidor y dispositivo",
        ul: [
          "**Con conexión (web y app):** tu cuenta, publicaciones, mensajes y actividad de comunidad se guardan en el servidor de HackRadar (infraestructura en la nube) para que puedas entrar desde varios dispositivos. El acceso está restringido al equipo que opera HackRadar.",
          "**Sin conexión:** HackRadar es 100% en línea y necesita conexión con el servidor para guardar o leer tu cuenta y tu contenido. Solo tus preferencias de este navegador (tema claro/oscuro, elección de cookies y diseño del banner) se guardan en tu dispositivo: tú controlas esa copia y puedes borrarla desde esta sección.",
        ],
      },
      {
        h: "5. Transferencias y encargados",
        p: "No vendemos ni rentamos datos personales. Solo se comparten cuando: (a) tú lo autorizas, (b) un proveedor técnico trata datos por cuenta de DevSecurityMX para operar el servicio (hosting, correo), con obligación de confidencialidad, o (c) una autoridad competente lo requiere conforme a la ley. El contenido que publicas en la comunidad (perfil, publicaciones, writeups) es visible para otros miembros según el diseño del servicio: piensa antes de publicar datos de terceros.",
      },
      {
        h: "6. Conservación",
        p: "En tu navegador (tema, elección de cookies y diseño del banner), hasta que tú los borres o borres los datos del sitio. En el servidor, mientras tu cuenta esté activa y el tiempo necesario para cumplir las finalidades y obligaciones legales; después se suprimen o anonimizan.",
      },
      {
        h: "7. Tus derechos ARCO y revocación",
        p: "Puedes ejercer **Acceso, Rectificación, Cancelación y Oposición**, revocar tu consentimiento y limitar el uso de tus datos. En esta versión: descarga tu copia o borra tus datos de este navegador desde **Políticas y legal → Tus datos** o desde Ajustes. Para borrar tu cuenta del servidor, usa **Ajustes → Mi cuenta → Eliminar mi cuenta** (pide doble confirmación; es definitivo). Para cualquier solicitud adicional, escribe a **devsecuritymx@gmail.com** con tu correo de cuenta y qué derecho quieres ejercer. Respondemos en un máximo de **20 días hábiles** y, si procede, lo hacemos efectivo en 15 días hábiles más, conforme a la LFPDPPP. También puedes acudir al organismo garante competente en México si consideras que tu derecho no fue atendido.",
      },
      {
        h: "8. Menores de edad y escuelas",
        p: "HackRadar está dirigido a personas interesadas en seguridad informática. Si eres menor de edad, usa el servicio con autorización y supervisión de tu madre, padre o tutor, y nunca compartas datos de contacto, ubicación ni datos de tu escuela sin ese permiso. En actividades con escuelas, DevSecurityMX trata solo los datos mínimos acordados con la institución y no publica fotos ni datos de estudiantes sin autorización expresa de la escuela y de madres/padres o tutores.",
      },
      {
        h: "9. Cambios a este aviso",
        p: `Si cambia este aviso, se publicará la nueva versión en esta misma sección (web y app) con su fecha. Los cambios sustanciales se anunciarán dentro del servicio. La versión vigente es la ${LEGAL_VERSION}, actualizada el ${LEGAL_UPDATED}.`,
      },
    ],
  },
  {
    id: "cookies",
    name: "Política de Cookies y almacenamiento local",
    summary:
      "Solo esenciales y de preferencias en esta versión. Nada de publicidad ni rastreo entre sitios. Tú eliges: todo o solo lo esencial.",
    keyFact: "Sin cookies de publicidad ni rastreo entre sitios.",
    sections: [
      {
        p: `Aplica a HackRadar web y a la app Android. Última actualización: ${LEGAL_UPDATED}.`,
      },
      {
        h: "1. Qué usamos y por qué",
        p: "Una **cookie** es un archivo pequeño que un sitio guarda en tu navegador. El **almacenamiento local** cumple una función parecida dentro de la app. HackRadar los usa para que el servicio funcione: sin ellos no podrías iniciar sesión ni se guardaría tu avance en esta versión.",
      },
      {
        table: {
          head: ["Tipo", "Para qué", "Ejemplos", "Duración"],
          rows: [
            [
              "**Estrictamente necesarias**",
              "Sesión, seguridad y funcionamiento básico. No se pueden desactivar sin romper el servicio.",
              "Sesión de cuenta, registro de cuentas y datos de la app en este dispositivo",
              "Hasta que cierres sesión, borres los datos o desinstales",
            ],
            [
              "**Preferencias**",
              "Recordar cómo te gusta usar HackRadar.",
              "Tema claro/oscuro, elección de cookies, tours ya vistos, pestaña legal",
              "Persistente en tu dispositivo hasta que la cambies o borres los datos",
            ],
            [
              "**Funcionales de la comunidad**",
              "Guardar tu contenido y tu progreso en el servidor.",
              "Perfil, publicaciones, XP, racha, guías, CTF, equipos y expedientes",
              "Mientras tu cuenta esté activa",
            ],
            [
              "**Publicidad / rastreo entre sitios**",
              "**No usamos** cookies de publicidad, venta de datos ni rastreadores de terceros en esta versión.",
              "— Ninguna —",
              "—",
            ],
          ],
        },
      },
      {
        h: "2. Tu elección",
        p: "Al entrar, el aviso te deja elegir **Aceptar todo** (necesarias + preferencias) o **Solo esenciales**. Como en esta versión las preferencias (tema, tours) también se guardan localmente para que la app sea usable, “solo esenciales” limita el tratamiento a lo indispensable para operar tu cuenta y tu contenido, sin ningún uso publicitario ni analítico de terceros. Puedes cambiar tu decisión cuando quieras desde esta sección o desde Ajustes.",
      },
      {
        h: "3. Cómo borrarlo todo",
        p: "Desde **Políticas y legal → Tus datos → Borrar mi cuenta y datos** eliminas tus datos de este navegador. También puedes borrar el almacenamiento desde los ajustes de tu navegador (sitios → HackRadar → borrar datos) o desinstalar la app. Ten en cuenta que lo que solo exista en este navegador se pierde al borrarlo: **borrar lo local es definitivo** para esa copia; tu cuenta en el servidor se borra desde **Ajustes → Mi cuenta → Eliminar mi cuenta**.",
      },
      {
        h: "4. Versión web",
        p: "En hackradar web se aplican las mismas categorías. Si en el futuro se agregara analítica propia y respetuosa con la privacidad, se actualizará esta política y la tabla antes de activarla, indicando proveedor, finalidad y duración. Nunca se activará publicidad comportamental sin actualizar esta política y pedir el consentimiento que corresponda.",
      },
      { p: `Contacto: **${CONTACT}**` },
    ],
  },
  {
    id: "seguridad",
    name: "Política de Seguridad de la Información",
    summary:
      "Tu contraseña nunca se guarda en texto plano. Aun así, usa una contraseña única y protege tu dispositivo.",
    keyFact: "Tu contraseña nunca se guarda en texto plano: ni el equipo puede verla.",
    sections: [
      {
        p: `Cómo protege HackRadar tus datos y cómo debes proteger tu cuenta. Última actualización: ${LEGAL_UPDATED}.`,
      },
      {
        h: "1. Nuestro compromiso",
        p: "HackRadar es un producto de DevSecurityMX, empresa de seguridad ofensiva y defensiva. Aplicamos al propio servicio las prácticas que enseñamos: mínimo privilegio, divulgación responsable, corrección priorizada por riesgo y transparencia cuando algo sale mal.",
      },
      {
        h: "2. Medidas en la app",
        ul: [
          "**Conexión cifrada:** cuando el servidor está en línea, tu cuenta, tus publicaciones y tus mensajes viajan por **HTTPS** hasta el servidor de HackRadar. Sin conexión, los datos permanecen solo en tu dispositivo: protégelo con bloqueo de pantalla y actualizaciones.",
          "**Contraseñas protegidas:** nunca en texto plano. Se guardan transformadas de forma que nadie pueda leerlas, con una protección única por cuenta. Ni siquiera nosotros podemos ver tu contraseña.",
          "**Foto reducida localmente:** tu foto de perfil se reduce en tu dispositivo antes de guardarse; si se sincroniza con tu cuenta, viaja por HTTPS.",
          "**Sin rastreadores:** la app no integra analítica ni publicidad de terceros.",
        ],
      },
      {
        h: "3. Medidas en el servidor",
        ul: [
          "Comunicación cifrada con **HTTPS**; contraseñas protegidas de forma irreversible; sesiones con token protegido y expiración.",
          "Acceso administrativo restringido, con autenticación reforzada para el equipo operador.",
          "Copias y registros mínimos necesarios para operar, prevenir abuso y responder incidentes.",
          "Revisión de dependencias y corrección de vulnerabilidades por severidad; los hallazgos de la comunidad se gestionan con la Política de Divulgación Responsable.",
        ],
      },
      {
        h: "4. Tu parte: protege tu cuenta",
        ul: [
          "Usa una **contraseña única** para HackRadar (mínimo 8 caracteres; mejor una frase larga) y no la compartas.",
          "No compartas tu dispositivo desbloqueado; en esta versión, quien abre la app con tu sesión iniciada ve tu contenido local.",
          "Cierra sesión en dispositivos compartidos y borra tus datos locales si vendes o regalas el equipo.",
          "Desconfía de mensajes que te pidan tu contraseña o tu código de referido a cambio de premios: HackRadar nunca te pedirá tu contraseña por correo o mensaje.",
        ],
      },
      {
        h: "5. Incidentes",
        p: "Si detectamos un incidente que afecte datos personales en la versión web, lo contendremos, evaluaremos el riesgo y notificaremos a las personas afectadas y, cuando la ley lo exija, a la autoridad, sin demora injustificada y con información clara sobre qué pasó y qué pueden hacer. En la app, un incidente típico es la pérdida o compromiso de tu dispositivo: cambia tu contraseña de HackRadar (y la de cualquier otra cuenta donde la reutilizaras) y borra los datos locales si recuperas el acceso.",
      },
      {
        h: "6. Reportar un problema de seguridad",
        p: "Si encuentras una vulnerabilidad en HackRadar web, la app o devsecuritymx.com, **no la explotes ni la publiques**: sigue la pestaña **Divulgación responsable** y escribe a **devsecuritymx@gmail.com** con el asunto «Seguridad HackRadar». Agradecemos el reporte, damos crédito con tu permiso y no tomaremos acciones contra quien investiga de buena fe siguiendo esa política.",
      },
    ],
  },
  {
    id: "terminos",
    name: "Términos de uso",
    summary:
      "Al crear tu cuenta aceptas estos términos: hacking ético con autorización, respeto y divulgación responsable.",
    keyFact: "Usuarios: todo gratis. Solo los organizadores pagan.",
    sections: [
      {
        p: `Al crear tu cuenta o usar HackRadar web o app aceptas estos términos. Última actualización: ${LEGAL_UPDATED}.`,
      },
      {
        h: "1. El servicio",
        p: "HackRadar es una comunidad gratuita para aprender y practicar seguridad informática: muro, hackatones, CTF, salas, equipos, tablero CVE colaborativo, guías y CTF guiados, expedientes, niveles y rangos. Para usuarios todo es gratis, con todas las funciones desbloqueadas: no hay planes de usuario pagados. Apoyar voluntariamente en Buy Me a Coffee sostiene el alojamiento y el mantenimiento, pero no desbloquea nada ni es requisito para usar el servicio. Solo las cuentas de organizador para empresas, escuelas y comunidades pagan, según la tabla de Planes y apoyo, con Mercado Pago: el pago se hace en el checkout de Mercado Pago y la activación es automática al aprobarse; HackRadar nunca ve ni guarda datos de tarjeta.",
      },
      {
        h: "2. Tu cuenta",
        ul: [
          "Eres responsable de la actividad con tu cuenta y de mantener tu contraseña en secreto.",
          "La información de registro debe ser veraz. Una persona no debe suplantar a otra ni crear cuentas para evadir una sanción.",
          "Los rangos de cupo limitado (Pionero, Impulsor, Fundador Premium), el rango de referidos y el XP se asignan con las reglas publicadas en la app; manipular referidos, XP o canjes puede llevar a revertirlos.",
        ],
      },
      {
        h: "3. Uso aceptable — hacking ético, siempre",
        ul: [
          "**Solo con autorización:** practica únicamente en tus sistemas, laboratorios, CTF y entornos donde tengas permiso expreso. Atacar, escanear o acceder a sistemas de terceros sin autorización está prohibido y puede ser delito.",
          "**Nada de daño:** prohibido publicar o compartir malware funcional, credenciales de terceros, datos personales ajenos, instrucciones para defraudar o contenido que facilite ataques reales.",
          "**Tablero CVE sin exploits:** en HackRadar se registra el hallazgo (producto, severidad, estado y crédito), **sin pruebas de concepto ni pasos de explotación** antes de la corrección y la divulgación coordinada.",
          "**Respeto:** nada de acoso, discriminación, spam, ni contenido sexual con menores (tolerancia cero: se elimina y se reporta a la autoridad cuando corresponda).",
          "**Tu contenido es tuyo:** conservas los derechos sobre lo que publicas y nos autorizas solo a mostrarlo dentro del servicio para operarlo. No publiques contenido de terceros sin permiso.",
        ],
      },
      {
        h: "4. Moderación y sanciones",
        p: "Podemos ocultar o eliminar contenido y suspender o cancelar cuentas que violen estos términos, protejan a la comunidad o lo exija la ley, procurando avisar y explicar el motivo cuando sea posible. Si no estás de acuerdo con una decisión, escribe a devsecuritymx@gmail.com.",
      },
      {
        h: "5. Disponibilidad y responsabilidad",
        p: "El servicio se ofrece “tal cual”, con esfuerzo razonable de disponibilidad y corrección. Lo que guardes **solo en tu navegador** (tema, elección de cookies, diseño del banner) no se puede recuperar si lo borras, pierdes el equipo o desinstalas la app; lo de tu cuenta en el servidor se recupera iniciando sesión. Descarga tu copia periódicamente si la quieres conservar. Nada en estos términos limita los derechos que la ley te reconoce como consumidor en México.",
      },
      {
        h: "6. Precios y cambios",
        p: "Para usuarios el servicio es gratuito. Los precios de organizador se muestran en pesos mexicanos (MXN) en la sección Planes y apoyo. Si un precio o condición de organizador cambia, se publicará en la app/web antes de aplicarse a nuevos periodos. Si cambian estos Términos, se actualizará la fecha en esta sección; seguir usando el servicio después del cambio implica aceptarlos. Si un cambio sustancial te perjudica, puedes dejar de usar el servicio y ejercer tu derecho de cancelación de datos.",
      },
      {
        h: "7. Ley aplicable",
        p: `Estos términos se rigen por las leyes de México. Para cualquier controversia, las partes se someten a los tribunales competentes de Puebla, México, sin renunciar a los derechos que como consumidor te correspondan. Contacto: **${CONTACT}**`,
      },
    ],
  },
  {
    id: "divulgacion",
    name: "Política de Divulgación Responsable",
    summary:
      "Primero se reporta en privado, se espera la corrección y recién entonces se comparte. Sin pruebas de concepto ni pasos de explotación en el tablero CVE.",
    keyFact: "Reporta a devsecuritymx@gmail.com, asunto «Seguridad HackRadar».",
    sections: [
      {
        p: `Para quien investiga seguridad en HackRadar, DevSecurityMX y en software de terceros dentro de la comunidad. Última actualización: ${LEGAL_UPDATED}.`,
      },
      {
        h: "1. La regla de oro",
        callout:
          "Primero se reporta en privado a quien mantiene el software, se espera la corrección y recién entonces se comparte. En el tablero CVE de HackRadar no se publican pruebas de concepto (PoC) ni pasos de explotación.",
      },
      {
        h: "2. Cómo reportar a HackRadar / DevSecurityMX",
        ol: [
          "Escribe a **devsecuritymx@gmail.com** con el asunto «Seguridad HackRadar» (o «Divulgación responsable»).",
          "Incluye: producto y versión, descripción clara, impacto, pasos mínimos para reproducir en un entorno controlado y, si tienes, una sugerencia de corrección. No incluyas datos personales de terceros.",
          "Te confirmamos recepción, evaluamos la severidad y te mantenemos al tanto del estado: **Reportado → Confirmado → Corregido → Publicado**.",
          "Con tu permiso, te damos crédito público por el hallazgo. Nunca publicaremos tu reporte con datos que te identifiquen sin tu autorización.",
        ],
      },
      {
        h: "3. Puerto seguro (safe harbor)",
        p: "No tomaremos acciones legales ni sancionaremos en la comunidad a quien, de buena fe: investigue solo lo necesario para demostrar el hallazgo, no dañe datos ni interrumpa el servicio, no acceda a datos de otras personas más allá de lo imprescindible para probar el problema (y los borre después), y nos dé un tiempo razonable para corregir antes de cualquier publicación. Esta política no autoriza actividades contra sistemas de terceros ajenos a HackRadar/DevSecurityMX.",
      },
      {
        h: "4. Hallazgos sobre software de terceros (tablero CVE)",
        ul: [
          "Registra solo hallazgos propios o con crédito correcto a quien reportó.",
          "Actualiza el estado conforme avance la divulgación coordinada con el fabricante.",
          "Si el fabricante no responde, espera un plazo razonable (como referencia, 90 días) y valora el riesgo antes de cualquier detalle público; ante la duda, pide orientación a devsecuritymx@gmail.com.",
          "Queda prohibido usar la comunidad para vender, subastar o extorsionar con vulnerabilidades sin corregir (zero-days) o para coordinar ataques.",
        ],
      },
      {
        h: "5. Alcance",
        p: "Dentro del alcance: HackRadar web, la app Android de HackRadar y www.devsecuritymx.com. Fuera del alcance: ataques de denegación de servicio, ingeniería social contra el equipo o usuarios, spam automatizado y vulnerabilidades en servicios de terceros que solo se reflejan sin impacto demostrable. Aun así, si dudas, repórtalo: preferimos un reporte de más que un silencio.",
      },
      { p: `Contacto de seguridad: **${CONTACT}**` },
    ],
  },
  {
    id: "normas",
    name: "Normas de la comunidad",
    summary:
      "Hacking ético y con autorización. Nada de atacar sistemas sin permiso, publicar exploits ni acosar.",
    keyFact: "Tolerancia cero con contenido sexual con menores: se elimina y se reporta.",
    sections: [
      {
        h: "1. Hacking ético, siempre",
        ul: [
          "Practica únicamente en tus sistemas, laboratorios, CTF y entornos donde tengas permiso expreso.",
          "Atacar, escanear o acceder a sistemas de terceros sin autorización está prohibido y puede ser delito.",
          "En el tablero CVE se registra el hallazgo (producto, severidad, estado y crédito), sin pruebas de concepto ni pasos de explotación antes de la corrección y la divulgación coordinada.",
        ],
      },
      {
        h: "2. Respeto y convivencia",
        ul: [
          "Nada de acoso, discriminación, insultos ni spam.",
          "Nada de contenido sexual con menores: tolerancia cero, se elimina y se reporta a la autoridad cuando corresponda.",
          "No publiques datos personales ajenos, credenciales de terceros ni contenido que facilite ataques reales.",
        ],
      },
      {
        h: "3. Tu contenido es tuyo",
        p: "Conservas los derechos sobre lo que publicas y nos autorizas solo a mostrarlo dentro del servicio para operarlo. No publiques contenido de terceros sin permiso.",
      },
      {
        h: "4. Moderación y sanciones",
        p: "Podemos ocultar o eliminar contenido y suspender o cancelar cuentas que violen estas normas, procurando avisar y explicar el motivo cuando sea posible. Si no estás de acuerdo con una decisión, escribe a devsecuritymx@gmail.com.",
      },
      {
        h: "5. Cómo reportar un problema",
        p: "Si ves contenido que viola estas normas o un problema de seguridad, escríbenos a **devsecuritymx@gmail.com** (para seguridad, asunto «Seguridad HackRadar»). No envíes contraseñas ni datos sensibles por correo.",
      },
    ],
  },
];

/** Renderiza texto con **negritas** (marca mínima, sin HTML de usuario). */
function rich(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? (
      <b key={i}>{part.slice(2, -2)}</b>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

function BlockView({ block }: { block: LegalBlock }) {
  return (
    <>
      {block.h ? (
        <h4 style={{ margin: "1rem 0 .3rem", fontSize: ".95rem" }}>{block.h}</h4>
      ) : null}
      {block.p ? (
        <p style={{ margin: ".3rem 0", fontSize: ".92rem", lineHeight: 1.6, color: "var(--ink2)" }}>
          {rich(block.p)}
        </p>
      ) : null}
      {block.callout ? (
        <p
          style={{
            margin: ".5rem 0",
            fontSize: ".92rem",
            lineHeight: 1.6,
            padding: ".7rem .85rem",
            border: "1px solid var(--border-2)",
            borderRadius: 8,
            background: "var(--surface-2)",
          }}
        >
          {rich(block.callout)}
        </p>
      ) : null}
      {block.ul ? (
        <ul style={{ margin: ".3rem 0", paddingLeft: "1.2rem", fontSize: ".92rem", lineHeight: 1.6, color: "var(--ink2)" }}>
          {block.ul.map((item, i) => (
            <li key={i} style={{ marginBottom: ".25rem" }}>
              {rich(item)}
            </li>
          ))}
        </ul>
      ) : null}
      {block.ol ? (
        <ol style={{ margin: ".3rem 0", paddingLeft: "1.2rem", fontSize: ".92rem", lineHeight: 1.6, color: "var(--ink2)" }}>
          {block.ol.map((item, i) => (
            <li key={i} style={{ marginBottom: ".25rem" }}>
              {rich(item)}
            </li>
          ))}
        </ol>
      ) : null}
      {block.table ? (
        <div style={{ overflowX: "auto", margin: ".5rem 0" }}>
          <table
            style={{ width: "100%", borderCollapse: "collapse", fontSize: ".86rem" }}
          >
            <thead>
              <tr>
                {block.table.head.map((h) => (
                  <th
                    key={h}
                    style={{
                      textAlign: "left",
                      padding: ".5rem .55rem",
                      borderBottom: "1px solid var(--border-2)",
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.table.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td
                      key={j}
                      style={{
                        padding: ".5rem .55rem",
                        borderBottom: "1px solid var(--border)",
                        verticalAlign: "top",
                        color: "var(--ink2)",
                      }}
                    >
                      {rich(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

/** Acordeón de documentos: un documento abierto a la vez. */
export function LegalAccordion({
  docs,
  openId,
  onOpen,
}: {
  docs: LegalDoc[];
  openId: string | null;
  onOpen: (id: string | null) => void;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: ".6rem" }}>
      {docs.map((doc) => {
        const open = openId === doc.id;
        return (
          <div
            key={doc.id}
            id={`doc-${doc.id}`}
            style={{
              border: "1px solid var(--border)",
              borderRadius: 12,
              background: "var(--surface)",
              overflow: "hidden",
            }}
          >
            <button
              type="button"
              onClick={() => onOpen(open ? null : doc.id)}
              aria-expanded={open}
              style={{
                width: "100%",
                display: "flex",
                gap: ".6rem",
                alignItems: "center",
                textAlign: "left",
                background: "none",
                border: 0,
                padding: ".85rem .95rem",
                color: "var(--text)",
                minHeight: "2.25rem",
              }}
            >
              <span style={{ flex: 1, fontWeight: 700, fontSize: ".95rem" }}>{doc.name}</span>
              <span style={{ fontSize: "0.8125rem", color: "var(--muted)", whiteSpace: "nowrap" }}>
                v{LEGAL_VERSION}
              </span>
              <Icon name="chevronDown" size={18} />
            </button>
            {open ? (
              <div
                style={{
                  borderTop: "1px solid var(--border)",
                  padding: ".2rem .95rem .95rem",
                }}
              >
                {doc.sections.map((block, i) => (
                  <BlockView key={i} block={block} />
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
