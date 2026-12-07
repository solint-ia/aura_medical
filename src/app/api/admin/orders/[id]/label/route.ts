import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminGuard";
import { FrenetLabelsError } from "@/lib/frenetLabels";
import {
  cancelLabel,
  createLabel,
  LabelFlowError,
  labelState,
  payLabel,
  previewLabel,
  printLabel,
  refreshLabel,
} from "@/server/shipping/labels";

type Context = { params: Promise<{ id: string }> };

function origin(req: Request): string {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (!host) return "";
  return `${req.headers.get("x-forwarded-proto") || "https"}://${host}`;
}

function parseBox(raw: unknown) {
  const box = (raw ?? {}) as Record<string, unknown>;
  return {
    weightGrams: Number(box.weightGrams),
    lengthCm: Number(box.lengthCm),
    widthCm: Number(box.widthCm),
    heightCm: Number(box.heightCm),
  };
}

function failure(error: unknown) {
  if (error instanceof LabelFlowError || error instanceof FrenetLabelsError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error("Falha no fluxo de etiqueta:", error);
  return NextResponse.json({ error: "Erro interno no fluxo de etiqueta." }, { status: 500 });
}

export async function GET(req: Request, { params }: Context) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return admin.response;
  try {
    return NextResponse.json(await labelState((await params).id));
  } catch (error) {
    return failure(error);
  }
}

/** Ações: preview (não cria nada) · create (sem cobrança) · pay (cobra) · refresh · print · cancel. */
export async function POST(req: Request, { params }: Context) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return admin.response;
  try {
    const id = (await params).id;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    switch (body.action) {
      case "preview":
        return NextResponse.json(await previewLabel(id, parseBox(body.box)));
      case "create":
        if (typeof body.serviceCode !== "string" || !body.serviceCode) {
          return NextResponse.json({ error: "Escolha o serviço de envio." }, { status: 400 });
        }
        return NextResponse.json(await createLabel(id, parseBox(body.box), body.serviceCode, origin(req)));
      case "pay":
        return NextResponse.json(await payLabel(id));
      case "refresh":
        return NextResponse.json(await refreshLabel(id));
      case "print":
        return NextResponse.json(await printLabel(id, body.format === "A6" ? "A6" : "A4"));
      case "cancel":
        return NextResponse.json(await cancelLabel(id));
      default:
        return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
    }
  } catch (error) {
    return failure(error);
  }
}
