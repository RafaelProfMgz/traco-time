// Tipos do domínio usados pelo front. Espelham o contrato que a API vai publicar no /openapi.json.

// Tipologias do acervo (mesmos nomes gravados em obra.tipologia no banco).
export type Tipologia =
  | "Armazém graneleiro"
  | "Silo metálico"
  | "Barracão industrial"
  | "Galpão de classificação"
  | "Casa de máquinas"
  | "Unidade de beneficiamento de grãos";
export type Fundacao = "Estaca hélice contínua" | "Estaca pré-moldada" | "Sapata isolada";

/** De onde veio cada valor: obra, arquivo, aba e linha da planilha. */
export type Origem = {
  obra: string;
  arquivo: string;
  aba: string;
  linha: number;
  /** id do item de planilha na API; vai junto ao salvar o orçamento. */
  itemId?: string;
};

export type ItemPlanilha = {
  id: string;
  descricao: string;
  unidade: string;
  quantidade: number;
  custoUnitario: number | null;
  origem: Origem;
};

export type Obra = {
  id: string;
  nome: string;
  tipologia: Tipologia;
  cidade: string | null;
  uf: string | null;
  ano: number | null;
  comprimento: number | null; // m
  largura: number | null; // m
  altura: number | null; // m
  area: number | null; // m²
  capacidade: number | null; // t
  fundacao: Fundacao | null;
  arquivo: string | null;
  itens: ItemPlanilha[];
};

/** Chaves de busca extraídas do pedido (M7). null = não identificado. */
export type ChavesPedido = {
  tipologia: Tipologia | null;
  area: number | null;
  comprimento: number | null;
  largura: number | null;
  altura: number | null;
  capacidade: number | null;
  cidade: string | null;
  uf: string | null;
  fundacao: Fundacao | null;
};

/** Campos que a busca recebe e que o assistente consolida (sem a cidade). */
export type CampoDaBusca = Exclude<keyof ChavesPedido, "cidade">;

/** De onde veio o valor: o texto digitado (`pedido`) ou um anexo, pelo número e nome. */
export type OrigemDoCampo = { fonte: "pedido" | "anexo"; anexo?: number; nome?: string };

export type CampoConsolidado = { valor: string; unidade: string | null; origens: OrigemDoCampo[] };

export type PendenciaDoPedido = {
  tipo: "conflito" | "leitura" | "leitura_cortada";
  mensagem: string;
  campo?: CampoDaBusca;
  origem?: OrigemDoCampo;
  valores?: { valor: string; unidade: string | null; origem: OrigemDoCampo }[];
};

export type ObraSemelhante = {
  obra: Obra;
  /** 0 a 100 */
  similaridade: number;
  /** Campos comparados e a diferença percentual em relação ao pedido. */
  comparados: { campo: string; diferencaPct: number }[];
  /** Campos que não puderam ser comparados (ausentes no pedido ou na obra). */
  ausentes: string[];
};

export type Estatistica = "media" | "mediana" | "moda";

export type ResumoEstatistico = {
  n: number;
  media: number;
  mediana: number;
  /** null = nenhum valor se repete ("sem moda"). */
  moda: number | null;
  min: number;
  max: number;
};

export type UsoMaterial = {
  obraId: string;
  obraNome: string;
  ano: number | null;
  quantidade: number;
  taxaM2: number | null;
  custoUnitario: number | null;
  descricaoOriginal: string;
  unidadeOriginal: string;
  origem: Origem;
};

export type Material = {
  chave: string;
  descricao: string;
  unidade: string;
  usos: UsoMaterial[];
  quantidade: ResumoEstatistico;
  taxaM2: ResumoEstatistico | null;
  custo: ResumoEstatistico | null;
};

export type ResultadoPlanejamento = {
  pedido: string;
  chaves: ChavesPedido;
  markdown: string;
  lacunas: string[];
  semelhantes: ObraSemelhante[];
  tempoMs: number;
  /** Do assistente (IA). Nulos quando a IA está fora do ar e a busca usou a extração local. */
  entendimento: string | null;
  /** Referências e dicas em markdown; o que não veio da base vem marcado como (estimativa). */
  respostaIa: string | null;
  /** Valor, unidade e origem de cada chave consolidada pelo assistente. Ausente na busca sem IA. */
  campos?: Partial<Record<CampoDaBusca, CampoConsolidado>>;
  /** Conflitos entre fontes e anexos não lidos ou cortados. Campo em conflito fica nulo em `chaves`. */
  pendencias?: PendenciaDoPedido[];
};

export type ItemOrcamento = {
  chave: string;
  descricao: string;
  unidade: string;
  estatisticaQuantidade: Estatistica;
  estatisticaCusto: Estatistica;
  quantidade: number;
  custoUnitario: number | null;
  /** true quando o orçamentista alterou o valor sugerido. */
  ajustado: boolean;
  n: number;
  obras: string[];
  origens: Origem[];
};

export type Orcamento = {
  id: string;
  nome: string;
  pedido: string;
  chaves: ChavesPedido;
  itens: ItemOrcamento[];
  obrasReferencia: { id: string; nome: string; similaridade: number }[];
  autor: string;
  criadoEm: string;
};

export type Sessao = {
  nome: string;
  email: string;
  empresas: { id: string; nome: string }[];
  empresaId?: string;
};
