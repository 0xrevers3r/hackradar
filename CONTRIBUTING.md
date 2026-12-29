# Contribuir a HackRadar

Gracias por querer ayudar. HackRadar es la red social de la
comunidad hacker de México y su código es abierto bajo la
licencia [MIT](LICENSE). Este repositorio es la fuente del
proyecto y se mantiene básicamente con la comunidad: los aportes
van por **issues** y **pull requests**. La instancia oficial vive
en https://hackradarmx.vercel.app/.

## Levantar el proyecto en local

Requisitos:

- Node.js 20.9 o superior.
- Una cuenta gratuita de [Supabase](https://supabase.com) para
  crear tu propio proyecto de desarrollo. No uses el proyecto de
  la instancia oficial para probar.

Pasos:

```bash
git clone https://github.com/0xrevers3r/hackradar.git
cd hackradar
npm install
cp .env.example .env.local
npm run dev        # http://localhost:3000
```

En `.env.local` pega los valores de **tu** proyecto Supabase
(Project Settings → API): `NEXT_PUBLIC_SUPABASE_URL` y
`NEXT_PUBLIC_SUPABASE_ANON_KEY` son los mínimos para entrar y ver
datos. Las demás variables de `.env.example` son opcionales en
local: sin Mercado Pago no se cobra nada, sin Resend el código de
invitación de administrador se muestra una sola vez como respaldo,
y la `SUPABASE_SERVICE_ROLE_KEY` solo la usan rutas de servidor
(nunca va al navegador). **Nunca subas `.env.local` ni valores
reales a git.**

Sin variables la app arranca igual y `?demo=1` muestra datos de
ejemplo con la insignia DEMO, útil para trabajar la interfaz sin
backend.

### Base de datos

Las migraciones viven en `supabase/migrations/` y se aplican en
orden numérico (001–028; no existen la 018 ni la 024) en el SQL Editor de tu
proyecto Supabase, o con la CLI de Supabase. El detalle —orden,
dependencias, idempotencia y cómo designar al primer
administrador— está en [`supabase/README.md`](supabase/README.md).

Si tu cambio necesita esquema nuevo, agrega la siguiente
migración numerada y hazla idempotente de verdad:
`DROP POLICY IF EXISTS` antes de cada `CREATE POLICY` (también
las de nombre nuevo), `CREATE TABLE IF NOT EXISTS`,
`ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION` y
`DROP TRIGGER IF EXISTS` antes de recrear un trigger. Ninguna
política RLS puede consultar su propia tabla: PostgreSQL lo
detecta como recursión y responde HTTP 500.

## Reportar y proponer (issues)

Usa las plantillas del repositorio:

- **Reporte de error**: qué pasó, pasos para reproducirlo, qué
  esperabas y en qué dispositivo/navegador. Sin datos personales:
  nada de correos, contraseñas, tokens ni capturas con datos de
  otras personas.
- **Propuesta**: qué problema resuelve, cómo funcionaría y para
  quién.

Para cambios grandes (sección nueva, cambio de esquema, rediseño),
abre primero un issue de propuesta para platicarlo y no trabajar
en vano.

## Proponer un cambio (pull request)

1. Haz fork del repositorio y crea una rama desde `main`
   (`fix/...`, `feat/...`, `docs/...`).
2. Haz tu cambio con commits pequeños y mensajes claros.
3. Antes de abrir el pull request, verifica que todo pasa:

   ```bash
   npx tsc --noEmit
   npm run lint
   npm run build
   ```

4. Abre el pull request contra `main` con la plantilla del
   repositorio: qué cambia, por qué, cómo lo probaste y el
   resultado de tsc/lint/build. Si toca la interfaz, incluye
   captura en móvil (360px) y escritorio, en claro y oscuro.

## Reglas de la casa

- **Sin PoCs ni código de explotación.** El CVE colaborativo y
  Aprender enseñan el concepto y la defensa; nunca publiques
  payloads, pasos de explotación ni código para aprovechar una
  vulnerabilidad.
- **Sin datos falsos.** Nada de usuarios, cifras o contenido de
  ejemplo en el flujo normal: todo arranca vacío con estados
  vacíos honestos. Los datos demo viven solo tras `?demo=1`, con
  su insignia visible.
- **Español mexicano en la interfaz**, claro y directo, sin texto
  genérico de relleno.
- **Sin emojis en la interfaz** como iconos o decoración; los
  iconos van en `src/components/Icon.tsx`.
- **Diseño con identidad propia:** paleta zinc, solo Inter,
  tarjetas planas con borde, modo claro y oscuro, sin verde ni
  naranja. Familiar y fluido, sin copiar a otra red social.
- **Sin secretos en el código ni en los commits:** claves, tokens
  y contraseñas van en variables de entorno, jamás en el repo.
- Lee el `README.md` (convenciones y estructura) antes de
  escribir código: esta versión de Next.js tiene cambios que
  rompen lo que conoces de versiones anteriores.

## Reportar una vulnerabilidad

Si encuentras una falla de seguridad en HackRadar, **no la
publiques en un issue ni en la plataforma**. Repórtala de forma
responsable al correo de contacto de
[`public/.well-known/security.txt`](public/.well-known/security.txt)
con una descripción clara y los pasos mínimos para reproducirla.
Te respondemos y te damos crédito cuando esté corregida, si así
lo quieres.

## Licencia

Al contribuir aceptas que tu aporte se publique bajo la licencia
[MIT](LICENSE) del proyecto.
