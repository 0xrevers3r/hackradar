/* Hook de sesión para las páginas de cuenta (perfil, ajustes,
   guardados, panel). Lee la sesión de Supabase Auth en el navegador.
   Sin proyecto configurado, getUser() falla y el hook devuelve
   "sin sesión" sin romper la página: esas páginas muestran entonces
   el estado vacío honesto con el enlace a iniciar sesión. */

"use client";

import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/components/localProfile";
import type { Profile } from "@/lib/types";

export function useSessionUser(): { user: User | null; loading: boolean } {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const supabase = createClient();
    let mounted = true;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (mounted) {
          setUser(data.user);
          setLoading(false);
        }
      })
      .catch(() => {
        if (mounted) setLoading(false);
      });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (mounted) setUser(session?.user ?? null);
    });
    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  return { user, loading };
}

/** Evento que Ajustes dispara tras guardar el perfil: todas las
 *  vistas montadas que leen `profiles` (menú, perfil, ajustes) se
 *  recargan y muestran el nombre/apodo nuevo sin recargar la página. */
export const PROFILE_UPDATED_EVENT = "hackradar-profile-updated";

/** Lee la fila propia de `profiles`. Columnas explícitas, no
 *  `select("*")`: el perfil propio trae `role`, `plan` o `xp` porque
 *  la vista los usa, pero `referred_by` (el id de quien me refirió)
 *  y `plan_expires_at` no los usa ninguna vista y no se piden.
 *  Devuelve null si la fila aún no existe o la lectura falla. */
async function fetchServerProfile(userId: string): Promise<Profile | null> {
  const supabase = createClient();
  const baseColumns =
    "id,handle,display_name,bio,avatar_color,avatar_url,headline,city,school,team,skills,availability,availability_message,status,cover_color,account_type,visibility,role,xp,points,streak_days,level,rank,founder_rank,plan,referral_code,secret_rank_visible,banner_url,banner_color,created_at,updated_at";
  let result = await supabase
    .from("profiles")
    .select(`${baseColumns},banned_until,ban_reason,banned_by,banned_at`)
    .eq("id", userId)
    .maybeSingle();
  /* Antes de aplicar la migración 015 esas columnas no existen:
     se reintenta sin ellas para que el perfil siga cargando. */
  if (result.error) {
    result = await supabase
      .from("profiles")
      .select(baseColumns)
      .eq("id", userId)
      .maybeSingle();
  }
  const { data, error } = result;
  return !error && data ? (data as unknown as Profile) : null;
}

/** Perfil del usuario desde la tabla `profiles` (modo servidor).
 *  Sin proyecto configurado o sin sesión no consulta nada y devuelve
 *  `profile: null` sin cargar: las vistas usan entonces los datos
 *  locales o de registro. Nunca rompe la página si la fila aún no
 *  existe (el trigger de registro la crea; `maybeSingle` no falla).
 *  `reload()` vuelve a leer la fila y dice si lo consiguió: Ajustes
 *  lo usa tras guardar para no revertir el formulario a los datos
 *  viejos que el hook tenía en memoria. */
export function useServerProfile(userId: string | null): {
  profile: Profile | null;
  loading: boolean;
  reload: () => Promise<boolean>;
} {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(false);
  const [prevUserId, setPrevUserId] = useState<string | null>(userId);
  /* Al cambiar de cuenta (o al salir), el perfil anterior no vale:
     se descarta durante el render, no en un efecto. */
  if (prevUserId !== userId) {
    setPrevUserId(userId);
    setProfile(null);
    setLoading(!!userId && isSupabaseConfigured());
  }

  const reload = useCallback(async (): Promise<boolean> => {
    if (!userId || !isSupabaseConfigured()) return false;
    try {
      const fresh = await fetchServerProfile(userId);
      if (!fresh) return false;
      setProfile(fresh);
      return true;
    } catch {
      return false;
    }
  }, [userId]);

  useEffect(() => {
    if (!userId || !isSupabaseConfigured()) return;
    let alive = true;
    fetchServerProfile(userId)
      .then((fresh) => {
        if (alive) setProfile(fresh);
      })
      .catch(() => {
        if (alive) setProfile(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  /* Tras guardar en Ajustes, el menú y el perfil se enteran por
     este evento y vuelven a leer la fila (nombre/apodo nuevos). */
  useEffect(() => {
    const onProfileUpdated = () => {
      void reload();
    };
    window.addEventListener(PROFILE_UPDATED_EVENT, onProfileUpdated);
    return () => window.removeEventListener(PROFILE_UPDATED_EVENT, onProfileUpdated);
  }, [reload]);

  return { profile, loading, reload };
}
