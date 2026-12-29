/* Vista de /ajustes — agente frontend 3.
   Toda la personalización en un solo lugar: perfil (nombre, apodo,
   bio, titular, equipo, ciudad, escuela, habilidades, tipo de
   cuenta, foto 256px, color de avatar, disponibilidad, visibilidad
   ante empresas), banner (foto, color y diseño con vista previa),
   tema claro/oscuro, rango secreto, privacidad/cookies/legal y
   cuenta. HackRadar es 100% en línea:
   - Con sesión: Guardar escribe directo en la tabla `profiles`
     (upsert por id de Auth) y confirma en pantalla; la foto y el
     banner se suben a Storage (buckets `avatars` y `banners`) y se
     guarda su URL. Si el envío falla (sin conexión), se avisa en
     pantalla y el cambio no se guarda en el servidor. El diseño del
     banner es la única excepción: no tiene columna en el servidor y
     se guarda solo en este navegador (ver `localProfile.ts`).
   - En demo (?demo=1): los cambios viven solo en memoria en esta
     visita y no se guardan.
   - Sin sesión: Guardar pide entrar (/login?next=/ajustes); el
     contenido público se sigue leyendo.
   El rango secreto NUNCA muestra sus requisitos: solo que existe
   algo por encima de Súper Hacker, sin pasos ni premio visible.
   Seguridad de tu cuenta (Fase 6): estado de verificación del
   correo, segundo factor TOTP opcional (Supabase Auth MFA),
   cierre de sesión en todos los dispositivos y cambio de
   contraseña. Sin conexión con el servidor, la sección lo dice y
   no finge nada. */

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Avatar, Button, Card, SectionHeader } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Icon } from "@/components/Icon";
import { ProfileBanner } from "@/components/ProfileBanner";
import {
  PROFILE_UPDATED_EVENT,
  useServerProfile,
  useSessionUser,
} from "@/components/useSessionUser";
import { createClient } from "@/lib/supabase/client";
import { removeFromStorageUrl, uploadToStorage } from "@/lib/storage";
import {
  ACCOUNT_TYPES,
  AVATAR_COLORS,
  BANNER_COLORS,
  BANNER_DESIGNS,
  clearLocalProfile,
  EMPTY_LOCAL_PROFILE,
  isSupabaseConfigured,
  loadCookieConsent,
  loadLocalProfile,
  localToProfilePayload,
  loginHref,
  profileToLocal,
  saveCookieConsent,
  saveLocalProfile,
  STATUS_PRESETS,
  type BannerDesign,
  type CookieChoice,
  type LocalProfile,
} from "@/components/localProfile";
import type { DemoData } from "@/lib/demo";
import { isModeratorRole } from "@/lib/moderation";
import {
  HANDLE_FORMAT_MESSAGE,
  RESERVED_HANDLE_MESSAGE,
  isReservedHandle,
  isValidHandleFormat,
  normalizeHandle,
} from "@/lib/reservedHandles";
import { validateUploadHead } from "@/lib/uploads";
import { logAuditEvent } from "@/lib/audit";

type Form = LocalProfile & { skillsText: string };

/** Formulario efectivo: semilla (demo, perfil del servidor o datos
 *  de registro) + copia de trabajo de este navegador + ediciones sin
 *  guardar. Sin efectos: todo se deriva en el render, así las
 *  ediciones sobreviven a que la sesión cargue después.
 *  En modo servidor, la semilla es la fila de `profiles` y la copia
 *  de este navegador NO pisa al servidor (es la fuente de verdad);
 *  solo las ediciones sin guardar van encima. La copia local solo
 *  aporta el diseño del banner, que no tiene columna en el servidor. */
function buildForm(
  demo: DemoData | null,
  userName: string,
  userHandle: string,
  serverBase: Partial<LocalProfile> | null,
  over: Partial<LocalProfile> & { skillsText?: string },
): Form {
  const { skillsText, ...overProfile } = over;
  const base: LocalProfile = {
    ...EMPTY_LOCAL_PROFILE,
    ...(serverBase
      ? serverBase
      : demo
        ? {
            name: demo.profile.name,
            handle: demo.profile.handle,
            bio: demo.profile.bio,
            status: demo.profile.status,
            statusMsg: demo.profile.statusMsg,
            plan: demo.profile.plan,
            color: demo.profile.color,
            photo: demo.profile.photo,
            banner: demo.profile.banner,
            bannerColor: demo.profile.bannerColor,
          }
        : {
            name: userName,
            handle: userHandle,
          }),
    ...overProfile,
  };
  return { ...base, skillsText: skillsText ?? base.skills.join(", ") };
}

/** Reduce una imagen en el navegador (foto 256px, banner 1200px)
 *  y devuelve un data URL JPEG. Antes de
 *  leerla, valida tamaño y firma mágica real (Fase 6): el tipo MIME
 *  y la extensión se falsifican con un renombre. */
async function readImageFile(file: File, max: number, cb: (url: string) => void, onErr: () => void) {
  const headError = await validateUploadHead(file, "image");
  if (headError) {
    onErr();
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(img.width * scale));
      cv.height = Math.max(1, Math.round(img.height * scale));
      cv.getContext("2d")?.drawImage(img, 0, 0, cv.width, cv.height);
      cb(cv.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = onErr;
    img.src = String(reader.result);
  };
  reader.onerror = onErr;
  reader.readAsDataURL(file);
}

export function AjustesView({ demo }: { demo: DemoData | null }) {
  const router = useRouter();
  const { user, loading } = useSessionUser();
  const configured = isSupabaseConfigured();
  const { profile: serverProfile, reload: reloadServerProfile } = useServerProfile(
    demo ? null : (user?.id ?? null),
  );
  /* Copia de trabajo de este navegador + ediciones sin guardar. */
  const [saved, setSaved] = useState<Partial<LocalProfile>>(() => loadLocalProfile());
  const [edits, setEdits] = useState<Partial<Form>>({});
  const [saving, setSaving] = useState(false);
  /* Archivos originales pendientes de subir a Storage al guardar
     (la vista previa reducida es solo para verse en pantalla). */
  const pendingPhotoFile = useRef<File | null>(null);
  const pendingBannerFile = useRef<File | null>(null);
  const [cookie, setCookie] = useState<CookieChoice | null>(() => loadCookieConsent());
  const [themeMode, setThemeMode] = useState(
    () =>
      (typeof document !== "undefined"
        ? document.documentElement.getAttribute("data-theme")
        : null) ?? "light",
  );
  const [notice, setNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDeleteFinal, setConfirmDeleteFinal] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  /* Resultado de la baja: se muestra en pantalla antes de volver al
     inicio, para que el usuario lea si su acceso quedó borrado del
     todo o pendiente del administrador. */
  const [deleteResult, setDeleteResult] = useState<{
    authDeleted: boolean;
    deletionRequested: boolean;
    pendingTables: string[];
  } | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  /* Seguridad de tu cuenta (Fase 6): segundo factor TOTP opcional. */
  const [mfaFactors, setMfaFactors] = useState<Array<{ id: string; status: string }> | null>(null);
  const [mfaEnroll, setMfaEnroll] = useState<{ factorId: string; qrCode: string; secret: string } | null>(null);
  const [mfaChallengeId, setMfaChallengeId] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaNotice, setMfaNotice] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);

  async function loadMfaFactors() {
    try {
      const { data, error } = await createClient().auth.mfa.listFactors();
      if (error) {
        setMfaFactors([]);
        return;
      }
      const totp = (data?.totp ?? []).map((f) => ({ id: f.id, status: f.status }));
      setMfaFactors(totp);
    } catch {
      setMfaFactors([]);
    }
  }

  async function startMfaEnroll() {
    if (!configured) return;
    setMfaBusy(true);
    setMfaNotice("");
    try {
      const supabase = createClient();
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "HackRadar",
      });
      if (error || !data) {
        setMfaNotice("No se pudo activar el segundo factor. Inténtalo de nuevo.");
        setMfaBusy(false);
        return;
      }
      const { data: ch, error: chError } = await supabase.auth.mfa.challenge({
        factorId: data.id,
      });
      if (chError || !ch) {
        setMfaNotice("No se pudo activar el segundo factor. Inténtalo de nuevo.");
        setMfaBusy(false);
        return;
      }
      setMfaEnroll({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
      setMfaChallengeId(ch.id);
    } catch {
      setMfaNotice("No se pudo activar el segundo factor. Inténtalo de nuevo.");
    }
    setMfaBusy(false);
  }

  async function verifyMfaEnroll() {
    if (!mfaEnroll || mfaCode.trim().length !== 6) {
      setMfaNotice("Escribe el código de 6 dígitos de tu app de autenticación.");
      return;
    }
    setMfaBusy(true);
    setMfaNotice("");
    try {
      const { error } = await createClient().auth.mfa.verify({
        factorId: mfaEnroll.factorId,
        challengeId: mfaChallengeId,
        code: mfaCode.trim(),
      });
      if (error) {
        setMfaNotice("Ese código no vale. Revisa tu app de autenticación e inténtalo de nuevo.");
        setMfaBusy(false);
        return;
      }
      await logAuditEvent("mfa_enrolled");
      setMfaEnroll(null);
      setMfaCode("");
      setMfaChallengeId("");
      setMfaNotice("Segundo factor activado. Guárdalo bien: lo pedirán al entrar.");
      await loadMfaFactors();
    } catch {
      setMfaNotice("No se pudo activar el segundo factor. Inténtalo de nuevo.");
    }
    setMfaBusy(false);
  }

  async function removeMfaFactor(factorId: string) {
    setMfaBusy(true);
    setMfaNotice("");
    try {
      const { error } = await createClient().auth.mfa.unenroll({ factorId });
      if (error) {
        setMfaNotice("No se pudo quitar el segundo factor. Inténtalo de nuevo.");
        setMfaBusy(false);
        return;
      }
      await logAuditEvent("mfa_unenrolled");
      setMfaNotice("Segundo factor quitado.");
      await loadMfaFactors();
    } catch {
      setMfaNotice("No se pudo quitar el segundo factor. Inténtalo de nuevo.");
    }
    setMfaBusy(false);
  }

  async function signOutEverywhere() {
    await logAuditEvent("logout_all");
    try {
      await createClient().auth.signOut({ scope: "global" });
    } catch {
      /* Sin sesión que cerrar. */
    }
    router.push("/login");
  }
  const photoInput = useRef<HTMLInputElement>(null);
  const bannerInput = useRef<HTMLInputElement>(null);

  /* Carga los factores TOTP al entrar con sesión. El setState
     ocurre en la callback de la promesa, no en el cuerpo del efecto. */
  useEffect(() => {
    if (!user || !configured) return;
    let alive = true;
    createClient()
      .auth.mfa.listFactors()
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) {
          setMfaFactors([]);
          return;
        }
        setMfaFactors((data?.totp ?? []).map((f) => ({ id: f.id, status: f.status })));
      })
      .catch(() => {
        if (alive) setMfaFactors([]);
      });
    return () => {
      alive = false;
    };
    // Solo al entrar con sesión: no se recarga en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, configured]);
  const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const userName = typeof meta.name === "string" ? meta.name : "";
  const userHandle = typeof meta.handle === "string" ? meta.handle : "";

  const serverBase = serverProfile ? profileToLocal(serverProfile) : null;
  const form = useMemo(
    () =>
      buildForm(
        demo,
        userName,
        userHandle,
        serverBase,
        serverBase ? edits : { ...saved, ...edits },
      ),
    [demo, userName, userHandle, serverBase, saved, edits],
  );

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setEdits((prev) => ({ ...prev, [key]: value }));

  /** Mensaje claro en español para un error del servidor al guardar
   *  el perfil. Nunca un fallo silencioso ni un "revisa tu conexión"
   *  genérico cuando la base ya dijo qué pasó. */
  function profileSaveErrorMessage(error: { message: string; code?: string }): string {
    const msg = error.message.toLowerCase();
    if (/reservado/.test(msg)) return RESERVED_HANDLE_MESSAGE;
    if (error.code === "23505" || msg.includes("duplicate key") || msg.includes("unique")) {
      return "Ese apodo ya está en uso. Elige otro apodo e inténtalo de nuevo.";
    }
    if (error.code === "23514" || msg.includes("check constraint")) {
      return `Algún dato no tiene el formato esperado. ${HANDLE_FORMAT_MESSAGE}`;
    }
    if (error.code === "42501" || msg.includes("permission denied")) {
      return "No tienes permiso para guardar estos cambios. Cierra sesión, entra de nuevo e inténtalo otra vez.";
    }
    return `No se pudo guardar en el servidor${error.code ? ` (código ${error.code})` : ""}. Revisa tu conexión e inténtalo de nuevo.`;
  }

  /** Guardar: en modo servidor escribe directo en `profiles` con un
   *  UPDATE sobre la fila propia (con las fotos ya subidas a
   *  Storage). Nada de upsert: PostgREST lo traduce a INSERT ...
   *  ON CONFLICT DO UPDATE incluyendo `id` en el SET, y la columna
   *  `id` no tiene grant de UPDATE (migración 008), así que cada
   *  guardado moría con permiso denegado y no se guardaba ni el
   *  nombre (migración 023). Si la fila aún no existe, se inserta.
   *  El apodo se valida antes de enviar (formato, reservado,
   *  duplicado): si el apodo NUEVO no vale, se guarda todo lo demás
   *  y el aviso dice que el apodo no cambió; guardar sin tocar el
   *  propio apodo actual (aunque sea un handle reservado de la marca)
   *  nunca bloquea el resto. El admin sí puede ponerse un apodo
   *  reservado de la marca en su propia fila, igual que en la base
   *  (016). Si el envío falla, las ediciones se conservan en el
   *  formulario y el error se muestra junto al botón. En demo, solo
   *  en memoria en esta visita. La copia local se actualiza siempre:
   *  es la que conserva el diseño del banner, que no tiene columna
   *  en el servidor. */
  async function saveAll() {
    const cleanName = form.name.trim();
    if (cleanName.length < 2) {
      setNotice("Escribe tu nombre (mínimo 2 caracteres) para poder guardar.");
      return;
    }
    const cleanHandle = form.handle.trim().replace(/^@/, "").toLowerCase();
    const currentHandle = (
      serverProfile?.handle ??
      (demo ? demo.profile.handle : userHandle)
    ).toLowerCase();
    const handleChanged = normalizeHandle(cleanHandle) !== normalizeHandle(currentHandle);
    let handleError = "";
    if (!cleanHandle) {
      handleError = "El apodo no puede quedar vacío.";
    } else if (handleChanged && !isValidHandleFormat(cleanHandle)) {
      handleError = HANDLE_FORMAT_MESSAGE;
    } else if (
      handleChanged &&
      isReservedHandle(cleanHandle) &&
      serverProfile?.role !== "admin"
    ) {
      handleError = RESERVED_HANDLE_MESSAGE;
    }
    const skills = form.skillsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);
    const patch: Partial<LocalProfile> = {
      name: cleanName,
      handle: handleError ? currentHandle || form.handle : cleanHandle,
      bio: form.bio,
      headline: form.headline,
      team: form.team,
      city: form.city,
      school: form.school,
      skills,
      accountType: form.accountType,
      status: form.status,
      statusMsg: form.statusMsg,
      color: form.color,
      photo: form.photo,
      banner: form.banner,
      bannerColor: form.bannerColor,
      bannerDesign: form.bannerDesign,
      visibleToCompanies: form.visibleToCompanies,
      secretPublic: form.secretPublic,
      plan: form.plan,
    };
    if (demo) {
      saveLocalProfile(patch);
      setSaved(loadLocalProfile());
      setEdits({});
      setNotice(
        handleError
          ? `Cambios aplicados solo en esta demostración, menos el apodo: ${handleError}`
          : "Cambios aplicados solo en esta demostración: no se guardan.",
      );
      return;
    }
    /* Con proyecto y sin sesión, guardar es escribir: pide entrar. */
    if (configured && !user) {
      router.push(loginHref("/ajustes"));
      return;
    }
    if (configured && user) {
      setSaving(true);
      setNotice("");
      const supabase = createClient();
      /* Apodo duplicado: se avisa antes de enviar (la unicidad de la
         base sigue siendo la barrera de verdad si hay carrera). */
      if (handleChanged && !handleError) {
        const { data: taken } = await supabase
          .from("profiles_public")
          .select("id,handle")
          .ilike("handle", cleanHandle.replace(/_/g, "\\_"));
        if (
          (taken ?? []).some(
            (row) =>
              row.id !== user.id &&
              String(row.handle).toLowerCase() === cleanHandle,
          )
        ) {
          handleError = "Ese apodo ya está en uso. Elige otro apodo.";
          patch.handle = currentHandle;
        }
      }
      let avatarUrl = form.photo;
      let bannerUrl = form.banner;
      try {
        if (pendingPhotoFile.current) {
          /* Nombre único por subida: Storage no sobrescribe la misma
             ruta (upsert: false) y la política exige la carpeta propia. */
          avatarUrl = await uploadToStorage(
            "avatars",
            `${user.id}/avatar-${Date.now()}.jpg`,
            pendingPhotoFile.current,
          );
        }
        if (pendingBannerFile.current) {
          bannerUrl = await uploadToStorage(
            "banners",
            `${user.id}/banner-${Date.now()}.jpg`,
            pendingBannerFile.current,
          );
        }
      } catch {
        setSaving(false);
        setNotice("No se pudieron subir las fotos. Revisa tu conexión e inténtalo de nuevo.");
        return;
      }
      const payload = localToProfilePayload(
        { ...form, name: cleanName, handle: cleanHandle, photo: avatarUrl, banner: bannerUrl },
        skills,
        user.id,
      );
      /* UPDATE directo sin `id` en el SET (ver arriba). Si el apodo
         nuevo no vale, no se envía: se guarda el resto. */
      const updatePayload: Record<string, unknown> = { ...payload };
      delete updatePayload.id;
      if (handleError) delete updatePayload.handle;
      let { data: updated, error } = await supabase
        .from("profiles")
        .update(updatePayload as never)
        .eq("id", user.id)
        .select("id")
        .maybeSingle();
      if (!error && !updated) {
        /* La fila aún no existe (el trigger de registro no la creó):
           se inserta con el apodo elegido; si el apodo no vale, no
           hay fila que guardar a medias y se avisa. */
        if (handleError) {
          setSaving(false);
          setNotice(handleError);
          return;
        }
        const inserted = await supabase
          .from("profiles")
          .insert(payload as never)
          .select("id")
          .maybeSingle();
        updated = inserted.data;
        error = inserted.error;
      }
      if (error || !updated) {
        /* No se guardó: las ediciones quedan en el formulario para
           corregir y reintentar, y el error se ve junto al botón. */
        setSaving(false);
        setNotice(
          error
            ? profileSaveErrorMessage(error)
            : "No se pudo guardar en el servidor. Revisa tu conexión e inténtalo de nuevo.",
        );
        return;
      }
      /* Avatar/banner reemplazados: el objeto anterior se borra de
         Storage para que no siga accesible por URL (A6). */
      if (avatarUrl !== form.photo) void removeFromStorageUrl(form.photo);
      if (bannerUrl !== form.banner) void removeFromStorageUrl(form.banner);
      saveLocalProfile({ ...patch, photo: avatarUrl, banner: bannerUrl });
      setSaved(loadLocalProfile());
      pendingPhotoFile.current = null;
      pendingBannerFile.current = null;
      /* Nombre y apodo también en los metadatos de la sesión, para
         que el menú y el panel los muestren sin depender del correo
         aunque `profiles` tarde en recargar. Si esto falla, el
         perfil ya quedó guardado: no se tumba el guardado. */
      try {
        await supabase.auth.updateUser({
          data: { name: cleanName, handle: patch.handle },
        });
      } catch {
        /* El perfil del servidor es la fuente de verdad. */
      }
      /* Recargar la fila antes de soltar las ediciones: si no, el
         formulario revertía a los datos viejos en memoria y parecía
         que no se había guardado nada. El evento avisa al menú y al
         perfil montados. */
      const reloaded = await reloadServerProfile();
      if (reloaded) setEdits({});
      window.dispatchEvent(new Event(PROFILE_UPDATED_EVENT));
      setNotice(
        handleError
          ? `Cambios guardados en tu cuenta, menos el apodo: ${handleError}`
          : "Cambios guardados en tu cuenta. Tu nombre y tu apodo ya se ven en tu perfil y en el menú.",
      );
      setSaving(false);
      return;
    }
    /* Sin conexión con el servidor: nada se guarda. */
    saveLocalProfile(patch);
    setSaved(loadLocalProfile());
    setEdits({});
    setNotice("Sin conexión con el servidor: nada se guardó. Revisa tu conexión e inténtalo de nuevo.");
  }

  /** Visibilidad del rango secreto: también se guarda en el servidor
   *  cuando hay sesión; si falla, se avisa en pantalla. */
  async function setSecretPublic(v: boolean) {
    set("secretPublic", v);
    saveLocalProfile({ secretPublic: v });
    if (demo || !configured) {
      setNotice(
        v
          ? "Si consigues el rango oculto, se mostrará en tu perfil."
          : "El rango oculto quedará solo para ti.",
      );
      return;
    }
    if (!user) {
      router.push(loginHref("/ajustes"));
      return;
    }
    const { error } = await createClient()
      .from("profiles")
      .update({ secret_rank_visible: v })
      .eq("id", user.id);
    if (error) {
      setNotice("No se pudo guardar tu elección. Revisa tu conexión e inténtalo de nuevo.");
      return;
    }
    setNotice(
      v
        ? "Si consigues el rango oculto, se mostrará en tu perfil."
        : "El rango oculto quedará solo para ti.",
    );
  }

  function setThemeModeAndApply(mode: "light" | "dark") {
    document.documentElement.setAttribute("data-theme", mode);
    try {
      localStorage.setItem("hackradar-theme", mode);
    } catch {
      /* Sin almacenamiento local: el tema solo dura esta visita. */
    }
    setThemeMode(mode);
    setNotice(mode === "dark" ? "Modo oscuro activado." : "Modo claro activado.");
  }

  function onPhoto(file: File | undefined) {
    if (!file) return;
    /* El archivo original se sube a Storage al guardar; la vista
       previa reducida es solo para verse en pantalla. */
    pendingPhotoFile.current = file;
    readImageFile(
      file,
      256,
      (url) => {
        set("photo", url);
        setNotice("Foto de perfil lista. Pulsa «Guardar cambios» para aplicarla.");
      },
      () => {
        pendingPhotoFile.current = null;
        setNotice("Ese archivo no es una imagen.");
      },
    );
  }

  function clearPhoto() {
    pendingPhotoFile.current = null;
    set("photo", "");
  }

  function onBanner(file: File | undefined) {
    if (!file) return;
    pendingBannerFile.current = file;
    readImageFile(
      file,
      1200,
      (url) => {
        set("banner", url);
        setNotice("Foto de banner lista. Pulsa «Guardar cambios» para aplicarla.");
      },
      () => {
        pendingBannerFile.current = null;
        setNotice("Ese archivo no es una imagen.");
      },
    );
  }

  function clearBanner() {
    pendingBannerFile.current = null;
    set("banner", "");
  }

  function chooseCookie(v: CookieChoice) {
    saveCookieConsent(v);
    setCookie(v);
    setNotice(
      v === "all"
        ? "Cookies aceptadas. Gracias."
        : "Solo se usará lo esencial para que la app funcione.",
    );
  }

  function resetCookie() {
    saveCookieConsent(null);
    setCookie(null);
    setNotice("Tu elección de cookies se reinició: elige de nuevo cuando quieras.");
  }

  function downloadMyData() {
    try {
      const payload = {
        exportado: "HackRadar · copia de tus datos",
        fecha: new Date().toISOString(),
        versionPoliticas: "2026-11-24",
        cuenta: user
          ? {
              nombre: user.user_metadata?.name ?? "",
              correo: user.email ?? "",
              handle: user.user_metadata?.handle ?? "",
            }
          : demo
            ? {
                nombre: demo.profile.name,
                correo: "demo@hackradar.mx",
                handle: demo.profile.handle,
                numeroRegistro: demo.userNumber,
              }
            : null,
        perfil: form,
        eleccionCookies: cookie,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "hackradar-mis-datos.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      setNotice("Tu copia se descargó en JSON.");
    } catch {
      setNotice("No se pudo generar la copia.");
    }
  }

  async function logout() {
    setLoggingOut(true);
    await logAuditEvent("logout");
    try {
      await createClient().auth.signOut();
    } catch {
      /* Sin sesión que cerrar. */
    }
    router.push("/");
  }

  /* Nombres legibles de lo que pudiera quedar pendiente de borrar
     cuando la ruta no tiene service_role (ver /api/account/delete). */
  const PENDING_TABLE_LABELS: Record<string, string> = {
    ctf_solves: "tus soluciones de CTF",
    training_progress: "tu progreso de TrainingHub",
    training_attempts: "tus intentos de TrainingHub",
    subscriptions: "tu suscripción",
  };

  /** Eliminar la cuenta de verdad, en el servidor (doble
   *  confirmación antes de llegar aquí).
   *  - Con sesión y servidor: POST /api/account/delete borra las
   *    filas del usuario en las tablas y, si la service_role está
   *    configurada, también el usuario de Auth (acceso). Si no está
   *    configurada, la ruta deja la solicitud registrada para el
   *    administrador y la pantalla lo dice: no se finge que el
   *    acceso se borró. En ambos casos se borran los datos locales
   *    de este navegador y se cierra la sesión.
   *  - En demo o sin servidor: no hay cuenta que borrar; solo se
   *    borran los datos de este navegador (como antes) y se vuelve
   *    al inicio. */
  async function deleteAccount() {
    if (demo || !configured || !user) {
      clearLocalProfile();
      saveCookieConsent(null);
      try {
        await createClient().auth.signOut();
      } catch {
        /* Sin sesión que cerrar. */
      }
      router.push("/");
      return;
    }
    setDeletingAccount(true);
    setNotice("");
    try {
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        authDeleted?: boolean;
        deletionRequested?: boolean;
        pendingTables?: string[];
        message?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        setDeletingAccount(false);
        setNotice(
          data?.message ??
            "No se pudo eliminar tu cuenta. Revisa tu conexión e inténtalo de nuevo.",
        );
        return;
      }
      clearLocalProfile();
      saveCookieConsent(null);
      try {
        await createClient().auth.signOut();
      } catch {
        /* Sin sesión que cerrar. */
      }
      setDeleteResult({
        authDeleted: Boolean(data.authDeleted),
        deletionRequested: Boolean(data.deletionRequested),
        pendingTables: Array.isArray(data.pendingTables) ? data.pendingTables : [],
      });
      setDeletingAccount(false);
      /* La baja ya está hecha: se deja leer el resultado unos
         segundos y luego se vuelve al inicio. */
      window.setTimeout(() => router.push("/"), 8000);
    } catch {
      setDeletingAccount(false);
      setNotice("No se pudo eliminar tu cuenta. Revisa tu conexión e inténtalo de nuevo.");
    }
  }

  const swatchBtn = (value: string, current: string, label: string, onPick: () => void) => (
    <button
      key={value || "default"}
      type="button"
      onClick={onPick}
      aria-label={label}
      title={label}
      style={{
        width: 36,
        height: 36,
        borderRadius: "50%",
        border: current === value ? "2px solid var(--text)" : "1px solid var(--border-2)",
        background: value || "var(--accent-soft)",
        cursor: "pointer",
        flex: "none",
      }}
    />
  );

  return (
    <>
      <SectionHeader
        title="Ajustes"
        desc="Todo lo tuyo, en un solo lugar y en orden: tu perfil, tu foto y tus colores, la apariencia de la app, el apartado secreto, tu privacidad y cookies, y tu cuenta."
      />

      {!demo && !loading && !user ? (
        <Card>
          <p style={{ margin: 0, color: "var(--ink2)", fontSize: ".92rem" }}>
            {configured ? (
              <>
                No has iniciado sesión: para guardar cambios en tu cuenta,
                entra primero. Sin sesión, nada se guarda.{" "}
                <Link href={loginHref("/ajustes")}>Iniciar sesión</Link>.
              </>
            ) : (
              <>
                No has iniciado sesión: puedes ver los ajustes, pero sin
                conexión con el servidor nada se guarda.{" "}
                <Link href="/registro">Crear mi cuenta</Link> o{" "}
                <Link href="/login">iniciar sesión</Link>.
              </>
            )}
          </p>
        </Card>
      ) : null}

      {/* ---------- Personaliza tu perfil ---------- */}
      <Card>
        <h3 style={{ fontSize: "1rem" }}>Personaliza tu perfil</h3>
        <div
          style={{
            display: "flex",
            gap: "1rem",
            alignItems: "center",
            flexWrap: "wrap",
            marginTop: ".7rem",
          }}
        >
          <Avatar name={form.name} photo={form.photo} color={form.color} size="lg" />
          <div style={{ flex: 1, minWidth: "12rem" }}>
            <b style={{ fontSize: "1.05rem" }}>{form.name || "Todavía no tienes nombre"}</b>
            <div style={{ color: "var(--ink3)", fontSize: ".88rem" }}>
              {form.handle ? `@${form.handle}` : "Sin apodo todavía"}
            </div>
            <p className="hint" style={{ margin: ".3rem 0 0" }}>
              Así se ve tu avatar en tu perfil, en el menú y en tus publicaciones.
            </p>
          </div>
        </div>

        <label htmlFor="pfPhotoInput">Foto de perfil</label>
        <div className="form-actions" style={{ marginTop: 0 }}>
          <Button size="small" variant="ghost" onClick={() => photoInput.current?.click()}>
            {form.photo ? "Cambiar foto" : "Subir una foto"}
          </Button>
          {form.photo ? (
            <Button size="small" variant="ghost" onClick={clearPhoto}>
              Quitar foto
            </Button>
          ) : null}
          <input
            ref={photoInput}
            id="pfPhotoInput"
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => onPhoto(e.target.files?.[0])}
          />
        </div>
        <p className="hint">
          {configured && user
            ? "Al guardar, la foto se sube a tu cuenta y se ve en tu perfil y en tus publicaciones."
            : "Sin sesión, la foto no se guarda: entra a tu cuenta para subirla."}
          {" "}Si no subes foto, se ven tus iniciales con el color que elijas.
        </p>

        <label>Color de tu avatar</label>
        <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
          {AVATAR_COLORS.map((c) =>
            swatchBtn(c.value, form.color, `Color de avatar: ${c.name}`, () => set("color", c.value)),
          )}
        </div>
        <p className="hint">El color se aplica al instante, sin guardar. Se usa cuando no tienes foto.</p>

        <label htmlFor="pfName">Nombre</label>
        <input
          id="pfName"
          type="text"
          maxLength={100}
          placeholder="Tu nombre"
          value={form.name}
          onChange={(e) => set("name", e.target.value)}
        />
        <label htmlFor="pfHandle">Apodo (handle)</label>
        <input
          id="pfHandle"
          type="text"
          maxLength={30}
          placeholder="ej. 0xusuario"
          value={form.handle}
          onChange={(e) => set("handle", e.target.value.replace(/^@/, ""))}
        />
        <p className="hint">
          De 3 a 20 caracteres: letras minúsculas, números y guion bajo. Así te
          encuentran en tu perfil y en tus publicaciones.
        </p>
        <label htmlFor="pfBio">Bio</label>
        <textarea
          id="pfBio"
          maxLength={240}
          placeholder="Qué te interesa, qué estás aprendiendo…"
          value={form.bio}
          onChange={(e) => set("bio", e.target.value)}
        />
        <label htmlFor="pfHeadline">Titular</label>
        <input
          id="pfHeadline"
          type="text"
          maxLength={80}
          placeholder="Ej. Pentester · CTF y forense"
          value={form.headline}
          onChange={(e) => set("headline", e.target.value)}
        />
        <label htmlFor="pfTeam">Equipo</label>
        <input
          id="pfTeam"
          type="text"
          maxLength={50}
          placeholder="Tu equipo de CTF, si tienes"
          value={form.team}
          onChange={(e) => set("team", e.target.value)}
        />
        <label htmlFor="pfCity">Ciudad</label>
        <input
          id="pfCity"
          type="text"
          maxLength={60}
          placeholder="Ej. Puebla, México"
          value={form.city}
          onChange={(e) => set("city", e.target.value)}
        />
        <label htmlFor="pfSchool">Escuela</label>
        <input
          id="pfSchool"
          type="text"
          maxLength={80}
          placeholder="Tu escuela o universidad"
          value={form.school}
          onChange={(e) => set("school", e.target.value)}
        />
        <label htmlFor="pfSkills">Habilidades</label>
        <input
          id="pfSkills"
          type="text"
          maxLength={200}
          placeholder="Web, Forense, Cripto… separadas por comas"
          value={form.skillsText}
          onChange={(e) => set("skillsText", e.target.value)}
        />
        <label htmlFor="pfAccountType">Tipo de cuenta</label>
        <select
          id="pfAccountType"
          value={form.accountType}
          onChange={(e) => set("accountType", e.target.value)}
        >
          {ACCOUNT_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <label>Tu disponibilidad</label>
        <div className="chips" id="statusChips">
          {STATUS_PRESETS.map((s) => (
            <button
              key={s}
              type="button"
              className={`btn small${form.status === s ? " accent" : ""}`}
              onClick={() => set("status", s)}
            >
              {s}
            </button>
          ))}
        </div>
        <label htmlFor="pfStatusMsg">Mensaje de disponibilidad (libre)</label>
        <input
          id="pfStatusMsg"
          type="text"
          maxLength={80}
          placeholder="Ej. Preparando el CTF del sábado"
          value={form.statusMsg}
          onChange={(e) => set("statusMsg", e.target.value)}
        />

        <label
          htmlFor="pfVisible"
          style={{ display: "flex", gap: ".5rem", alignItems: "center", marginTop: "1rem" }}
        >
          <input
            id="pfVisible"
            type="checkbox"
            checked={form.visibleToCompanies}
            onChange={(e) => set("visibleToCompanies", e.target.checked)}
            style={{ width: "1.5rem", height: "1.5rem", flex: "none" }}
          />
          Mi perfil es visible para empresas que buscan talento
        </label>
        <p className="hint">
          Si lo activas, las empresas organizadoras pueden ver tu perfil, tus habilidades y tu
          rango. Puedes cambiarlo cuando quieras.
        </p>

        <div className="form-actions">
          <Button variant="accent" onClick={saveAll} disabled={saving}>
            {saving ? "Guardando…" : "Guardar cambios"}
          </Button>
        </div>
        {notice ? (
          <p className="notice" role="status" aria-live="polite">
            {notice}
          </p>
        ) : null}
      </Card>

      {/* ---------- Banner ---------- */}
      <Card>
        <h3 style={{ fontSize: "1rem" }}>Banner de perfil</h3>
        <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 .7rem" }}>
          La franja decorativa que se ve arriba de tu perfil, detrás de tu avatar. Pon una foto
          tuya o un color con diseño: se cambia aquí, en Ajustes, y se ve en Mi perfil.
        </p>
        <ProfileBanner
          photo={form.banner}
          color={form.bannerColor}
          design={form.bannerDesign}
        />
        <label htmlFor="pfBannerInput">Foto de banner</label>
        <div className="form-actions" style={{ marginTop: 0 }}>
          <Button size="small" variant="ghost" onClick={() => bannerInput.current?.click()}>
            {form.banner ? "Cambiar foto de banner" : "Subir una foto"}
          </Button>
          {form.banner ? (
            <Button size="small" variant="ghost" onClick={clearBanner}>
              Quitar foto
            </Button>
          ) : null}
          <input
            ref={bannerInput}
            id="pfBannerInput"
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => onBanner(e.target.files?.[0])}
          />
        </div>
        <p className="hint">
          {configured && user
            ? "Al guardar, la foto se sube a tu cuenta y se ve arriba de tu perfil."
            : "Sin sesión, la foto no se guarda: entra a tu cuenta para subirla."}
          {" "}Si hay foto, manda la foto; si no, se usa el color con el diseño elegido.
        </p>
        <label>Color decorativo del banner</label>
        <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
          {BANNER_COLORS.map((c) =>
            swatchBtn(
              c.value,
              form.bannerColor,
              `Color de banner: ${c.name}`,
              () => set("bannerColor", c.value),
            ),
          )}
        </div>
        <label>Diseño del banner</label>
        <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
          {BANNER_DESIGNS.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => set("bannerDesign", d.id as BannerDesign)}
              aria-pressed={form.bannerDesign === d.id}
              title={d.desc}
              style={{
                border: `2px solid ${form.bannerDesign === d.id ? "var(--text)" : "var(--border)"}`,
                borderRadius: 10,
                padding: 0,
                overflow: "hidden",
                background: "none",
                cursor: "pointer",
                width: 120,
              }}
            >
              <ProfileBanner
                color={form.bannerColor}
                design={d.id}
                height={44}
              />
              <span
                style={{
                  display: "block",
                  fontSize: "0.8125rem",
                  fontWeight: 600,
                  padding: ".25rem .3rem",
                  color: "var(--text)",
                }}
              >
                {d.name}
              </span>
            </button>
          ))}
        </div>
        <p className="hint">El diseño se ve cuando no hay foto de banner. Por defecto: rejilla.</p>
        <div className="form-actions">
          <Button variant="accent" onClick={saveAll} disabled={saving}>
            {saving ? "Guardando…" : "Guardar cambios"}
          </Button>
        </div>
        {notice ? (
          <p className="notice" role="status" aria-live="polite">
            {notice}
          </p>
        ) : null}
      </Card>

      {/* ---------- Apariencia ---------- */}
      <Card>
        <h3 style={{ fontSize: "1rem" }}>Apariencia</h3>
        <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 .7rem" }}>
          El tema de la app en este navegador. También puedes cambiarlo con el botón de la luna
          en la parte superior.
        </p>
        <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
          <Button
            size="small"
            variant={themeMode === "light" ? "accent" : "ghost"}
            onClick={() => setThemeModeAndApply("light")}
          >
            Claro
          </Button>
          <Button
            size="small"
            variant={themeMode === "dark" ? "accent" : "ghost"}
            onClick={() => setThemeModeAndApply("dark")}
          >
            Oscuro
          </Button>
        </div>
      </Card>

      {/* ---------- Rango secreto ---------- */}
      <Card>
        <div style={{ fontSize: "0.8125rem", letterSpacing: ".06em", color: "var(--muted)" }}>
          Transmisión interceptada · origen desconocido
        </div>
        <h3 style={{ fontSize: "1.15rem", marginTop: ".35rem" }}>
          <span style={{ display: "inline-flex", verticalAlign: "-3px", marginRight: ".35rem" }}>
            <Icon name="ghost" size={19} />
          </span>
          ? ? ?
        </h3>
        <p style={{ margin: ".45rem 0 0", fontSize: ".92rem", color: "var(--ink2)" }}>
          Dicen que existe algo por encima de Súper Hacker. Qué es, cómo se consigue y qué trae
          consigo es un secreto: no está en la escalera, no se explica en ningún menú y nadie que
          lo sepa lo cuenta.
        </p>
        <p style={{ margin: ".6rem 0 0", fontSize: ".92rem", color: "var(--ink2)" }}>
          Solo se sabe esto: no se compra, no se pide y no se busca. Si algún día es para ti, no
          hará falta que lo busques: aparecerá solo, de golpe, cuando menos lo esperes.
        </p>
        <div
          style={{ marginTop: ".9rem", borderTop: "1px solid var(--border)", paddingTop: ".85rem" }}
        >
          <p style={{ margin: "0 0 .55rem", fontSize: ".9rem", color: "var(--ink2)" }}>
            <b style={{ color: "var(--text)" }}>Tu privacidad manda.</b> Si algún día este rango
            es tuyo, tú decides si se ve en tu perfil o queda solo para ti. Puedes cambiarlo
            cuando quieras.
          </p>
          <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
            <Button
              size="small"
              variant={form.secretPublic ? "accent" : "ghost"}
              onClick={() => setSecretPublic(true)}
            >
              Público · se ve en mi perfil
            </Button>
            <Button
              size="small"
              variant={form.secretPublic ? "ghost" : "accent"}
              onClick={() => setSecretPublic(false)}
            >
              Solo para mí
            </Button>
          </div>
        </div>
      </Card>

      {/* ---------- Privacidad, cookies y legal ---------- */}
      <Card>
        <h3 style={{ fontSize: "1rem" }}>Privacidad, cookies y legal</h3>
        <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 0", lineHeight: 1.6 }}>
          Políticas vigentes de HackRadar web y app, actualizadas el 24 de noviembre de 2026
          (versión 2026-11-24). Tu elección de cookies:{" "}
          <b style={{ color: "var(--text)" }}>
            {cookie ? (cookie === "all" ? "Aceptar todo" : "Solo esenciales") : "Sin elegir todavía"}
          </b>
          .
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: ".4rem", marginTop: ".8rem" }}>
          {[
            ["privacidad", "Aviso de Privacidad", "Qué datos se tratan, finalidades y tus derechos ARCO."],
            ["cookies", "Cookies y almacenamiento local", "Qué se guarda en tu dispositivo y cómo cambiar tu elección."],
            ["seguridad", "Política de Seguridad", "Cómo se protegen tus datos y cómo reportar un problema."],
            ["terminos", "Términos y comunidad", "Reglas de uso, hacking ético y moderación."],
            ["divulgacion", "Divulgación responsable", "Cómo reportar vulnerabilidades de forma segura."],
            ["normas", "Normas de la comunidad", "Convivencia y respeto dentro de HackRadar."],
          ].map(([id, name, desc]) => (
            <Link
              key={id}
              href={`/legal?doc=${id}`}
              style={{
                display: "flex",
                gap: ".7rem",
                alignItems: "flex-start",
                padding: ".6rem .7rem",
                border: "1px solid var(--border)",
                borderRadius: 10,
                textDecoration: "none",
                color: "var(--text)",
              }}
            >
              <Icon name="shield" size={20} />
              <span>
                <b style={{ display: "block", fontSize: ".92rem" }}>{name}</b>
                <span style={{ fontSize: ".85rem", color: "var(--muted)" }}>{desc}</span>
              </span>
            </Link>
          ))}
        </div>
        <div className="form-actions">
          <Button size="small" href="/legal">
            Ver todas las políticas
          </Button>
          <Button size="small" variant="ghost" onClick={downloadMyData}>
            Descargar copia de mis datos
          </Button>
          <Button size="small" variant="ghost" onClick={resetCookie}>
            Cambiar mi elección de cookies
          </Button>
        </div>
        <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap", marginTop: ".6rem" }}>
          <Button size="small" variant={cookie === "all" ? "accent" : "ghost"} onClick={() => chooseCookie("all")}>
            Aceptar todo
          </Button>
          <Button size="small" variant={cookie === "essential" ? "accent" : "ghost"} onClick={() => chooseCookie("essential")}>
            Solo esenciales
          </Button>
        </div>
      </Card>

      {/* ---------- Seguridad de tu cuenta ---------- */}
      <Card>
        <h3 id="seguridad" style={{ fontSize: "1rem" }}>Seguridad de tu cuenta</h3>
        {!user ? (
          <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 0" }}>
            Inicia sesión para ver la seguridad de tu cuenta: verificación de correo, segundo
            factor y sesiones.
          </p>
        ) : !configured ? (
          <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 0" }}>
            La seguridad de la cuenta necesita conexión con el servidor.
          </p>
        ) : (
          <>
            <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 0" }}>
              Correo: <b style={{ color: "var(--text)" }}>{user.email}</b> —{" "}
              {user.email_confirmed_at ? (
                <b style={{ color: "var(--text)" }}>verificado</b>
              ) : (
                <>
                  <b style={{ color: "var(--text)" }}>sin verificar</b>. Revisa tu bandeja de
                  entrada y sigue el enlace; si no llegó, pide otro desde el inicio de sesión.
                </>
              )}
            </p>
            <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".3rem 0 0" }}>
              Última entrada:{" "}
              {user.last_sign_in_at
                ? new Date(user.last_sign_in_at).toLocaleString("es-MX")
                : "sin registro todavía"}
              .
            </p>
            <h4 style={{ fontSize: ".95rem", margin: "1rem 0 .3rem" }}>
              Segundo factor (opcional)
            </h4>
            <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: "0 0 .6rem" }}>
              Con el segundo factor, al entrar se pide además un código de 6 dígitos de tu app
              de autenticación (Google Authenticator, Authy o similar). Si alguien roba tu
              contraseña, sin tu teléfono no entra.
            </p>
            {mfaFactors === null ? (
              <p className="hint">Cargando tu segundo factor…</p>
            ) : mfaFactors.some((f) => f.status === "verified") ? (
              <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap", alignItems: "center" }}>
                <span className="tag accent">Segundo factor activado</span>
                {mfaFactors
                  .filter((f) => f.status === "verified")
                  .map((f) => (
                    <Button
                      key={f.id}
                      size="small"
                      variant="ghost"
                      disabled={mfaBusy}
                      onClick={() => removeMfaFactor(f.id)}
                    >
                      Quitar segundo factor
                    </Button>
                  ))}
              </div>
            ) : mfaEnroll ? (
              <>
                <p style={{ fontSize: ".92rem", margin: ".3rem 0" }}>
                  Escanea este código con tu app de autenticación o escribe la clave a mano:
                </p>
                {/* El QR lo genera Supabase Auth como SVG: no sale de tu cuenta. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={mfaEnroll.qrCode}
                  alt="Código QR para activar el segundo factor"
                  width={180}
                  height={180}
                  style={{ background: "#fff", borderRadius: 10, padding: 6 }}
                />
                <p className="hint">
                  Clave manual: <span className="mono">{mfaEnroll.secret}</span>
                </p>
                <label htmlFor="mfaCode">Código de 6 dígitos</label>
                <input
                  id="mfaCode"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="123456"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
                />
                <div className="form-actions">
                  <Button variant="accent" size="small" disabled={mfaBusy} onClick={verifyMfaEnroll}>
                    {mfaBusy ? "Verificando…" : "Confirmar y activar"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="small"
                    onClick={() => {
                      setMfaEnroll(null);
                      setMfaCode("");
                      setMfaNotice("");
                    }}
                  >
                    Cancelar
                  </Button>
                </div>
              </>
            ) : (
              <Button size="small" disabled={mfaBusy} onClick={startMfaEnroll}>
                Activar segundo factor
              </Button>
            )}
            {mfaNotice ? <p className="notice">{mfaNotice}</p> : null}
            <h4 style={{ fontSize: ".95rem", margin: "1rem 0 .3rem" }}>Sesiones y contraseña</h4>
            <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: "0 0 .6rem" }}>
              Supabase guarda una sesión por dispositivo. Si pierdes un dispositivo o sospechas
              que alguien entró a tu cuenta, cierra la sesión en todos lados a la vez.
            </p>
            <div className="form-actions">
              <Button size="small" href="/recuperar">
                Cambiar mi contraseña
              </Button>
              <Button size="small" variant="ghost" onClick={signOutEverywhere}>
                Cerrar sesión en todos los dispositivos
              </Button>
            </div>
          </>
        )}
      </Card>

      {/* ---------- Mi cuenta ---------- */}
      <Card>
        <h3 style={{ fontSize: "1rem" }}>Mi cuenta</h3>
        {user ? (
          <>
            <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 0" }}>
              Sesión iniciada como <b style={{ color: "var(--text)" }}>{user.email}</b>.
            </p>
            <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".3rem 0 0" }}>
              Tu cuenta es <b style={{ color: "var(--text)" }}>gratuita</b> y
              tiene todas las funciones desbloqueadas (apoyo voluntario y
              organizadores en Planes y apoyo).
              {demo ? (
                <>
                  {" "}Tu número de registro es el{" "}
                  <b style={{ color: "var(--text)" }}>{demo.userNumber}</b> y tu código de
                  referido es{" "}
                  <b className="mono" style={{ color: "var(--text)" }}>{demo.refCode}</b> (tu
                  enlace está en Planes y apoyo).
                </>
              ) : null}
            </p>
          </>
        ) : (
          <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 0" }}>
            No hay sesión iniciada. Crea tu cuenta para guardar tu perfil en el servidor.
          </p>
        )}
        <div className="form-actions">
          {user ? (
            <Button variant="ghost" onClick={logout} disabled={loggingOut}>
              <Icon name="logout" size={16} /> Cerrar sesión
            </Button>
          ) : (
            <>
              <Button href="/login">Iniciar sesión</Button>
              <Button href="/registro" variant="ghost">
                Crear mi cuenta
              </Button>
            </>
          )}
          {confirmDelete ? (
            <ConfirmDialog
              title="¿Eliminar tu cuenta para siempre?"
              text="Es definitivo e irreversible: se borran tu perfil, tus publicaciones, comentarios, reacciones, mensajes, seguimientos, guardados, equipos, comunidades, reels e historias, y se cierra tu sesión. Descarga tu copia antes si quieres conservarla."
              confirmLabel="Continuar"
              onConfirm={() => setConfirmDeleteFinal(true)}
              onClose={() => setConfirmDelete(false)}
            />
          ) : confirmDeleteFinal ? (
            <ConfirmDialog
              title="Última confirmación: no se puede deshacer"
              text="Al confirmar, tu cuenta y tus datos se eliminan del servidor para siempre. No hay forma de recuperarlos después. ¿Seguro que quieres eliminar tu cuenta?"
              confirmLabel="Sí, eliminar mi cuenta para siempre"
              onConfirm={deleteAccount}
              onClose={() => setConfirmDeleteFinal(false)}
            />
          ) : (
            <Button
              size="small"
              variant="ghost"
              disabled={deletingAccount}
              onClick={() => setConfirmDelete(true)}
            >
              <Icon name="trash" size={16} />{" "}
              {deletingAccount ? "Eliminando tu cuenta…" : "Eliminar mi cuenta"}
            </Button>
          )}
        </div>
        {deleteResult ? (
          <div
            role="status"
            style={{
              marginTop: ".8rem",
              padding: ".8rem",
              border: "1px solid var(--border)",
              borderRadius: 10,
              background: "var(--surface)",
            }}
          >
            <p style={{ margin: 0, fontSize: ".92rem", lineHeight: 1.6 }}>
              {deleteResult.authDeleted ? (
                <>
                  <b>Tu cuenta y tus datos se eliminaron del servidor.</b> Se cerró tu
                  sesión y en unos segundos vuelves al inicio.
                </>
              ) : (
                <>
                  <b>Tus datos se borraron del servidor, pero tu acceso aún no se
                  eliminó por completo.</b> Falta una clave del servidor y el
                  administrador debe confirmar la baja: tu solicitud quedó registrada
                  y se procesará pronto. Se cerró tu sesión y en unos segundos vuelves
                  al inicio.
                  {deleteResult.pendingTables.length > 0 ? (
                    <>
                      {" "}También quedan pendientes de borrar (los revisará el
                      administrador):{" "}
                      {deleteResult.pendingTables
                        .map((t) => PENDING_TABLE_LABELS[t] ?? t)
                        .join(", ")}
                      .
                    </>
                  ) : null}
                </>
              )}
            </p>
            <div className="form-actions" style={{ marginTop: ".6rem" }}>
              <Button size="small" onClick={() => router.push("/")}>
                Ir al inicio ahora
              </Button>
            </div>
          </div>
        ) : null}
        <p className="hint">
          Eliminar tu cuenta borra de forma definitiva tu perfil, publicaciones, comentarios,
          mensajes, seguimientos y guardados del servidor, y cierra tu sesión. Descarga tu copia
          antes si quieres conservarla. En la demostración no hay cuenta en el servidor: solo se
          borran los datos de este navegador.
        </p>
      </Card>

      {/* ---------- Tu sesión en este navegador ---------- */}
      <Card>
        <h3 style={{ fontSize: "1rem" }}>Tu sesión en este navegador</h3>
        <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 .2rem" }}>
          Con Supabase Auth hay una sesión a la vez en este navegador. Para entrar con otra
          cuenta, cierra sesión e inicia con ella.
        </p>
        {user ? (
          <div
            style={{
              display: "flex",
              gap: ".6rem",
              alignItems: "center",
              padding: ".6rem 0",
            }}
          >
            <Avatar
              name={String(user.user_metadata?.name ?? user.email ?? "?")}
              color={form.color}
              size="default"
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <b style={{ fontSize: ".95rem" }}>
                {String(user.user_metadata?.name ?? user.email ?? "")}
              </b>
              {user.user_metadata?.handle ? (
                <span style={{ color: "var(--ink3)", fontSize: ".85rem" }}>
                  {" "}@{String(user.user_metadata.handle)}
                </span>
              ) : null}
              <div style={{ fontSize: ".82rem", color: "var(--ink3)" }}>{user.email}</div>
            </div>
            <span className="tag accent">Cuenta actual</span>
          </div>
        ) : (
          <p className="hint">No hay sesión iniciada en este navegador.</p>
        )}
        <div className="form-actions">
          <Button size="small" href="/registro">
            Agregar otra cuenta
          </Button>
        </div>
        <p className="hint">
          Agregar otra cuenta te lleva al registro: al crearla (o iniciar sesión con ella) entras
          con esa cuenta y la sesión actual se cierra.
        </p>
      </Card>

      {/* Entrada discreta al panel de moderación: solo la ve el equipo
          (moderador/admin). No está en la navegación de nadie y para
          el resto /moderacion responde 404. */}
      {!demo && isModeratorRole(serverProfile?.role) ? (
        <Card>
          <h3 style={{ fontSize: "1rem" }}>Moderación</h3>
          <p style={{ color: "var(--ink2)", fontSize: ".92rem", margin: ".35rem 0 0" }}>
            Cola de reportes y sanciones de la comunidad. Solo visible para el
            equipo de moderación.
          </p>
          <div className="form-actions">
            <Button size="small" variant="ghost" href="/moderacion">
              Abrir panel de moderación
            </Button>
          </div>
        </Card>
      ) : null}

      {notice ? <p className="notice">{notice}</p> : null}
    </>
  );
}
