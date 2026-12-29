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
  "caso-shellshock",
  "caso-log4shell",
  "caso-eternalblue",
  "linux-basics",
  "git-review",
  "log4shell-review",
  "apache-review",
  "moveit-review",
];


/* Caso modelo Heartbleed en demo: mismo contenido público que siembra
   la migración 028; respuestas solo para validación local de la demo. */
export const DEMO_CASE = {
  slug: "caso-heartbleed", topic: "Criptografía", badge_slug: "caso-heartbleed", duration_minutes: 15, order_index: 0,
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

/* Caso Shellshock en demo: mismo contenido público que siembra la
   migración 029; sin ninguna cadena de ataque en la evidencia. */
export const DEMO_CASE_SHELLSHOCK = {
  slug: "caso-shellshock", topic: "Shell y sistemas", badge_slug: "caso-shellshock", duration_minutes: 15, order_index: 1,
  context:
    "En septiembre de 2014 se hizo pública CVE-2014-6271, conocida como Shellshock. GNU Bash hasta la versión 4.3 procesaba texto extra después de definiciones de función guardadas en variables de entorno, así que un entorno preparado podía terminar ejecutando código; NVD lo califica con CVSS 9.8, severidad crítica. La alerta TA14-268A de CISA/US-CERT ubicó el rango afectado en Bash 1.14 a 4.3. La primera corrección fue incompleta y el problema restante recibió su propio CVE, CVE-2014-7169.",
  scenario:
    "Eres la persona de guardia de un laboratorio ficticio. El inventario dice que un servidor web de ejemplo corre Bash 4.3 sin los parches de seguridad de septiembre de 2014. Todos los archivos de la pestaña Evidencia son material de práctica: no contienen ninguna cadena de ataque.",
  requirements: "Haber completado el caso Heartbleed. Saber leer un archivo con cat y buscar texto con grep.",
  evidence: [
    { name: "evidencia/inventario.txt", body: "servidor: laboratorio ficticio de práctica\nservicio: web con scripts CGI de ejemplo\nbash: 4.3 sin los parches de seguridad de septiembre de 2014\nnota: inventario inventado para este caso" },
    { name: "evidencia/aviso.txt", body: "resumen de práctica del aviso oficial\nCVE-2014-6271, septiembre de 2014\nBash procesaba texto extra despues de definiciones de funcion en variables de entorno\nversiones afectadas: GNU Bash 1.14 a 4.3\nseveridad NVD: CVSS 9.8 (critica)\nla primera correccion fue incompleta: CVE-2014-7169" },
    { name: "evidencia/registro.txt", body: "registro ficticio de práctica\n10:04 peticion de ejemplo a un script CGI (contenido omitido)\n10:04 el script lanzo un proceso hijo inesperado\nnota: sintoma inventado; no hay cadenas de ataque en este archivo" },
    { name: "evidencia/plan.txt", body: "borrador ficticio: aplicar solo el primer parche de septiembre de 2014 y dar el caso por cerrado" },
  ],
  sources: [
    { name: "NVD — CVE-2014-6271", url: "https://nvd.nist.gov/vuln/detail/CVE-2014-6271" },
    { name: "CISA/US-CERT — alerta TA14-268A sobre Shellshock", url: "https://www.cisa.gov/news-events/alerts/2014/09/24/bourne-again-shell-bash-remote-code-execution-vulnerability" },
  ],
  suggested: ["cat evidencia/<archivo>", "grep -n <palabra> evidencia/<archivo>"],
  commands: [
    { command: "cat evidencia/inventario.txt", output: "servidor: laboratorio ficticio de práctica\nservicio: web con scripts CGI de ejemplo\nbash: 4.3 sin los parches de seguridad de septiembre de 2014\nnota: inventario inventado para este caso", hints: ["Lee el archivo de inventario dentro de la carpeta evidencia.", "El comando es cat seguido de la ruta del archivo de inventario."] },
    { command: "grep -n entorno evidencia/aviso.txt", output: "3: Bash procesaba texto extra despues de definiciones de funcion en variables de entorno", hints: ["Busca la palabra entorno en el aviso, con numero de linea.", "Usa grep -n con la palabra entorno y el archivo del aviso."] },
    { command: "cat evidencia/plan.txt", output: "borrador ficticio: aplicar solo el primer parche de septiembre de 2014 y dar el caso por cerrado", hints: ["Lee el borrador del plan dentro de evidencia.", "El comando es cat seguido de la ruta del plan."] },
  ],
  tasks: [
    { id: "version-afectada", type: "opcion" as const, title: "Versión afectada", prompt: "Según el inventario ficticio y el aviso oficial, ¿el servidor de ejemplo está afectado?", options: [
      { id: "a", label: "No: Bash 4.3 ya es la versión corregida" },
      { id: "b", label: "Sí: Bash 4.3 sin parches está dentro del rango afectado 1.14 a 4.3" },
      { id: "c", label: "Solo estaría afectado si usara OpenSSL" }] },
    { id: "severidad", type: "opcion" as const, title: "Severidad", prompt: "¿Qué severidad le da NVD a CVE-2014-6271?", options: [
      { id: "a", label: "CVSS 7.5, severidad alta" },
      { id: "b", label: "CVSS 9.8, severidad crítica" },
      { id: "c", label: "Sin calificación" }] },
    { id: "mitigacion", type: "opcion" as const, title: "Mitigación completa", prompt: "El borrador del plan propone aplicar solo el primer parche. ¿Cuál es la decisión correcta?", options: [
      { id: "a", label: "Correcto: con el primer parche el caso queda cerrado" },
      { id: "b", label: "Incorrecto: la primera corrección fue incompleta (CVE-2014-7169); hay que actualizar Bash con el paquete corregido completo de la distribución" },
      { id: "c", label: "Mejor apagar los scripts CGI para siempre y no parchear Bash" }] },
  ],
  taskAnswers: { "version-afectada": "b", severidad: "b", mitigacion: "b" } as Record<string, string>,
  taskHints: {
    "version-afectada": ["Compara la versión del inventario con el rango afectado del aviso."],
    severidad: ["La severidad está en el resumen del aviso de la evidencia."],
    mitigacion: ["El aviso de la evidencia menciona un segundo CVE después de la primera corrección."],
  } as Record<string, string[]>,
  closure: {
    explanation: "Shellshock no era un fallo de una aplicación web: era el propio Bash ejecutando texto que debía tratar como dato al leer variables de entorno. La primera corrección quedó incompleta, así que el caso solo se cierra con la serie completa de parches del proveedor.",
    mitigation: "Actualizar Bash con el paquete corregido completo de la distribución, reiniciar los servicios que lo usan y buscar en registros procesos hijo inesperados de scripts CGI.",
    sources: [
      { name: "NVD — CVE-2014-6271", url: "https://nvd.nist.gov/vuln/detail/CVE-2014-6271" },
      { name: "CISA/US-CERT — alerta TA14-268A sobre Shellshock", url: "https://www.cisa.gov/news-events/alerts/2014/09/24/bourne-again-shell-bash-remote-code-execution-vulnerability" },
    ],
    badge_slug: "caso-shellshock",
  },
};

/* Caso Log4Shell: indicios en el registro en demo: mismo contenido público que siembra la migración 030. */
export const DEMO_CASE_LOG4SHELL = {
  "slug": "caso-log4shell",
  "topic": "Aplicaciones y dependencias",
  "badge_slug": "caso-log4shell",
  "duration_minutes": 25,
  "order_index": 2,
  "context": "En diciembre de 2021 se hizo pública CVE-2021-44228, conocida como Log4Shell. En Apache Log4j 2, las funciones JNDI usadas en mensajes y parámetros registrados no protegían contra extremos controlados por un atacante: si un dato externo llegaba al registro, la biblioteca podía resolverlo y cargar código remoto. Apache ubica el rango afectado de log4j-core en 2.0-beta9 a 2.14.1, con las ramas de corrección según Java, y NVD lo califica CVSS 10.0, severidad crítica. La primera corrección, 2.15.0, quedó incompleta frente a CVE siguientes de diciembre de 2021; el objetivo seguro de esa cadena es al menos 2.17.1 en Java 8 o posterior, 2.12.4 en Java 7 y 2.3.2 en Java 6. Solo log4j-core está afectado; usar solo log4j-api no basta para estar expuesto.",
  "scenario": "Eres la persona de guardia de una aplicación Java ficticia. El inventario muestra log4j-core 2.14.1 en Java 8, también como dependencia transitiva de un complemento, y el registro muestra una entrada externa registrada seguida de una conexión saliente inesperada. Todos los archivos son material de práctica: el contenido de la entrada se omitió y no hay ninguna cadena utilizable.",
  "requirements": "Haber completado los casos de nivel Principiante. Saber leer archivos con cat y buscar indicios con grep. Pistas limitadas: máximo 2 por paso o tarea.",
  "evidence": [
    {
      "name": "evidencia/inventario.txt",
      "body": "aplicacion: portal ficticio de práctica\njava: 8\nlog4j-core: 2.14.1 (dependencia directa)\nnota: inventario inventado para este caso"
    },
    {
      "name": "evidencia/dependencias.txt",
      "body": "dependencias ficticias de práctica\nportal -> log4j-core 2.14.1\ncomplemento-reportes -> log4j-core 2.14.1 (transitiva)\nlog4j-api: presente, sin log4j-core en el modulo de solo lectura"
    },
    {
      "name": "evidencia/registro.txt",
      "body": "registro ficticio de práctica\n09:12 entrada externa registrada por la aplicacion (contenido omitido)\n09:12 el proceso Java inicio una conexion saliente inesperada a un destino desconocido\n09:13 la conexion saliente se cerro sin respuesta util\nnota: indicio inventado; no hay datos reales ni cadenas de ataque"
    },
    {
      "name": "evidencia/aviso.txt",
      "body": "resumen de práctica del aviso oficial\nCVE-2021-44228, diciembre de 2021\nlog4j-core afectado: 2.0-beta9 a 2.14.1\nseveridad NVD: CVSS 10.0 (critica)\n2.15.0 no cerro la cadena de CVE de diciembre de 2021\nobjetivo seguro: 2.17.1 Java 8+, 2.12.4 Java 7, 2.3.2 Java 6"
    },
    {
      "name": "evidencia/plan.txt",
      "body": "borrador ficticio: subir solo a 2.15.0, sin revisar dependencias transitivas ni buscar indicios en registros"
    }
  ],
  "sources": [
    {
      "name": "NVD — CVE-2021-44228",
      "url": "https://nvd.nist.gov/vuln/detail/CVE-2021-44228"
    },
    {
      "name": "Apache Logging — vulnerabilidades de seguridad de Log4j",
      "url": "https://logging.apache.org/log4j/2.x/security.html"
    }
  ],
  "suggested": [
    "cat evidencia/<archivo>",
    "grep -n <palabra> evidencia/<archivo>"
  ],
  "commands": [
    {
      "command": "cat evidencia/inventario.txt",
      "output": "aplicacion: portal ficticio de práctica\njava: 8\nlog4j-core: 2.14.1 (dependencia directa)\nnota: inventario inventado para este caso",
      "hints": [
        "Lee primero el inventario de la aplicación ficticia.",
        "Busca qué versión de log4j-core y de Java declara."
      ]
    },
    {
      "command": "grep -n log4j-core evidencia/dependencias.txt",
      "output": "2: portal -> log4j-core 2.14.1\n3: complemento-reportes -> log4j-core 2.14.1 (transitiva)",
      "hints": [
        "Busca el componente en el árbol de dependencias.",
        "No basta la dependencia directa: revisa también la transitiva."
      ]
    },
    {
      "command": "grep -n saliente evidencia/registro.txt",
      "output": "3: 09:12 el proceso Java inicio una conexion saliente inesperada a un destino desconocido\n4: 09:13 la conexion saliente se cerro sin respuesta util",
      "hints": [
        "Busca en el registro el indicio posterior a la entrada externa.",
        "La palabra clave describe el sentido de la conexión inesperada."
      ]
    },
    {
      "command": "cat evidencia/plan.txt",
      "output": "borrador ficticio: subir solo a 2.15.0, sin revisar dependencias transitivas ni buscar indicios en registros",
      "hints": [
        "Lee el borrador antes de decidir la mitigación.",
        "Compara la versión propuesta con el objetivo seguro del aviso."
      ]
    }
  ],
  "tasks": [
    {
      "id": "indicio",
      "type": "opcion" as const,
      "title": "Indicio en el registro",
      "prompt": "¿Cuál es el indicio que obliga a tratarlo como posible incidente y no como ruido?",
      "options": [
        {
          "id": "a",
          "label": "Que la aplicación escribe registros en disco"
        },
        {
          "id": "b",
          "label": "Una entrada externa registrada seguida de una conexión saliente inesperada del proceso Java"
        },
        {
          "id": "c",
          "label": "Que el inventario está en un archivo de texto"
        }
      ]
    },
    {
      "id": "version-afectada",
      "type": "opcion" as const,
      "title": "Versión afectada",
      "prompt": "¿El portal ficticio está afectado?",
      "options": [
        {
          "id": "a",
          "label": "No: 2.14.1 ya es la versión corregida"
        },
        {
          "id": "b",
          "label": "Sí: log4j-core 2.14.1 está en el rango 2.0-beta9 a 2.14.1, también como transitiva"
        },
        {
          "id": "c",
          "label": "Solo si usa log4j-api sin log4j-core"
        }
      ]
    },
    {
      "id": "severidad",
      "type": "opcion" as const,
      "title": "Severidad",
      "prompt": "¿Qué severidad le da NVD a CVE-2021-44228?",
      "options": [
        {
          "id": "a",
          "label": "CVSS 8.8, severidad alta"
        },
        {
          "id": "b",
          "label": "CVSS 10.0, severidad crítica"
        },
        {
          "id": "c",
          "label": "Sin calificación"
        }
      ]
    },
    {
      "id": "mitigacion",
      "type": "opcion" as const,
      "title": "Mitigación completa",
      "prompt": "El borrador propone subir solo a 2.15.0. ¿Cuál es la decisión correcta para Java 8?",
      "options": [
        {
          "id": "a",
          "label": "Correcto: 2.15.0 cierra todo"
        },
        {
          "id": "b",
          "label": "Subir log4j-core al menos a 2.17.1 en todas las rutas, incluidas transitivas, y buscar indicios en registros y conexiones salientes"
        },
        {
          "id": "c",
          "label": "Apagar el registro de la aplicación y dejar la versión"
        }
      ]
    }
  ],
  "taskAnswers": {
    "indicio": "b",
    "version-afectada": "b",
    "severidad": "b",
    "mitigacion": "b"
  },
  "taskHints": {
    "indicio": [
      "Ordena los eventos del registro por hora.",
      "El indicio combina entrada externa y comportamiento saliente posterior."
    ],
    "version-afectada": [
      "Compara inventario y dependencias con el rango del aviso.",
      "Apache aclara que el componente afectado es log4j-core."
    ],
    "severidad": [
      "La cifra está en el resumen del aviso.",
      "Es la calificación máxima de la escala CVSS."
    ],
    "mitigacion": [
      "El aviso dice que 2.15.0 no cerró la cadena de diciembre de 2021.",
      "La mitigación completa incluye dependencias transitivas y búsqueda de indicios."
    ]
  },
  "closure": {
    "explanation": "Log4Shell convirtió un registro, que debía ser solo observación, en una ruta de ejecución: el dato externo no se guardaba como texto inerte, se resolvía. Por eso la respuesta no es solo subir la dependencia directa: Log4j vivía dentro de complementos y productos de terceros como transitiva, y la primera corrección dejó CVE siguientes. El trabajo defensivo completo es inventario de componentes, actualización al objetivo seguro de cada rama Java y búsqueda de indicios de intentos y conexiones salientes.",
    "mitigation": "Actualizar log4j-core al menos a 2.17.1 en Java 8 o posterior, 2.12.4 en Java 7 o 2.3.2 en Java 6, en dependencias directas y transitivas y en productos que lo incluyan; reiniciar servicios, buscar en registros entradas externas seguidas de conexiones salientes inesperadas y revisar si hubo ejecución o persistencia antes de cerrar el incidente.",
    "sources": [
      {
        "name": "NVD — CVE-2021-44228",
        "url": "https://nvd.nist.gov/vuln/detail/CVE-2021-44228"
      },
      {
        "name": "Apache Logging — vulnerabilidades de seguridad de Log4j",
        "url": "https://logging.apache.org/log4j/2.x/security.html"
      }
    ],
    "badge_slug": "caso-log4shell"
  }
};

/* Caso EternalBlue: SMBv1 sin parchear en demo: mismo contenido público que siembra la migración 030. */
export const DEMO_CASE_ETERNALBLUE = {
  "slug": "caso-eternalblue",
  "topic": "Windows y red",
  "badge_slug": "caso-eternalblue",
  "duration_minutes": 25,
  "order_index": 3,
  "context": "El 14 de marzo de 2017 Microsoft publicó el boletín MS17-010 para varias vulnerabilidades del servidor SMBv1 de Windows. CVE-2017-0144, asociada al nombre EternalBlue, permitía ejecutar código en el servidor objetivo mediante peticiones especialmente preparadas al servicio SMBv1. El rango documentado va de Windows Vista SP2 y Server 2008 a Windows 10 versión 1607 y Server 2016. NVD lo califica CVSS 8.8, severidad alta; Microsoft publicó 8.1 en su guía. La corrección es la actualización de seguridad MS17-010 según la versión de Windows, y deshabilitar SMBv1 reduce la superficie porque es un protocolo heredado.",
  "scenario": "Eres la persona de guardia de una red ficticia. Un servidor de archivos de ejemplo corre Windows Server 2016 con SMBv1 habilitado y sin la actualización MS17-010, y el registro muestra conexiones SMB repetidas desde un equipo desconocido. Todos los archivos son material de práctica: no hay paquetes, direcciones reales ni referencias a herramientas de ataque.",
  "requirements": "Haber completado el caso Log4Shell. Saber leer archivos con cat y buscar indicios con grep. Pistas limitadas: máximo 2 por paso o tarea.",
  "evidence": [
    {
      "name": "evidencia/inventario.txt",
      "body": "servidor: archivos ficticio de práctica\nsistema: Windows Server 2016\nSMBv1: habilitado\nactualizacion MS17-010: no instalada\nnota: inventario inventado para este caso"
    },
    {
      "name": "evidencia/registro.txt",
      "body": "registro ficticio de práctica\n11:02 conexiones SMB repetidas desde un equipo desconocido de la red\n11:03 el servicio de archivos compartidos se reinicio sin causa registrada\n11:05 nuevas conexiones SMB desde el mismo equipo desconocido\nnota: indicios inventados; no hay paquetes ni datos reales"
    },
    {
      "name": "evidencia/aviso.txt",
      "body": "resumen de práctica del aviso oficial\nCVE-2017-0144, boletin MS17-010, 14 de marzo de 2017\nservidor SMBv1 afectado: Vista SP2 a Windows 10 1607 y Server 2016\nseveridad NVD: CVSS 8.8 (alta); Microsoft: 8.1\ncorreccion: actualizacion MS17-010 segun version de Windows"
    },
    {
      "name": "evidencia/plan.txt",
      "body": "borrador ficticio: deshabilitar SMBv1 cuando haya ventana y no instalar MS17-010 para no reiniciar"
    }
  ],
  "sources": [
    {
      "name": "NVD — CVE-2017-0144",
      "url": "https://nvd.nist.gov/vuln/detail/CVE-2017-0144"
    },
    {
      "name": "Microsoft — guía de actualización CVE-2017-0144 (MS17-010)",
      "url": "https://msrc.microsoft.com/update-guide/vulnerability/CVE-2017-0144"
    }
  ],
  "suggested": [
    "cat evidencia/<archivo>",
    "grep -n <palabra> evidencia/<archivo>"
  ],
  "commands": [
    {
      "command": "cat evidencia/inventario.txt",
      "output": "servidor: archivos ficticio de práctica\nsistema: Windows Server 2016\nSMBv1: habilitado\nactualizacion MS17-010: no instalada\nnota: inventario inventado para este caso",
      "hints": [
        "Lee el inventario del servidor ficticio.",
        "Fíjate en sistema, protocolo heredado y actualización faltante."
      ]
    },
    {
      "command": "grep -n SMB evidencia/registro.txt",
      "output": "2: 11:02 conexiones SMB repetidas desde un equipo desconocido de la red\n4: 11:05 nuevas conexiones SMB desde el mismo equipo desconocido",
      "hints": [
        "Busca en el registro las conexiones al servicio de archivos.",
        "El indicio se repite desde el mismo origen desconocido."
      ]
    },
    {
      "command": "grep -n MS17-010 evidencia/aviso.txt",
      "output": "2: CVE-2017-0144, boletin MS17-010, 14 de marzo de 2017\n5: correccion: actualizacion MS17-010 segun version de Windows",
      "hints": [
        "Busca el boletín en el resumen del aviso.",
        "La corrección oficial lleva el nombre del boletín de marzo de 2017."
      ]
    },
    {
      "command": "cat evidencia/plan.txt",
      "output": "borrador ficticio: deshabilitar SMBv1 cuando haya ventana y no instalar MS17-010 para no reiniciar",
      "hints": [
        "Lee el borrador antes de decidir.",
        "Compara lo que propone con la corrección oficial del aviso."
      ]
    }
  ],
  "tasks": [
    {
      "id": "indicio",
      "type": "opcion" as const,
      "title": "Indicio en el registro",
      "prompt": "¿Cuál es el indicio que obliga a investigar el servidor?",
      "options": [
        {
          "id": "a",
          "label": "Que el servidor comparte archivos con la red"
        },
        {
          "id": "b",
          "label": "Conexiones SMB repetidas desde un equipo desconocido y reinicio del servicio sin causa registrada"
        },
        {
          "id": "c",
          "label": "Que el inventario menciona una actualización"
        }
      ]
    },
    {
      "id": "version-afectada",
      "type": "opcion" as const,
      "title": "Versión afectada",
      "prompt": "¿El servidor ficticio está afectado?",
      "options": [
        {
          "id": "a",
          "label": "No: Server 2016 quedó fuera del rango"
        },
        {
          "id": "b",
          "label": "Sí: Server 2016 con SMBv1 habilitado y sin MS17-010 está dentro del rango documentado"
        },
        {
          "id": "c",
          "label": "Solo estaría afectado si fuera Linux"
        }
      ]
    },
    {
      "id": "severidad",
      "type": "opcion" as const,
      "title": "Severidad",
      "prompt": "¿Qué severidad le da NVD a CVE-2017-0144?",
      "options": [
        {
          "id": "a",
          "label": "CVSS 8.8, severidad alta"
        },
        {
          "id": "b",
          "label": "CVSS 10.0, severidad crítica"
        },
        {
          "id": "c",
          "label": "Sin calificación"
        }
      ]
    },
    {
      "id": "mitigacion",
      "type": "opcion" as const,
      "title": "Mitigación completa",
      "prompt": "El borrador propone deshabilitar SMBv1 algún día y no instalar MS17-010. ¿Cuál es la decisión correcta?",
      "options": [
        {
          "id": "a",
          "label": "Correcto: deshabilitar SMBv1 sustituye siempre al parche"
        },
        {
          "id": "b",
          "label": "Instalar MS17-010 según la versión, deshabilitar SMBv1, limitar SMB a la red necesaria y buscar indicios en otros equipos"
        },
        {
          "id": "c",
          "label": "Cambiar el nombre del servidor y seguir igual"
        }
      ]
    }
  ],
  "taskAnswers": {
    "indicio": "b",
    "version-afectada": "b",
    "severidad": "a",
    "mitigacion": "b"
  },
  "taskHints": {
    "indicio": [
      "Combina origen desconocido, repetición y comportamiento del servicio.",
      "Un solo evento normal no basta; el patrón sí es indicio."
    ],
    "version-afectada": [
      "Compara sistema y protocolo del inventario con el aviso.",
      "El rango llega hasta Server 2016 y el inventario dice que falta la actualización."
    ],
    "severidad": [
      "La cifra de NVD está en el resumen del aviso.",
      "Microsoft publicó otra cifra; la pregunta pide la de NVD."
    ],
    "mitigacion": [
      "La corrección oficial es la actualización MS17-010.",
      "Deshabilitar el protocolo heredado suma, pero no sustituye parchear ni revisar alcance."
    ]
  },
  "closure": {
    "explanation": "EternalBlue golpeó un protocolo heredado que seguía encendido por compatibilidad: SMBv1. El parche existía desde marzo de 2017, así que el daño posterior vino de equipos sin actualizar y con el servicio alcanzable desde redes donde no debía estar. La lección defensiva es triple: parchear según boletín, apagar protocolos heredados que ya no se necesitan y no dar por cerrado un equipo sin revisar si el mismo patrón tocó a otros de la red.",
    "mitigation": "Instalar la actualización MS17-010 correspondiente a cada versión de Windows, deshabilitar SMBv1 donde no sea indispensable, limitar el tráfico SMB a los segmentos que lo necesitan, y buscar conexiones SMB anómalas y equipos sin parchear en toda la red antes de cerrar el incidente.",
    "sources": [
      {
        "name": "NVD — CVE-2017-0144",
        "url": "https://nvd.nist.gov/vuln/detail/CVE-2017-0144"
      },
      {
        "name": "Microsoft — guía de actualización CVE-2017-0144 (MS17-010)",
        "url": "https://msrc.microsoft.com/update-guide/vulnerability/CVE-2017-0144"
      }
    ],
    "badge_slug": "caso-eternalblue"
  }
};

export const DEMO_CASES: Record<string, typeof DEMO_CASE> = {
  "caso-heartbleed": DEMO_CASE,
  "caso-shellshock": DEMO_CASE_SHELLSHOCK,
  "caso-log4shell": DEMO_CASE_LOG4SHELL,
  "caso-eternalblue": DEMO_CASE_ETERNALBLUE,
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
    id: "caso-shellshock",
    title: "Shellshock: cuando el primer parche no basta",
    category: "CVE · Shell",
    level: "Principiante",
    duration: "15 min",
    objective: "Lee el aviso de Shellshock, confirma si el servidor ficticio está afectado y decide la mitigación completa.",
    commands: DEMO_CASE_SHELLSHOCK.commands.map((c) => ({ command: c.command, output: c.output })),
    hints: DEMO_CASE_SHELLSHOCK.commands.map((c) => c.hints[0]),
  },
  {
    id: "caso-log4shell",
    title: "Log4Shell: indicios en el registro",
    category: "CVE · Aplicaciones Java",
    level: "Intermedio",
    duration: "25 min",
    objective: "Encuentra los indicios en registros ficticios, confirma la versión afectada de Log4j y elige la mitigación completa.",
    commands: DEMO_CASE_LOG4SHELL.commands.map((c) => ({ command: c.command, output: c.output })),
    hints: DEMO_CASE_LOG4SHELL.commands.map((c) => c.hints[0]),
  },
  {
    id: "caso-eternalblue",
    title: "EternalBlue: SMBv1 sin parchear",
    category: "CVE · Windows y red",
    level: "Intermedio",
    duration: "25 min",
    objective: "Encuentra los indicios en registros ficticios, confirma si el servidor SMBv1 está afectado y elige la mitigación completa.",
    commands: DEMO_CASE_ETERNALBLUE.commands.map((c) => ({ command: c.command, output: c.output })),
    hints: DEMO_CASE_ETERNALBLUE.commands.map((c) => c.hints[0]),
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
