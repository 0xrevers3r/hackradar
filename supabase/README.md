# HackRadar — Supabase: migraciones y primer administrador

Guía pública para levantar la base de datos de HackRadar en tu
propio proyecto de [Supabase](https://supabase.com). No necesitas
configurar nada especial antes de aplicar las migraciones: las
tablas usan el esquema `public` y `auth.users` ya existe en todo
proyecto.

## Orden de migraciones

Aplica los archivos de `migrations/` en orden numérico, de la
001 a la 030. **No existen la 018 ni la 024** (se saltan). En total se crean
63 tablas, todas con RLS. La base arranca vacía, salvo el curso y
las 5 lecciones de aprendizaje que siembra la 009.

| Archivo | Contenido |
| --- | --- |
| `001_base.sql` | Tablas base adaptadas a Supabase Auth, `set_updated_at()`, trigger de perfil automático al registrarse y trigger anti-PoC en CVE. |
| `002_new_tables.sql` | Historias, comunidades, colecciones/guardados, reels, páginas y columnas de formato en `posts`/`profiles`. |
| `003_rls.sql` | RLS en todas las tablas + políticas. Vista pública de CTF sin `flag_hash` y `verify_ctf_flag()`. |
| `004_permisos.sql` | Permisos de dueño/creador o admin. |
| `005_audit.sql` | `audit_log` de solo añadir. |
| `006_payments.sql` | `subscriptions` y `payment_events` (Mercado Pago). Sin credenciales no se cobra nada. |
| `007_online.sql` | Realtime de mensajes, 5 buckets públicos de Storage y sus políticas. Idempotente. |
| `008_seguridad.sql` | Concesiones por columna en `profiles`/`messages` y demás endurecimiento. Después de la 007. |
| `009_training.sql` | TrainingHub: cursos, lecciones, progreso y validación de terminal en servidor. Idempotente. |
| `010_eliminar_cuenta.sql` | Solicitudes de borrado de cuenta y políticas DELETE propias. |
| `011_miembros_comunidades.sql` | Miembros de comunidades privadas no enumerables. |
| `012_mensajes_rls.sql` | Funciones SECURITY DEFINER anti-recursión para mensajes/comunidades. |
| `013_eventos_asistencia.sql` | Asistencia a hackatones (asistiré / me interesa / recordarme). |
| `014_seguridad_revision.sql` | Revisión de seguridad: CVE no autopublicable, salas privadas, límites de longitud. |
| `015_moderacion.sql` | Reportes, acciones de moderación, baneos y `reject_if_banned`. |
| `016_moderacion_segura.sql` | Anti-spam de reportes, handles reservados, historial y riesgos. |
| `017_solicitudes_mensajes.sql` | DMs atómicos con `create_dm()` y solicitudes de mensaje. Necesita 012 y 015. |
| `019_invitaciones_admin.sql` | Administradores por invitación con código; un solo administrador 1. **No siembra a nadie** (ver abajo). |
| `020_notas_mensajes.sql` | Notas efímeras (60 caracteres, 24 h, solo mutuos). Necesita 015. |
| `021_clave_panel.sql` | Clave única de 15 dígitos del panel de moderación. Después de la 019. |
| `022_invitaciones_correo_moderador.sql` | Código de invitación por correo y moderador también por invitación. Después de la 021. |
| `023_ajustes_perfil.sql` | El registro respeta nombre/apodo elegidos; handle único sin importar mayúsculas. Después de la 022. |
| `025_todo_gratis_usuarios.sql` | Todo gratis para usuarios: cursos de TrainingHub sin plan requerido y `submit_training_command()` sin chequeo de plan. Idempotente. Después de la 023. |
| `026_pagos_organizadores_orders.sql` | Pagos de organizador con la API de Orders: planes `organizador_*` en los CHECK, `mp_order_id` en `subscriptions`/`payment_events` con unicidad por order. Idempotente. Después de la 025. |
| `027_seguridad_critica.sql` | Paquete crítico: sin auto-desbaneo, vista `profiles_public`, DM rechazado que bloquea + `user_blocks`, panel atado a sesión con aal2 en servidor, `is_admin()` detrás del panel, Storage sin enumeración con cuota y control de baneo. Idempotente. Después de la 026; correrla antes de desplegar el cliente que la usa. |
| `028_casos_aprender.sql` | Aprender por casos reales: nivel experto, columnas de caso, tareas e insignias validadas en servidor, pistas graduales y semilla del caso modelo Heartbleed. Idempotente. Después de la 027; correrla antes de desplegar el cliente que la usa. |
| `029_caso_shellshock.sql` | Semilla del caso Shellshock (CVE-2014-6271), segundo caso Principiante e insignia del caso; al completar Heartbleed y Shellshock se otorga la insignia de nivel. Idempotente. Después de la 028; correrla antes de mergear esta fase. |
| `030_casos_intermedio.sql` | Semilla de los casos Intermedio Log4Shell (CVE-2021-44228) y EternalBlue (CVE-2017-0144), insignias de caso y de nivel; pistas limitadas a 2 por paso o tarea. Idempotente. Después de la 029; correrla antes de mergear esta fase. |

### Cómo aplicarlas

**SQL Editor (lo más sencillo):** en el panel de Supabase,
**SQL Editor → New query**, pega cada migración y pulsa **Run**,
en orden. Dependencias que importan: 017 necesita 012 y 015; 020
necesita 015; 021 va después de 019; 022 va después de 021; 023
va después de 022. Si reejecutas una migración anterior que
redefine funciones protegidas por la 021, vuelve a correr la 021
y luego la 022 para restaurar las guardas.

**CLI de Supabase:**

```bash
supabase link --project-ref <ref-de-tu-proyecto>
supabase db push   # aplica migrations/ en orden
```

### Idempotencia

Las migraciones recientes (007, 009 y de la 013 en adelante)
están escritas para poder re-ejecutarse enteras sin error 42710:
`DROP POLICY IF EXISTS` antes de cada `CREATE POLICY` (también
las de nombre nuevo, porque PostgreSQL no tiene
`CREATE POLICY IF NOT EXISTS`), `ADD COLUMN IF NOT EXISTS`,
`CREATE OR REPLACE FUNCTION`, triggers con
`DROP TRIGGER IF EXISTS` previo y semillas con
`ON CONFLICT DO NOTHING`. Las primeras (001–006) no son
totalmente re-ejecutables: si una falla a medias, corrige solo
esa migración antes de reintentar. Ninguna política RLS debe
consultar su propia tabla: la recursión se evita con funciones
SECURITY DEFINER como las de la 012.

## Variables de entorno

En `.env.local` (nunca en git), desde **Settings → API** de tu
proyecto:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<ref-de-tu-proyecto>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<clave-anon-de-tu-proyecto>
```

El resto de variables (pagos, correo de invitaciones, clave de
servicio solo-servidor) están explicadas en `.env.example` y en
el README principal. En **Authentication → URL Configuration**
de tu proyecto pon tu URL pública como Site URL y añade
`<tu-url>/auth/callback` y `<tu-url>/restablecer` a las Redirect
URLs (y las de `http://localhost:3000` para trabajar en local);
sin eso, los enlaces de confirmación y recuperación no llegan a
la pantalla correcta.

## Primer administrador (administrador 1)

Las migraciones **no siembran ningún administrador**: nadie
hereda el poder por registrar un handle concreto. En una
instalación nueva:

1. Aplica todas las migraciones.
2. Regístrate en la app (`/registro`) con tu correo; el trigger
   de la 001 crea tu perfil automáticamente.
3. En el SQL Editor, desígnate administrador 1 sustituyendo
   `tu_handle` por tu apodo:

```sql
UPDATE public.profiles
SET role = 'admin'
WHERE handle = 'tu_handle';

INSERT INTO public.admin_appointment_powers
  (user_id, is_primary, granted_by)
SELECT id, true, id
FROM public.profiles
WHERE handle = 'tu_handle'
ON CONFLICT (user_id) DO UPDATE SET is_primary = true;
```

Solo puede haber un administrador 1 (índice único parcial): si el
INSERT falla, revisa quién lo es con
`SELECT * FROM public.admin_appointment_powers WHERE is_primary;`.
A partir de ahí, los demás administradores y moderadores nacen
solo por invitación con código desde el panel; un admin nuevo no
recibe automáticamente el poder de nombrar administradores.

Nota: algunos handles de la marca y del equipo están reservados
(migración 016 y `src/lib/reservedHandles.ts`) para evitar
suplantaciones; elige un apodo propio que no sea reservado, o
ajusta esa lista en tu instancia si la operas con otra marca.

## Storage y Realtime (migración 007)

La 007 crea 5 buckets públicos (`avatars`, `post-images`,
`reel-videos`, `reel-posters`, `banners`) con límites de tamaño
y tipos MIME (imágenes JPG/PNG/GIF/WebP hasta 5 MB; vídeos de
reels MP4/WebM/MOV hasta 13 MB; sin SVG), 20 políticas de
Storage (lectura pública; escritura/borrado solo lo propio, en
la carpeta con tu id de Auth) y añade `messages`,
`room_messages` y `community_messages` a la publicación
`supabase_realtime`. No hay que crear nada a mano en el panel.
La validación de contenido (firma mágica, tamaño, dimensiones,
duración) la hace el cliente en `src/lib/uploads.ts`.

## Verificación rápida

```sql
-- ¿Están las tablas? (58 creadas por las migraciones)
select count(*) from information_schema.tables
where table_schema = 'public' and table_type = 'BASE TABLE';
-- ¿RLS activo en todas?
select count(*) from pg_tables
where schemaname = 'public' and rowsecurity;
-- ¿El trigger de perfil existe?
select * from information_schema.triggers
where trigger_name = 'on_auth_user_created';
-- ¿Están los 5 buckets?
select id, public, file_size_limit from storage.buckets
where id in ('avatars', 'post-images', 'reel-videos',
             'reel-posters', 'banners');
```

Y registra un usuario de prueba para confirmar que se crea su
perfil automático y que el login funciona.
