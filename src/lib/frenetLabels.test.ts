import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { buildShipment, checkout, createShipment, errorMessage, getWallet, parseQuote, parseShipment, type ShipmentInput } from "./frenetLabels";

const service = { serviceCode: "03298", serviceName: "PAC", carrier: "Correios", carrierCode: "COR", price: 27.59, deliveryTime: 8, error: false, message: "" };

const input: ShipmentInput = {
  frenetOrderId: "AUR-2026-1234-1",
  createdAt: new Date("2026-12-03T13:15:00.456Z"),
  orderValue: 300,
  platformShippingPrice: 27.59,
  items: [{ itemId: "uuid-item", productId: "enz-slim-plus", name: "Slim+", quantity: 2, unitPrice: 150 }],
  recipient: {
    name: " Maria Souza ", document: "123.456.789-09", email: "maria@example.com", phone: "(79) 99999-0000",
    cep: "49041-060", street: "Av. Hermes Fontes", number: "1000", complement: null, neighborhood: "Luzia", city: "Aracaju", uf: "se",
  },
  box: { weightGrams: 450, lengthCm: 20.2, widthCm: 15, heightCm: 10 },
  service,
};

describe("buildShipment", () => {
  it("monta o corpo como lista, Volumes como objeto e textos onde a Frenet exige", () => {
    const [body] = buildShipment(input);

    expect(Array.isArray(buildShipment(input))).toBe(true);
    expect(body.Order.Created).toBe("2026-12-03T13:15:00Z");
    expect(body.Order.UseFrenetRegistration).toBe(true);
    expect(body.Order.Items[0]).toMatchObject({ ItemId: "uuid-item", ProductId: "enz-slim-plus", Quantity: 2, Price: 150 });
    expect(body.Order.To).toMatchObject({ Name: "Maria Souza", Document: "12345678909", Phone: "79999990000" });
    expect(body.Order.To.Address).toMatchObject({ ZipCode: "49041060", AddressQuarter: "Luzia", AddressState: "SE", AddressNumber: "1000" });
    expect(body.Order).not.toHaveProperty("Invoice");
    expect(body.Volumes).toEqual({ Weight: 0.45, Length: 21, Height: 10, Width: 15, Price: 300, DeclaredValue: 300, OrderItemsId: ["uuid-item"] });
    expect(body.Quotation).toMatchObject({ ShippingServiceCode: "03298", CarrierCode: "COR", ShippingPrice: 27.59, PlatformShippingPrice: 27.59 });
  });

  it("usa o preço da etiqueta quando o cliente não pagou frete (a Frenet exige maior que zero)", () => {
    const [body] = buildShipment({ ...input, platformShippingPrice: 0 });
    expect(body.Quotation.PlatformShippingPrice).toBe(27.59);
  });

  it("só inclui o aviso de situação quando há URL", () => {
    expect(buildShipment(input)[0]).not.toHaveProperty("StatusNotificationUrl");
    expect(buildShipment({ ...input, statusNotificationUrl: "https://x/api/frenet/webhook/s" })[0].StatusNotificationUrl).toContain("webhook");
  });
});

describe("leitura das respostas", () => {
  it("lê a cotação em camelCase com preço em texto", () => {
    const [pac] = parseQuote({ quotations: [{ shippingServiceCode: "03298", shippingServiceName: "PAC", carrier: "Correios", carrierCode: "COR", shippingPrice: "27,59", deliveryTime: 8 }] });
    expect(pac).toMatchObject({ serviceCode: "03298", price: 27.59, error: false });
  });

  it("lê situação, rastreio do volume e etiqueta vencida", () => {
    const state = parseShipment({ shipmentStatus: 4, trackingUrl: "https://t", quotation: { shippingPrice: 27.59 }, volumes: [{ labelId: "AB123456789BR", labelExpired: false }] });
    expect(state).toEqual({ status: 4, price: 27.59, trackingCode: "AB123456789BR", trackingUrl: "https://t", labelExpired: false });
  });

  it("traduz os erros de saldo e de limite e limpa identificadores internos", () => {
    expect(errorMessage({ details: [{ code: 3000, message: "x" }] }).message).toContain("Saldo insuficiente");
    expect(errorMessage({ details: [{ code: 3001, message: "x" }] }).message).toContain("limite de etiquetas");
    expect(errorMessage({ message: "Falhou identificador: 0b7c1f3e-1111-4222-8333-444455556666 --> at Stack" }).message).toBe("Falhou");
  });
});

describe("chamadas", () => {
  beforeEach(() => {
    vi.stubEnv("FRENET_TOKEN", "cliente");
    vi.stubEnv("FRENET_PARTNER_TOKEN", "parceiro");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("envia os dois tokens e lê o saldo", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ balance: 28.8, blockedBalance: 86.2, labelLimit: 19 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    expect(await getWallet()).toEqual({ balance: 28.8, blocked: 86.2, labelLimit: 19 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://whitelabel.frenet.com.br/v1/wallet");
    expect(init.headers).toMatchObject({ token: "cliente", "x-partner-token": "parceiro" });
  });

  it("recusa chamar a Frenet sem o partner token", async () => {
    vi.stubEnv("FRENET_PARTNER_TOKEN", "");
    vi.stubGlobal("fetch", vi.fn());
    await expect(getWallet()).rejects.toMatchObject({ status: 503 });
  });

  it("trata erro dentro de um item criado como recusa definitiva", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [{ errors: [{ message: "Bairro obrigatório" }] }] }), { status: 200 })));
    await expect(createShipment(input)).rejects.toMatchObject({ message: "Bairro obrigatório", unknownOutcome: false });
  });

  it("marca o resultado como desconhecido quando a Frenet não responde", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("timeout", "TimeoutError")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(checkout(["123"])).rejects.toMatchObject({ unknownOutcome: true });
  });
});
