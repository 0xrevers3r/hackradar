-- ============================================================================
-- HackRadar — migración 029: caso Shellshock (Fase 2, Principiante)
--
-- Solo semilla: insignia del caso y lección caso-shellshock dentro del
-- curso casos-cve-reales creado en la 028, como segundo caso de nivel
-- Principiante (order_index 1, después de Heartbleed). Al completar
-- ambos casos, training_maybe_complete() de la 028 otorga también la
-- insignia nivel-principiante (mínimo 2 casos del nivel, todos hechos).
--
-- Hechos reales verificados en NVD y en la alerta de CISA/US-CERT del
-- 24-sep-2014; el servidor y los archivos son ficticios. Sin exploits,
-- PoC ni payloads: la evidencia describe síntomas sin ninguna cadena
-- utilizable. Respuestas solo en la tabla base; la vista pública de la
-- 028 ya las excluye.
--
-- Idempotente. Correrla ANTES de mergear/desplegar esta fase: el
-- cliente de demo ya conoce el caso, pero en modo servidor el caso
-- solo existe cuando esta semilla está aplicada.
-- ============================================================================

INSERT INTO public.training_badges (slug, name, description, icon, level) VALUES
  ('caso-shellshock', 'Caso Shellshock', 'Completaste el caso CVE-2014-6271: versión afectada, severidad crítica y por qué el primer parche no bastaba.', 'shield', NULL)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.training_lessons
  (id, course_id, slug, title, category, objective, level, duration_minutes,
   order_index, commands, cve_report, context, scenario, requirements, topic,
   evidence, tasks, sources, explanation, mitigation, suggested_commands, badge_slug)
SELECT
  'd9e3a4c6-7b8f-4c5d-9e0a-3f4b5c6d7e8f', c.id, 'caso-shellshock',
  'Shellshock: cuando el primer parche no basta', 'CVE · Shell',
  'Lee el aviso de Shellshock, confirma si el servidor ficticio está afectado y decide la mitigación completa.',
  'principiante', 15, 1,
  '[
    {"command": "cat evidencia/inventario.txt",
     "output": "servidor: laboratorio ficticio de práctica\nservicio: web con scripts CGI de ejemplo\nbash: 4.3 sin los parches de seguridad de septiembre de 2014\nnota: inventario inventado para este caso",
     "hints": ["Lee el archivo de inventario dentro de la carpeta evidencia.", "El comando es cat seguido de la ruta del archivo de inventario."]},
    {"command": "grep -n entorno evidencia/aviso.txt",
     "output": "3: Bash procesaba texto extra despues de definiciones de funcion en variables de entorno",
     "hints": ["Busca la palabra entorno en el aviso, con numero de linea.", "Usa grep -n con la palabra entorno y el archivo del aviso."]},
    {"command": "cat evidencia/plan.txt",
     "output": "borrador ficticio: aplicar solo el primer parche de septiembre de 2014 y dar el caso por cerrado",
     "hints": ["Lee el borrador del plan dentro de evidencia.", "El comando es cat seguido de la ruta del plan."]}
  ]'::jsonb,
  '{"id": "CVE-2014-6271", "title": "GNU Bash Shellshock",
    "summary": "GNU Bash hasta 4.3 procesaba texto extra después de definiciones de función en variables de entorno, lo que permitía ejecutar código con un entorno preparado, por ejemplo a través de scripts CGI.",
    "impact": "Ejecución remota de código sin autenticación en servicios que pasaban datos externos al entorno de Bash; NVD lo califica CVSS 9.8, severidad crítica.",
    "remediation": "Actualizar Bash con el paquete corregido completo de la distribución: el primer parche fue incompleto (CVE-2014-7169) y hay que aplicar la serie completa.",
    "source": "https://nvd.nist.gov/vuln/detail/CVE-2014-6271"}'::jsonb,
  'En septiembre de 2014 se hizo pública CVE-2014-6271, conocida como Shellshock. GNU Bash hasta la versión 4.3 procesaba texto extra después de definiciones de función guardadas en variables de entorno, así que un entorno preparado podía terminar ejecutando código; NVD lo documenta con vectores como los scripts CGI de Apache y lo califica con CVSS 9.8, severidad crítica. La alerta TA14-268A de CISA/US-CERT ubicó el rango afectado en Bash 1.14 a 4.3. El detalle que marca este caso: la primera corrección fue incompleta y el problema restante recibió su propio CVE, CVE-2014-7169, así que hubo que seguir aplicando parches de la serie completa.',
  'Eres la persona de guardia de un laboratorio ficticio. El inventario dice que un servidor web de ejemplo corre Bash 4.3 sin los parches de seguridad de septiembre de 2014, y el registro muestra un proceso hijo inesperado tras una petición a un script CGI. Todos los archivos de la pestaña Evidencia son material de práctica creado para este caso: no son registros reales, no contienen ninguna cadena de ataque y el contenido de la petición se omitió a propósito.',
  'Haber completado el caso Heartbleed. Saber leer un archivo con cat y buscar texto con grep.',
  'Shell y sistemas',
  '[
    {"name": "evidencia/inventario.txt", "body": "servidor: laboratorio ficticio de práctica\nservicio: web con scripts CGI de ejemplo\nbash: 4.3 sin los parches de seguridad de septiembre de 2014\nnota: inventario inventado para este caso"},
    {"name": "evidencia/aviso.txt", "body": "resumen de práctica del aviso oficial\nCVE-2014-6271, septiembre de 2014\nBash procesaba texto extra despues de definiciones de funcion en variables de entorno\nversiones afectadas: GNU Bash 1.14 a 4.3\nseveridad NVD: CVSS 9.8 (critica)\nla primera correccion fue incompleta: CVE-2014-7169"},
    {"name": "evidencia/registro.txt", "body": "registro ficticio de práctica\n10:04 peticion de ejemplo a un script CGI (contenido omitido)\n10:04 el script lanzo un proceso hijo inesperado\n10:05 el proceso hijo termino sin dejar salida\nnota: sintoma inventado; no hay datos reales ni cadenas de ataque en este archivo"},
    {"name": "evidencia/plan.txt", "body": "borrador ficticio: aplicar solo el primer parche de septiembre de 2014 y dar el caso por cerrado"}
  ]'::jsonb,
  '[
    {"id": "version-afectada", "type": "opcion",
     "title": "Versión afectada",
     "prompt": "Según el inventario ficticio y el aviso oficial, ¿el servidor de ejemplo está afectado?",
     "options": [
       {"id": "a", "label": "No: Bash 4.3 ya es la versión corregida"},
       {"id": "b", "label": "Sí: Bash 4.3 sin parches está dentro del rango afectado 1.14 a 4.3"},
       {"id": "c", "label": "Solo estaría afectado si usara OpenSSL"}],
     "answer": "b",
     "hints": ["Compara la versión del inventario con el rango afectado del aviso.", "El rango afectado termina en 4.3, y el inventario dice que no tiene los parches de septiembre de 2014."]},
    {"id": "severidad", "type": "opcion",
     "title": "Severidad",
     "prompt": "¿Qué severidad le da NVD a CVE-2014-6271?",
     "options": [
       {"id": "a", "label": "CVSS 7.5, severidad alta"},
       {"id": "b", "label": "CVSS 9.8, severidad crítica"},
       {"id": "c", "label": "Sin calificación"}],
     "answer": "b",
     "hints": ["La severidad está en el resumen del aviso de la evidencia.", "Busca el número CVSS en evidencia/aviso.txt: es mayor que el de Heartbleed."]},
    {"id": "mitigacion", "type": "opcion",
     "title": "Mitigación completa",
     "prompt": "El borrador del plan propone aplicar solo el primer parche. ¿Cuál es la decisión correcta?",
     "options": [
       {"id": "a", "label": "Correcto: con el primer parche el caso queda cerrado"},
       {"id": "b", "label": "Incorrecto: la primera corrección fue incompleta (CVE-2014-7169); hay que actualizar Bash con el paquete corregido completo de la distribución"},
       {"id": "c", "label": "Mejor apagar los scripts CGI para siempre y no parchear Bash"}],
     "answer": "b",
     "hints": ["El aviso de la evidencia menciona un segundo CVE después de la primera corrección.", "CISA recomendó seguir los parches actualizados del proveedor, no quedarse con el primero."]}
  ]'::jsonb,
  '[
    {"name": "NVD — CVE-2014-6271", "url": "https://nvd.nist.gov/vuln/detail/CVE-2014-6271"},
    {"name": "CISA/US-CERT — alerta TA14-268A sobre Shellshock", "url": "https://www.cisa.gov/news-events/alerts/2014/09/24/bourne-again-shell-bash-remote-code-execution-vulnerability"}
  ]'::jsonb,
  'Shellshock no era un fallo de una aplicación web: era el propio Bash ejecutando texto que debía tratar como dato al leer variables de entorno. Por eso el alcance fue tan amplio: cualquier servicio que pasara datos externos al entorno de un script, como los CGI, heredaba el problema. Y la lección que deja para quien defiende es doble: un componente tan básico como el shell también se parchea con urgencia, y una primera corrección puede quedar incompleta, así que el caso solo se cierra con la serie completa de parches del proveedor y revisando que no queden servicios expuestos sin actualizar.',
  'Actualizar Bash con el paquete corregido completo de la distribución (la serie completa de parches de septiembre de 2014, no solo el primero), reiniciar los servicios que lo usan, revisar qué servicios pasan datos externos al entorno de scripts y buscar en registros procesos hijo inesperados de scripts CGI.',
  '["cat evidencia/<archivo>", "grep -n <palabra> evidencia/<archivo>"]'::jsonb,
  'caso-shellshock'
FROM public.training_courses c WHERE c.slug = 'casos-cve-reales'
ON CONFLICT (course_id, slug) DO NOTHING;

-- Fin de 029. Verificación tras aplicar:
--   select slug, order_index, total_steps,
--     jsonb_array_length(tasks_public) from
--     public.training_lessons_public where slug like 'caso-%';
