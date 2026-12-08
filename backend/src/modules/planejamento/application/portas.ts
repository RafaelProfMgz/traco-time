import type { Ator } from "../../empresa/application/empresa.service";
import type { ContextoTecnico, Ferramenta, Mensagem, ValidarChaves } from "../domain/assistente";
import type { FiltroPreco, ObraDetalhada, ObraDoAcervo, PrecoDeReferencia } from "../domain/ferramentas";
import type {
  AtributosRanking, CampoNumerico, CandidatoRanking, ModeloComum, ObraReferencia, ResultadoRanking,
} from "../domain/planejamento";
import type { ObraParaIndicador } from "../domain/indicador-historico";
import type { PedidoRevisavel } from "../domain/pedido";
import type { CalculoComCustos, LinhaDePreco, PrecosResolvidos } from "../domain/custos";
import type { Composicao, FonteDePreco, OrigemComposicao, ParametrosSinapiDoCalculo } from "../domain/servicos";

export interface Acesso {
  empresa: string;
  permissoes: string[];
}

/** Leituras no Postgres, sempre sob a empresa e o RLS do ator. Falha do banco lança `ErroAcesso` 503. */
export interface PlanejamentoDados {
  acessar(ator: Ator, empresa: string | undefined, permissao: string): Promise<Acesso>;
  /** Referências da empresa ativa entre os ids, ordenadas por ano (mais recente primeiro, sem ano no fim) e id. */
  referencias(ator: Ator, acesso: Acesso, ids: number[]): Promise<ObraReferencia[]>;
  tipologias(ator: Ator, acesso: Acesso, limite: number): Promise<string[]>;
  /** Indicadores técnicos e armazéns revisados de cada obra. Obra sem dado não aparece. */
  contextoTecnico(ator: Ator, acesso: Acesso, obraIds: number[]): Promise<Map<number, ContextoTecnico>>;
}

/** Pré-filtro de obras candidatas no índice de busca. Índice fora do ar lança `BuscaIndisponivel`. */
export interface Candidatos {
  selecionar(empresa: string, tipologia: string, medidas: Partial<Record<CampoNumerico, number>>):
    Promise<{ ids: number[]; fatorFaixa: number | null }>;
}

/**
 * Catálogo comum de obras-modelo, lido no Postgres com a autorização do ator na empresa ativa. Só versões publicadas
 * com a tipologia do pedido. Catálogo fora do ar lança `BuscaIndisponivel`; nunca devolve lista vazia no lugar da falha.
 */
export interface Catalogo {
  modelos(ator: Ator, acesso: Acesso, tipologia: string, limite: number): Promise<ModeloComum[]>;
}

/** Serviço privado de similaridade. Lança `RankingIndisponivel` ou `RankingNaoFinito`; nunca devolve lista vazia no lugar da falha. */
export interface Ranking {
  ranquear(chaves: AtributosRanking, candidatos: CandidatoRanking[]): Promise<ResultadoRanking[]>;
}

export interface ConversaOpcoes {
  forcar?: string;
  maxTokens: number;
}

/** Modelo de linguagem (API Converse do Bedrock). Desligado, fora do ar ou recusando a chamada lança `IaErro`. */
export interface ModeloLinguagem {
  conversar(sistema: string, mensagens: Mensagem[], ferramentas: Ferramenta[] | undefined, opcoes: ConversaOpcoes):
    Promise<{ mensagem: Mensagem; parada: string | undefined }>;
}

export interface ItemOrcado {
  descricao: string;
  unidade: string | null;
  quantidade: string | null;
  obra_nome: string;
  nome_arquivo: string;
}

export interface ParametrosItens {
  texto: string;
  quantidade?: number;
  fornecedor?: string;
  limite: number;
}

/** Itens revisados das planilhas da empresa (busca de itens). Índice fora do ar lança `BuscaIndisponivel`. */
export interface ItensOrcados {
  buscar(ator: Ator, acesso: Acesso, parametros: ParametrosItens):
    Promise<{ itens: ItemOrcado[]; fator_faixa: number | null; fornecedores: string[] | null }>;
}

/** Leituras do acervo para as ferramentas do assistente, sempre da empresa do `acesso`. Falhas lançam `ErroFerramenta`. */
export interface Acervo {
  /** Obra com itens revisados, sem custo. Obra de outra empresa ou inexistente lança `ErroFerramenta`. */
  obra(ator: Ator, acesso: Acesso, obraId: number): Promise<ObraDetalhada>;
  /** Obras da empresa entre os ids. Id de outra empresa ou inexistente não aparece. */
  obras(ator: Ator, acesso: Acesso, obraIds: number[]): Promise<ObraDoAcervo[]>;
  /** Preços revisados da empresa. Sem `preco:ver` lança `ErroFerramenta`. */
  precos(ator: Ator, acesso: Acesso, filtro: FiltroPreco): Promise<{ precos: PrecoDeReferencia[]; truncado: boolean }>;
}

/** Aviso do leitor sobre parte do anexo (página ilegível, OCR fora do ar), com a página quando houver. */
export interface AvisoDoAnexo {
  pagina: number | null;
  mensagem: string;
}

/** Texto lido de um anexo. Com páginas, cada página termina em `\f` e fica na posição do seu número. */
export interface AnexoLido {
  texto: string;
  avisos: AvisoDoAnexo[];
}

/** Extração do texto de um anexo (serviço de processamento). Falhas lançam `ErroFerramenta`. */
export interface LeitorDeAnexo {
  ler(nome: string, conteudo: Buffer): Promise<AnexoLido>;
}

export interface FiltroDeComposicoes {
  codigos: string[];
  /** `AAAA-MM-DD`: a versão vigente nessa data. */
  data_base: string;
  /** Sem a lista, a empresa e a base comum. */
  origens?: OrigemComposicao[];
}

/**
 * Composições versionadas da empresa ou da base comum, pela interface pública do acervo, que volta a autorizar o ator.
 * Código sem composição vigente não aparece no mapa. Fonte fora do ar lança `ComposicoesIndisponiveis`; recusa só porque o
 * `acesso` não tem `insumo:ver` lança `ComposicoesSemPermissao`. Nunca devolve mapa vazio no lugar da falha.
 */
export interface ComposicoesPort {
  obterComposicoes(ator: Ator, acesso: Acesso, filtro: FiltroDeComposicoes): Promise<Map<string, Composicao>>;
}

export interface PedidoDePrecosDoCalculo {
  data_base: string;
  /** Ausente: as fontes padrão da política do acervo. */
  fontes?: FonteDePreco[];
  sinapi?: ParametrosSinapiDoCalculo;
  linhas: LinhaDePreco[];
}

/**
 * Preço de cada linha pelo resolvedor do acervo (`AcervoPublico.resolverPrecos`), na ordem das linhas. Sem `preco:ver` os
 * valores voltam nulos com fonte, vigência e motivo. Fonte fora do ar lança `PrecosIndisponiveis`; recusa só porque o
 * `acesso` não tem `orcamento:criar` lança `PrecosSemPermissao`.
 */
export interface PrecosPort {
  resolver(ator: Ator, acesso: Acesso, pedido: PedidoDePrecosDoCalculo, paraGravar?: boolean): Promise<PrecosResolvidos>;
}

export interface RegistrosDePlanejamento {
  pedido(ator: Ator, acesso: Acesso, registro: string): Promise<PedidoRevisavel | undefined>;
  gravarPedido(ator: Ator, acesso: Acesso, pedido: PedidoRevisavel): Promise<PedidoRevisavel>;
  geracao(ator: Ator, acesso: Acesso, registro: string, geracao: string): Promise<CalculoComCustos | undefined>;
  gravarGeracao(ator: Ator, acesso: Acesso, registro: string, calculo: CalculoComCustos): Promise<CalculoComCustos>;
}

/**
 * Obras e obras-modelo com os itens revisados, para o indicador histórico, pela interface pública do acervo, que volta a
 * autorizar o ator. Obra de outra empresa ou inexistente lança `ErroAcesso` 404; acervo fora do ar, `ErroAcesso` 503.
 */
export interface ReferenciasDoIndicador {
  obra(ator: Ator, acesso: Acesso, obraId: number): Promise<ObraParaIndicador>;
  /** `estado` da versão: só `publicada` entra no indicador. */
  modelo(ator: Ator, acesso: Acesso, modeloVersaoId: number): Promise<{ obra: ObraParaIndicador; estado: string }>;
}

export interface DependenciasPlanejamento {
  registros?: RegistrosDePlanejamento;
  dados: PlanejamentoDados;
  candidatos: Candidatos;
  ranking: Ranking;
  modelo: ModeloLinguagem;
  /** Sem a busca de itens, o assistente não oferece a ferramenta `buscar_itens_orcados`. */
  itens?: ItensOrcados;
  /** Sem o acervo, o assistente não oferece `detalhar_obra`, `comparar_obras` e `consultar_precos`. */
  acervo?: Acervo;
  /** Sem o leitor, o assistente não oferece `ler_anexo` e todo anexo conta como leitura indisponível. */
  anexos?: LeitorDeAnexo;
  /** Sem o catálogo, as bases `comum` e `ambas` dão a fonte comum como indisponível. */
  catalogo?: Catalogo;
  /** Sem as composições, o cálculo de serviços responde 503. */
  composicoes?: ComposicoesPort;
  /** Sem os preços, o cálculo de serviços responde 503 quando há linha a precificar. */
  precos?: PrecosPort;
  /** Sem as referências, o indicador histórico responde 503. */
  referenciasDoIndicador?: ReferenciasDoIndicador;
  /** Chave do HMAC que identifica a revisão do pedido (`PLANEJAMENTO_REVISAO_SEGREDO`). */
  segredoDaRevisao: string;
  validarChaves: ValidarChaves;
  nomeDoModelo: string;
  avisar?: (mensagem: string) => void;
}
