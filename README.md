# HackRadar — Next.js 16 + Supabase

Red social para la comunidad hacker de México. La dirección del
producto es combinar lo mejor de Telegram, Snapchat, Facebook,
Discord, X, Reddit e Instagram/TikTok sin copiarlas: adaptado a la
comunidad hacker, con identidad propia, y con una sensación
familiar, fluida y profesional.

## Código abierto y comunidad

**Este repositorio es la fuente del proyecto**: aquí vive el código
de HackRadar, abierto bajo la licencia [MIT](LICENSE), creado por
Jesus Alejandro Juarez Contreras (0xrevers3r). La idea es que sea
público para todos y se mantenga básicamente con la comunidad:
los aportes van por **issues** (reportes y propuestas, con las
plantillas del repositorio) y **pull requests** contra `main`.
La guía completa está en [CONTRIBUTING.md](CONTRIBUTING.md).

La **instancia oficial** es https://hackradarmx.vercel.app/: ahí
está la comunidad. Para usuarios **todo es gratis**, con todas las
funciones desbloqueadas: no hay planes de usuario pagados. Quien
quiera puede apoyar voluntariamente en
[Buy Me a Coffee](https://buymeacoffee.com/0xrevers3r): apoyar
sostiene el alojamiento y el mantenimiento de la instancia, pero no
desbloquea nada porque ya está todo desbloqueado. Solo los planes
de organizador (empresas $749, escuelas privadas $349, comunidades
$199 y escuelas públicas/gobierno gratis) se cobran con Mercado
Pago (Checkout Pro, API de Orders), con activación automática al
aprobarse el pago.

Puedes leer el código, levantar tu propia instancia para aprender
o proponer mejoras. La app es 100% en línea: cuentas y contenido
viven en un proyecto de Supabase (ver
[`supabase/README.md`](supabase/README.md)) y se despliega, por
ejemplo, en Vercel. Solo `?demo=1` muestra datos de ejemplo, con
la insignia DEMO, y nada de lo que se haga ahí se guarda. La APK
Android carga la web en vivo (ver «APK Android» más abajo).

## Cómo correr en local

Requisitos: Node.js 20.9 o superior y, para datos reales, tu
propio proyecto de Supabase.

```bash
git clone https://github.com/0xrevers3r/hackradar.git
cd hackradar
npm install
cp .env.example .env.local   # y pega los valores de TU proyecto
npm run dev                  # http://localhost:3000
npm run build                # build de producción (sin errores)
npm run lint                 # ESLint (sin errores)
npx tsc --noEmit             # tipos (sin errores)
```

Sin variables de entorno la app arranca igual y `?demo=1` muestra
datos de ejemplo, útil para trabajar la interfaz sin backend. No
se usa `next/font/google`: la fuente es Inter con la pila
`system-ui` de respaldo (ver `src/app/globals.css`) y un `<link>`
a Google Fonts no bloqueante en `src/app/layout.tsx`.

## Variables de entorno

| Variable | Para qué |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | URL de tu proyecto Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Clave pública (anon) del proyecto |
| `NEXT_PUBLIC_APP_URL` | URL pública de la app (vueltas del checkout, webhook de pagos y enlaces de correo) |
| `MERCADOPAGO_ACCESS_TOKEN` | Access token de Mercado Pago (servidor; sin él no se cobra nada) |
| `MERCADOPAGO_WEBHOOK_SECRET` | Secreto del webhook de Mercado Pago (servidor) |
| `SUPABASE_SERVICE_ROLE_KEY` | Clave de servicio de Supabase (solo servidor): webhook de pagos, resolver el correo al invitar por @handle y borrado completo de cuenta; nunca va al navegador |
| `RESEND_API_KEY` | Clave de Resend para enviar por correo el código de invitación de administrador/moderador (servidor) |
| `INVITE_FROM_EMAIL` | Remitente verificado en Resend para ese correo de invitación |

Las variables `NEXT_PUBLIC_*` se incrustan en el build: si se
cambian en tu plataforma de despliegue, hay que redesplegar.
Nunca se usa la `service_role` key en el navegador ni en ningún
Client Component: solo en rutas de servidor. `.env.local` nunca
se sube a git. Sin `RESEND_API_KEY`/`INVITE_FROM_EMAIL` la
invitación de equipo se crea igual y el código se muestra una
sola vez como respaldo manual.

La base de datos se crea aplicando las migraciones de
`supabase/migrations/` en orden numérico (001–029; no existen
la 018 ni la 024) en tu proyecto Supabase. El orden, las dependencias, la
idempotencia y **cómo designar al primer administrador** de una
instalación nueva están en
[`supabase/README.md`](supabase/README.md).

## Estructura

```
hackradar/
├── src/
│   ├── app/                  # App Router: una carpeta por ruta
│   │   ├── layout.tsx        # Layout raíz: idioma es, tema, AppShell
│   │   ├── globals.css       # Tokens de diseño + estilos
│   │   ├── page.tsx          # / — Inicio
│   │   ├── login/page.tsx    # /login (Supabase Auth)
│   │   ├── registro/page.tsx # /registro (ídem)
│   │   ├── api/              # Route Handlers (pagos, training,
│   │   │                     # invitaciones, borrado de cuenta)
│   │   └── <seccion>/page.tsx # Una por sección: reels, explorar,
│   │                          # aprender, hackatones, ctf, expedientes,
│   │                          # comunidades, paginas, salas, mensajes,
│   │                          # equipos, cve, perfil, perfil/[handle],
│   │                          # guardados, ajustes, planes, panel,
│   │                          # legal, recuperar, restablecer,
│   │                          # historias, descargar, moderacion
│   │                          # (oculta, solo equipo), auth/callback
│   ├── components/
│   │   ├── AppShell.tsx      # Sidebar PC + barra inferior móvil + tema
│   │   ├── Icon.tsx          # Iconos de línea (agregar aquí los nuevos)
│   │   ├── ui.tsx            # Card, Button, EmptyState, SectionHeader,
│   │   │                     # DemoBadge, Avatar
│   │   ├── PostCard.tsx      # Tarjeta de publicación del muro
│   │   ├── localProfile.ts   # Perfil y copia de trabajo en localStorage
│   │   ├── useSessionUser.ts # Sesión + perfil del servidor (hooks)
│   │   └── <Seccion>Content.tsx  # Vista de cliente de cada sección
│   └── lib/
│       ├── nav.ts            # SECTIONS y NAV_GROUPS (grupos del menú)
│       ├── ranks.ts          # LEVELS, RANKS, rankInfo(), levelInfo()
│       ├── demo.ts           # Datos demo + getDemoData() + tipos
│       ├── demo-mode.tsx     # Hook useDemoMode() (Client Components)
│       ├── realtime.ts       # Suscripciones Realtime + presencia
│       ├── storage.ts        # Subidas a Storage (uploadToStorage)
│       ├── audit.ts          # Registro de auditoría (audit_log)
│       ├── uploads.ts        # Validación de subidas por firma mágica
│       └── supabase/
│           ├── client.ts     # Cliente de navegador
│           ├── server.ts    # Cliente de servidor
│           └── service.ts    # Cliente de servicio (solo servidor)
└── supabase/
    ├── README.md             # Orden de migraciones y primer admin
    └── migrations/           # 001_base … 029 (sin 018 ni 024)
```

## Convenciones

### Dónde va cada cosa

- **Una ruta = una carpeta en `src/app/`** con su `page.tsx`. La
  ruta es el `href` de `src/lib/nav.ts`; si agregas una sección
  nueva, agrégala ahí (grupos: Principal, Competir, Comunidad,
  Mi cuenta).
- **Páginas: Server Components por defecto.** Solo la parte
  interactiva es Client Component (`"use client"`). Las páginas
  reciben `searchParams` como Promise:
  `const sp = await props.searchParams` (tipar con
  `PageProps<'/ruta'>`, helper global de Next 16).
- **Estilos: solo `src/app/globals.css`** (y el CSS propio de un
  componente cuando ya existe, como `AuthSplit.css`). Sin
  Tailwind, sin CSS Modules, sin estilos en línea salvo valores
  dinámicos. Usa los tokens: `--bg`, `--surface`, `--surface-2`,
  `--border`, `--border-2`, `--text`, `--muted`, `--accent`,
  `--accent-ink`, `--accent-soft` (y `--amber`/`--red`/`--blue`
  para estados).
- **Componentes base (`src/components/ui.tsx`):** `Card`,
  `Button` (`accent` solo para la acción principal; `ghost` para
  secundarias; `small` en listas), `SectionHeader`, `EmptyState`
  para todos los estados vacíos, `Avatar` y `DemoBadge` (solo con
  `?demo=1`).
- **Iconos:** solo `src/components/Icon.tsx`. Sin emojis como
  iconos de UI.

### Diseño

Paleta zinc (`#ffffff`/`#f4f4f5`/`#09090b`), solo Inter, tarjetas
planas con borde, sin sombras pesadas, sin verde ni naranja.
Modo claro y oscuro con `data-theme` en `<html>` (el tema se
guarda en `localStorage` como `hackradar-theme`). Responsivo
real: sidebar ≥1024px, barra inferior en móvil, área segura con
`env(safe-area-inset-*)`.

### Datos: vacío por defecto, demo solo con ?demo=1

- **Sin datos ficticios en el flujo normal:** todo arranca vacío
  y cada lista vacía usa `EmptyState` con una frase honesta.
- **Modo demo:** `src/lib/demo.ts` trae datos de ejemplo. En un
  Server Component: `isDemoSearchParams(await props.searchParams)`
  y `getDemoData()`; en un Client Component: `useDemoMode()` de
  `src/lib/demo-mode.tsx`. Nunca en el flujo normal.
- **Rangos/XP:** `src/lib/ranks.ts` (`rankInfo`, `levelInfo`;
  máximo Súper Hacker, 2,500 XP). El XP solo se gana resolviendo
  y publicando retos CTF; estudiar no da XP.

### Supabase y servicios

- Cliente de navegador: `createClient()` en
  `src/lib/supabase/client.ts`. Cliente de servidor:
  `createClient()` (async) en `src/lib/supabase/server.ts`.
  Ambos toleran que falten las variables (avisan y usan valores
  neutros) para no romper el build.
- Las migraciones viven en `supabase/migrations/` (001–029, sin
  la 018 ni la 024; 63 tablas, todas con RLS): moderación (015),
  ocultamiento y handles reservados (016), solicitudes de
  mensajes (017), invitaciones de administrador (019), notas
  (020), clave del panel (021), correo de invitaciones (022),
  ajustes de perfil (023), todo gratis para usuarios (025),
  pagos de organizador con Orders API (026) y paquete crítico de
  seguridad (027) y casos de Aprender con
  insignias (028).
  Detalle en `supabase/README.md`.
- **Tiempo real:** `src/lib/realtime.ts` — Supabase Realtime
  para mensajes 1 a 1 sin recargar, solicitudes, notas efímeras,
  chat de salas y comunidades, indicador de escritura, «visto» y
  presencia. La visibilidad la manda RLS.
- **Planes y apoyo:** para usuarios todo gratis, con todas las
  funciones desbloqueadas y sin planes pagados; apoyo voluntario en
  [Buy Me a Coffee](https://buymeacoffee.com/0xrevers3r) (sostiene
  alojamiento y mantenimiento, no desbloquea nada); solo pagan los
  organizadores: empresas $749, escuelas privadas $349, comunidades
  $199 y escuelas públicas/gobierno gratis, cobrados con
  Mercado Pago (Checkout Pro, API de Orders); la activación es
  automática al aprobarse el pago.
- **Pagos:** interfaz en `src/lib/payments/` (Mercado Pago
  Checkout Pro con API de Orders), rutas
  `/api/payments/checkout` y `/api/payments/webhook` (tópico de
  orders, firma HMAC verificada, idempotente por `mp_order_id`).
  Sin credenciales no se cobra nada. La URL del webhook se
  configura en el panel de Mercado Pago (Tus integraciones →
  Configuración de webhooks, evento «Order (Mercado Pago)»).
- **Moderación oculta:** reportes en todo el contenido y panel
  en `/moderacion`, invisible en los menús y con 404 estándar
  para quien no sea del equipo. Entrar exige además una clave
  única de 15 dígitos por cuenta de equipo. Administradores y
  moderadores solo nacen por invitación con código; el poder de
  nombrar administradores es solo del administrador 1 y
  delegable solo por él.
- **Perfiles públicos:** `/perfil/[handle]` con estadísticas,
  publicaciones, reels y logros. Nunca expone correos.
- **Auth:** `/login` y `/registro` usan Supabase Auth;
  `/recuperar` y `/restablecer` son la recuperación de
  contraseña (canje PKCE en `/auth/callback`); Ajustes →
  Seguridad tiene el segundo factor TOTP opcional.
- **Seguridad:** CSP con nonce por petición en `src/proxy.ts`
  y el resto de cabeceras en `next.config.ts`, `security.txt` en
  `public/.well-known/security.txt`
  y validación de subidas por firma mágica en
  `src/lib/uploads.ts`.

### APK Android

La APK v2.0 (`com.devsecuritymx.hackradar`) carga la web en
vivo, así que cada mejora web llega sin publicar otra APK. La
página `/descargar` la ofrece y la URL se configura en un solo
sitio: `src/lib/androidApp.ts`. El keystore de firma nunca va a
git.

## Contribuir

Reporta errores y propone mejoras con las plantillas de issues
del repositorio, y manda tus cambios por pull request contra
`main`. Antes de abrirlo verifica `npx tsc --noEmit`,
`npm run lint` y `npm run build`. Reglas de la casa y detalle
completo en [CONTRIBUTING.md](CONTRIBUTING.md).

Si encuentras una vulnerabilidad, no la publiques en un issue:
repórtala de forma responsable al correo de contacto de
[`public/.well-known/security.txt`](public/.well-known/security.txt).

## Licencia

[MIT](LICENSE) © 2026 Jesus Alejandro Juarez Contreras
(0xrevers3r).
