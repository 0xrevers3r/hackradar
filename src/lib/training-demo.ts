/* Laboratorios de demostración de TrainingHub (demo y modo local).
   ¡OJO! Este módulo contiene los comandos esperados de los 5
   laboratorios de ejemplo: NUNCA se importa de forma estática desde
   `TrainingHub.tsx`. Solo se carga con `import()` dinámico cuando el
   modo es demo/local; en modo servidor el bundle de producción no
   lo incluye y las respuestas solo las conoce el servidor (migración
   009, `submit_training_command()`). En demo/local la validación es
   local por diseño (no hay servidor): las respuestas viven aquí y
   cualquiera puede leerlas abriendo la demo, así que completar un
   laboratorio demo no da XP ni racha verificada.

   Las `hints` son pistas genéricas: nunca muestran el comando exacto
   (la pista en demo/local mostraba el comando literal, y eso
   revelaba la respuesta desde la propia UI). */

export type LabCommand = {
  command: string;
  output: string;
};

export type CveReport = {
  id: string;
  title: string;
  summary: string;
  impact: string;
  remediation: string;
  source: string;
};

export type Lab = {
  id: string;
  title: string;
  category: string;
  level: "Principiante" | "Intermedio" | "Avanzado" | "Experto";
  courseId?: string;
  topic?: string;
  slug?: string;
  duration: string;
  objective: string;
  commands: LabCommand[];
  report?: CveReport;
  /** Pistas por paso: genéricas, no revelan el comando. */
  hints?: (string | null)[];
};

/** Ids de los laboratorios de ejemplo (sin respuestas): para validar
 *  el progreso guardado sin cargar este módulo. */
export const DEMO_LAB_IDS = [
  "caso-heartbleed",
  "linux-basics",
  "git-review",
  "log4shell-review",
  "apache-review",
  "moveit-review",
];


/* Caso modelo Heartbleed en demo: mismo contenido público que siembra
   la migración 028; respuestas solo para validación local de la demo. */
export const DEMO_CASE = {
  context:
    "El 7 de abril de 2014 OpenSSL publicó su aviso de seguridad por CVE-2014-0160, conocido como Heartbleed. Una comprobación de límites faltante en la extensión heartbeat de TLS permitía revelar hasta 64k de memoria a un cliente o servidor conectado. Afectó a OpenSSL 1.0.1 hasta 1.0.1f y a las betas 1.0.2; las ramas 0.9.8 y 1.0.0 no estaban afectadas. NVD lo califica con CVSS 7.5 (severidad alta). La corrección llegó en OpenSSL 1.0.1g el mismo día.",
  scenario:
    "Eres la persona de guardia de un laboratorio ficticio. El inventario dice que un servidor de ejemplo corre OpenSSL 1.0.1f. Todos los archivos de la pestaña Evidencia son material de práctica creado para este caso.",
  requirements: "Saber leer un archivo con cat y buscar texto con grep.",
  evidence: [
    { name: "evidencia/inventario.txt", body: "servidor: laboratorio ficticio de práctica\nservicio: TLS (sitio de ejemplo)\nopenssl: 1.0.1f\nnota: inventario inventado para este caso" },
    { name: "evidencia/aviso.txt", body: "resumen de práctica del aviso oficial\nCVE-2014-0160, 7 de abril de 2014\nextension heartbeat de TLS: falta una comprobacion de limites\nversiones afectadas: OpenSSL 1.0.1 a 1.0.1f y betas 1.0.2\nseveridad NVD: CVSS 7.5 (alta)" },
    { name: "evidencia/plan.txt", body: "borrador ficticio: actualizar OpenSSL, reiniciar el servicio y rotar claves y certificados" },
  ],
  sources: [
    { name: "NVD — CVE-2014-0160", url: "https://nvd.nist.gov/vuln/detail/CVE-2014-0160" },
    { name: "OpenSSL — aviso de seguridad, 7 de abril de 2014", url: "https://www.openssl.org/news/secadv_20140407.txt" },
  ],
  suggested: ["cat evidencia/<archivo>", "grep -n <palabra> evidencia/<archivo>"],
  commands: [
    { command: "cat evidencia/inventario.txt", output: "servidor: laboratorio ficticio de práctica\nservicio: TLS (sitio de ejemplo)\nopenssl: 1.0.1f\nnota: inventario inventado para este caso", hints: ["Lee el archivo de inventario dentro de la carpeta evidencia.", "El comando es cat seguido de la ruta del archivo de inventario."] },
    { command: "grep -n heartbeat evidencia/aviso.txt", output: "3: extension heartbeat de TLS: falta una comprobacion de limites", hints: ["Busca la palabra heartbeat en el aviso, con numero de linea.", "Usa grep -n con la palabra heartbeat y el archivo del aviso."] },
    { command: "cat evidencia/plan.txt", output: "borrador ficticio: actualizar OpenSSL, reiniciar el servicio y rotar claves y certificados", hints: ["Lee el borrador del plan dentro de evidencia.", "El comando es cat seguido de la ruta del plan."] },
  ],
  tasks: [
    { id: "version-afectada", type: "opcion" as const, title: "Versión afectada", prompt: "Según el inventario ficticio y el aviso oficial, ¿el servidor de ejemplo está afectado?", options: [
      { id: "a", label: "No: 1.0.1f es la versión corregida" },
      { id: "b", label: "Sí: 1.0.1f está dentro del rango afectado 1.0.1 a 1.0.1f" },
      { id: "c", label: "No se puede saber con el aviso" }] },
    { id: "severidad", type: "opcion" as const, title: "Severidad", prompt: "¿Qué severidad le da NVD a CVE-2014-0160?", options: [
      { id: "a", label: "CVSS 7.5, severidad alta" },
      { id: "b", label: "CVSS 2.0, severidad baja" },
      { id: "c", label: "Sin calificación" }] },
    { id: "mitigacion", type: "opcion" as const, title: "Mitigación", prompt: "¿Cuál es la mitigación correcta según el aviso de OpenSSL?", options: [
      { id: "a", label: "Apagar el servidor y no volver a encenderlo" },
      { id: "b", label: "Cambiar el puerto del servicio TLS" },
      { id: "c", label: "Actualizar a OpenSSL 1.0.1g (o recompilar sin heartbeats) y rotar claves y certificados expuestos" }] },
  ],
  taskAnswers: { "version-afectada": "b", severidad: "a", mitigacion: "c" } as Record<string, string>,
  taskHints: {
    "version-afectada": ["Compara la versión del inventario con el rango afectado del aviso."],
    severidad: ["La severidad está en el resumen del aviso de la evidencia."],
    mitigacion: ["El aviso oficial nombra una versión corregida concreta."],
  } as Record<string, string[]>,
  closure: {
    explanation: "Heartbleed no rompía el cifrado: leía memoria del proceso por un límite que no se comprobaba. Por eso actualizar no cerraba el incidente: si la clave privada pudo salir en esos 64k, había que regenerarla y reemitir el certificado.",
    mitigation: "Actualizar a OpenSSL 1.0.1g o posterior (o recompilar con -DOPENSSL_NO_HEARTBEATS), reiniciar los servicios y rotar claves, certificados y sesiones expuestas.",
    sources: [
      { name: "NVD — CVE-2014-0160", url: "https://nvd.nist.gov/vuln/detail/CVE-2014-0160" },
      { name: "OpenSSL — aviso de seguridad, 7 de abril de 2014", url: "https://www.openssl.org/news/secadv_20140407.txt" },
    ],
    badge_slug: "caso-heartbleed",
  },
};

export const LABS: Lab[] = [
  {
    id: "caso-heartbleed",
    title: "Heartbleed: leer un aviso CVE",
    category: "CVE · Criptografía",
    level: "Principiante",
    duration: "15 min",
    objective: "Lee el aviso oficial de Heartbleed, identifica la versión afectada en la evidencia y elige la mitigación correcta.",
    commands: DEMO_CASE.commands.map((c) => ({ command: c.command, output: c.output })),
    hints: DEMO_CASE.commands.map((c) => c.hints[0]),
  },
  {
    id: "linux-basics",
    title: "Primeros pasos en terminal",
    category: "Linux",
    level: "Principiante",
    duration: "15 min",
    objective: "Navega un sistema de archivos ficticio y lee un archivo de bienvenida.",
    commands: [
      { command: "pwd", output: "/home/analista/lab" },
      { command: "ls -la", output: "README.md  evidence/  notes.txt" },
      {
        command: "cat README.md",
        output: "Entorno de práctica aislado. No contiene archivos de tu dispositivo.",
      },
    ],
    hints: [
      "Muestra en qué directorio estás parado.",
      "Lista el contenido del directorio con detalles.",
      "Lee el archivo de bienvenida del laboratorio.",
    ],
  },
  {
    id: "git-review",
    title: "Revisar cambios con Git",
    category: "Git",
    level: "Intermedio",
    duration: "20 min",
    objective: "Inspecciona el estado y el historial de un repositorio simulado.",
    commands: [
      { command: "git status --short", output: " M src/config.example" },
      {
        command: "git log --oneline -3",
        output: "a14c2b1 actualiza dependencias\n917ab44 agrega pruebas\n6209e8d estructura inicial",
      },
      {
        command: "git diff --stat",
        output: " src/config.example | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)",
      },
    ],
    hints: [
      "Revisa qué archivos cambiaron, en formato corto.",
      "Mira los últimos 3 cambios del historial, una línea por cambio.",
      "Resume qué archivos tocó el último cambio.",
    ],
  },
  {
    id: "log4shell-review",
    title: "Analizar un aviso de Log4j",
    category: "CVE · Aplicaciones",
    level: "Intermedio",
    duration: "25 min",
    objective:
      "Revisa evidencias sanitizadas, identifica el componente afectado y documenta una mitigación.",
    commands: [
      {
        command: "cat lab/dependency.txt",
        output: "componente: Apache Log4j\nversion_detectada: 2.14.1",
      },
      {
        command: "grep -n \"lookup\" lab/service.log",
        output: "18: registro de práctica: entrada no confiable procesada por el logger",
      },
      {
        command: "cat lab/remediation.txt",
        output: "Acción recomendada: actualizar a una versión corregida y verificar dependencias transitivas.",
      },
    ],
    report: {
      id: "CVE-2021-44228",
      title: "Apache Log4j 2 (Log4Shell)",
      summary:
        "Una resolución insegura de nombres en ciertas versiones de Log4j podía permitir ejecución remota de código al procesar datos controlados por un atacante.",
      impact:
        "El impacto depende de la versión, configuración y exposición de la aplicación. La vulnerabilidad fue explotada ampliamente.",
      remediation:
        "Actualizar Log4j a una versión corregida, revisar dependencias transitivas y buscar indicadores en registros.",
      source: "https://nvd.nist.gov/vuln/detail/CVE-2021-44228",
    },
    hints: [
      "Lee el archivo que describe la dependencia del laboratorio.",
      "Busca en el registro la palabra que usa el logger para resolver nombres.",
      "Lee el plan de corrección del laboratorio.",
    ],
  },
  {
    id: "apache-review",
    title: "Revisar configuración de Apache",
    category: "CVE · Servidores web",
    level: "Avanzado",
    duration: "30 min",
    objective:
      "Correlaciona una versión vulnerable y una configuración de laboratorio con su aviso de seguridad.",
    commands: [
      {
        command: "cat lab/httpd-version.txt",
        output: "Apache HTTP Server 2.4.49 (inventario de práctica)",
      },
      {
        command: "grep -n \"Require\" lab/httpd.conf",
        output: "12: Require all granted (configuración ficticia para análisis)",
      },
      {
        command: "cat lab/patch-plan.txt",
        output: "Acción recomendada: actualizar a una versión corregida y validar controles de acceso.",
      },
    ],
    report: {
      id: "CVE-2021-41773",
      title: "Apache HTTP Server 2.4.49",
      summary:
        "Un error en la normalización de rutas podía exponer archivos fuera del directorio previsto en configuraciones afectadas.",
      impact:
        "La exposición dependía de la configuración de acceso; ciertas condiciones podían elevar el impacto.",
      remediation:
        "Actualizar a una versión corregida y revisar permisos, reglas de acceso y registros del servidor.",
      source: "https://nvd.nist.gov/vuln/detail/CVE-2021-41773",
    },
    hints: [
      "Lee el archivo con la versión del servidor del laboratorio.",
      "Busca en la configuración la directiva de acceso.",
      "Lee el plan de parcheo del laboratorio.",
    ],
  },
  {
    id: "moveit-review",
    title: "Analizar el aviso de MOVEit",
    category: "CVE · Transferencia de archivos",
    level: "Avanzado",
    duration: "30 min",
    objective:
      "Revisa evidencias sintéticas de un incidente y documenta acciones de contención y mitigación.",
    commands: [
      {
        command: "cat lab/advisory.txt",
        output: "Aviso de práctica: transferencia gestionada de archivos; revisar el boletín del proveedor.",
      },
      {
        command: "grep -n \"suspicious\" lab/audit.log",
        output: "7: evento de auditoría sintético marcado para revisión",
      },
      {
        command: "cat lab/containment.md",
        output: "Acción recomendada: seguir el aviso oficial, aplicar parches y preservar evidencias.",
      },
    ],
    report: {
      id: "CVE-2023-34362",
      title: "MOVEit Transfer",
      summary:
        "Una vulnerabilidad de inyección SQL en MOVEit Transfer permitió acceso no autorizado a datos en sistemas vulnerables.",
      impact:
        "El proveedor documentó explotación activa e incidentes de exposición de datos.",
      remediation:
        "Aplicar las actualizaciones y recomendaciones oficiales de Progress Software; revisar registros y notificar conforme al plan de incidentes.",
      source: "https://nvd.nist.gov/vuln/detail/CVE-2023-34362",
    },
    hints: [
      "Lee el aviso del laboratorio.",
      "Busca en el registro de auditoría los eventos marcados.",
      "Lee el documento de contención del laboratorio.",
    ],
  },
];
