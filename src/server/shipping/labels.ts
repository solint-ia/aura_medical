import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DEFAULT_PACKAGE } from "@/lib/frenet";
import {
  cancelShipment,
  checkout,
  createShipment,
  deleteShipment,
  FrenetLabelsError,
  getLabel,
  getShipment,
  getWallet,
  quoteBox,
  SHIPMENT_STATUS,
  type Box,
  type QuoteService,
} from "@/lib/frenetLabels";
import { renderShippingUpdateEmailTemplate, sendMailerooEmail } from "@/lib/maileroo";
import { resolveSkus } from "@/server/catalog/repository";

const CORREIOS = "COR";

export class LabelFlowError extends Error {
  constructor(message: string, public readonly status = 409) {
    super(message);
    this.name = "LabelFlowError";
  }
}

async function loadOrder(orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { user: true, address: true, items: true, shippingLabels: { orderBy: { createdAt: "desc" } } },
  });
  if (!order) throw new LabelFlowError("Pedido não encontrado.", 404);
  return order;
}
type LoadedOrder = Awaited<ReturnType<typeof loadOrder>>;
type LabelRow = LoadedOrder["shippingLabels"][number];

const activeLabel = (order: LoadedOrder) =>
  order.shippingLabels.find((label) => label.status !== SHIPMENT_STATUS.CANCELLED && label.status !== SHIPMENT_STATUS.DELETED);

function senderCep() {
  const cep = (process.env.FRENET_CEP_ORIGEM || process.env.MELHOR_ENVIO_CEP_ORIGEM || "").replace(/\D/g, "");
  if (cep.length !== 8) throw new LabelFlowError("CEP de origem da Frenet não configurado.", 503);
  return cep;
}

/**
 * Caixa sugerida a partir do catálogo: soma os pesos e usa as maiores medidas.
 * Quem embala confere e corrige antes de criar o envio.
 */
export async function suggestedBox(order: LoadedOrder): Promise<Box & { fromDefault: boolean }> {
  let resolved: Awaited<ReturnType<typeof resolveSkus>> = [];
  try {
    resolved = await resolveSkus(order.items.map((item) => item.productId));
  } catch (error) {
    console.warn("Catálogo indisponível ao sugerir a caixa:", error);
  }
  let weight = 0;
  let length = 0;
  let width = 0;
  let height = 0;
  let fromDefault = false;
  order.items.forEach((item, index) => {
    const pkg = resolved[index]?.package;
    if (!pkg) fromDefault = true;
    const box = pkg ?? DEFAULT_PACKAGE;
    weight += box.weight * item.quantity;
    length = Math.max(length, box.length);
    width = Math.max(width, box.width);
    height = Math.max(height, box.height);
  });
  if (!order.items.length) {
    ({ weight, length, width, height } = DEFAULT_PACKAGE);
    fromDefault = true;
  }
  return { weightGrams: Math.round(weight * 1000), lengthCm: length, widthCm: width, heightCm: height, fromDefault };
}

function checkBox(box: Box) {
  const values = [box.weightGrams, box.lengthCm, box.widthCm, box.heightCm];
  if (!values.every((value) => Number.isFinite(value) && value > 0)) {
    throw new LabelFlowError("Informe peso e medidas da caixa maiores que zero.", 400);
  }
}

function labelView(label: LabelRow | undefined) {
  if (!label) return null;
  return {
    id: label.id,
    attempt: label.attempt,
    shipmentId: label.shipmentId,
    status: label.status,
    serviceCode: label.serviceCode,
    serviceName: label.serviceName,
    price: label.price === null ? null : Number(label.price),
    deliveryTime: label.deliveryTime,
    box: { weightGrams: label.weightGrams, lengthCm: Number(label.lengthCm), widthCm: Number(label.widthCm), heightCm: Number(label.heightCm) },
    trackingCode: label.trackingCode,
    trackingUrl: label.trackingUrl,
    postedAt: label.postedAt,
    lastError: label.lastError,
    updatedAt: label.updatedAt,
  };
}

/** O que a tela de etiqueta precisa: envio ativo (ou o último), caixa sugerida e histórico. */
export async function labelState(orderId: string) {
  const order = await loadOrder(orderId);
  const box = await suggestedBox(order);
  return {
    orderNumber: order.orderNumber,
    shippingMethod: order.shippingMethod,
    shippingServiceCode: order.shippingServiceCode,
    shippingCost: Number(order.shippingCost),
    active: labelView(activeLabel(order)),
    history: order.shippingLabels.filter((label) => label !== activeLabel(order)).map(labelView),
    suggestedBox: box,
    configured: Boolean(process.env.FRENET_TOKEN?.trim() && process.env.FRENET_PARTNER_TOKEN?.trim()),
  };
}

/** Serviço do checkout: pelo código salvo no pedido ou, em pedidos antigos, pelo nome. Pure. */
export function pickService(services: QuoteService[], code: string | null | undefined, methodName: string): QuoteService | undefined {
  const usable = services.filter((service) => !service.error && service.carrierCode.toUpperCase() === CORREIOS && service.price > 0);
  if (code) {
    const byCode = usable.find((service) => service.serviceCode === code);
    if (byCode) return byCode;
  }
  const name = methodName.toLowerCase();
  return usable.find((service) => name.startsWith(service.serviceName.toLowerCase()));
}

async function quoteFor(order: LoadedOrder, box: Box) {
  if (!order.address) throw new LabelFlowError("O pedido não tem endereço de entrega.", 422);
  const services = await quoteBox({ senderCep: senderCep(), recipientCep: order.address.cep, value: Number(order.subtotal), box });
  return services.filter((service) => service.carrierCode.toUpperCase() === CORREIOS);
}

/** Recota a caixa e mostra saldo e serviços. Não cria nada na Frenet. */
export async function previewLabel(orderId: string, box: Box) {
  checkBox(box);
  const order = await loadOrder(orderId);
  const [services, wallet] = await Promise.all([quoteFor(order, box), getWallet()]);
  const selected = pickService(services, order.shippingServiceCode, order.shippingMethod);
  return { services, selectedCode: selected?.serviceCode ?? null, wallet };
}

/** Cria o envio na Frenet SEM cobrança. Reaproveita o Order.Id de uma tentativa sem resposta. */
export async function createLabel(orderId: string, box: Box, serviceCode: string, origin: string) {
  checkBox(box);
  const order = await loadOrder(orderId);
  if (!order.user || !order.address) throw new LabelFlowError("O pedido não tem cliente ou endereço completos.", 422);
  if (order.status === "cancelado") throw new LabelFlowError("Pedido cancelado: não gere etiqueta.", 409);

  const current = activeLabel(order);
  if (current && current.status !== SHIPMENT_STATUS.CREATING) {
    throw new LabelFlowError("Este pedido já tem um envio ativo. Cancele ou exclua antes de criar outro.");
  }

  const services = await quoteFor(order, box);
  const service = services.find((entry) => entry.serviceCode === serviceCode && !entry.error);
  if (!service) throw new LabelFlowError("Esse serviço não está disponível para esta caixa e este CEP. Recalcule.", 422);

  const attempt = current?.attempt ?? (order.shippingLabels[0]?.attempt ?? 0) + 1;
  const frenetOrderId = current?.frenetOrderId ?? `${order.orderNumber}-${attempt}`;
  const boxData = {
    serviceCode: service.serviceCode,
    serviceName: service.serviceName,
    carrierCode: service.carrierCode,
    price: service.price,
    deliveryTime: service.deliveryTime,
    weightGrams: Math.round(box.weightGrams),
    lengthCm: box.lengthCm,
    widthCm: box.widthCm,
    heightCm: box.heightCm,
  };

  let row: LabelRow;
  if (current) {
    row = await prisma.shippingLabel.update({ where: { id: current.id }, data: { ...boxData, lastError: null } });
  } else {
    try {
      row = await prisma.shippingLabel.create({ data: { orderId, attempt, frenetOrderId, status: SHIPMENT_STATUS.CREATING, ...boxData } });
    } catch (error) {
      // Índice parcial: outro clique já começou um envio para este pedido.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new LabelFlowError("Já há um envio sendo criado para este pedido. Atualize a tela.");
      }
      throw error;
    }
  }

  const user = order.user;
  const address = order.address;
  const secret = process.env.FRENET_WEBHOOK_SECRET?.trim();
  try {
    const created = await createShipment({
      frenetOrderId,
      createdAt: order.createdAt ?? new Date(),
      orderValue: Number(order.subtotal),
      platformShippingPrice: Number(order.shippingCost),
      items: order.items.map((item) => ({
        itemId: item.id,
        productId: item.productId,
        name: item.productName,
        quantity: item.quantity,
        unitPrice: Number(item.unitPrice),
      })),
      recipient: {
        name: address.recipientName || `${user.firstName} ${user.lastName}`,
        document: user.cpfCnpj,
        email: user.email,
        phone: user.phone,
        cep: address.cep,
        street: address.street,
        number: address.number,
        complement: address.complement,
        neighborhood: address.neighborhood,
        city: address.city,
        uf: address.uf,
      },
      box,
      service,
      statusNotificationUrl: secret && origin.startsWith("https://") ? `${origin}/api/frenet/webhook/${secret}` : undefined,
    });
    await prisma.shippingLabel.update({
      where: { id: row.id },
      data: { shipmentId: created.shipmentId, status: created.status || SHIPMENT_STATUS.CREATED, lastError: null },
    });
  } catch (error) {
    if (error instanceof FrenetLabelsError && !error.unknownOutcome) {
      // Recusa definitiva: nada existe na Frenet, então a tentativa some e o mesmo Order.Id fica livre.
      await prisma.shippingLabel.delete({ where: { id: row.id } });
    } else {
      // Sem resposta: a Frenet pode ter criado. Mantém o Order.Id para reenviar o mesmo pedido.
      await prisma.shippingLabel.update({
        where: { id: row.id },
        data: { lastError: "A Frenet não respondeu. Clique em Criar envio de novo: o mesmo pedido é reenviado, sem duplicar." },
      });
    }
    throw error;
  }
  return labelState(orderId);
}

/** Paga o envio com a carteira, conferindo antes saldo e limite. */
export async function payLabel(orderId: string) {
  const order = await loadOrder(orderId);
  const label = activeLabel(order);
  if (!label?.shipmentId) throw new LabelFlowError("Crie o envio antes de pagar.");

  // Confirma a situação real antes de cobrar: um pagamento anterior pode ter passado.
  const state = await getShipment(label.shipmentId);
  if (state.status !== SHIPMENT_STATUS.CREATED && state.status !== SHIPMENT_STATUS.PAYMENT_PENDING) {
    await applyState(label, state);
    throw new LabelFlowError(
      state.status === SHIPMENT_STATUS.PAID || state.status === SHIPMENT_STATUS.POSTED
        ? "Este envio já está pago. Nada foi cobrado de novo."
        : "Este envio não pode mais ser pago."
    );
  }

  const price = state.price || Number(label.price ?? 0);
  const wallet = await getWallet();
  if (wallet.labelLimit <= 0) throw new LabelFlowError("O limite de etiquetas da conta Frenet acabou. Nada foi cobrado.", 402);
  // Pagamento que a carteira não cobre pode deixar o saldo retido: nunca é enviado.
  if (wallet.balance < price) {
    throw new LabelFlowError(`Saldo insuficiente na Frenet (R$ ${wallet.balance.toFixed(2)} para uma etiqueta de R$ ${price.toFixed(2)}). Nada foi cobrado.`, 402);
  }

  try {
    await checkout([label.shipmentId]);
  } catch (error) {
    if (!(error instanceof FrenetLabelsError && error.unknownOutcome)) throw error;
    // Sem resposta no checkout: não repete. A situação real decide.
  }
  const after = await getShipment(label.shipmentId);
  await applyState(label, after);
  if (after.status !== SHIPMENT_STATUS.PAID && after.status !== SHIPMENT_STATUS.POSTED) {
    throw new LabelFlowError("A Frenet não confirmou o pagamento. Clique em Atualizar situação antes de tentar de novo.", 502);
  }
  return labelState(orderId);
}

/** Atualiza a situação pela Frenet (sem cobrança). */
export async function refreshLabel(orderId: string) {
  const order = await loadOrder(orderId);
  const label = activeLabel(order) ?? order.shippingLabels[0];
  if (label?.shipmentId) await applyState(label, await getShipment(label.shipmentId));
  return labelState(orderId);
}

/** Links da etiqueta para imprimir. Não cobra; os links não são guardados. */
export async function printLabel(orderId: string, format: "A4" | "A6") {
  const order = await loadOrder(orderId);
  const label = activeLabel(order);
  if (!label?.shipmentId || (label.status !== SHIPMENT_STATUS.PAID && label.status !== SHIPMENT_STATUS.POSTED)) {
    throw new LabelFlowError("A etiqueta só sai depois do pagamento.");
  }
  const links = await getLabel(label.shipmentId, format);
  // A etiqueta vencida gera outra com novo rastreio: relê a situação.
  await applyState(label, await getShipment(label.shipmentId));
  if (!links.labelUrl) throw new LabelFlowError("A Frenet ainda não liberou a etiqueta. Tente em instantes.", 409);
  return { labelUrl: links.labelUrl, declarationUrl: links.declarationUrl };
}

/** Pago e não postado: cancela (estorno na carteira). Criado e não pago: exclui. */
export async function cancelLabel(orderId: string) {
  const order = await loadOrder(orderId);
  const label = activeLabel(order);
  if (!label) throw new LabelFlowError("Não há envio ativo neste pedido.");
  if (!label.shipmentId) {
    throw new LabelFlowError("Este envio ainda não foi confirmado pela Frenet. Clique em Criar envio para reenviar antes de cancelar.");
  }
  const state = await getShipment(label.shipmentId);
  if (state.status === SHIPMENT_STATUS.POSTED) throw new LabelFlowError("Envio já postado não pode ser cancelado.");
  if (state.status === SHIPMENT_STATUS.PAID) await cancelShipment(label.shipmentId);
  else if (state.status === SHIPMENT_STATUS.CREATED || state.status === SHIPMENT_STATUS.PAYMENT_PENDING) await deleteShipment(label.shipmentId);
  // A situação lida depois decide: a Frenet pode recusar e ainda assim agendar o cancelamento.
  await applyState(label, await getShipment(label.shipmentId));
  return labelState(orderId);
}

/** Grava a situação da Frenet no envio e, na postagem, avisa o cliente uma única vez. */
async function applyState(label: LabelRow, state: Awaited<ReturnType<typeof getShipment>>) {
  if (state.status === null) return;
  const status = state.labelExpired ? SHIPMENT_STATUS.CANCELLED : state.status;
  const posted = status === SHIPMENT_STATUS.POSTED && label.status !== SHIPMENT_STATUS.POSTED;
  await prisma.shippingLabel.update({
    where: { id: label.id },
    data: {
      status,
      price: state.price || undefined,
      trackingCode: state.trackingCode || label.trackingCode,
      trackingUrl: state.trackingUrl || label.trackingUrl,
      postedAt: posted ? new Date() : undefined,
      lastError: null,
    },
  });
  if (posted) await markOrderShipped(label.orderId, state.trackingCode || label.trackingCode || "");
}

/** Webhook de situação: aplica o que a Frenet avisou, relendo o envio para não confiar só no aviso. */
export async function handleStatusNotification(shipmentId: string) {
  const label = await prisma.shippingLabel.findUnique({ where: { shipmentId } });
  if (!label) return false;
  await applyState(label, await getShipment(shipmentId));
  return true;
}

/** Postado: pedido em transporte, rastreio no pedido e e-mail ao cliente. */
async function markOrderShipped(orderId: string, trackingCode: string) {
  const order = await prisma.order.update({
    where: { id: orderId },
    data: { status: "em_transporte", ...(trackingCode ? { trackingCode } : {}), updatedAt: new Date() },
    include: { user: true, address: true },
  });
  if (!trackingCode || !order.user?.email) return;
  const a = order.address;
  try {
    await sendMailerooEmail({
      to: order.user.email,
      subject: `🚚 Pedido #${order.orderNumber} Está a Caminho! - Aura Regenera`,
      html: renderShippingUpdateEmailTemplate({
        customerName: `${order.user.firstName} ${order.user.lastName}`.trim(),
        orderNumber: order.orderNumber,
        trackingCode,
        status: order.status,
        shippingAddress: a
          ? `${a.street}, ${a.number} ${a.complement || ""} - ${a.neighborhood}, ${a.city}/${a.uf} (CEP ${a.cep})`.trim()
          : "Endereço cadastrado na conta",
      }),
    });
  } catch (error) {
    console.error("Erro ao enviar e-mail de postagem:", error);
  }
}
