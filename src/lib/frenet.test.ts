import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { calculateFrenetShipping } from "./frenet";

const item = {
  id: "produto-a",
  skuCode: "produto-a",
  name: "Produto A",
  quantity: 1,
  unitPrice: 100,
  trackStock: false,
};

const service = (code: string, description: string, price: unknown, extra: Record<string, unknown> = {}) => ({
  ServiceCode: code,
  ServiceDescription: description,
  ShippingPrice: price,
  DeliveryTime: "5",
  Carrier: "Correios",
  CarrierCode: "COR",
  Error: false,
  ...extra,
});

const jadlog = { Carrier: "Jadlog", CarrierCode: "JAD" };

function mockQuote(services: unknown[]) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ ShippingSevicesArray: services }), { status: 200 })
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("calculateFrenetShipping", () => {
  beforeEach(() => {
    vi.stubEnv("FRENET_CEP_ORIGEM", "49000000");
    vi.stubEnv("FRENET_TOKEN", "token-de-teste");
    vi.stubEnv("FRENET_API_URL", "");
    vi.stubEnv("MELHOR_ENVIO_CEP_ORIGEM", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("devolve só as opções dos Correios, da mais barata para a mais cara", async () => {
    mockQuote([
      service("03220", "SEDEX", "45.00"),
      service("03298", "PAC", "30,50"),
      service("JD1", "Expresso", "20.00", jadlog),
      service("04227", "Mini Envios", "0", { Error: true, Msg: "Serviço indisponível" }),
    ]);

    const options = await calculateFrenetShipping("49000-001", [item]);

    expect(options.map(({ id, price }) => [id, price])).toEqual([["03298", 30.5], ["03220", 45]]);
    expect(options[0].name).toBe("PAC (Correios)");
  });

  it("avisa quando os Correios não atendem, mesmo com outras transportadoras disponíveis", async () => {
    mockQuote([service("JD1", "Expresso", "20.00", jadlog)]);

    await expect(calculateFrenetShipping("49000-001", [item])).rejects.toThrow("Os Correios não atendem");
  });

  it("envia medidas de uma unidade com a quantidade e o valor total declarado", async () => {
    const fetchMock = mockQuote([service("03298", "PAC", "30.00")]);

    await calculateFrenetShipping("49000-001", [
      { ...item, quantity: 3 },
      { ...item, id: "produto-b", skuCode: "produto-b", quantity: 2, package: { width: 4.2, height: 12, length: 4, weight: 0.08 } },
    ]);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.frenet.com.br/shipping/quote");
    expect(init.headers.token).toBe("token-de-teste");
    expect(JSON.parse(String(init.body))).toEqual({
      SellerCEP: "49000000",
      RecipientCEP: "49000001",
      ShipmentInvoiceValue: 500,
      RecipientCountry: "BR",
      ShippingItemArray: [
        { SKU: "produto-a", Width: 10, Height: 15, Length: 20, Weight: 0.5, Quantity: 3 },
        { SKU: "produto-b", Width: 5, Height: 12, Length: 4, Weight: 0.08, Quantity: 2 },
      ],
    });
  });

  it.each(["FRENET_TOKEN", "FRENET_CEP_ORIGEM"])("falha com 503 sem %s", async (name) => {
    vi.stubEnv(name, "");

    await expect(calculateFrenetShipping("49000-001", [item])).rejects.toMatchObject({ status: 503 });
  });

  it("não consulta a API para itens de teste", async () => {
    const fetchMock = mockQuote([]);

    const options = await calculateFrenetShipping("49000-001", [{ ...item, id: "teste-pix" }]);

    expect(options[0]).toMatchObject({ id: "frete-gratis-teste", price: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("converte tempo limite e falha de rede em erro 502", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("timeout", "TimeoutError")));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(calculateFrenetShipping("49000-001", [item])).rejects.toMatchObject({ status: 502 });
  });
});
