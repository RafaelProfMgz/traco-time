import type { ReactNode } from "react";
import { NaoIdentificado } from "@/components/ui";
import { TabelaRolavel } from "@/components/TabelaRolavel";
import {
  coberturaDoServico,
  ROTULOS_DA_FONTE,
  ROTULOS_DA_MEDICAO,
  ROTULOS_DO_TIPO,
  rotuloDoMotivo,
  type InsumoCalculado,
  type ServicoCalculado,
} from "@/lib/calculo";
import { textoDaCobertura } from "@/lib/cobertura";
import { formatarData, formatarMoeda, formatarNumeroLivre } from "@/lib/formato";
import { rotuloDaNatureza, ROTULOS_DO_PEDIDO } from "@/lib/pedido";

const celula = "px-3 py-2 align-top";
const cabecalho = "px-3 py-2 text-left text-xs font-semibold text-muted";

const quantidade = (valor: string | null, unidade?: string | null) =>
  valor === null ? <NaoIdentificado /> : (
    <span className="whitespace-nowrap tabular-nums">
      {formatarNumeroLivre(Number(valor), 4)}
      {unidade ? <span className="text-muted"> {unidade}</span> : null}
    </span>
  );

const moeda = (valor: string | null | undefined) =>
  valor === null || valor === undefined ? <NaoIdentificado /> : <span className="tabular-nums">{formatarMoeda(Number(valor))}</span>;

function FonteDoPreco({ preco }: { preco: Pick<InsumoCalculado, "preco_unitario" | "motivo" | "fonte" | "vigencia"> }) {
  if (preco.preco_unitario === null || preco.preco_unitario === undefined) {
    const motivo = rotuloDoMotivo(preco.motivo);
    return <span className="text-warning">Sem preço{motivo ? `: ${motivo}` : ""}</span>;
  }
  return (
    <span className="text-muted">
      {preco.fonte ? ROTULOS_DA_FONTE[preco.fonte] ?? preco.fonte : "Fonte não identificada"}
      {preco.vigencia ? `, vigente desde ${formatarData(preco.vigencia)}` : ""}
    </span>
  );
}

/**
 * Memória de cálculo de um serviço: regra, conta, quantidade calculada e adotada, insumos com preço e fonte,
 * horas e pendências. `precos` falso omite valores, mesmo que tenham vindo.
 */
export function DetalheDoServico({
  servico,
  precos,
  acoes,
  nivelTitulo = 3,
}: {
  servico: ServicoCalculado;
  precos: boolean;
  acoes?: ReactNode;
  nivelTitulo?: 3 | 4;
}) {
  const Titulo = nivelTitulo === 3 ? "h3" : "h4";
  const cobertura = textoDaCobertura(coberturaDoServico(servico));
  const ajustada = servico.ajuste_manual !== null;
  const idTabela = `insumos-${servico.codigo.replace(/[^\w-]/g, "")}`;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <Titulo className="font-semibold wrap-anywhere">
            <span className="font-mono text-sm">{servico.codigo}</span>
            {servico.origem ? <> · {servico.origem.descricao}</> : null}
          </Titulo>
          <p className="text-xs text-muted">
            {servico.origem
              ? `Composição ${servico.origem.origem === "comum" ? "da base comum" : "da empresa"}, versão ${servico.origem.versao}, vigente desde ${formatarData(servico.origem.vigente_desde)}`
              : "Composição não encontrada na data-base"}
            {servico.custo_pela === "composicao" ? " · custo pela composição fechada" : servico.custo_pela === "insumos" ? " · custo pela soma dos insumos" : ""}
          </p>
        </div>
        {precos ? (
          <p className="text-right text-sm">
            <span className="block text-xs text-muted">{cobertura.titulo}</span>
            {cobertura.valor ? <span className="font-semibold tabular-nums">{cobertura.valor}</span> : null}
            <span className={`block text-xs ${cobertura.estado === "completo" ? "text-muted" : "text-warning"}`}>{cobertura.detalhe}</span>
          </p>
        ) : null}
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">Regra</dt>
        <dd className="wrap-anywhere">
          {servico.medicao ? ROTULOS_DA_MEDICAO[servico.medicao] : "Sem regra de medição"}
          {servico.formula ? <span className="text-muted"> · <span className="font-mono text-xs">{servico.formula}</span></span> : null}
        </dd>
        {servico.conta ? (
          <>
            <dt className="text-muted">Conta</dt>
            <dd className="font-mono text-xs wrap-anywhere">{servico.conta}</dd>
          </>
        ) : null}
        {servico.parametros.length ? (
          <>
            <dt className="text-muted">Medidas</dt>
            <dd className="wrap-anywhere">
              {servico.parametros.map((p) => `${ROTULOS_DO_PEDIDO[p.campo]} ${formatarNumeroLivre(Number(p.valor), 4)}${p.unidade ? ` ${p.unidade}` : ""} (${rotuloDaNatureza(p.natureza)})`).join(" · ")}
            </dd>
          </>
        ) : null}
        <dt className="text-muted">Calculada</dt>
        <dd>{quantidade(servico.quantidade_calculada, servico.unidade)}</dd>
        <dt className="text-muted">Adotada</dt>
        <dd className="flex flex-wrap items-baseline gap-x-2">
          {quantidade(servico.quantidade_adotada, servico.unidade)}
          {ajustada ? <span className="text-xs text-warning">ajustada à mão</span> : null}
        </dd>
        {precos && servico.custo_pela === "composicao" ? (
          <>
            <dt className="text-muted">Preço da composição</dt>
            <dd className="flex flex-wrap items-baseline gap-x-2">
              {moeda(servico.preco_composicao?.preco_unitario)}
              {servico.preco_composicao ? <FonteDoPreco preco={servico.preco_composicao} /> : null}
            </dd>
          </>
        ) : null}
        {servico.ajuste_manual ? (
          <>
            <dt className="text-muted">Justificativa</dt>
            <dd className="wrap-anywhere">{servico.ajuste_manual.justificativa}</dd>
          </>
        ) : null}
      </dl>

      {acoes}

      {servico.insumos.length ? (
        <TabelaRolavel idRotulo={idTabela}>
          <table className={`w-full ${precos ? "min-w-[40rem]" : "min-w-[24rem]"} text-sm`}>
            <caption id={idTabela} className="sr-only">Insumos de {servico.codigo}</caption>
            <thead className="bg-surface-muted">
              <tr>
                <th scope="col" className={cabecalho}>Insumo</th>
                <th scope="col" className={`${cabecalho} text-right`}>Quantidade</th>
                {precos ? (
                  <>
                    <th scope="col" className={`${cabecalho} text-right`}>Preço unitário</th>
                    <th scope="col" className={`${cabecalho} text-right`}>Custo</th>
                    <th scope="col" className={cabecalho}>Fonte do preço</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {servico.insumos.map((i) => (
                <tr key={`${i.tipo}|${i.codigo}|${i.unidade}`}>
                  <td className={celula}>
                    <span className="block wrap-anywhere">{i.descricao}</span>
                    <span className="text-xs text-muted">
                      {ROTULOS_DO_TIPO[i.tipo]} · <span className="font-mono">{i.codigo}</span>
                      {servico.custo_pela === "composicao" ? " · para conferência" : ""}
                    </span>
                  </td>
                  <td className={`${celula} text-right`}>{quantidade(i.quantidade, i.unidade)}</td>
                  {precos ? (
                    <>
                      <td className={`${celula} text-right`}>{moeda(i.preco_unitario)}</td>
                      <td className={`${celula} text-right`}>{moeda(i.custo)}</td>
                      <td className={`${celula} text-xs`}><FonteDoPreco preco={i} /></td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </TabelaRolavel>
      ) : (
        <p className="text-sm text-muted">Nenhum insumo calculado para este serviço.</p>
      )}

      {servico.horas_por_especialidade.length ? (
        <p className="text-sm">
          <span className="text-muted">Horas: </span>
          {servico.horas_por_especialidade
            .map((h) => `${h.especialidade ?? "especialidade não informada"} ${formatarNumeroLivre(Number(h.horas), 2)} h`)
            .join(" · ")}
        </p>
      ) : null}

      {servico.pendencias.length ? (
        <ul className="flex flex-col gap-1 border-l-4 border-warning bg-warning-bg px-3 py-2 text-sm">
          {servico.pendencias.map((p, n) => (
            <li key={`${p.tipo}-${n}`} className="wrap-anywhere">
              <span className="font-semibold text-warning">Pendência: </span>
              {p.mensagem}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
