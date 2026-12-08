import { Module } from "@nestjs/common";
import type { Ator } from "../empresa/application/empresa.service";
import { ArquivosModule, ArmazenamentoPrivado } from "../arquivos/arquivos.module";
import { EmpresaModule } from "../empresa/empresa.module";
import { SinapiModule, SinapiPublica } from "../sinapi/sinapi.module";
import { AcervoService } from "./application/acervo.service";
import { CatalogoService } from "./application/catalogo.service";
import { ComposicoesService } from "./application/composicoes.service";
import { FornecedoresService } from "./application/fornecedores.service";
import { ImportacaoFornecedoresService } from "./application/importacao-fornecedores.service";
import { ImportacaoObrasService } from "./application/importacao-obras.service";
import { ImportacaoPrecosService } from "./application/importacao-precos.service";
import { OrcamentosService } from "./application/orcamentos.service";
import { PainelService } from "./application/painel.service";
import { PoliticaPrecoService } from "./application/politica-preco.service";
import { PrecoPorLinhaService } from "./application/preco-por-linha.service";
import { PrecosService } from "./application/precos.service";
import { RevisaoLoteService } from "./application/revisao-lote.service";
import { EXPORTAR, RevisoesService } from "./application/revisoes.service";
import type {
  FiltroPrecoDeReferencia, ObraDetalhada, ObraDoAcervo, PrecosDeReferencia,
} from "./domain/publico";
import type { FiltroCatalogo, ModeloDetalhado, ModeloDoCatalogo } from "./domain/catalogo";
import type { Composicao, PedidoDeComposicao, PedidoDeComposicoes } from "./domain/composicao";
import type { PedidoDePrecos, PrecosDasLinhas } from "./domain/preco-por-linha";
import type { RevisaoOrcamento } from "./domain/revisao";
import { AcervoPostgres } from "./infra/acervo-postgres";
import { CatalogoPostgres } from "./infra/catalogo-postgres";
import { ComposicoesPostgres } from "./infra/composicoes-postgres";
import { FornecedoresPostgres } from "./infra/fornecedores-postgres";
import { ImportacaoFornecedoresPostgres } from "./infra/importacao-fornecedores-postgres";
import { ImportacaoObrasPostgres } from "./infra/importacao-obras-postgres";
import { ImportacaoPrecosPostgres } from "./infra/importacao-precos-postgres";
import { lerPlanilha } from "./infra/importacao/leitor-planilha";
import { OrcamentosEscritaPostgres } from "./infra/orcamentos-escrita-postgres";
import { PainelPostgres } from "./infra/painel-postgres";
import { PoliticaPrecoPostgres } from "./infra/politica-preco-postgres";
import { PrecoPorLinhaPostgres } from "./infra/preco-por-linha-postgres";
import { PrecosPostgres } from "./infra/precos-postgres";
import { RevisaoLotePostgres } from "./infra/revisao-lote-postgres";
import { RevisoesPostgres } from "./infra/revisoes-postgres";
import { AcervoController } from "./presentation/http/acervo.controller";
import { CatalogoController } from "./presentation/http/catalogo.controller";
import { ComposicoesController } from "./presentation/http/composicoes.controller";
import { FornecedoresController } from "./presentation/http/fornecedores.controller";
import { HistoricoController } from "./presentation/http/historico.controller";
import { ImportacaoFornecedoresController } from "./presentation/http/importacao-fornecedores.controller";
import { ImportacaoObrasController } from "./presentation/http/importacao-obras.controller";
import { ImportacaoPrecosController } from "./presentation/http/importacao-precos.controller";
import { OrcamentosController } from "./presentation/http/orcamentos.controller";
import { PainelController } from "./presentation/http/painel.controller";
import { PoliticaPrecoController } from "./presentation/http/politica-preco.controller";
import { PrecosController } from "./presentation/http/precos.controller";
import { RevisaoLoteController } from "./presentation/http/revisao-lote.controller";
import { RevisoesController } from "./presentation/http/revisoes.controller";

export type {
  FiltroPrecoDeReferencia, ItemDaObra, ObraDetalhada, ObraDoAcervo, PrecoDeReferencia, PrecosDeReferencia,
} from "./domain/publico";
export type {
  FontePreco, ItemAnalitico, LinhaParaPrecificar, MotivoPreco, OpcaoDePreco, OrigemSinapi, ParametrosSinapi, PedidoDePrecos,
  PoliticaDePreco, PrecoDaLinha, PrecosDasLinhas, SituacaoPreco,
} from "./domain/preco-por-linha";
export { FONTES_PADRAO, FONTES_PRECO } from "./domain/preco-por-linha";
export type {
  EstadoModelo, FatorDoModelo, FiltroCatalogo, ModeloDetalhado, ModeloDoCatalogo, QuantitativoDoModelo, Uf,
} from "./domain/catalogo";
export type {
  Cobertura, EstadoCobertura, LinhaEmitida, Pendencia, RevisaoOrcamento, ServicoEmitido,
} from "./domain/revisao";
export type {
  Composicao, ItemComposicao, OrigemComposicao, PedidoDeComposicao, PedidoDeComposicoes, TipoItemComposicao, UsoCusto,
} from "./domain/composicao";

/**
 * Interface pública do módulo de acervo para os outros módulos (injete `AcervoPublico`).
 * `empresa` é o id da empresa já autorizada pelo chamador; cada leitura volta a autorizar a permissão sob o RLS do `ator`
 * (`obra:ver` nas obras, `preco:ver` nos preços), então só devolve dados dessa empresa.
 */
export abstract class AcervoPublico {
  /** Obra com os itens revisados, sem custo. Obra de outra empresa ou inexistente lança `ErroAcesso` 404. */
  abstract detalharObra(ator: Ator, empresa: string, obraId: number): Promise<ObraDetalhada>;

  /** Campos de projeto revisados das obras da empresa entre os ids. Id de outra empresa ou inexistente não aparece. */
  abstract compararObras(ator: Ator, empresa: string, obraIds: number[]): Promise<ObraDoAcervo[]>;

  /** Preços revisados da empresa (planilhas aprovadas ou corrigidas e fornecedores). Exige `preco:ver`. */
  abstract consultarPrecos(ator: Ator, empresa: string, filtro: FiltroPrecoDeReferencia): Promise<PrecosDeReferencia>;

  /**
   * Preço unitário de cada linha na data-base, pelas fontes habilitadas na ordem do pedido ou, sem `fontes`, na política
   * salva da empresa (sem política: tabela própria e depois fornecedor). `sinapi` usa `pedido.sinapi` (UF, regime e
   * competência); sem ele, numa política salva, a fonte cede à seguinte com aviso, como a cotação externa.
   * Exige `orcamento:criar`; sem `preco:ver` os valores voltam `null` com fonte, vigência e motivo.
   * Pedido malformado (data-base, fonte desconhecida, linhas demais, parâmetros SINAPI) lança `RangeError`.
   */
  abstract resolverPrecos(ator: Ator, empresa: string, pedido: PedidoDePrecos, paraGravar?: boolean): Promise<PrecosDasLinhas>;

  /**
   * Versões publicadas do catálogo comum (iguais para qualquer empresa), filtradas por tipologia, UF e porte. Exige `obra:ver`
   * na empresa ativa só para autorizar o ator; o catálogo não depende da empresa. Retirada não aparece.
   */
  abstract listarModelos(ator: Ator, empresa: string, filtro: FiltroCatalogo, limite?: number): Promise<ModeloDoCatalogo[]>;

  /**
   * Versão do catálogo por id, publicada ou retirada (veja `estado` antes de citar num orçamento novo: só publicada é aceita).
   * Inexistente lança `ErroAcesso` 404.
   */
  abstract detalharModelo(ator: Ator, empresa: string, modeloVersaoId: string): Promise<ModeloDetalhado>;

  /**
   * Composição do código vigente na data-base: a última versão com `vigente_desde <= data_base`, a da empresa antes da comum
   * (`origens` limita onde procurar; padrão as duas). Sem nenhuma, `null`. Exige `insumo:ver`; pedido malformado lança
   * `RangeError`. As filhas não vêm expandidas: peça cada `composicao_filha_codigo` (e detecte ciclo ao expandir).
   */
  abstract obterComposicao(ator: Ator, empresa: string, pedido: PedidoDeComposicao): Promise<Composicao | null>;

  /** Como `obterComposicao` para vários códigos de uma vez; código sem composição fica fora do mapa. */
  abstract obterComposicoes(ator: Ator, empresa: string, pedido: PedidoDeComposicoes): Promise<Map<string, Composicao>>;

  /**
   * Revisão emitida do orçamento, como foi gravada, para gerar a planilha. Exige `orcamento:exportar`; sem `preco:ver`
   * preços, custos e totais voltam `null`. Orçamento ou revisão de outra empresa ou inexistente lança `ErroAcesso` 404.
   */
  abstract revisaoParaPlanilha(ator: Ator, empresa: string, orcamentoId: string, numero: number): Promise<RevisaoOrcamento>;
}

type ObraBruta = ObraDoAcervo & { itens?: { descricao: string; unidade: string | null; quantidade: string | null; nome_arquivo: string }[] };

const paraObra = (bruta: ObraBruta): ObraDoAcervo => ({
  id: bruta.id, nome: bruta.nome, tipologia: bruta.tipologia, cidade: bruta.cidade, uf: bruta.uf, ano: bruta.ano,
  area_m2: bruta.area_m2, comprimento: bruta.comprimento, largura: bruta.largura, altura: bruta.altura,
  capacidade: bruta.capacidade, fundacao: bruta.fundacao, arquivo: bruta.arquivo,
});

class AcervoPublicoImpl extends AcervoPublico {
  constructor(
    private readonly acervo: AcervoService, private readonly precos: PrecosService, private readonly porLinha: PrecoPorLinhaService,
    private readonly catalogo: CatalogoService, private readonly composicoes: ComposicoesService,
    private readonly revisoes: RevisoesService,
  ) {
    super();
  }

  async detalharObra(ator: Ator, empresa: string, obraId: number) {
    const bruta = await this.acervo.consultar(ator, empresa, { tipo: "referencia", id: obraId }) as ObraBruta;
    return {
      obra: paraObra(bruta),
      itens: (bruta.itens ?? []).map(({ descricao, unidade, quantidade, nome_arquivo }) => ({ descricao, unidade, quantidade, nome_arquivo })),
    };
  }

  async compararObras(ator: Ator, empresa: string, obraIds: number[]) {
    const obras = await this.acervo.consultar(ator, empresa, { tipo: "referencias-das-obras", ids: obraIds }) as ObraBruta[];
    return obras.map(paraObra);
  }

  consultarPrecos(ator: Ator, empresa: string, filtro: FiltroPrecoDeReferencia) {
    return this.precos.consultarReferencias(ator, empresa, filtro);
  }

  resolverPrecos(ator: Ator, empresa: string, pedido: PedidoDePrecos, paraGravar?: boolean) {
    return this.porLinha.resolver(ator, empresa, pedido, paraGravar);
  }

  listarModelos(ator: Ator, empresa: string, filtro: FiltroCatalogo, limite?: number) {
    return this.catalogo.listar(ator, empresa, filtro, limite);
  }

  detalharModelo(ator: Ator, empresa: string, modeloVersaoId: string) {
    return this.catalogo.detalhar(ator, empresa, modeloVersaoId);
  }

  obterComposicao(ator: Ator, empresa: string, pedido: PedidoDeComposicao) {
    return this.composicoes.obter(ator, empresa, pedido);
  }

  obterComposicoes(ator: Ator, empresa: string, pedido: PedidoDeComposicoes) {
    return this.composicoes.obterVarias(ator, empresa, pedido);
  }

  async revisaoParaPlanilha(ator: Ator, empresa: string, orcamentoId: string, numero: number) {
    const lida = await this.revisoes.obter(ator, empresa, () => ({ ok: true, valor: { id: orcamentoId, numero } }), EXPORTAR);
    if ("invalido" in lida) throw new RangeError("revisão: orçamento ou número inválido");
    return lida.ok;
  }
}

@Module({
  imports: [EmpresaModule, SinapiModule, ArquivosModule],
  exports: [AcervoPublico],
  controllers: [AcervoController, ImportacaoObrasController, HistoricoController, ImportacaoPrecosController, PrecosController, ImportacaoFornecedoresController, FornecedoresController,
    OrcamentosController, RevisaoLoteController, PainelController, CatalogoController, ComposicoesController, RevisoesController,
    PoliticaPrecoController],
  providers: [
    AcervoPostgres,
    PrecosPostgres,
    RevisaoLotePostgres,
    FornecedoresPostgres,
    ImportacaoFornecedoresPostgres,
    ImportacaoPrecosPostgres,
    ImportacaoObrasPostgres,
    {
      provide: ImportacaoObrasService, inject: [ImportacaoObrasPostgres, ArmazenamentoPrivado],
      useFactory: (repositorio: ImportacaoObrasPostgres, armazenamento: ArmazenamentoPrivado) =>
        new ImportacaoObrasService(repositorio, armazenamento, lerPlanilha),
    },
    OrcamentosEscritaPostgres,
    PainelPostgres,
    PrecoPorLinhaPostgres,
    PoliticaPrecoPostgres,
    {
      provide: PoliticaPrecoService, inject: [PoliticaPrecoPostgres],
      useFactory: (repositorio: PoliticaPrecoPostgres) => new PoliticaPrecoService(repositorio),
    },
    CatalogoPostgres,
    ComposicoesPostgres,
    RevisoesPostgres,
    { provide: RevisoesService, inject: [RevisoesPostgres], useFactory: (repositorio: RevisoesPostgres) => new RevisoesService(repositorio) },
    {
      provide: ComposicoesService, inject: [ComposicoesPostgres],
      useFactory: (repositorio: ComposicoesPostgres) => new ComposicoesService(repositorio),
    },
    { provide: CatalogoService, inject: [CatalogoPostgres], useFactory: (leitura: CatalogoPostgres) => new CatalogoService(leitura) },
    { provide: PainelService, inject: [PainelPostgres], useFactory: (repositorio: PainelPostgres) => new PainelService(repositorio) },
    { provide: AcervoService, inject: [AcervoPostgres], useFactory: (leitura: AcervoPostgres) => new AcervoService(leitura) },
    {
      provide: AcervoPublico,
      inject: [AcervoService, PrecosService, PrecoPorLinhaService, CatalogoService, ComposicoesService, RevisoesService],
      useFactory: (acervo: AcervoService, precos: PrecosService, porLinha: PrecoPorLinhaService, catalogo: CatalogoService,
        composicoes: ComposicoesService, revisoes: RevisoesService) =>
        new AcervoPublicoImpl(acervo, precos, porLinha, catalogo, composicoes, revisoes),
    },
    {
      provide: PrecoPorLinhaService, inject: [PrecoPorLinhaPostgres, SinapiPublica],
      useFactory: (repositorio: PrecoPorLinhaPostgres, sinapi: SinapiPublica) => new PrecoPorLinhaService(repositorio, sinapi),
    },
    { provide: PrecosService, inject: [PrecosPostgres], useFactory: (repositorio: PrecosPostgres) => new PrecosService(repositorio) },
    {
      provide: RevisaoLoteService, inject: [RevisaoLotePostgres],
      useFactory: (repositorio: RevisaoLotePostgres) => new RevisaoLoteService(repositorio),
    },
    {
      provide: FornecedoresService, inject: [FornecedoresPostgres],
      useFactory: (repositorio: FornecedoresPostgres) => new FornecedoresService(repositorio),
    },
    {
      provide: ImportacaoFornecedoresService, inject: [ImportacaoFornecedoresPostgres],
      useFactory: (repositorio: ImportacaoFornecedoresPostgres) => new ImportacaoFornecedoresService(repositorio, lerPlanilha),
    },
    {
      provide: ImportacaoPrecosService, inject: [ImportacaoPrecosPostgres],
      useFactory: (repositorio: ImportacaoPrecosPostgres) => new ImportacaoPrecosService(repositorio, lerPlanilha),
    },
    {
      provide: OrcamentosService, inject: [OrcamentosEscritaPostgres],
      useFactory: (repositorio: OrcamentosEscritaPostgres) => new OrcamentosService(repositorio),
    },
  ],
})
export class AcervoModule {}
