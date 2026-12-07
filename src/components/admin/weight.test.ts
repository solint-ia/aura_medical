import { describe, expect, it } from "vitest";
import { gramsToKgInput, kgInputToGrams } from "./weight";

describe("peso em kg no painel", () => {
  it("mostra gramas do banco em kg com vírgula", () => {
    expect(gramsToKgInput(350)).toBe("0,35");
    expect(gramsToKgInput(1200)).toBe("1,2");
    expect(gramsToKgInput(null)).toBe("");
  });

  it("converte o kg digitado em gramas inteiras", () => {
    expect(kgInputToGrams("0,35")).toBe(350);
    expect(kgInputToGrams("1.2")).toBe(1200);
    expect(kgInputToGrams("0,0005")).toBe(1);
    expect(kgInputToGrams("")).toBeNull();
    expect(kgInputToGrams("abc")).toBeNull();
  });
});
