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
export type OrigemDoCampo = { fonte: "pedido" | "anexo"; anexo?: number; nome?: string; pagina?: number };

export type CampoConsolidado = { valor: string; unidade: string | null; origens: OrigemDoCampo[] };

export type PendenciaDoPedido = {
  tipo: "conflito" | "leitura" | "leitura_cortada";
  mensagem: string;
  campo?: CampoDaBusca;
  origem?: OrigemDoCampo;
  /** Página do PDF que não pôde ser lida (ilegível, OCR desligado ou indisponível). */
  pagina?: number;
  valores?: { valor: string; unidade: string | null; origem: OrigemDoCampo }[];
};

/** Onde procurar referências: só as obras da empresa, só o catálogo comum ou os dois. */
export type BaseDaBusca = "minhas" | "comum" | "ambas";

/** Fonte da busca que não respondeu; a lista de referências pode estar incompleta. */
export type FonteIndisponivel = { fonte: string; mensagem: string };

export type ObraSemelhante = {
  obra: Obra;
  /** 0 a 100 */
  similaridade: number;
  /** Campos comparados e a diferença percentual em relação ao pedido. */
  comparados: { campo: string; diferencaPct: number }[];
  /** Campos que não puderam ser comparados (ausentes no pedido ou na obra). */
  ausentes: string[];
  /** `privada`: obra da empresa. `comum`: obra-modelo do catálogo. Ausente = privada. */
  origem?: "privada" | "comum";
  /** Versão do catálogo comum (id de /catalogo/modelos); nulo em obra privada. */
  modeloVersaoId?: number | null;
  /** Número da versão da obra-modelo, quando o detalhe do catálogo foi carregado. */
  versao?: number | null;
};

/** Campos do pedido revisável (E1): as chaves da busca mais a espessura. */
export type CampoDoPedido = keyof ChavesPedido | "espessura";

/** `declarado`: digitado. `extraido`: lido no anexo. `inferido`: dado pelo modelo sem aparecer na fonte. `confirmado`: pelo usuário. */
export type NaturezaDoValor = "declarado" | "extraido" | "inferido" | "confirmado";

export type EvidenciaDoCampo = {
  fonte: "pedido" | "anexo" | "usuario";
  anexo?: number;
  nome?: string;
  pagina?: number;
  aba?: string;
  linha?: number;
  trecho?: string;
};

export type ValorDoPedido = {
  valor_original: string;
  unidade_original: string | null;
  /** Decimal em texto na unidade normalizada (medidas) ou texto aparado. */
  valor: string;
  unidade: "m²" | "m" | "t" | null;
  natureza: NaturezaDoValor;
  origem: EvidenciaDoCampo;
};

export type ConflitoDoPedido = { campo: CampoDoPedido; mensagem: string; valores: ValorDoPedido[] };

/** Pedido identificado por revisão. Campo nulo = lacuna ou conflito, nunca estimativa. */
export type PedidoRevisavel = {
  revisao_id: string;
  revisao_anterior: string | null;
  campos: Record<CampoDoPedido, ValorDoPedido | null>;
  especificacoes: { texto: string; natureza: NaturezaDoValor; origem: EvidenciaDoCampo }[];
  conflitos: ConflitoDoPedido[];
  lacunas: CampoDoPedido[];
};

/** Resultados que dependiam de um valor corrigido e precisam ser refeitos. */
export type ResultadoInvalidado = "semelhantes" | "volume" | "itens_por_m2" | "precos";

/** Valor dado pelo usuário: número ou texto pt-BR ("1.000", "0,10", "12 cm"). Sem unidade vale a do campo. */
export type CorrecaoDoCampo = { valor: string | number; unidade?: string | null };

export type CorrecoesDoPedido = Partial<Record<CampoDoPedido, CorrecaoDoCampo>>;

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
  custo: ResumoEstatistico | null;
};

export type ReferenciaDoIndicador = {
  origem: "privada" | "comum";
  obra_id: number | null;
  modelo_versao_id: number | null;
  nome: string;
};

/**
 * Indicador histórico do serviço, calculado na API (POST /planejamento/indicadores) só com denominador pertinente
 * (área de piso, volume de concreto ou número de peças). Sem ele, `indicador` é nulo e `motivo` diz por quê.
 */
export type IndicadorHistorico = {
  /** `<serviço>|<unidade>`, a mesma chave de `Material`. */
  chave: string;
  descricao: string;
  unidade: string;
  situacao: "calculado" | "custo_fixo" | "sem_denominador" | "amostra_vazia";
  denominador: "area_piso" | "volume_concreto" | "pecas" | null;
  unidade_indicador: string | null;
  amostra: number;
  indicador: string | null;
  media: string | null;
  dispersao: { minimo: string; maximo: string } | null;
  obras_usadas: (ReferenciaDoIndicador & { quantidade: string; denominador: string; indicador: string })[];
  obras_sem_denominador: (ReferenciaDoIndicador & { quantidade: string; motivo: string })[];
  motivo: string | null;
};

export type IndicadoresDoQuadro =
  | { estado: "carregando" }
  | { estado: "indisponivel" }
  | { estado: "pronto"; porChave: Map<string, IndicadorHistorico> };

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
  /** Pedido revisável do assistente (E1). Nulo ou ausente na busca sem IA. */
  revisao?: PedidoRevisavel | null;
  /** Resultados que uma correção invalidou e que ainda não foram refeitos. */
  invalidados?: ResultadoInvalidado[];
  /** Base em que a busca procurou. Ausente = "minhas". */
  base?: BaseDaBusca;
  /** Fontes da busca que não responderam. Vazia ou ausente quando todas responderam. */
  fontesIndisponiveis?: FonteIndisponivel[];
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
