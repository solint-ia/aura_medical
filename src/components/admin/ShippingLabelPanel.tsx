"use client";

import { useCallback, useEffect, useState } from "react";
import { formatBRL } from "@/lib/format";
import { inputClass } from "./AdminUi";
import { gramsToKgInput, kgInputToGrams } from "./weight";

interface Box {
  weightGrams: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

interface Label {
  id: string;
  shipmentId: string | null;
  status: number;
  serviceCode: string;
  serviceName: string;
  price: number | null;
  deliveryTime: number | null;
  box: Box;
  trackingCode: string | null;
  trackingUrl: string | null;
  lastError: string | null;
}

interface LabelState {
  orderNumber: string;
  shippingMethod: string;
  shippingCost: number;
  active: Label | null;
  suggestedBox: Box & { fromDefault: boolean };
  configured: boolean;
}

interface Service {
  serviceCode: string;
  serviceName: string;
  price: number;
  deliveryTime: number;
  error: boolean;
  message: string;
}

interface Preview {
  services: Service[];
  selectedCode: string | null;
  wallet: { balance: number; blocked: number; labelLimit: number };
}

const STATUS_TEXT: Record<number, string> = {
  0: "Aguardando confirmação da Frenet",
  1: "Envio criado · ainda não pago",
  2: "Pagamento pendente",
  4: "Pago · etiqueta liberada",
  5: "Postado",
};

const button = "rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-50";
const primary = `${button} bg-action text-action-fg`;
const outline = `${button} border border-content/15`;
const danger = `${button} border border-red-500/30 text-red-600 dark:text-red-400`;

export function ShippingLabelPanel({
  orderId,
  authToken,
  onChanged,
}: {
  orderId: string;
  authToken: string;
  onChanged: () => void;
}) {
  const [state, setState] = useState<LabelState | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [serviceCode, setServiceCode] = useState("");
  const [box, setBox] = useState({ weightKg: "", lengthCm: "", widthCm: "", heightCm: "" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<"" | "pay" | "cancel">("");

  const call = useCallback(
    async (payload?: Record<string, unknown>) => {
      const response = await fetch(`/api/admin/orders/${orderId}/label`, {
        method: payload ? "POST" : "GET",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      const data = await response.json().catch(() => ({ error: "Resposta inválida do servidor." }));
      if (!response.ok) throw new Error(data.error || "Falha na operação.");
      return data;
    },
    [orderId, authToken],
  );

  const apply = useCallback((data: LabelState) => {
    setState(data);
    const source = data.active?.box ?? data.suggestedBox;
    setBox({
      weightKg: gramsToKgInput(source.weightGrams),
      lengthCm: String(source.lengthCm),
      widthCm: String(source.widthCm),
      heightCm: String(source.heightCm),
    });
  }, []);

  useEffect(() => {
    call()
      .then(apply)
      .catch((err: Error) => setError(err.message));
  }, [call, apply]);

  const boxPayload = () => ({
    weightGrams: kgInputToGrams(box.weightKg) ?? 0,
    lengthCm: Number(box.lengthCm.replace(",", ".")),
    widthCm: Number(box.widthCm.replace(",", ".")),
    heightCm: Number(box.heightCm.replace(",", ".")),
  });

  async function run(name: string, payload: Record<string, unknown>, after?: (data: never) => void) {
    setBusy(name);
    setError("");
    setConfirming("");
    try {
      const data = await call(payload);
      if (after) after(data as never);
      else {
        apply(data);
        onChanged();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha na operação.");
      // A situação pode ter mudado mesmo com erro (ex.: tentativa sem resposta).
      call().then(apply).catch(() => {});
    } finally {
      setBusy("");
    }
  }

  function changeBox(key: keyof typeof box, value: string) {
    setBox((current) => ({ ...current, [key]: value }));
    setPreview(null);
  }

  async function print(format: "A4" | "A6") {
    // Abre a aba já no clique, para o navegador não bloquear o pop-up.
    const tab = window.open("", "_blank");
    let opened = false;
    await run(`print-${format}`, { action: "print", format }, (data: { labelUrl: string }) => {
      if (tab) {
        tab.opener = null;
        tab.location.href = data.labelUrl;
        opened = true;
      }
    });
    if (!opened) tab?.close();
  }

  if (!state) {
    return <p className="text-sm text-content/60">{error || "Carregando…"}</p>;
  }
  if (!state.configured) {
    return <p className="text-sm text-red-600">Tokens da Frenet para etiquetas não configurados no servidor.</p>;
  }

  const label = state.active;
  const selected = preview?.services.find((service) => service.serviceCode === serviceCode);
  const editable = !label || label.status === 0;

  return (
    <div className="space-y-4 text-sm">
      <p className="text-content/65">
        Frete escolhido pelo cliente: <strong>{state.shippingMethod}</strong> ({formatBRL(state.shippingCost)})
      </p>

      {label ? (
        <div className="rounded-xl border border-content/12 p-3">
          <p className="font-semibold">{STATUS_TEXT[label.status] ?? `Situação ${label.status}`}</p>
          <p className="text-content/65">
            {label.serviceName}
            {label.price !== null ? ` · etiqueta ${formatBRL(label.price)}` : ""}
            {label.shipmentId ? ` · envio ${label.shipmentId}` : ""}
          </p>
          {label.trackingCode ? (
            <p className="font-mono text-xs">
              Rastreio: <strong>{label.trackingCode}</strong>
              {label.status === 4 ? " (o cliente recebe o e-mail na postagem)" : ""}
            </p>
          ) : null}
          {label.lastError ? <p className="mt-1 text-amber-700 dark:text-amber-300">{label.lastError}</p> : null}
        </div>
      ) : null}

      {editable ? (
        <>
          <fieldset className="space-y-2">
            <legend className="font-semibold">Caixa pronta para envio</legend>
            {state.suggestedBox.fromDefault && !label ? (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Algum item não tem medidas cadastradas: os valores abaixo usam a embalagem padrão. Confira a caixa real.
              </p>
            ) : null}
            <div className="grid grid-cols-4 gap-2">
              {(
                [
                  ["weightKg", "Peso (kg)"],
                  ["lengthCm", "Compr. (cm)"],
                  ["widthCm", "Largura (cm)"],
                  ["heightCm", "Altura (cm)"],
                ] as const
              ).map(([key, text]) => (
                <label key={key} className="text-xs">
                  {text}
                  <input
                    inputMode="decimal"
                    value={box[key]}
                    onChange={(event) => changeBox(key, event.target.value)}
                    className={`mt-1 ${inputClass}`}
                  />
                </label>
              ))}
            </div>
          </fieldset>

          <button
            type="button"
            className={outline}
            disabled={Boolean(busy)}
            onClick={() =>
              void run("preview", { action: "preview", box: boxPayload() }, (data: Preview) => {
                setPreview(data);
                setServiceCode(data.selectedCode ?? "");
              })
            }
          >
            {busy === "preview" ? "Calculando…" : "Calcular etiqueta"}
          </button>

          {preview ? (
            <div className="space-y-2">
              <p className="text-xs text-content/60">
                Saldo Frenet: <strong>{formatBRL(preview.wallet.balance)}</strong>
                {preview.wallet.blocked > 0 ? ` · bloqueado ${formatBRL(preview.wallet.blocked)}` : ""} · etiquetas disponíveis:{" "}
                {preview.wallet.labelLimit}
              </p>
              {preview.services.map((service) => (
                <label key={service.serviceCode} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="service"
                    disabled={service.error}
                    checked={serviceCode === service.serviceCode}
                    onChange={() => setServiceCode(service.serviceCode)}
                  />
                  <span className={service.error ? "text-content/40" : ""}>
                    {service.serviceName} · {service.error ? service.message || "indisponível" : `${formatBRL(service.price)} · ${service.deliveryTime} dias`}
                    {service.serviceCode === preview.selectedCode ? " (escolhido pelo cliente)" : ""}
                  </span>
                </label>
              ))}
              <button
                type="button"
                className={primary}
                disabled={Boolean(busy) || !selected}
                onClick={() => void run("create", { action: "create", box: boxPayload(), serviceCode })}
              >
                {busy === "create" ? "Criando…" : "Criar envio (sem cobrança)"}
              </button>
            </div>
          ) : null}
        </>
      ) : null}

      {label && (label.status === 1 || label.status === 2) ? (
        confirming === "pay" ? (
          <div className="rounded-xl bg-raised p-3">
            <p>
              Pagar {label.price !== null ? formatBRL(label.price) : "a etiqueta"} com o saldo da Frenet?
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" className={primary} disabled={Boolean(busy)} onClick={() => void run("pay", { action: "pay" })}>
                {busy === "pay" ? "Pagando…" : "Confirmar pagamento"}
              </button>
              <button type="button" className={outline} onClick={() => setConfirming("")}>
                Voltar
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={Boolean(busy)} onClick={() => setConfirming("pay")}>
              Pagar e emitir
            </button>
            <button type="button" className={danger} disabled={Boolean(busy)} onClick={() => setConfirming("cancel")}>
              Excluir envio
            </button>
          </div>
        )
      ) : null}

      {label && label.status === 4 ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primary} disabled={Boolean(busy)} onClick={() => void print("A4")}>
            Imprimir A4
          </button>
          <button type="button" className={primary} disabled={Boolean(busy)} onClick={() => void print("A6")}>
            Imprimir 10×15
          </button>
          <button type="button" className={danger} disabled={Boolean(busy)} onClick={() => setConfirming("cancel")}>
            Cancelar etiqueta
          </button>
        </div>
      ) : null}

      {confirming === "cancel" && label ? (
        <div className="rounded-xl bg-raised p-3">
          <p>
            {label.status === 4
              ? "Cancelar a etiqueta paga? O valor volta para a carteira da Frenet."
              : "Excluir o envio ainda não pago?"}
          </p>
          <div className="mt-2 flex gap-2">
            <button type="button" className={danger} disabled={Boolean(busy)} onClick={() => void run("cancel", { action: "cancel" })}>
              {busy === "cancel" ? "Enviando…" : "Confirmar"}
            </button>
            <button type="button" className={outline} onClick={() => setConfirming("")}>
              Voltar
            </button>
          </div>
        </div>
      ) : null}

      {label?.shipmentId ? (
        <button type="button" className={outline} disabled={Boolean(busy)} onClick={() => void run("refresh", { action: "refresh" })}>
          {busy === "refresh" ? "Atualizando…" : "Atualizar situação"}
        </button>
      ) : null}

      {error ? <p className="text-red-600 dark:text-red-400">{error}</p> : null}
    </div>
  );
}
