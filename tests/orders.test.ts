import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildOrderBody,
  normalizeOrderId,
  parseOrder,
  verifyWebhookSignature,
} from "@/lib/payments/mercadopago";
import {
  PLAN_PRICES_MXN,
  buildExternalReference,
  isPaidPlan,
  parseExternalReference,
} from "@/lib/payments/types";

const USER = "019c5067-52ca-70a9-a7de-bff4ca1b9cd3";

describe("planes de organizador", () => {
  it("precios acordados y solo planes de organizador", () => {
    expect(PLAN_PRICES_MXN).toEqual({
      organizador_empresa: 749,
      organizador_escuela: 349,
      organizador_comunidad: 199,
    });
    expect(isPaidPlan("organizador_empresa")).toBe(true);
    /* Los planes de usuario viejos ya no se venden. */
    expect(isPaidPlan("basico")).toBe(false);
    expect(isPaidPlan("free")).toBe(false);
  });

  it("external_reference cabe en Orders (<=64, sin dos puntos) y parsea", () => {
    for (const plan of [
      "organizador_empresa",
      "organizador_escuela",
      "organizador_comunidad",
    ] as const) {
      const ref = buildExternalReference(USER, plan);
      expect(ref.length).toBeLessThanOrEqual(64);
      expect(ref).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(parseExternalReference(ref)).toEqual({ userId: USER, plan });
    }
    expect(parseExternalReference("user-1:basico:uuid")).toBeNull();
    expect(parseExternalReference(null)).toBeNull();
  });
});

describe("buildOrderBody (POST /v1/orders)", () => {
  it("empresa: monto string, type online, manual y URLs de retorno", () => {
    const body = buildOrderBody({
      plan: "organizador_empresa",
      userId: USER,
      email: "org@example.com",
      appUrl: "https://hackradarmx.vercel.app",
    });
    expect(body.type).toBe("online");
    expect(body.processing_mode).toBe("manual");
    expect(body.total_amount).toBe("749.00");
    expect(body.items[0].unit_price).toBe("749.00");
    expect(body.items[0].quantity).toBe(1);
    expect(body.payer).toEqual({ email: "org@example.com" });
    expect(body.config.online.success_url).toBe(
      "https://hackradarmx.vercel.app/planes?cobro=exito",
    );
    expect(body.config.online.failure_url).toBe(
      "https://hackradarmx.vercel.app/planes?cobro=fallo",
    );
    expect(body.config.online.pending_url).toBe(
      "https://hackradarmx.vercel.app/planes?cobro=pendiente",
    );
    expect(body.config.online.auto_return).toBe("approved");
    expect(parseExternalReference(body.external_reference)).toEqual({
      userId: USER,
      plan: "organizador_empresa",
    });
  });

  it("escuela y comunidad cobran su precio", () => {
    expect(
      buildOrderBody({
        plan: "organizador_escuela",
        userId: USER,
        email: null,
        appUrl: "https://hackradarmx.vercel.app",
      }).total_amount,
    ).toBe("349.00");
    expect(
      buildOrderBody({
        plan: "organizador_comunidad",
        userId: USER,
        email: null,
        appUrl: "https://hackradarmx.vercel.app",
      }).total_amount,
    ).toBe("199.00");
  });
});

describe("parseOrder (GET /v1/orders/{id})", () => {
  it("order procesada con pago anidado", () => {
    const order = parseOrder({
      id: "ORD01J49MMW3SSBK5PSV3DFR32959",
      type: "online",
      processing_mode: "manual",
      status: "processed",
      status_detail: "accredited",
      total_amount: "749.00",
      total_paid_amount: "749.00",
      currency: "MXN",
      external_reference: buildExternalReference(USER, "organizador_empresa"),
      payer: { email: "org@example.com" },
      transactions: {
        payments: [
          { id: "PAY01J67CQQH5904WDBVZEM4JMEP3", status: "processed", amount: "749.00" },
        ],
        chargebacks: [],
        refunds: [],
      },
    });
    expect(order.status).toBe("processed");
    expect(order.amount).toBe(749);
    expect(order.currency).toBe("MXN");
    expect(order.paymentId).toBe("PAY01J67CQQH5904WDBVZEM4JMEP3");
    expect(parseExternalReference(order.externalReference)?.plan).toBe(
      "organizador_empresa",
    );
  });

  it("order recién creada sin pago todavía", () => {
    const order = parseOrder({
      id: "ORDTST01KS5AJ6HTK2HRQ3XJ3C2JCKP9",
      status: "created",
      status_detail: "created",
      total_amount: "199.00",
      currency: "MXN",
    });
    expect(order.status).toBe("created");
    expect(order.paymentId).toBeNull();
  });
});

describe("verifyWebhookSignature", () => {
  const SECRET = "secreto-de-prueba";
  const REQUEST_ID = "req-123";

  function sign(dataId: string, ts: number): string {
    const manifest = `id:${dataId};request-id:${REQUEST_ID};ts:${ts};`;
    const v1 = createHmac("sha256", SECRET).update(manifest).digest("hex");
    return `ts=${ts},v1=${v1}`;
  }

  it("id de order en mayúsculas: Mercado Pago firma en minúsculas", async () => {
    const ts = Math.floor(Date.now() / 1000);
    /* La notificación trae ORDTST... pero el HMAC se calculó sobre
       la versión en minúsculas del id. */
    const signature = sign("ordtst01ks5aj6htk2hrq3xj3c2jckp9", ts);
    await expect(
      verifyWebhookSignature(
        SECRET,
        signature,
        REQUEST_ID,
        "ORDTST01KS5AJ6HTK2HRQ3XJ3C2JCKP9",
      ),
    ).resolves.toBe(true);
  });

  it("firma inválida devuelve false", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const signature = sign("ordtst01ks5aj6htk2hrq3xj3c2jckp9", ts);
    await expect(
      verifyWebhookSignature(
        "otro-secreto",
        signature,
        REQUEST_ID,
        "ORDTST01KS5AJ6HTK2HRQ3XJ3C2JCKP9",
      ),
    ).resolves.toBe(false);
  });
});

describe("normalizeOrderId (relectura de la order en la API)", () => {
  it("id de order en minúsculas (simulador) pasa a mayúsculas", () => {
    expect(normalizeOrderId("ordtst01mb03gwv9mev259cs7d95t71f")).toBe(
      "ORDTST01MB03GWV9MEV259CS7D95T71F",
    );
    expect(normalizeOrderId("Ord01KS5AJ6HTK2HRQ3XJ3C2JCKP9")).toBe(
      "ORD01KS5AJ6HTK2HRQ3XJ3C2JCKP9",
    );
  });

  it("id real en mayúsculas y ids que no son de order no cambian", () => {
    expect(normalizeOrderId("ORDTST01MB03GWV9MEV259CS7D95T71F")).toBe(
      "ORDTST01MB03GWV9MEV259CS7D95T71F",
    );
    expect(normalizeOrderId("123456")).toBe("123456");
    expect(normalizeOrderId("pago-abc")).toBe("pago-abc");
  });
});
