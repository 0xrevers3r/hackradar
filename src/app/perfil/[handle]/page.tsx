/* Perfil público de otra cuenta. El handle va sin @; un handle con @
   redirige a la forma canónica y uno inexistente responde el 404
   estándar. En línea se comprueba la existencia en servidor con la
   anon key pública (solo handle, visibilidad y estado de suspensión) para que el 404 sea real;
   si la comprobación no puede hacerse, el cliente muestra el mismo
   404 visual sin inventar un perfil. */

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PublicProfileView } from "@/components/PublicProfileView";
import { getDemoData } from "@/lib/demo";
import { getDemoPublicProfile } from "@/lib/demoProfiles";

export const instant = false;

interface PageProps {
  params: Promise<{ handle: string }>;
  searchParams: Promise<{ demo?: string }>;
}

function normalizeHandle(raw: string): string | null {
  let value = raw;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const handle = value.trim().replace(/^@+/, "").toLowerCase();
  return /^[a-z0-9_]{2,50}$/.test(handle) ? handle : null;
}

interface ProfileMeta {
  handle: string;
  visibility: string;
  banned_until?: string | null;
}

async function fetchProfileMeta(
  handle: string,
): Promise<ProfileMeta | false | null> {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  if (!url || !anonKey || url.includes("placeholder")) return null;
  const pattern = handle.replace(/[\\%_]/g, (match) => `\\${match}`);
  try {
    let response = await fetch(
      `${url}/rest/v1/profiles?select=handle,visibility,banned_until&handle=ilike.${encodeURIComponent(pattern)}&limit=1`,
      {
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
        },
        cache: "no-store",
      },
    );
    if (!response.ok) {
      /* Antes de la migración 015 no existe banned_until. */
      response = await fetch(
        `${url}/rest/v1/profiles?select=handle,visibility&handle=ilike.${encodeURIComponent(pattern)}&limit=1`,
        {
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${anonKey}`,
          },
          cache: "no-store",
        },
      );
      if (!response.ok) return null;
    }
    const rows = (await response.json()) as unknown;
    if (!Array.isArray(rows)) return null;
    return rows.length > 0 ? (rows[0] as ProfileMeta) : false;
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const [{ handle: rawHandle }, query] = await Promise.all([params, searchParams]);
  const handle = normalizeHandle(rawHandle);
  const generic: Metadata = {
    title: "Perfil · HackRadar",
    description: "Perfil en HackRadar.",
    robots: { index: false, follow: false },
  };
  if (!handle || query.demo === "1") return generic;
  const meta = await fetchProfileMeta(handle);
  if (!meta) return generic;
  const suspended =
    meta.banned_until === "infinity" ||
    (!!meta.banned_until && Date.parse(meta.banned_until) > Date.now());
  if (suspended || meta.visibility === "private") return generic;
  return {
    title: `@${meta.handle} · HackRadar`,
    description: `Perfil público de @${meta.handle} en HackRadar.`,
  };
}

export default async function PublicProfilePage({ params, searchParams }: PageProps) {
  const [{ handle: rawHandle }, query] = await Promise.all([params, searchParams]);
  const handle = normalizeHandle(rawHandle);
  if (!handle) notFound();

  const demoMode = query.demo === "1";
  if (rawHandle !== handle) {
    redirect(`/perfil/${handle}${demoMode ? "?demo=1" : ""}`);
  }

  if (demoMode) {
    const demo = getDemoData();
    if (!getDemoPublicProfile(demo, handle)) notFound();
    return <PublicProfileView handle={handle} demo={demo} />;
  }

  const meta = await fetchProfileMeta(handle);
  if (meta === false) notFound();
  return <PublicProfileView handle={handle} demo={null} />;
}
