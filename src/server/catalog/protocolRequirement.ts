import "server-only";

import { prisma } from "@/lib/prisma";
import { findProtocolRequirementViolations, type RestrictedProduct } from "@/lib/protocolRequirement";

const publishedProtocol = { status: "PUBLISHED" as const, visibility: "PUBLIC" as const, line: { status: "PUBLISHED" as const } };

/** Produtos que um conjunto de códigos de SKU (ou apelidos) entrega: a própria ampola ou a composição do protocolo. */
async function productsDeliveredBy(codes: string[]) {
  if (!codes.length) return new Set<string>();
  const skus = await prisma.sku.findMany({
    where: { OR: [{ code: { in: codes } }, { aliases: { some: { alias: { in: codes } } } }] },
    select: { productId: true, protocol: { select: { components: { select: { productId: true } } } } },
  });
  return new Set(skus.flatMap((sku) => [...(sku.productId ? [sku.productId] : []), ...(sku.protocol?.components.map((component) => component.productId) ?? [])]));
}

/**
 * Ampolas restritas do carrinho que o cliente ainda não pode levar. Lista vazia
 * libera a compra. Sem `userId` (visitante), só o carrinho conta.
 */
export async function checkProtocolRequirement(skuCodes: string[], userId?: string): Promise<RestrictedProduct[]> {
  if (!skuCodes.length) return [];
  const rows = await prisma.sku.findMany({
    where: { code: { in: skuCodes } },
    select: {
      product: {
        select: {
          id: true,
          name: true,
          slug: true,
          requiresProtocol: true,
          protocolUses: { where: { protocol: publishedProtocol }, select: { protocol: { select: { name: true, slug: true } } }, orderBy: { protocol: { sortOrder: "asc" } } },
        },
      },
      protocol: { select: { components: { select: { productId: true } } } },
    },
  });

  const restricted = rows.flatMap(({ product }) =>
    product?.requiresProtocol ? [{ productId: product.id, name: product.name, slug: product.slug, protocols: product.protocolUses.map(({ protocol }) => protocol) }] : [],
  );
  if (!restricted.length) return [];

  const coveredByCart = rows.flatMap((row) => row.protocol?.components.map((component) => component.productId) ?? []);
  const pending = findProtocolRequirementViolations({ restricted, coveredByCart, ownedBefore: [] });
  if (!pending.length || !userId) return pending;

  // Pedidos só são gravados depois do pagamento aprovado; cancelados não contam.
  const history = await prisma.orderItem.findMany({
    where: { order: { userId, status: { not: "cancelado" } } },
    select: { productId: true },
    distinct: ["productId"],
  });
  const ownedBefore = await productsDeliveredBy(history.map((item) => item.productId));
  return findProtocolRequirementViolations({ restricted: pending, coveredByCart: [], ownedBefore });
}
