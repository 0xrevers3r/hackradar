import { describe, expect, it } from "vitest";
import {
  initialPendingTables,
  isDataDeleted,
  SERVICE_ONLY_DELETE_TABLES,
} from "@/lib/accountDeletion";

describe("borrado de cuenta sin clave de servicio", () => {
  it("marca como pendientes desde el inicio las tablas que RLS no deja borrar", () => {
    /* Sin SUPABASE_SERVICE_ROLE_KEY, el DELETE con la sesión del
       usuario borra cero filas sin error en estas tablas: deben
       nacer pendientes, no darse por borradas. */
    expect(initialPendingTables(false)).toEqual([
      "profiles",
      "ctf_solves",
      "training_progress",
      "training_attempts",
      "subscriptions",
    ]);
    expect([...SERVICE_ONLY_DELETE_TABLES]).toEqual(
      initialPendingTables(false),
    );
  });

  it("dataDeleted es false mientras quede alguna tabla pendiente", () => {
    expect(isDataDeleted(initialPendingTables(false))).toBe(false);
    expect(isDataDeleted(["subscriptions"])).toBe(false);
  });

  it("con clave de servicio no hay pendientes iniciales y dataDeleted puede ser true", () => {
    expect(initialPendingTables(true)).toEqual([]);
    expect(isDataDeleted(initialPendingTables(true))).toBe(true);
    expect(isDataDeleted([])).toBe(true);
  });
});
