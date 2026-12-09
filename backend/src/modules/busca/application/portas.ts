import type { Ator } from "../../empresa/application/empresa.service";
import type { Acesso, FornecedorEncontrado, Indice, ItemEncontrado, ObraEncontrada, OrcamentoResumo, OrigemHistorico, ReferenciaHistorico, TextoEncontrado } from "../domain/busca";

export interface Meili {
  /** POST /indexes/{índice}/search. Falha de comunicação ou resposta inválida lança `BuscaIndisponivel`. */
  buscar(indice: Indice, corpo: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface FiltroItens {
  obraId?: number;
  insumoId?: string;
  mostrarInsumo: boolean;
}

/** Leituras no Postgres, sempre sob a empresa e o RLS do ator. */
export interface BuscaDados {
  acessar(ator: Ator, empresa: string | undefined, permissao: string): Promise<Acesso>;
  fornecedores(ator: Ator, acesso: Acesso, termo: string): Promise<{ nomes: string[]; insumos: string[] }>;
  itens(ator: Ator, acesso: Acesso, ids: string[], filtro: FiltroItens): Promise<Map<string, ItemEncontrado>>;
  textos(ator: Ator, acesso: Acesso, ids: string[], obraId?: number): Promise<Map<string, Omit<TextoEncontrado, "trecho">>>;
  /** Confirma cada referência na tabela do tipo, só da empresa ativa. Chave: `chaveHistorico`. O que não existe nela não volta. */
  historico(ator: Ator, acesso: Acesso, referencias: ReferenciaHistorico[]): Promise<Map<string, OrigemHistorico>>;
  orcamentos(ator: Ator, acesso: Acesso, ids: string[], limite: number): Promise<OrcamentoResumo[]>;
  /** Obras da empresa ativa entre os ids, na ordem dos ids. O que não existe não volta. */
  obras(ator: Ator, acesso: Acesso, ids: number[]): Promise<ObraEncontrada[]>;
  /** Fornecedores ativos da empresa com nome parecido com o termo, em ordem de nome. */
  fornecedoresEncontrados(ator: Ator, acesso: Acesso, termo: string, limite: number): Promise<FornecedorEncontrado[]>;
}
