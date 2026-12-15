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
  level: "Principiante" | "Intermedio" | "Avanzado";
  duration: string;
  objective: string;
  premium?: boolean;
  commands: LabCommand[];
  report?: CveReport;
  /** Pistas por paso: genéricas, no revelan el comando. */
  hints?: (string | null)[];
};

/** Ids de los laboratorios de ejemplo (sin respuestas): para validar
 *  el progreso guardado sin cargar este módulo. */
export const DEMO_LAB_IDS = [
  "linux-basics",
  "git-review",
  "log4shell-review",
  "apache-review",
  "moveit-review",
];

export const LABS: Lab[] = [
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
