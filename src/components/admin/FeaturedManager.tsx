"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, ArrowRight, GripVertical, Plus, Search, Shuffle, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { FEATURED_LIMIT } from "@/lib/validation/catalog";
import { assetUrl, type AdminAsset } from "./assetUrl";
import { SaveBar, StatusBadge, inputClass } from "./AdminUi";
import { formErrorMessage } from "./formErrors";

type Kind = "product" | "protocol";
interface Entry {
  kind: Kind;
  id: string;
  slug: string;
  name: string;
  lineName: string;
  status: string;
  image: AdminAsset | null;
  price: number | null;
  showsOnHome: boolean;
}
interface Board { featured: Entry[]; candidates: Entry[] }

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const KIND_LABEL: Record<Kind, string> = { product: "Produto", protocol: "Protocolo" };
const FILTERS = [
  ["all", "Todos"],
  ["product", "Produtos"],
  ["protocol", "Protocolos"],
] as const;

const keyOf = (entry: Pick<Entry, "kind" | "id">) => `${entry.kind}:${entry.id}`;
const sameOrder = (a: Pick<Entry, "kind" | "id">[], b: Pick<Entry, "kind" | "id">[]) => a.length === b.length && a.every((entry, index) => keyOf(entry) === keyOf(b[index]));

/**
 * Vitrine da home montada como o cliente a vê: seis vagas na ordem do site.
 * Produtos e protocolos dividem as mesmas vagas; vaga vazia recebe o rodízio
 * diário de produtos.
 */
export function FeaturedManager() {
  const { authToken } = useAuth();
  const [board, setBoard] = useState<Board | null>(null);
  const [slots, setSlots] = useState<Entry[]>([]);
  const [state, setState] = useState<"saved" | "dirty" | "saving" | "conflict">("saved");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const [dragging, setDragging] = useState<number | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/catalog/featured", { headers: { Authorization: `Bearer ${authToken}` } });
    const data = await response.json();
    if (!response.ok) throw new Error(formErrorMessage(data, "Não foi possível carregar os destaques."));
    return data as Board;
  }, [authToken]);

  useEffect(() => {
    if (!authToken) return;
    load()
      .then((data) => {
        setBoard(data);
        setSlots(data.featured);
      })
      .catch((reason: Error) => setError(reason.message));
  }, [authToken, load]);

  const chosen = useMemo(() => new Set(slots.map(keyOf)), [slots]);
  const full = slots.length >= FEATURED_LIMIT;
  const candidates = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("pt-BR");
    return (board?.candidates ?? []).filter(
      (entry) =>
        !chosen.has(keyOf(entry)) &&
        entry.status !== "ARCHIVED" &&
        (filter === "all" || entry.kind === filter) &&
        `${entry.name} ${entry.slug} ${entry.lineName}`.toLocaleLowerCase("pt-BR").includes(needle),
    );
  }, [board, chosen, filter, query]);

  function update(next: Entry[]) {
    setSlots(next);
    setMessage("");
    setState(board && sameOrder(next, board.featured) ? "saved" : "dirty");
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= slots.length || from === to) return;
    const next = [...slots];
    const [entry] = next.splice(from, 1);
    next.splice(to, 0, entry);
    update(next);
  }

  async function save() {
    if (state === "saving") return;
    setState("saving");
    setMessage("");
    const items = slots.map(({ kind, id }) => ({ kind, id }));
    try {
      const response = await fetch("/api/admin/catalog/featured", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ items }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(formErrorMessage(data, "Não foi possível salvar os destaques."));
      setBoard(data);
      setSlots(data.featured);
      setState("saved");
      setMessage("Destaques salvos. A home já mostra a nova ordem.");
    } catch (reason) {
      // Resposta perdida não é falha: relê e confere se a ordem enviada foi gravada.
      try {
        const fresh = await load();
        if (sameOrder(items, fresh.featured)) {
          setBoard(fresh);
          setSlots(fresh.featured);
          setState("saved");
          setMessage("Destaques salvos. A home já mostra a nova ordem.");
          return;
        }
      } catch {}
      setState("dirty");
      setMessage(reason instanceof Error ? reason.message : "Não foi possível salvar os destaques.");
    }
  }

  return (
    <section>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs tracking-[.18em] text-accent uppercase">Home</p>
          <h1 className="mt-1 font-display text-4xl font-semibold">Destaques</h1>
          <p className="mt-2 max-w-2xl text-sm text-content/60">
            Monte a vitrine da página inicial com produtos e protocolos. A ordem das vagas é a ordem do site; arraste um card ou use as setas para mudar a posição.
          </p>
        </div>
        <Link href="/" target="_blank" className="rounded-full border border-content/15 px-4 py-2 text-sm font-semibold hover:border-content/35">
          Ver a home
        </Link>
      </div>

      {error ? (
        <p role="alert" className="rounded-xl bg-red-500/10 p-4 text-red-700">
          {error}
        </p>
      ) : null}

      {!board && !error ? <p className="py-16 text-center text-sm text-content/55">Carregando…</p> : null}

      {board ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="rounded-[32px] border border-content/10 bg-card p-5 md:p-6">
            <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-xl font-semibold">Vitrine da home</h2>
              <p className="font-mono text-xs text-content/55">
                {slots.length} de {FEATURED_LIMIT} vagas escolhidas
              </p>
            </div>
            <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: FEATURED_LIMIT }, (_, index) => {
                const entry = slots[index];
                if (!entry) {
                  return (
                    <li key={`empty-${index}`} className="flex min-h-[260px] flex-col items-center justify-center gap-2 rounded-[24px] border-2 border-dashed border-content/12 p-5 text-center">
                      <span className="font-mono text-xs font-semibold text-content/40">{String(index + 1).padStart(2, "0")}</span>
                      <Shuffle className="h-5 w-5 text-content/30" aria-hidden />
                      <p className="text-sm font-semibold text-content/55">Vaga automática</p>
                      <p className="text-xs text-content/45">Recebe um produto do rodízio diário.</p>
                    </li>
                  );
                }
                return (
                  <li
                    key={keyOf(entry)}
                    draggable
                    onDragStart={(event) => {
                      setDragging(index);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", String(index));
                    }}
                    onDragEnd={() => setDragging(null)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      move(Number(event.dataTransfer.getData("text/plain")), index);
                      setDragging(null);
                    }}
                    className={`group relative flex flex-col overflow-hidden rounded-[24px] border-2 bg-canvas transition ${dragging === index ? "border-accent opacity-60" : "border-content/12 hover:border-content/25"}`}
                  >
                    <SlotPreview entry={entry} position={index + 1} />
                    <div className="flex flex-1 flex-col p-4">
                      <p className="font-mono text-[10px] tracking-[.16em] text-accent uppercase">
                        {entry.lineName} · {KIND_LABEL[entry.kind]}
                      </p>
                      <h3 className="mt-1 line-clamp-2 font-display text-base leading-snug font-semibold">{entry.name}</h3>
                      {!entry.showsOnHome ? (
                        <p className="mt-2 flex items-start gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
                          Fora da home até ser publicado e ter preço ativo.
                        </p>
                      ) : null}
                      <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                        <div className="flex gap-1">
                          <IconButton label={`Mover ${entry.name} para antes`} disabled={index === 0} onClick={() => move(index, index - 1)}>
                            <ArrowLeft className="h-4 w-4" />
                          </IconButton>
                          <IconButton label={`Mover ${entry.name} para depois`} disabled={index === slots.length - 1} onClick={() => move(index, index + 1)}>
                            <ArrowRight className="h-4 w-4" />
                          </IconButton>
                        </div>
                        <IconButton label={`Tirar ${entry.name} dos destaques`} onClick={() => update(slots.filter((_, position) => position !== index))}>
                          <X className="h-4 w-4" />
                        </IconButton>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>

          <aside className="flex max-h-[calc(100vh-8rem)] flex-col rounded-[32px] border border-content/10 bg-card p-5 xl:sticky xl:top-6">
            <h2 className="font-display text-xl font-semibold">Adicionar à vitrine</h2>
            <p className="mt-1 text-xs text-content/55">{full ? "As seis vagas estão ocupadas. Tire um item para adicionar outro." : "O item entra na próxima vaga livre."}</p>
            <label className="relative mt-4">
              <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-content/40" aria-hidden />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar produto ou protocolo…" className={`${inputClass} pl-9`} />
            </label>
            <div className="mt-3 flex gap-1 rounded-full bg-raised p-1" role="group" aria-label="Filtrar por tipo">
              {FILTERS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                  className={`flex-1 rounded-full px-3 py-1.5 text-xs font-semibold transition ${filter === value ? "bg-card text-content shadow-sm" : "text-content/55 hover:text-content"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <ul className="-mx-2 mt-3 flex-1 space-y-1 overflow-y-auto px-2">
              {candidates.map((entry) => (
                <li key={keyOf(entry)} className="flex items-center gap-3 rounded-2xl p-2 hover:bg-raised">
                  <Thumb entry={entry} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{entry.name}</p>
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-content/55">
                      <span>{KIND_LABEL[entry.kind]} · {entry.lineName}</span>
                      {entry.status !== "PUBLISHED" ? <StatusBadge status={entry.status} /> : null}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={full}
                    onClick={() => update([...slots, entry])}
                    aria-label={`Adicionar ${entry.name} aos destaques`}
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-content/15 hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </li>
              ))}
              {!candidates.length ? <li className="py-10 text-center text-sm text-content/50">Nenhum item encontrado.</li> : null}
            </ul>
          </aside>
        </div>
      ) : null}

      {message ? (
        <p role="status" className={`mt-4 text-sm ${state === "saved" ? "text-emerald-700 dark:text-emerald-300" : "text-red-600"}`}>
          {message}
        </p>
      ) : null}
      {board ? <SaveBar state={state} onSave={save} disabled={state === "saved"} /> : null}
    </section>
  );
}

function SlotPreview({ entry, position }: { entry: Entry; position: number }) {
  const url = assetUrl(entry.image);
  return (
    <div className="relative aspect-[4/3] cursor-grab bg-raised active:cursor-grabbing">
      {url ? <Image src={url} alt="" fill sizes="(max-width: 640px) 90vw, 25vw" className={entry.kind === "product" ? "object-contain p-5" : "object-cover"} /> : <span className="absolute inset-0 grid place-items-center font-mono text-[10px] tracking-wider text-content/35 uppercase">Sem imagem</span>}
      <span className="absolute top-3 left-3 grid h-8 min-w-8 place-items-center rounded-full bg-panel/85 px-2 font-mono text-xs font-bold text-on-panel backdrop-blur">{String(position).padStart(2, "0")}</span>
      <GripVertical className="absolute top-3 right-3 h-5 w-5 text-content/40" aria-hidden />
      {entry.price !== null ? <span className="absolute right-3 bottom-3 rounded-full bg-card/90 px-2.5 py-1 font-mono text-[10px] font-semibold">{BRL.format(entry.price)}</span> : null}
    </div>
  );
}

function Thumb({ entry }: { entry: Entry }) {
  const url = assetUrl(entry.image);
  return (
    <span className="relative h-12 w-12 shrink-0 overflow-hidden rounded-[14px] bg-raised">
      {url ? <Image src={url} alt="" fill sizes="48px" className={entry.kind === "product" ? "object-contain p-1" : "object-cover"} /> : null}
    </span>
  );
}

function IconButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-8 w-8 place-items-center rounded-full border border-content/15 hover:border-content/40 disabled:cursor-not-allowed disabled:opacity-30"
    >
      {children}
    </button>
  );
}
