import { roundMoney } from "@/lib/money";

/** Desconto do Pix sobre o total do pedido (produtos + frete). Servidor e checkout usam a mesma conta. */
export const PIX_DISCOUNT_RATE = 0.03;
export const PIX_DISCOUNT_LABEL = `${Math.round(PIX_DISCOUNT_RATE * 100)}%`;

export function pixDiscountAmount(total: number): number {
  return roundMoney(total * PIX_DISCOUNT_RATE);
}

export function applyPixDiscount(total: number): number {
  return roundMoney(total - pixDiscountAmount(total));
}
