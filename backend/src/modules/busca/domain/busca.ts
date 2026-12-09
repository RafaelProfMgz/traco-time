export const LIMITE_PAGINACAO = 1000;
export const LIMITE_CANDIDATAS = 1000;
export const MINIMO_CANDIDATAS = 5;

export const TIPOS_HISTORICO = [
  "controle_proposta", "custo_centro_obra", "centro_custo", "centro_custo_descricao",
  "quantitativo_servico", "custo_insumo_referencia", "obra_indicador", "armazem_graneleiro",
  "orcamento_planilha_item", "planilha_linha",
] as const;
export type TipoHistorico = (typeof TIPOS_HISTORICO)[number];

export const CAMPOS_FAIXA = ["area", "capacidade", "comprimento", "largura", "altura"] as const;
export type CampoFaixa = (typeof CAMPOS_FAIXA)[number];
export type Medidas = Partial<Record<CampoFaixa, number>>;

// A faixa vai de valor ÷ fator a valor × fator e abre até juntar MINIMO_CANDIDATAS resultados.
export const FATORES_FAIXA = [1.1, 1.25, 1.5, 2, 3, 5, 10, 30] as const;

export const CAMPOS_BUSCA_ITEM = ["descricao", "descricao_normalizada", "unidade"];
export const STATUS_HISTORICO_CONSULTAVEL = ["aprovado", "corrigido"];
export const MARCA_INICIO = "«";
export const MARCA_FIM = "»";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type Indice = "itens" | "textos" | "obras" | "orcamentos" | "historico";

export interface Acesso {
  empresa: string;
  permissoes: string[];
}

export interface ItemEncontrado {
  id: string;
  obra_id: number;
  obra_nome: string;
  documento_id: number;
  nome_arquivo: string;
  revisao: string | null;
  aba: string;
  linha: number;
  descricao: string;
  unidade: string | null;
  quantidade: string | null;
  insumo_id: string | null;
  insumo_codigo: string | null;
  insumo_nome: string | null;
}

export interface ItemOrcado {
  descricao: string;
  unidade: string | null;
  quantidade: string | null;
  obra_nome: string;
  nome_arquivo: string;
}

export interface ParametrosItensOrcados {
  texto: string;
  quantidade?: number;
  fornecedor?: string;
  limite: number;
}

export interface ResultadoItensOrcados {
  itens: ItemOrcado[];
  fator_faixa: number | null;
  fornecedores: string[] | null;
}

export interface ResultadoBuscaItens {
  itens: ItemEncontrado[];
  proximo_offset: number | null;
  fator_faixa: number | null;
  fornecedores: string[] | null;
}

export interface TextoEncontrado {
  id: string;
  obra_id: number;
  obra_nome: string;
  documento_id: number;
  nome_arquivo: string;
  caminho: string | null;
  revisao: string | null;
  pagina: number | null;
  metodo: string;
  trecho: string;
}

export interface ResultadoBuscaTextos {
  textos: TextoEncontrado[];
  proximo_offset: number | null;
  revisado: false;
}

export interface RegistroHistorico {
  tipo: TipoHistorico;
  /** Id `bigint` em texto decimal. A resposta HTTP o devolve como inteiro JSON exato. */
  registro_id: string;
  titulo: string;
  codigo: string | null;
  obra_id: number | null;
  status: string;
  documento_id: number;
  arquivo: string;
  aba: string;
  linha: number;
}

export interface ReferenciaHistorico {
  tipo: TipoHistorico;
  /** Id `bigint` da tabela, em texto decimal. */
  registro_id: string;
}

/** O que o Postgres confirma de um registro do histórico, sob a empresa ativa. */
export interface OrigemHistorico {
  obra_id: number | null;
  status: string;
  documento_id: number;
  arquivo: string;
  aba: string;
  linha: number;
}

export const chaveHistorico = ({ tipo, registro_id }: ReferenciaHistorico) => `${tipo}:${registro_id}`;

export interface ResultadoBuscaHistorico {
  total_estimado: number;
  registros: RegistroHistorico[];
}

/** Obra achada na busca global: só o que a lista precisa para levar à ficha. */
export interface ObraEncontrada {
  id: number;
  nome: string;
  codigo: string | null;
  tipologia: string | null;
  cidade: string | null;
  uf: string | null;
}

export interface FornecedorEncontrado {
  id: string;
  nome: string;
  cidade: string | null;
  uf: string | null;
}

/** Busca global: cada grupo só aparece (não nulo) quando o perfil tem a permissão de ver aquilo. */
export interface ResultadoBuscaGlobal {
  obras: ObraEncontrada[] | null;
  orcamentos: { id: string; codigo: string; titulo: string; status: string; cliente: string | null }[] | null;
  fornecedores: FornecedorEncontrado[] | null;
  documentos: { id: string; obra_id: number; obra_nome: string; documento_id: number; nome_arquivo: string; pagina: number | null; trecho: string }[] | null;
}

export interface OrcamentoResumo {
  id: string;
  codigo: string;
  titulo: string;
  status: string;
  criado_em: string;
  total: string | null;
  autor: string | null;
  n_itens: number;
  itens_sem_custo: number;
  cliente: string | null;
}

export class BuscaIndisponivel extends Error {
  constructor(mensagem = "Busca temporariamente indisponível") {
    super(mensagem);
  }
}

export const DETALHE_INDISPONIVEL = "Busca temporariamente indisponível";
