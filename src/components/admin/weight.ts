/**
 * O peso fica em gramas no banco (`weightGrams`), mas o painel mostra e recebe
 * em quilos. O campo do formulário guarda o texto digitado, para que valores
 * em construção como "0," não sejam convertidos a cada tecla.
 */
export function gramsToKgInput(grams: unknown): string {
  if (grams === null || grams === undefined || grams === "") return "";
  const value = Number(grams);
  return Number.isFinite(value) ? String(value / 1000).replace(".", ",") : "";
}

/** Texto em kg ("0,35" ou "0.35") para gramas inteiras; vazio ou inválido vira null. */
export function kgInputToGrams(input: unknown): number | null {
  const text = String(input ?? "").trim().replace(",", ".");
  if (!text) return null;
  const kg = Number(text);
  return Number.isFinite(kg) ? Math.round(kg * 1000) : null;
}
