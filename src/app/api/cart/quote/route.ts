import { NextResponse } from "next/server";

import { verifyAuthToken } from "@/lib/auth";
import { verifyCheckoutItems } from "@/lib/checkoutPricing";
import { protocolRequirementMessage } from "@/lib/protocolRequirement";
import { checkProtocolRequirement } from "@/server/catalog/protocolRequirement";

export async function POST(req: Request) {
  const auth = verifyAuthToken(req);
  const { items } = await req.json();
  const verified = await verifyCheckoutItems(items, { allowInternal: auth?.role === "ADMIN" });
  if (!verified.ok) return NextResponse.json({ error: verified.error }, { status: verified.status || 400 });
  // Só avisa: o bloqueio de verdade acontece em /api/payment/process, antes da cobrança.
  const protocolRequirement = await checkProtocolRequirement(verified.items.map((item) => item.skuCode), auth?.userId);
  return NextResponse.json({
    items: verified.items,
    subtotal: verified.subtotal,
    protocolRequirement,
    protocolRequirementMessage: protocolRequirementMessage(protocolRequirement),
    signedIn: Boolean(auth),
  });
}
