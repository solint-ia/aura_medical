import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminGuard";
import { prisma } from "@/lib/prisma";
import { featuredSchema } from "@/lib/validation/catalog";
import { audit, validationError } from "@/server/admin/mutation";

const media = { select: { id: true, provider: true, bucket: true, path: true, alt: true } };
const activeSkus = { where: { isActive: true }, select: { price: true } };

/** Tudo o que pode virar destaque, com o necessário para montar a vitrine no admin. */
async function loadFeaturedBoard() {
  const [products, protocols] = await Promise.all([
    prisma.product.findMany({
      select: { id: true, slug: true, name: true, status: true, visibility: true, featured: true, featuredOrder: true, line: { select: { name: true, status: true } }, images: { take: 1, orderBy: { sortOrder: "asc" }, select: { asset: media } }, skus: activeSkus },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
    prisma.protocol.findMany({
      select: { id: true, slug: true, name: true, status: true, visibility: true, featured: true, featuredOrder: true, line: { select: { name: true, status: true } }, coverImage: media, skus: activeSkus },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
  ]);
  const toEntry = (kind: "product" | "protocol") => (row: (typeof products)[number] | (typeof protocols)[number]) => {
    const prices = row.skus.map((sku) => Number(sku.price));
    return {
      kind,
      id: row.id,
      slug: row.slug,
      name: row.name,
      lineName: row.line.name,
      status: row.status,
      featured: row.featured,
      featuredOrder: row.featuredOrder,
      image: "coverImage" in row ? row.coverImage : row.images[0]?.asset ?? null,
      price: prices.length ? Math.min(...prices) : null,
      // Mesmo critério da home: só aparece o que está publicado, público e com preço ativo.
      showsOnHome: row.status === "PUBLISHED" && row.visibility === "PUBLIC" && row.line.status === "PUBLISHED" && prices.length > 0,
    };
  };
  const entries = [...products.map(toEntry("product")), ...protocols.map(toEntry("protocol"))];
  const featured = entries
    .filter((entry) => entry.featured)
    .sort((a, b) => (a.featuredOrder ?? Number.MAX_SAFE_INTEGER) - (b.featuredOrder ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name, "pt-BR"));
  return { featured, candidates: entries };
}

export async function GET(req: Request) {
  const admin = await requireAdmin(req); if (!admin.ok) return admin.response;
  return NextResponse.json(await loadFeaturedBoard());
}

export async function PUT(req: Request) {
  const admin = await requireAdmin(req); if (!admin.ok) return admin.response;
  const parsed = featuredSchema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json(validationError(parsed.error), { status: 400 });
  const { items } = parsed.data;
  const productIds = items.filter((item) => item.kind === "product").map((item) => item.id);
  const protocolIds = items.filter((item) => item.kind === "protocol").map((item) => item.id);

  const [productCount, protocolCount] = await Promise.all([
    prisma.product.count({ where: { id: { in: productIds } } }),
    prisma.protocol.count({ where: { id: { in: protocolIds } } }),
  ]);
  if (productCount !== productIds.length || protocolCount !== protocolIds.length) {
    return NextResponse.json({ error: "Um dos itens escolhidos não existe mais. Recarregue a página." }, { status: 409 });
  }

  const before = (await loadFeaturedBoard()).featured.map(({ kind, id, featuredOrder }) => ({ kind, id, featuredOrder }));
  await prisma.$transaction([
    prisma.product.updateMany({ where: { featured: true, id: { notIn: productIds } }, data: { featured: false, featuredOrder: null } }),
    prisma.protocol.updateMany({ where: { featured: true, id: { notIn: protocolIds } }, data: { featured: false, featuredOrder: null } }),
    ...items.map((item, featuredOrder) =>
      item.kind === "product"
        ? prisma.product.update({ where: { id: item.id }, data: { featured: true, featuredOrder } })
        : prisma.protocol.update({ where: { id: item.id }, data: { featured: true, featuredOrder } }),
    ),
  ]);
  await audit(admin.user.userId, "Featured", "home", "reorder", { before, after: items });
  return NextResponse.json(await loadFeaturedBoard());
}
