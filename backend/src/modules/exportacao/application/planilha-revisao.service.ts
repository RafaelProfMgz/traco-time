import type { RevisaoOrcamento } from "../../acervo/acervo.module";
import type { Ator } from "../../empresa/application/empresa.service";
import { csvDe, type ArquivoExportado, type Formato, type Linha } from "../domain/exportacao";
import { PERMISSAO_PLANILHA_REVISAO, planilhaDaRevisao } from "../domain/planilha-revisao";
import { TIPOS } from "./exportacao.service";
import type { ExportacaoDados } from "./portas";

/** Leitura da revisão gravada (interface pública do acervo), sob o RLS da empresa já autorizada. */
export interface RevisoesDaPlanilha {
  revisaoParaPlanilha(ator: Ator, empresa: string, orcamentoId: string, numero: number): Promise<RevisaoOrcamento>;
}

export class PlanilhaRevisaoService {
  constructor(
    private readonly dados: Pick<ExportacaoDados, "acessar">,
    private readonly revisoes: RevisoesDaPlanilha,
    private readonly xlsx: (linhas: readonly Linha[]) => Promise<Buffer>,
  ) {}

  /** Exige `orcamento:exportar`. As linhas e os totais são os da revisão gravada; sem `preco:ver`, os valores ficam em branco. */
  async gerar(ator: Ator, empresa: string | undefined, orcamentoId: string, numero: number, formato: Formato): Promise<ArquivoExportado> {
    const acesso = await this.dados.acessar(ator, empresa, PERMISSAO_PLANILHA_REVISAO);
    const revisao = await this.revisoes.revisaoParaPlanilha(ator, acesso.empresa, orcamentoId, numero);
    const linhas = planilhaDaRevisao(revisao);
    const corpo = formato === "csv" ? csvDe(linhas) : await this.xlsx(linhas);
    const codigo = revisao.orcamento_codigo.replace(/[^A-Za-z0-9._-]/g, "_");
    return { nome: `${codigo}-revisao-${revisao.numero}.${formato}`, tipo: TIPOS[formato], corpo };
  }
}
