import { Alerta } from "@/components/ui";
import type { FonteIndisponivel, ObraSemelhante } from "@/lib/tipos";
import { formatarNumero } from "@/lib/formato";
import { descreverOrigemDaReferencia } from "@/lib/pedido";
import { BarraSemelhanca } from "./BarraSemelhanca";

const LIMITE = 3;

function detalhe({ obra }: ObraSemelhante) {
  return [
    obra.area !== null ? `${formatarNumero(obra.area, 0)} m²` : null,
    obra.tipologia,
    obra.ano ? String(obra.ano) : null,
  ].filter(Boolean).join(", ");
}

/** Fonte da busca que não respondeu: aviso explícito, nunca uma lista vazia. */
export function AvisoDeFontes({ fontes }: { fontes: readonly FonteIndisponivel[] }) {
  if (!fontes.length) return null;
  return (
    <Alerta tom="warning" titulo={fontes.length === 1 ? "Uma fonte da busca não respondeu" : "Algumas fontes da busca não responderam"}>
      <ul className="flex flex-col gap-1">
        {fontes.map((f, posicao) => <li key={`${f.fonte}-${posicao}`}>{f.mensagem}</li>)}
      </ul>
      <p className="mt-1 text-sm">As referências podem estar incompletas. Tente de novo em alguns minutos.</p>
    </Alerta>
  );
}

/** Obra da empresa ou modelo do catálogo comum, com a versão. */
export function OrigemDaReferencia({ semelhante }: { semelhante: ObraSemelhante }) {
  const comum = semelhante.origem === "comum";
  return (
    <span className={`inline-block w-fit rounded border px-1.5 text-xs ${comum ? "border-primary text-primary-text" : "border-border-input text-muted"}`}>
      {descreverOrigemDaReferencia(semelhante)}
    </span>
  );
}

/** As obras mais parecidas do resultado, cada uma com a barra de semelhança e a origem. */
export function ObrasParecidas({ semelhantes }: { semelhantes: ObraSemelhante[] }) {
  const mostradas = semelhantes.slice(0, LIMITE);
  if (!mostradas.length) return null;
  return (
    <section aria-label="Obras parecidas" className="rounded-lg border border-border bg-surface px-4">
      <ul className="divide-y divide-border">
        {mostradas.map((s) => (
          <li key={s.obra.id} className="grid gap-1.5 py-3.5">
            <strong className="wrap-anywhere">{s.obra.nome}</strong>
            <OrigemDaReferencia semelhante={s} />
            <BarraSemelhanca nome={s.obra.nome} valor={s.similaridade} />
            <span className="text-sm text-muted wrap-anywhere">{detalhe(s)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
