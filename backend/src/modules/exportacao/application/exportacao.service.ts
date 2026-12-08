import type { Ator } from "../../empresa/application/empresa.service";
import {
  PERMISSAO_EXPORTAR, ReferenciasNaoEncontradas, gerarCsv, linhaDe, type ArquivoExportado, type Formato, type ItemSolicitado,
} from "../domain/exportacao";
import type { Acesso, ExportacaoDados } from "./portas";

export interface PedidoExportacao {
  formato: Formato;
  itens: ItemSolicitado[];
}

export const TIPOS: Record<Formato, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8",
};

export class ExportacaoService {
  constructor(
    private readonly dados: ExportacaoDados,
    private readonly xlsx: (linhas: readonly (readonly string[])[]) => Promise<Buffer>,
    private readonly agora: () => Date = () => new Date(),
  ) {}

  acessar(ator: Ator, empresa: string | undefined) {
    return this.dados.acessar(ator, empresa, PERMISSAO_EXPORTAR);
  }

  /** Uma linha por item, na ordem pedida e sem repetir ids. Item que o Postgres não confirma recusa a exportação toda. */
  async exportar(ator: Ator, acesso: Acesso, { formato, itens }: PedidoExportacao): Promise<ArquivoExportado> {
    const pedidos = new Map<string, string | null>();
    for (const { id, justificativa } of itens) if (!pedidos.has(id)) pedidos.set(id, justificativa);
    const confirmados = await this.dados.itensRevisados(ator, acesso, [...pedidos.keys()]);
    const ausentes = [...pedidos.keys()].filter((id) => !confirmados.has(id));
    if (ausentes.length) throw new ReferenciasNaoEncontradas(ausentes);

    const linhas = [...pedidos].map(([id, justificativa]) => linhaDe(confirmados.get(id)!, justificativa));
    const corpo = formato === "csv" ? gerarCsv(linhas) : await this.xlsx(linhas);
    const data = this.agora().toISOString().slice(0, 10);
    return { nome: `referencias-${data}.${formato}`, tipo: TIPOS[formato], corpo };
  }
}
