import type { Ator } from "../../empresa/application/empresa.service";
import {
  ReferenciaSinapiAusente, REGIMES, UFS,
  type ComposicaoAberta, type ParametrosCodigos, type ParametrosComposicao, type Regime, type ResultadoBusca, type Uf,
} from "../../sinapi/sinapi.module";
import {
  codigoDaLinha, codigoSinapiDaLinha, dataValida, descricaoDaLinha, fontesDaPolitica, MAXIMO_LINHAS, resolverLinha, semValores,
  type CandidatoDePreco, type ConsultaSinapi, type FontePreco, type ItemAnalitico, type LinhaParaPrecificar, type PedidoDePrecos,
  type PrecosDasLinhas,
} from "../domain/preco-por-linha";
import type { PoliticaDaEmpresa } from "../domain/politica-preco";
import type { SessaoEmpresa } from "./precos.service";

export const PERMISSAO_RESOLVER_PRECOS = "orcamento:criar";

export interface FiltroCandidatos {
  fontes: FontePreco[];
  codigos: string[];
  /** Descrições já normalizadas (`normalizarTexto`). */
  descricoes: string[];
  fornecedores: readonly string[] | null;
}

export interface PrecoPorLinhaTransacao {
  /** Preços revisados da empresa da transação que casam com algum código ou descrição, em qualquer unidade e vigência. */
  candidatos(filtro: FiltroCandidatos): Promise<CandidatoDePreco[]>;
  /** Política salva da empresa, ou a padrão. Vale quando o pedido não traz `fontes` (ordem) nem `fornecedores` (preferido). */
  politica(): Promise<PoliticaDaEmpresa>;
}

export interface PrecoPorLinhaRepositorio {
  transacao<T>(
    ator: Ator, empresa: string | undefined, permissao: string,
    executar: (tx: PrecoPorLinhaTransacao, sessao: SessaoEmpresa) => Promise<T>,
  ): Promise<T>;
}

/** O que o resolvedor usa da leitura pública do SINAPI (`SinapiPublica`). */
export interface FonteSinapi {
  consultarCodigos(parametros: ParametrosCodigos): Promise<ResultadoBusca>;
  abrirComposicao(parametros: ParametrosComposicao): Promise<ComposicaoAberta | null>;
}

interface PedidoSinapi {
  uf: Uf;
  regime: Regime;
  mes: string;
  analitico: boolean;
}

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

function validarSinapi(pedido: PedidoDePrecos): PedidoSinapi {
  const p = pedido.sinapi;
  if (!p) throw new RangeError("a fonte sinapi exige sinapi.uf e sinapi.regime");
  const uf = typeof p.uf === "string" ? p.uf.trim().toUpperCase() : "";
  if (!(UFS as readonly string[]).includes(uf)) throw new RangeError("sinapi.uf inválida");
  const regime = typeof p.regime === "string" ? p.regime.trim() : "";
  if (!(REGIMES as readonly string[]).includes(regime)) throw new RangeError("sinapi.regime deve ser desonerado ou nao_desonerado");
  const mesBase = pedido.data_base.slice(0, 7);
  const mes = p.mes === undefined ? mesBase : typeof p.mes === "string" && MES.test(p.mes) ? p.mes : null;
  if (mes === null) throw new RangeError("sinapi.mes deve estar no formato AAAA-MM");
  if (mes > mesBase) throw new RangeError("sinapi.mes não pode ser posterior ao mês da data-base");
  if (p.analitico !== undefined && typeof p.analitico !== "boolean") throw new RangeError("sinapi.analitico deve ser booleano");
  return { uf: uf as Uf, regime: regime as Regime, mes, analitico: p.analitico === true };
}

export class PrecoPorLinhaService {
  constructor(private readonly repositorio: PrecoPorLinhaRepositorio, private readonly sinapi: FonteSinapi) {}

  /**
   * Preço de cada linha na empresa da transação (RLS). Pedido malformado é erro do chamador (`RangeError`).
   * O SINAPI é dado público, lido depois de autorizar o ator; falha dele é erro, nunca linha sem preço.
   */
  async resolver(ator: Ator, empresa: string | undefined, pedido: PedidoDePrecos, paraGravar = false): Promise<PrecosDasLinhas> {
    if (!dataValida(pedido.data_base)) throw new RangeError("data_base deve ser uma data AAAA-MM-DD");
    if (pedido.linhas.length > MAXIMO_LINHAS) throw new RangeError(`no máximo ${MAXIMO_LINHAS} linhas por pedido`);
    const pedidas = pedido.fontes ? fontesDaPolitica(pedido) : null;
    if (pedidas?.includes("sinapi")) validarSinapi(pedido);
    const { candidatos, podeVer, fontes, preferido } = await this.repositorio.transacao(ator, empresa, PERMISSAO_RESOLVER_PRECOS,
      async (tx, sessao) => {
        const politica = await tx.politica();
        const fontes = pedidas ?? politica.fontes;
        const privadas = fontes.filter((f) => f === "tabela_propria" || f === "fornecedor");
        const codigos = pedido.linhas.map(codigoDaLinha).filter((c): c is string => c !== null);
        const descricoes = pedido.linhas.map(descricaoDaLinha).filter((d): d is string => d !== null);
        const candidatos = privadas.length && (codigos.length || descricoes.length)
          ? await tx.candidatos({ fontes: privadas, codigos: [...new Set(codigos)], descricoes: [...new Set(descricoes)],
            fornecedores: pedido.fornecedores ?? null })
          : [];
        return {
          candidatos, podeVer: sessao.permissoes.includes("preco:ver"), fontes,
          preferido: pedido.fornecedores ? null : politica.fornecedor_preferido?.id ?? null,
        };
      });
    const sinapi = fontes.includes("sinapi") && (pedidas || pedido.sinapi)
      ? await this.consultarSinapi(validarSinapi(pedido), pedido.linhas) : null;
    const linhas = pedido.linhas.map((linha) =>
      resolverLinha(linha, candidatos, { ...pedido, fontes, fornecedor_preferido: preferido }, pedido.data_base, sinapi));
    return { data_base: pedido.data_base, fontes, pode_ver_precos: podeVer, linhas: podeVer || paraGravar ? linhas : linhas.map(semValores) };
  }

  private async consultarSinapi(pedido: PedidoSinapi, linhas: readonly LinhaParaPrecificar[]): Promise<ConsultaSinapi> {
    const base = { uf: pedido.uf, regime: pedido.regime, competencia_pedida: pedido.mes };
    const codigos = [...new Set(linhas.map(codigoSinapiDaLinha).filter((c): c is string => c !== null))];
    let resultado: ResultadoBusca | null = null;
    if (codigos.length) {
      try {
        resultado = await this.sinapi.consultarCodigos({ uf: pedido.uf, regime: pedido.regime, ate: pedido.mes, codigos });
      } catch (erro) {
        if (!(erro instanceof ReferenciaSinapiAusente)) throw erro;
      }
    }
    if (!resultado) return { ...base, referencia: null, itens: [], analiticos: null };
    const { referencia } = resultado;
    const itens = resultado.itens.map((i) => ({
      tipo: i.tipo, codigo: i.codigo, descricao: i.descricao, unidade: i.unidade, preco: i.tipo === "insumo" ? i.preco : i.custo,
    }));
    let analiticos: Map<string, ItemAnalitico[] | null | { ciclo: string[] }> | null = null;
    if (pedido.analitico) {
      const abertas = new Map<string, Promise<ComposicaoAberta | null>>();
      const abrir = (codigo: string) => {
        if (!abertas.has(codigo)) {
          abertas.set(codigo, this.sinapi.abrirComposicao({ uf: referencia.uf, regime: referencia.regime, mes: referencia.mes, codigo }));
        }
        return abertas.get(codigo)!;
      };
      analiticos = new Map();
      for (const item of itens.filter((i) => i.tipo === "composicao")) {
        analiticos.set(item.codigo, await arvore(abrir, item.codigo, [item.codigo]));
      }
    }
    return { ...base, referencia: { mes: referencia.mes, arquivo: referencia.arquivo }, itens, analiticos };
  }
}

/** Itens da composição com as filhas abertas na mesma referência; um código que reaparece no próprio caminho é ciclo. */
async function arvore(
  abrir: (codigo: string) => Promise<ComposicaoAberta | null>, codigo: string, caminho: string[],
): Promise<ItemAnalitico[] | null | { ciclo: string[] }> {
  const aberta = await abrir(codigo);
  if (!aberta) return null;
  const itens: ItemAnalitico[] = [];
  for (const item of aberta.itens) {
    if (item.tipo === "insumo") {
      itens.push({ ...item, itens: null });
      continue;
    }
    if (caminho.includes(item.codigo)) return { ciclo: [...caminho, item.codigo] };
    const filhos = await arvore(abrir, item.codigo, [...caminho, item.codigo]);
    if (filhos !== null && "ciclo" in filhos) return filhos;
    itens.push({ ...item, itens: filhos });
  }
  return itens;
}
