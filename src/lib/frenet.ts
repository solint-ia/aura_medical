import type { ShippingPackage, VerifiedCheckoutItem } from "@/lib/checkoutPricing";

/** Embalagem padrão enquanto o produto não tem medidas reais cadastradas. */
export const DEFAULT_PACKAGE: ShippingPackage = { width: 10, height: 15, length: 20, weight: 0.5 };

const PRODUCTION_API_URL = "https://api.frenet.com.br";
/** Código dos Correios nas respostas da Frenet. */
const CORREIOS_CARRIER_CODE = "COR";
const REQUEST_TIMEOUT_MS = 12_000;

export interface FrenetShippingOption {
  id: string;
  name: string;
  price: number;
  deliveryTime: number;
  company: string;
  logo?: string;
}

export class FrenetError extends Error {
  constructor(message: string, public readonly status = 502) {
    super(message);
    this.name = "FrenetError";
  }
}

function cleanCep(value: string): string {
  return value.replace(/\D/g, "");
}

/** A Frenet devolve valores como texto, com ponto ou vírgula decimal. */
function money(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(String(value).replace(",", "."));
  return Number.isFinite(parsed) && parsed >= 0
    ? Math.round((parsed + Number.EPSILON) * 100) / 100
    : null;
}

/**
 * Calcula o frete apenas com itens previamente resolvidos pelo catálogo do
 * servidor. Cada item vai com as medidas de UMA unidade e a quantidade: a
 * Frenet considera a quantidade, então as medidas não são somadas nem
 * multiplicadas aqui. Só o valor declarado é o total dos produtos.
 */
export async function calculateFrenetShipping(
  destinationCep: string,
  items: VerifiedCheckoutItem[]
): Promise<FrenetShippingOption[]> {
  const destination = cleanCep(destinationCep);
  const origin = cleanCep(
    process.env.FRENET_CEP_ORIGEM || process.env.MELHOR_ENVIO_CEP_ORIGEM || ""
  );
  const token = process.env.FRENET_TOKEN?.trim();
  const configuredUrl = (process.env.FRENET_API_URL || PRODUCTION_API_URL)
    .trim()
    .replace(/\/+$/, "");

  if (destination.length !== 8) {
    throw new FrenetError("CEP de destino inválido.", 400);
  }
  if (origin.length !== 8) {
    throw new FrenetError("CEP de origem da Frenet não configurado.", 503);
  }
  if (!token) {
    throw new FrenetError("Token da Frenet não configurado.", 503);
  }

  const hasTestItem = items.some(
    (item) => item.id === "teste-pix" || item.id === "teste-cartao"
  );
  if (hasTestItem) {
    return [
      {
        id: "frete-gratis-teste",
        name: "Frete Grátis (Protocolo de Teste)",
        price: 0,
        deliveryTime: 1,
        company: "Aura Regenera",
      },
    ];
  }

  const invoiceValue = items.reduce((total, item) => total + item.unitPrice * item.quantity, 0);
  const payload = {
    SellerCEP: origin,
    RecipientCEP: destination,
    ShipmentInvoiceValue: Math.round((invoiceValue + Number.EPSILON) * 100) / 100,
    RecipientCountry: "BR",
    ShippingItemArray: items.map((item) => {
      const box = item.package ?? DEFAULT_PACKAGE;
      return {
        SKU: item.skuCode,
        // Centímetros inteiros; arredondar para cima nunca subdimensiona.
        Width: Math.ceil(box.width),
        Height: Math.ceil(box.height),
        Length: Math.ceil(box.length),
        Weight: box.weight,
        Quantity: item.quantity,
      };
    }),
  };

  let response: Response;
  try {
    response = await fetch(`${configuredUrl}/shipping/quote`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        token,
      },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("Falha de comunicação com a Frenet:", error);
    throw new FrenetError("Não foi possível consultar a Frenet.");
  }

  const data = (await response.json().catch(() => null)) as
    | { ShippingSevicesArray?: unknown; Message?: unknown }
    | null;
  // "Sevices" (sem o r) é a grafia da própria API.
  const services = data?.ShippingSevicesArray;
  if (!response.ok || !Array.isArray(services)) {
    const apiMessage = data?.Message ? String(data.Message) : "";
    throw new FrenetError(
      apiMessage || `A Frenet recusou a cotação (HTTP ${response.status}).`,
      response.status >= 400 && response.status < 500 ? response.status : 502
    );
  }

  const options = services
    .filter((raw): raw is Record<string, unknown> => Boolean(raw && typeof raw === "object"))
    .filter((raw) => !raw.Error || String(raw.Error).toLowerCase() === "false")
    .map<FrenetShippingOption | null>((raw) => {
      // A loja envia só pelos Correios. O pagamento recalcula o frete por esta
      // mesma função, então um id de outra transportadora é recusado no checkout.
      const isCorreios =
        String(raw.CarrierCode ?? "").trim().toUpperCase() === CORREIOS_CARRIER_CODE ||
        String(raw.Carrier ?? "").trim().toLowerCase() === "correios";
      if (!isCorreios) return null;
      const price = money(raw.ShippingPrice);
      const deliveryTime = Number(raw.DeliveryTime);

      if (
        !raw.ServiceCode ||
        !raw.ServiceDescription ||
        price === null ||
        !Number.isFinite(deliveryTime) ||
        deliveryTime < 0
      ) {
        return null;
      }

      const companyName = String(raw.Carrier || "Correios");
      return {
        // O código do serviço é estável entre cotações: o pagamento reencontra a opção.
        id: String(raw.ServiceCode),
        name: `${String(raw.ServiceDescription)} (${companyName})`,
        price,
        deliveryTime: Math.ceil(deliveryTime),
        company: companyName,
      };
    })
    .filter((option): option is FrenetShippingOption => option !== null)
    .sort((a, b) => a.price - b.price || a.deliveryTime - b.deliveryTime);

  if (options.length === 0) {
    throw new FrenetError(
      "Os Correios não atendem este CEP para os produtos selecionados.",
      422
    );
  }

  return options;
}
