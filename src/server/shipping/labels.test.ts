import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/server/catalog/repository", () => ({ resolveSkus: vi.fn() }));
vi.mock("@/lib/maileroo", () => ({ sendMailerooEmail: vi.fn(), renderShippingUpdateEmailTemplate: vi.fn() }));

import { pickService } from "./labels";

const q = (serviceCode: string, serviceName: string, extra = {}) => ({
  serviceCode, serviceName, carrier: "Correios", carrierCode: "COR", price: 20, deliveryTime: 5, error: false, message: "", ...extra,
});

describe("pickService", () => {
  const services = [q("03298", "PAC"), q("03220", "Sedex"), q("F_3", "Jadlog Package", { carrierCode: "JAD" }), q("04227", "Mini Envios", { error: true })];

  it("usa o código salvo no pedido", () => {
    expect(pickService(services, "03220", "qualquer")?.serviceName).toBe("Sedex");
  });

  it("em pedidos antigos, encontra o serviço pelo nome", () => {
    expect(pickService(services, null, "PAC (Correios)")?.serviceCode).toBe("03298");
    expect(pickService(services, null, "Sedex (Correios)")?.serviceCode).toBe("03220");
  });

  it("ignora transportadoras fora dos Correios e serviços com erro", () => {
    expect(pickService(services, "F_3", "Jadlog Package")).toBeUndefined();
    expect(pickService(services, "04227", "Mini Envios")).toBeUndefined();
  });
});
