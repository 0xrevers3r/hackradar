import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { applyOrderEffect } from "@/lib/payments/webhookEffect";
import type { OrderInfo } from "@/lib/payments/types";

/* Cliente Supabase falso en memoria: implementa solo la cadena que
   usa webhookEffect (select/eq/order/limit/maybeSingle/update) y
   simula el índice único parcial subscriptions_one_active_idx, para
   que la renovación falle si la activa anterior no se expira antes. */

type Row = Record<string, unknown>;

class FakeQuery {
  private filters: Array<[string, unknown]> = [];
  private orderBy: string | null = null;
  private limitN: number | null = null;
  private updateValues: Row | null = null;

  constructor(
    private db: Record<string, Row[]>,
    private table: string,
  ) {}

  select() {
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push([column, value]);
    return this;
  }

  order(column: string) {
    this.orderBy = column;
    return this;
  }

  limit(n: number) {
    this.limitN = n;
    return this;
  }

  update(values: Row) {
    this.updateValues = values;
    return this;
  }

  private matching(): Row[] {
    let rows = (this.db[this.table] ?? []).filter((row) =>
      this.filters.every(([column, value]) => row[column] === value),
    );
    if (this.orderBy) {
      const key = this.orderBy;
      rows = [...rows].sort((a, b) =>
        String(a[key] ?? "").localeCompare(String(b[key] ?? "")),
      );
    }
    if (this.limitN !== null) rows = rows.slice(0, this.limitN);
    return rows;
  }

  private run(): { data: Row[] | null; error: { message: string } | null } {
    const rows = this.matching();
    if (!this.updateValues) return { data: rows, error: null };

    /* subscriptions_one_active_idx: una sola activa por usuario y plan. */
    if (this.table === "subscriptions" && this.updateValues.status === "active") {
      for (const row of rows) {
        const clash = (this.db.subscriptions ?? []).some(
          (other) =>
            other.id !== row.id &&
            other.user_id === row.user_id &&
            other.plan === row.plan &&
            other.status === "active",
        );
        if (clash) {
          return {
            data: null,
            error: {
              message:
                'duplicate key value violates unique constraint "subscriptions_one_active_idx"',
            },
          };
        }
      }
    }
    for (const row of rows) Object.assign(row, this.updateValues);
    return { data: rows, error: null };
  }

  async maybeSingle() {
    const { data, error } = this.run();
    return { data: data?.[0] ?? null, error };
  }

  then<TResult1, TResult2>(
    onFulfilled?:
      | ((value: { data: Row[] | null; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>)
      | null,
    onRejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.run()).then(onFulfilled, onRejected);
  }
}

function fakeService(db: Record<string, Row[]>): SupabaseClient {
  return {
    from: (table: string) => new FakeQuery(db, table),
  } as unknown as SupabaseClient;
}

function order(overrides: Partial<OrderInfo> = {}): OrderInfo {
  return {
    id: "ORD-1",
    status: "processed",
    statusDetail: "accredited",
    amount: 199,
    currency: "MXN",
    externalReference: null,
    payerEmail: null,
    paymentId: "PAY-1",
    raw: {},
    ...overrides,
  };
}

const NOW = new Date("2026-12-28T12:00:00.000Z");
const END = "2027-01-27T12:00:00.000Z";

describe("applyOrderEffect (orders de organizador)", () => {
  it("activa una sola suscripción pendiente y el perfil", async () => {
    const db: Record<string, Row[]> = {
      subscriptions: [
        { id: "sub-1", user_id: "user-1", plan: "organizador_comunidad", status: "pending", mp_order_id: "ORD-1", mp_payment_id: null, current_period_end: null, created_at: "2026-12-28T10:00:00Z" },
        { id: "sub-2", user_id: "user-1", plan: "organizador_comunidad", status: "pending", mp_order_id: null, mp_payment_id: null, current_period_end: null, created_at: "2026-12-28T11:00:00Z" },
      ],
      profiles: [{ id: "user-1", plan: "free", plan_expires_at: null }],
    };

    const result = await applyOrderEffect(fakeService(db), order(), "user-1", "organizador_comunidad", NOW);

    expect(result.ok).toBe(true);
    expect(db.subscriptions[0].status).toBe("active");
    expect(db.subscriptions[0].mp_order_id).toBe("ORD-1");
    expect(db.subscriptions[0].mp_payment_id).toBe("PAY-1");
    expect(db.subscriptions[0].current_period_end).toBe(END);
    /* La otra pendiente no se activa con la misma order. */
    expect(db.subscriptions[1].status).toBe("pending");
    expect(db.profiles[0].plan).toBe("organizador_comunidad");
    expect(db.profiles[0].plan_expires_at).toBe(END);
  });

  it("un aviso repetido de la misma order no activa otra ni alarga el plan", async () => {
    const db: Record<string, Row[]> = {
      subscriptions: [
        { id: "sub-1", user_id: "user-1", plan: "organizador_comunidad", status: "pending", mp_order_id: null, mp_payment_id: null, current_period_end: null, created_at: "2026-12-28T10:00:00Z" },
        { id: "sub-2", user_id: "user-1", plan: "organizador_comunidad", status: "pending", mp_order_id: null, mp_payment_id: null, current_period_end: null, created_at: "2026-12-28T11:00:00Z" },
      ],
      profiles: [{ id: "user-1", plan: "free", plan_expires_at: null }],
    };
    const service = fakeService(db);

    await applyOrderEffect(service, order(), "user-1", "organizador_comunidad", NOW);
    /* Reintento 10 días después: antes activaba sub-2 y movía el fin. */
    const retry = await applyOrderEffect(
      service,
      order(),
      "user-1",
      "organizador_comunidad",
      new Date("2027-01-07T12:00:00.000Z"),
    );

    expect(retry.ok).toBe(true);
    expect(db.subscriptions[0].status).toBe("active");
    expect(db.subscriptions[0].current_period_end).toBe(END);
    expect(db.subscriptions[1].status).toBe("pending");
    expect(db.subscriptions[1].mp_order_id).toBeNull();
    expect(db.profiles[0].plan_expires_at).toBe(END);
  });

  it("el reintento repara el perfil sin cambiar la fecha de fin", async () => {
    const db: Record<string, Row[]> = {
      subscriptions: [
        { id: "sub-1", user_id: "user-1", plan: "organizador_comunidad", status: "active", mp_order_id: "ORD-1", mp_payment_id: "PAY-1", current_period_end: END, created_at: "2026-12-28T10:00:00Z" },
      ],
      /* El UPDATE del perfil falló la primera vez: sigue en free. */
      profiles: [{ id: "user-1", plan: "free", plan_expires_at: null }],
    };

    const result = await applyOrderEffect(
      fakeService(db),
      order(),
      "user-1",
      "organizador_comunidad",
      new Date("2027-01-07T12:00:00.000Z"),
    );

    expect(result.ok).toBe(true);
    expect(db.profiles[0].plan).toBe("organizador_comunidad");
    expect(db.profiles[0].plan_expires_at).toBe(END);
  });

  it("el reintento de una order antigua no pisa una activación más nueva", async () => {
    const db: Record<string, Row[]> = {
      subscriptions: [
        { id: "sub-vieja", user_id: "user-1", plan: "organizador_comunidad", status: "active", mp_order_id: "ORD-vieja", mp_payment_id: "PAY-viejo", current_period_end: "2027-01-10T12:00:00.000Z", created_at: "2026-12-11T10:00:00Z" },
        { id: "sub-nueva", user_id: "user-1", plan: "organizador_comunidad", status: "active", mp_order_id: "ORD-nueva", mp_payment_id: "PAY-nuevo", current_period_end: "2027-02-15T12:00:00.000Z", created_at: "2027-01-16T10:00:00Z" },
        { id: "sub-pendiente", user_id: "user-1", plan: "organizador_comunidad", status: "pending", mp_order_id: null, mp_payment_id: null, current_period_end: null, created_at: "2027-01-20T10:00:00Z" },
      ],
      profiles: [{ id: "user-1", plan: "organizador_comunidad", plan_expires_at: "2027-02-15T12:00:00.000Z" }],
    };

    const result = await applyOrderEffect(
      fakeService(db),
      order({ id: "ORD-vieja", paymentId: "PAY-viejo" }),
      "user-1",
      "organizador_comunidad",
      new Date("2027-01-21T12:00:00.000Z"),
    );

    expect(result.ok).toBe(true);
    expect(db.subscriptions[2].status).toBe("pending");
    expect(db.profiles[0].plan_expires_at).toBe("2027-02-15T12:00:00.000Z");
  });

  it("renovación: expira la activa anterior antes de activar la nueva", async () => {
    const db: Record<string, Row[]> = {
      subscriptions: [
        { id: "sub-anterior", user_id: "user-1", plan: "organizador_comunidad", status: "active", mp_order_id: "ORD-anterior", mp_payment_id: "PAY-anterior", current_period_end: "2026-12-30T12:00:00.000Z", created_at: "2026-11-30T10:00:00Z" },
        { id: "sub-renovacion", user_id: "user-1", plan: "organizador_comunidad", status: "pending", mp_order_id: null, mp_payment_id: null, current_period_end: null, created_at: "2026-12-28T11:00:00Z" },
      ],
      profiles: [{ id: "user-1", plan: "organizador_comunidad", plan_expires_at: "2026-12-30T12:00:00.000Z" }],
    };

    const result = await applyOrderEffect(
      fakeService(db),
      order({ id: "ORD-renovacion", paymentId: "PAY-renovacion" }),
      "user-1",
      "organizador_comunidad",
      NOW,
    );

    /* Sin expirar la anterior, el índice único simulado rechazaría. */
    expect(result.ok).toBe(true);
    expect(db.subscriptions[0].status).toBe("expired");
    expect(db.subscriptions[1].status).toBe("active");
    expect(db.subscriptions[1].mp_order_id).toBe("ORD-renovacion");
    expect(db.profiles[0].plan_expires_at).toBe(END);
  });

  it("reembolso: cancela la suscripción de esa order y libera el perfil", async () => {
    const db: Record<string, Row[]> = {
      subscriptions: [
        { id: "sub-1", user_id: "user-1", plan: "organizador_comunidad", status: "active", mp_order_id: "ORD-1", mp_payment_id: "PAY-1", current_period_end: END, created_at: "2026-12-28T10:00:00Z" },
      ],
      profiles: [{ id: "user-1", plan: "organizador_comunidad", plan_expires_at: END }],
    };
    const service = fakeService(db);

    const result = await applyOrderEffect(
      service,
      order({ status: "refunded", statusDetail: "refunded" }),
      "user-1",
      "organizador_comunidad",
      NOW,
    );
    /* Reintento del mismo reembolso: idempotente. */
    const retry = await applyOrderEffect(
      service,
      order({ status: "refunded", statusDetail: "refunded" }),
      "user-1",
      "organizador_comunidad",
      NOW,
    );

    expect(result.ok).toBe(true);
    expect(retry.ok).toBe(true);
    expect(db.subscriptions[0].status).toBe("cancelled");
    expect(db.profiles[0].plan).toBe("free");
    expect(db.profiles[0].plan_expires_at).toBeNull();
  });

  it("reembolso con otra suscripción activa del mismo plan no libera el perfil", async () => {
    const db: Record<string, Row[]> = {
      subscriptions: [
        { id: "sub-reembolsada", user_id: "user-1", plan: "organizador_comunidad", status: "active", mp_order_id: "ORD-1", mp_payment_id: "PAY-1", current_period_end: END, created_at: "2026-12-28T10:00:00Z" },
        { id: "sub-otra", user_id: "user-1", plan: "organizador_comunidad", status: "active", mp_order_id: "ORD-2", mp_payment_id: "PAY-2", current_period_end: "2027-02-27T12:00:00.000Z", created_at: "2027-01-28T10:00:00Z" },
      ],
      profiles: [{ id: "user-1", plan: "organizador_comunidad", plan_expires_at: "2027-02-27T12:00:00.000Z" }],
    };

    const result = await applyOrderEffect(
      fakeService(db),
      order({ status: "charged_back", statusDetail: "in_process" }),
      "user-1",
      "organizador_comunidad",
      NOW,
    );

    expect(result.ok).toBe(true);
    expect(db.subscriptions[0].status).toBe("cancelled");
    expect(db.subscriptions[1].status).toBe("active");
    expect(db.profiles[0].plan).toBe("organizador_comunidad");
    expect(db.profiles[0].plan_expires_at).toBe("2027-02-27T12:00:00.000Z");
  });
});
