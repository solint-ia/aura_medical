/**
 * Marca as ampolas Pbserum como "Venda avulsa só com protocolo" (`requiresProtocol`).
 *
 * Uso:
 *   npm run pbserum:require-protocol            -> só mostra o que mudaria
 *   npm run pbserum:require-protocol -- --apply -> grava no banco
 *
 * Grava uma entrada de auditoria por produto alterado, como o admin faria.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");

async function main() {
  const products = await prisma.product.findMany({
    where: { line: { slug: "pbserum" } },
    select: {
      id: true,
      name: true,
      slug: true,
      status: true,
      presentation: true,
      requiresProtocol: true,
      protocolUses: { where: { protocol: { status: "PUBLISHED", visibility: "PUBLIC" } }, select: { protocol: { select: { name: true } } } },
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  if (!products.length) throw new Error("Nenhum produto da linha pbserum encontrado.");

  console.log(`${products.length} produto(s) Pbserum:\n`);
  for (const product of products) {
    const protocols = product.protocolUses.map(({ protocol }) => protocol.name);
    const state = product.requiresProtocol ? "já marcado" : "vai marcar";
    console.log(`- ${product.name} (${product.slug}) · ${product.status} · ${product.presentation || "sem apresentação"} · ${state}`);
    console.log(`    protocolos publicados que a contêm: ${protocols.length ? protocols.join(", ") : "NENHUM (ninguém novo conseguirá comprar)"}`);
  }

  const pending = products.filter((product) => !product.requiresProtocol);
  if (!apply) {
    console.log(`\nPrévia: ${pending.length} produto(s) seriam marcados. Rode com --apply para gravar.`);
    return;
  }
  if (!pending.length) {
    console.log("\nNada a fazer.");
    return;
  }

  const admin = await prisma.userProfile.findFirst({ where: { role: "ADMIN" }, select: { id: true } });
  await prisma.$transaction(async (tx) => {
    await tx.product.updateMany({ where: { id: { in: pending.map((product) => product.id) } }, data: { requiresProtocol: true } });
    if (admin) {
      await tx.auditLog.createMany({
        data: pending.map((product) => ({ actorId: admin.id, entity: "Product", entityId: product.id, action: "update", diff: { requiresProtocol: { before: false, after: true }, source: "scripts/pbserum-require-protocol.ts" } })),
      });
    }
  });
  console.log(`\n${pending.length} produto(s) marcados como venda avulsa só com protocolo.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
