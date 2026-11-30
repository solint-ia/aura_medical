import { describe, expect, it } from "vitest";

import { findProtocolRequirementViolations, protocolRequirementMessage } from "./protocolRequirement";

const slim = { productId: "slim", name: "Slim Plus", slug: "slim-plus", protocols: [{ name: "Protocolo Gordura Localizada", slug: "gordura-localizada" }] };
const drain = { productId: "drain", name: "Drain Plus", slug: "drain-plus", protocols: [{ name: "Protocolo Gordura Localizada", slug: "gordura-localizada" }, { name: "Protocolo Celulite", slug: "celulite" }] };

describe("findProtocolRequirementViolations", () => {
  it("bloqueia a ampola restrita sozinha no carrinho", () => {
    expect(findProtocolRequirementViolations({ restricted: [slim], coveredByCart: [], ownedBefore: [] })).toEqual([slim]);
  });

  it("libera quando um protocolo do carrinho contém a ampola", () => {
    expect(findProtocolRequirementViolations({ restricted: [slim], coveredByCart: ["slim", "drain"], ownedBefore: [] })).toEqual([]);
  });

  it("não libera quando o protocolo do carrinho não contém a ampola", () => {
    expect(findProtocolRequirementViolations({ restricted: [slim], coveredByCart: ["drain"], ownedBefore: [] })).toEqual([slim]);
  });

  it("libera quem já comprou a ampola antes", () => {
    expect(findProtocolRequirementViolations({ restricted: [slim, drain], coveredByCart: [], ownedBefore: ["drain"] })).toEqual([slim]);
  });

  it("lista cada ampola uma vez, mesmo com duas variações no carrinho", () => {
    expect(findProtocolRequirementViolations({ restricted: [slim, slim], coveredByCart: [], ownedBefore: [] })).toEqual([slim]);
  });
});

describe("protocolRequirementMessage", () => {
  it("indica o protocolo que libera a compra", () => {
    expect(protocolRequirementMessage([slim])).toBe(
      "Slim Plus é vendida avulsa apenas junto de um protocolo que a contenha ou para quem já comprou esse protocolo antes. Adicione Protocolo Gordura Localizada ao carrinho para liberar a compra.",
    );
  });

  it("junta várias ampolas sem repetir protocolos", () => {
    expect(protocolRequirementMessage([slim, drain])).toBe(
      "Slim Plus e Drain Plus são vendidas avulsas apenas junto de um protocolo que as contenha ou para quem já comprou esse protocolo antes. Adicione Protocolo Gordura Localizada ou Protocolo Celulite ao carrinho para liberar a compra.",
    );
  });

  it("fica vazia sem violações", () => {
    expect(protocolRequirementMessage([])).toBe("");
  });
});
