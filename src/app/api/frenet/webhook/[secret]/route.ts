import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { handleStatusNotification } from "@/server/shipping/labels";

type Context = { params: Promise<{ secret: string }> };

/** A Frenet não assina os avisos: o segredo vai na própria URL enviada em cada envio. */
function validSecret(received: string) {
  const expected = process.env.FRENET_WEBHOOK_SECRET?.trim();
  if (!expected) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** StatusNotificationUrl: postagem e cancelamento. Relê o envio na Frenet antes de mudar o pedido. */
export async function POST(req: Request, { params }: Context) {
  if (!validSecret((await params).secret)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const shipmentId = String(body?.ShipmentId ?? body?.shipmentId ?? "").trim();
  if (!/^\d+$/.test(shipmentId)) return NextResponse.json({ error: "Aviso sem ShipmentId." }, { status: 400 });
  try {
    await handleStatusNotification(shipmentId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Falha ao aplicar aviso da Frenet:", error instanceof Error ? error.message : error);
    // 5xx faz a Frenet tentar de novo.
    return NextResponse.json({ error: "Falha temporária." }, { status: 503 });
  }
}
