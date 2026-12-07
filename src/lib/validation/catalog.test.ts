import { describe, expect, it } from "vitest";
import { productPatchSchema, protocolPatchSchema, skuPatchSchema, skuSchema } from "./catalog";

describe("productPatchSchema", () => {
  it("aceita uma galeria com imagens diferentes", () => {
    const result = productPatchSchema.safeParse({
      images: [
        { assetId: "11111111-1111-4111-8111-111111111111", sortOrder: 0 },
        { assetId: "22222222-2222-4222-8222-222222222222", sortOrder: 1 },
      ],
    });

    expect(result.success).toBe(true);
  });

  it("rejeita a mesma imagem repetida na galeria", () => {
    const assetId = "11111111-1111-4111-8111-111111111111";
    const result = productPatchSchema.safeParse({
      images: [
        { assetId, sortOrder: 0 },
        { assetId, sortOrder: 1 },
      ],
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]).toMatchObject({
        path: ["images", 1, "assetId"],
        message: "A mesma imagem não pode aparecer duas vezes na galeria.",
      });
    }
  });
});

describe("skuPatchSchema", () => {
  it("não inventa apelidos, ordem nem estoque que o PATCH não enviou", () => {
    const result = skuPatchSchema.parse({ price: 300 });

    expect(result).toEqual({ price: 300 });
  });

  it("mantém os defaults ao criar uma variação", () => {
    const result = skuSchema.parse({ code: "enz-slim-plus", price: 300 });

    expect(result).toMatchObject({ aliases: [], sortOrder: 0, trackStock: false, isActive: true });
  });
});

describe("protocolPatchSchema", () => {
  it("aceita as medidas da caixa do kit e campos vazios", () => {
    expect(protocolPatchSchema.parse({ weightGrams: 350, lengthCm: 20.5, widthCm: 15, heightCm: 8 }))
      .toMatchObject({ weightGrams: 350, lengthCm: 20.5, widthCm: 15, heightCm: 8 });
    expect(protocolPatchSchema.safeParse({ weightGrams: null, lengthCm: null }).success).toBe(true);
  });

  it("recusa medidas zeradas ou negativas", () => {
    expect(protocolPatchSchema.safeParse({ lengthCm: 0 }).success).toBe(false);
    expect(protocolPatchSchema.safeParse({ weightGrams: -1 }).success).toBe(false);
  });
});
