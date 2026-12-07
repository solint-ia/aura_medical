import "server-only";

/**
 * Cliente da API Whitelabel da Frenet (envios, etiquetas e carteira).
 *
 * Regras da Frenet que este módulo respeita:
 * - Os endpoints Whitelabel exigem os dois cabeçalhos: `token` (cliente) e `x-partner-token`.
 * - Não há homologação: tudo roda em produção. Criar um envio NÃO cobra; só o checkout cobra.
 * - Reenviar o mesmo Order.Id devolve o mesmo envio, sem duplicar nem cobrar de novo.
 * - O link da etiqueta carrega credenciais da loja: nunca vai para log, banco ou cliente.
 */

const API_URL = "https://whitelabel.frenet.com.br/v1";
const REQUEST_TIMEOUT_MS = 30_000;

export const SHIPMENT_STATUS = {
  CREATING: 0,
  CREATED: 1,
  PAYMENT_PENDING: 2,
  PAID: 4,
  POSTED: 5,
  CANCELLED: 7,
  DELETED: 9,
} as const;

export const STATUS_LABEL: Record<number, string> = {
  0: "Criando",
  1: "Criado (não pago)",
  2: "Pagamento pendente",
  4: "Pago · etiqueta liberada",
  5: "Postado",
  7: "Cancelado ou vencido",
  9: "Excluído",
};

export class FrenetLabelsError extends Error {
  constructor(
    message: string,
    public readonly status = 502,
    /** Sem resposta: a Frenet pode ter feito a operação mesmo assim. */
    public readonly unknownOutcome = false,
    public readonly code?: number
  ) {
    super(message);
    this.name = "FrenetLabelsError";
  }
}

export interface Box {
  weightGrams: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

export interface QuoteService {
  serviceCode: string;
  serviceName: string;
  carrier: string;
  carrierCode: string;
  price: number;
  deliveryTime: number;
  error: boolean;
  message: string;
}

type Json = Record<string, unknown>;

/** Campo de uma resposta da Frenet, que mistura PascalCase e camelCase. Pure. */
export function field(data: unknown, key: string): unknown {
  if (!data || typeof data !== "object") return undefined;
  const record = data as Json;
  if (key in record) return record[key];
  const lower = key.toLowerCase();
  const match = Object.keys(record).find((k) => k.toLowerCase() === lower);
  return match ? record[match] : undefined;
}

function money(value: unknown): number {
  const parsed = Number(String(value ?? "").replace(",", "."));
  return Number.isFinite(parsed) ? Math.round((parsed + Number.EPSILON) * 100) / 100 : 0;
}

const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");

/** Mensagem legível de um erro da Frenet, sem identificadores internos nem stack trace. Pure. */
export function errorMessage(data: unknown): { message: string; code?: number } {
  const details = field(data, "details") ?? field(field(data, "error"), "details");
  const first = Array.isArray(details) ? details[0] : undefined;
  const code = Number(field(first, "code"));
  const raw = String(field(first, "message") ?? field(data, "message") ?? field(field(data, "error"), "message") ?? "");
  const message = raw
    .replace(/\s*-->[\s\S]*$/, "")
    .replace(/(Detalhes\s+)?identificador:\s*[0-9a-f-]{36}\s*/gi, "")
    .trim();
  if (code === 3000) return { code, message: "Saldo insuficiente na carteira da Frenet. Nada foi cobrado." };
  if (code === 3001) return { code, message: "O limite de etiquetas da conta Frenet acabou. Nada foi cobrado." };
  return { code: Number.isFinite(code) ? code : undefined, message };
}

function credentials() {
  const token = process.env.FRENET_TOKEN?.trim();
  const partner = process.env.FRENET_PARTNER_TOKEN?.trim();
  if (!token || !partner) {
    throw new FrenetLabelsError("Tokens da Frenet para etiquetas não configurados.", 503);
  }
  return { token, partner };
}

async function request(method: string, path: string, body?: unknown, printing?: "A4" | "A6"): Promise<unknown> {
  const { token, partner } = credentials();
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        token,
        "x-partner-token": partner,
        ...(printing ? { "x-printing-format": printing } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    console.error(`Frenet ${method} ${path} sem resposta:`, error instanceof Error ? error.name : error);
    throw new FrenetLabelsError("A Frenet não respondeu a tempo.", 504, true);
  }
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const { message, code } = errorMessage(data);
    // Registra o corpo do erro (sem links de etiqueta), como a Frenet pede para analisar falhas.
    console.error(`Frenet ${method} ${path} HTTP ${response.status}:`, text.slice(0, 2000).replace(/([?&]p=)[^&"\s]+/g, "$1***"));
    throw new FrenetLabelsError(
      message || `A Frenet recusou a operação (HTTP ${response.status}).`,
      response.status >= 500 ? 502 : response.status === 401 || response.status === 403 ? 503 : 422,
      response.status >= 500,
      code
    );
  }
  return data;
}

export async function getWallet() {
  const data = await request("GET", "/wallet");
  const balance = field(data, "balance");
  if (balance === undefined || balance === null) {
    throw new FrenetLabelsError("A Frenet não informou o saldo da carteira.", 502);
  }
  return {
    balance: money(balance),
    blocked: money(field(data, "blockedBalance")),
    labelLimit: Number(field(data, "labelLimit") ?? 0),
  };
}

/** Cotação de uma caixa, ao preço da etiqueta (POST /quotes). `Volumes` aqui é uma lista. */
export async function quoteBox(params: { senderCep: string; recipientCep: string; value: number; box: Box }): Promise<QuoteService[]> {
  const data = await request("POST", "/quotes", {
    SenderZipCode: digits(params.senderCep),
    RecipientZipCode: digits(params.recipientCep),
    RecipientCountry: "BR",
    ShipmentItemValue: money(params.value),
    Volumes: [{ ...volumeOf(params.box), IsFragile: false }],
  });
  return parseQuote(data);
}

/** Serviços de uma resposta de POST /quotes. Pure. */
export function parseQuote(data: unknown): QuoteService[] {
  const list = field(data, "quotations");
  return (Array.isArray(list) ? list : []).map((q) => ({
    serviceCode: String(field(q, "shippingServiceCode") ?? ""),
    serviceName: String(field(q, "shippingServiceName") ?? ""),
    carrier: String(field(q, "carrier") ?? ""),
    carrierCode: String(field(q, "carrierCode") ?? ""),
    price: money(field(q, "shippingPrice") ?? field(q, "platformShippingPrice")),
    deliveryTime: Number(field(q, "deliveryTime") ?? 0) || 0,
    error: Boolean(field(q, "error")),
    message: String(field(q, "msg") ?? ""),
  }));
}

export function volumeOf(box: Box) {
  return {
    Weight: Math.round((box.weightGrams / 1000) * 1000) / 1000,
    Length: Math.ceil(box.lengthCm),
    Height: Math.ceil(box.heightCm),
    Width: Math.ceil(box.widthCm),
  };
}

export interface ShipmentInput {
  frenetOrderId: string;
  createdAt: Date;
  orderValue: number;
  /** Frete cobrado do cliente; a Frenet exige valor maior que zero. */
  platformShippingPrice: number;
  items: { itemId: string; productId: string; name: string; quantity: number; unitPrice: number }[];
  recipient: {
    name: string;
    document: string;
    email: string;
    phone: string;
    cep: string;
    street: string;
    number: string;
    complement?: string | null;
    neighborhood: string;
    city: string;
    uf: string;
  };
  box: Box;
  service: QuoteService;
  statusNotificationUrl?: string;
}

/** Corpo de POST /shipments: sempre uma lista; `Volumes` é um objeto. Pure. */
export function buildShipment(input: ShipmentInput) {
  const value = money(input.orderValue);
  const r = input.recipient;
  return [
    {
      ...(input.statusNotificationUrl ? { StatusNotificationUrl: input.statusNotificationUrl } : {}),
      Order: {
        Id: input.frenetOrderId,
        Value: value,
        Created: input.createdAt.toISOString().replace(/\.\d{3}Z$/, "Z"),
        UseFrenetRegistration: true,
        Items: input.items.map((item) => ({
          ItemId: String(item.itemId),
          ProductId: String(item.productId),
          ProductName: item.name,
          Quantity: item.quantity,
          Price: money(item.unitPrice),
          IsFragile: false,
        })),
        To: {
          Name: r.name.trim(),
          Document: digits(r.document),
          Email: r.email.trim(),
          Phone: digits(r.phone),
          Address: {
            ZipCode: digits(r.cep),
            City: r.city.trim(),
            Street: r.street.trim(),
            AddressNumber: r.number.trim() || "S/N",
            AddressComplement: (r.complement ?? "").trim(),
            AddressQuarter: r.neighborhood.trim(),
            AddressState: r.uf.trim().toUpperCase(),
            Country: "BR",
          },
        },
        // Sem bloco Invoice: a etiqueta sai com declaração de conteúdo.
      },
      Volumes: { ...volumeOf(input.box), Price: value, DeclaredValue: value, OrderItemsId: input.items.map((item) => String(item.itemId)) },
      Quotation: {
        ShippingServiceCode: input.service.serviceCode,
        ShippingServiceName: input.service.serviceName,
        Carrier: input.service.carrier,
        CarrierCode: input.service.carrierCode,
        ShippingPrice: input.service.price,
        PlatformShippingPrice: input.platformShippingPrice > 0 ? money(input.platformShippingPrice) : input.service.price,
        DeliveryTime: input.service.deliveryTime,
        Services: { DeclaredValue: false, ReceiptNotification: false, OwnHand: false },
      },
    },
  ];
}

/** Cria o envio SEM cobrança. Devolve o shipmentId. */
export async function createShipment(input: ShipmentInput): Promise<{ shipmentId: string; status: number }> {
  const data = await request("POST", "/shipments", buildShipment(input));
  const items = field(data, "items");
  const item = Array.isArray(items) ? items[0] : undefined;
  const errors = field(item, "errors");
  if (Array.isArray(errors) && errors.length) {
    const { message, code } = errorMessage({ details: errors });
    throw new FrenetLabelsError(message || "A Frenet recusou os dados do envio. Nada foi cobrado.", 422, false, code);
  }
  const shipmentId = String(field(item, "shipmentId") ?? "");
  if (!shipmentId) {
    const { message } = errorMessage(data);
    throw new FrenetLabelsError(message || "A Frenet não devolveu o envio. Nada foi cobrado.", 502);
  }
  return { shipmentId, status: Number(field(item, "shipmentStatus") ?? SHIPMENT_STATUS.CREATED) };
}

export interface ShipmentState {
  status: number | null;
  price: number;
  trackingCode: string;
  trackingUrl: string;
  labelExpired: boolean;
}

/** Situação real de um envio (GET /shipments/{id}). Pure na leitura. */
export function parseShipment(data: unknown): ShipmentState {
  const status = Number(field(data, "shipmentStatus"));
  const volumes = field(data, "volumes");
  const volume = Array.isArray(volumes) ? volumes[0] : volumes;
  const quotation = field(data, "quotation");
  return {
    status: Number.isFinite(status) ? status : null,
    price: money(field(quotation, "shippingPrice") ?? field(quotation, "platformShippingPrice")),
    trackingCode: String(field(volume, "labelId") ?? "").trim(),
    trackingUrl: String(field(data, "trackingUrl") ?? "").trim(),
    labelExpired: Boolean(field(volume, "labelExpired")),
  };
}

export async function getShipment(shipmentId: string): Promise<ShipmentState> {
  return parseShipment(await request("GET", `/shipments/${encodeURIComponent(shipmentId)}`));
}

/** Paga envios com a carteira. Depois disto, a situação real vem de getShipment. */
export async function checkout(shipmentIds: string[]): Promise<void> {
  const data = await request("POST", "/shipments/checkout", shipmentIds.map((id) => Number(id)));
  const errors = field(data, "errors");
  if (Array.isArray(errors) && errors.length) {
    const { message, code } = errorMessage({ details: errors });
    throw new FrenetLabelsError(message || "A Frenet não concluiu o pagamento.", 422, false, code);
  }
}

/** Links da etiqueta e da declaração. Não cobra; pode ser repetido. Os links não devem ser guardados. */
export async function getLabel(shipmentId: string, format: "A4" | "A6") {
  const data = await request("GET", `/shipments/${encodeURIComponent(shipmentId)}/label`, undefined, format);
  return {
    status: Number(field(data, "shipmentStatus")) || null,
    labelUrl: String(field(data, "labelUrl") ?? ""),
    declarationUrl: String(field(data, "declarationUrl") ?? ""),
    trackingUrl: String(field(data, "trackingUrl") ?? ""),
  };
}

/** Pago e não postado: cancela (o valor volta à carteira). */
export async function cancelShipment(shipmentId: string): Promise<void> {
  await request("POST", `/shipments/${encodeURIComponent(shipmentId)}/cancel`);
}

/** Criado e não pago: exclui. */
export async function deleteShipment(shipmentId: string): Promise<void> {
  await request("DELETE", `/shipments/${encodeURIComponent(shipmentId)}`);
}
