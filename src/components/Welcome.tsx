/* Bienvenida de la raíz para visitantes sin sesión (estilo
   Facebook clásico): reutiliza AuthSplit en su variante de cuadro
   único, sin duplicar su CSS ni su estructura. TODO queda dentro
   de un solo cuadro con borde: marca + tagline + título, gráfico
   radar/red propio, qué se puede hacer en HackRadar (con texto
   visible, no solo el gráfico), acceso temprano y el formulario
   de inicio de sesión. En PC, dos columnas con un divisor
   vertical; en móvil el cuadro se apila en orden: marca,
   formulario, resto (gráfico, lista y acceso temprano).
   Posicionamiento startup sin cifras inventadas: comunidad que
   arranca, sé de los primeros, acceso temprano. Los rangos de
   fundador son los reales: Pionero (primeros 500 registrados),
   Impulsor (primeros 200 que pagan), Fundador Premium (primeros
   100 que se registran y pagan). Textos en español directo de
   México, zinc + Inter, sin emojis. */

"use client";

import AuthSplit from "@/components/AuthSplit";
import LoginForm from "@/components/LoginForm";
import { Icon } from "@/components/Icon";

export default function Welcome({
  next,
  aviso,
}: {
  /* Ruta interna a la que volver tras entrar (de ?next=). */
  next?: string | null;
  /* Aviso de una sola vez (de ?aviso=), p. ej. "enlace". */
  aviso?: string | null;
}) {
  return (
    <AuthSplit
      boxed
      title="La comunidad hacker de México está arrancando. Sé de los primeros."
      side={
        <>
          <p className="auth-split-side-title">Qué puedes hacer en HackRadar</p>
          <ul>
            <li>
              <Icon name="trophy" size={18} />
              Compite en hackatones y CTF con tu equipo.
            </li>
            <li>
              <Icon name="messages" size={18} />
              Practica en salas y aprende con guías y retos.
            </li>
            <li>
              <Icon name="bug" size={18} />
              Registra hallazgos CVE con divulgación responsable.
            </li>
            <li>
              <Icon name="users" size={18} />
              Publica lo que aprendes y conecta con la comunidad.
            </li>
          </ul>
        </>
      }
      earlyAccess={
        <p style={{ margin: 0 }}>
          Acceso temprano: los primeros 500 que se registran son{" "}
          <b>Pionero</b>; los primeros 200 que pagan, <b>Impulsor</b>; y los
          primeros 100 que se registran y pagan, <b>Fundador Premium</b>.
          Únete ahora.
        </p>
      }
    >
      <LoginForm next={next} aviso={aviso} />
    </AuthSplit>
  );
}
