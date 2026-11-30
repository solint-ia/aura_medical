/**
 * Ampolas marcadas com `requiresProtocol` só são vendidas avulsas quando o
 * comprador leva junto um protocolo que as contém ou já comprou antes um
 * protocolo com elas (ou a própria ampola, que só pôde sair pela mesma regra).
 */

export interface RestrictedProduct {
  productId: string;
  name: string;
  slug: string;
  /** Protocolos publicados que contêm a ampola, para indicar o caminho ao cliente. */
  protocols: { name: string; slug: string }[];
}

export interface ProtocolRequirementInput {
  /** Ampolas restritas presentes no carrinho. */
  restricted: RestrictedProduct[];
  /** Produtos que entram no carrinho como parte de algum protocolo. */
  coveredByCart: Iterable<string>;
  /** Produtos já comprados pelo cliente, avulsos ou dentro de um protocolo. */
  ownedBefore: Iterable<string>;
}

export function findProtocolRequirementViolations({ restricted, coveredByCart, ownedBefore }: ProtocolRequirementInput): RestrictedProduct[] {
  const allowed = new Set([...coveredByCart, ...ownedBefore]);
  const seen = new Set<string>();
  return restricted.filter((product) => {
    if (allowed.has(product.productId) || seen.has(product.productId)) return false;
    seen.add(product.productId);
    return true;
  });
}

function joinNames(names: string[], conjunction: "e" | "ou") {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} ${conjunction} ${names[names.length - 1]}`;
}

export function protocolRequirementMessage(violations: RestrictedProduct[]): string {
  if (!violations.length) return "";
  const [first] = violations;
  const subject = violations.length === 1 ? first.name : joinNames(violations.map((entry) => entry.name), "e");
  const protocols = [...new Map(violations.flatMap((entry) => entry.protocols).map((protocol) => [protocol.slug, protocol.name])).values()];
  const verb = violations.length === 1 ? "é vendida" : "são vendidas";
  const path = protocols.length ? ` Adicione ${joinNames(protocols, "ou")} ao carrinho para liberar a compra.` : "";
  return `${subject} ${verb} avulsa${violations.length === 1 ? "" : "s"} apenas junto de um protocolo que a${violations.length === 1 ? "" : "s"} contenha ou para quem já comprou esse protocolo antes.${path}`;
}
