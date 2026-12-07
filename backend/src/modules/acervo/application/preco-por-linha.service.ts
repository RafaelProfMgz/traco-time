import type { Ator } from "../../empresa/application/empresa.service";
import {
  codigoDaLinha, dataValida, descricaoDaLinha, fontesDaPolitica, MAXIMO_LINHAS, resolverLinha, semValores,
  type CandidatoDePreco, type FontePreco, type PedidoDePrecos, type PrecosDasLinhas,
} from "../domain/preco-por-linha";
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
}

export interface PrecoPorLinhaRepositorio {
  transacao<T>(
    ator: Ator, empresa: string | undefined, permissao: string,
    executar: (tx: PrecoPorLinhaTransacao, sessao: SessaoEmpresa) => Promise<T>,
  ): Promise<T>;
}

export class PrecoPorLinhaService {
  constructor(private readonly repositorio: PrecoPorLinhaRepositorio) {}

  /** Preço de cada linha na empresa da transação (RLS). Pedido malformado é erro do chamador (`RangeError`). */
  async resolver(ator: Ator, empresa: string | undefined, pedido: PedidoDePrecos): Promise<PrecosDasLinhas> {
    if (!dataValida(pedido.data_base)) throw new RangeError("data_base deve ser uma data AAAA-MM-DD");
    if (pedido.linhas.length > MAXIMO_LINHAS) throw new RangeError(`no máximo ${MAXIMO_LINHAS} linhas por pedido`);
    const fontes = fontesDaPolitica(pedido);
    return this.repositorio.transacao(ator, empresa, PERMISSAO_RESOLVER_PRECOS, async (tx, sessao) => {
      const codigos = pedido.linhas.map(codigoDaLinha).filter((c): c is string => c !== null);
      const descricoes = pedido.linhas.map(descricaoDaLinha).filter((d): d is string => d !== null);
      const candidatos = fontes.length && (codigos.length || descricoes.length)
        ? await tx.candidatos({ fontes, codigos: [...new Set(codigos)], descricoes: [...new Set(descricoes)],
          fornecedores: pedido.fornecedores ?? null })
        : [];
      const podeVer = sessao.permissoes.includes("preco:ver");
      const linhas = pedido.linhas.map((linha) => resolverLinha(linha, candidatos, { ...pedido, fontes }, pedido.data_base));
      return { data_base: pedido.data_base, fontes, pode_ver_precos: podeVer, linhas: podeVer ? linhas : linhas.map(semValores) };
    });
  }
}
