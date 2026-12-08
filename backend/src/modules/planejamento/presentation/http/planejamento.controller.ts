import {
  Body, Catch, Controller, Get, HttpCode, Param, Post, UnprocessableEntityException, UploadedFiles, UseFilters, UseGuards, UseInterceptors,
  applyDecorators, type ArgumentsHost, type ExceptionFilter, type Type,
} from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { ApiPermissao } from "../../../../infra/http/http";
import { ApiCorpoMultipart, ApiHeaderEmpresa, ApiResposta422 } from "../../../../infra/http/openapi";
import { serializavel } from "../../../../infra/http/pydantic";
import { ErroAcesso } from "../../../empresa/domain/acesso";
import type { Ator } from "../../../empresa/application/empresa.service";
import { AtorAtual, EmpresaAtiva, ErroAcessoFilter, FirebaseGuard } from "../../../empresa/presentation/http/acesso.http";
import { PlanejamentoService } from "../../application/planejamento.service";
import {
  BASE_PADRAO, BuscaIndisponivel, DETALHE_ASSISTENTE_INDISPONIVEL, DETALHE_BUSCA_INDISPONIVEL, DETALHE_LEITURA_INDISPONIVEL,
  DETALHE_RANKING_INDISPONIVEL, IaErro, LeituraIndisponivel, LeituraPendente, PERMISSAO_PLANEJAR, RankingIndisponivel,
  RankingNaoFinito,
} from "../../domain/planejamento";
import {
  ArquivoInvalidoFilter, PodePlanejar, ReceberAnexos, SCHEMA_MULTIPART, anexosDoEnvio, type ArquivoEnviado,
} from "./anexos.http";
import { RevisaoInvalida } from "../../domain/pedido";
import { DETALHE_PRECOS_INDISPONIVEIS, PrecosIndisponiveis } from "../../domain/custos";
import { ComposicoesIndisponiveis, DETALHE_COMPOSICOES_INDISPONIVEIS } from "../../domain/servicos";
import {
  CalcularServicosDto, ChavesDoPedidoDto, PedidoDeIndicadoresDto, PerguntaAoAssistenteDto, RevisarPedidoDto, chavesDoDto, validarCorpo,
} from "./planejamento.dto";
import {
  CalculoDeServicosResposta, ErroPlanejamento, IndicadoresHistoricosResposta, ObrasSemelhantesResposta, PedidoRevisavelResposta, RespostaDoAssistenteResposta, RevisaoDoPedidoResposta,
} from "./planejamento.response";

type Indisponivel = BuscaIndisponivel | RankingIndisponivel | IaErro | LeituraIndisponivel | ComposicoesIndisponiveis | PrecosIndisponiveis;

@Catch(BuscaIndisponivel, RankingIndisponivel, IaErro, LeituraIndisponivel, ComposicoesIndisponiveis, PrecosIndisponiveis)
export class DependenciaIndisponivelFilter implements ExceptionFilter<Indisponivel> {
  catch(erro: Indisponivel, host: ArgumentsHost) {
    const detail = erro instanceof ComposicoesIndisponiveis ? DETALHE_COMPOSICOES_INDISPONIVEIS
      : erro instanceof PrecosIndisponiveis ? DETALHE_PRECOS_INDISPONIVEIS
      : erro instanceof BuscaIndisponivel ? DETALHE_BUSCA_INDISPONIVEL
      : erro instanceof RankingIndisponivel ? DETALHE_RANKING_INDISPONIVEL
        : erro instanceof LeituraIndisponivel ? DETALHE_LEITURA_INDISPONIVEL : DETALHE_ASSISTENTE_INDISPONIVEL;
    host.switchToHttp().getResponse<Response>().status(503).json({ detail });
  }
}

const DESCRICAO_ERRO: Record<number, string> = {
  400: "`X-Empresa-Id` ausente quando o usuário tem várias empresas",
  401: "Token ausente, inválido, expirado ou revogado",
  403: "Sem vínculo com a empresa ou sem a permissão exigida",
  503: "Autenticação não configurada no servidor",
};

const DESCRICAO_503_ANEXOS = `${DESCRICAO_ERRO[503]}, ou leitura de anexos indisponível no momento`;
const DESCRICAO_503_COMPOSICOES = `${DESCRICAO_ERRO[503]}, ou composições indisponíveis (\`{"detail": "${DETALHE_COMPOSICOES_INDISPONIVEIS}"}\`), `
  + `ou preços indisponíveis (\`{"detail": "${DETALHE_PRECOS_INDISPONIVEIS}"}\`)`;

/** 422 do assistente: erro de validação do corpo ou `{"detail": string}` para anexo inválido ou ilegível. */
const ApiResposta422ComAnexos = () => ApiResponse({
  status: 422,
  description: "Validation Error, ou `{\"detail\": string}` quando um anexo é inválido ou não tem texto legível",
  content: {
    "application/json": {
      schema: { anyOf: [{ $ref: "#/components/schemas/HTTPValidationError" }, { $ref: "#/components/schemas/Erro" }] },
    },
  },
});

function ApiPlanejamento(
  operationId: string, summary: string, detalhe: string, corpo: Type<unknown>, resposta: Type<unknown>, comAnexos = false,
  descricao503 = comAnexos ? DESCRICAO_503_ANEXOS : DESCRICAO_ERRO[503],
) {
  return applyDecorators(
    ApiOperation({ operationId, summary, description: `**Permissão:** \`${PERMISSAO_PLANEJAR}\`\n\n${detalhe}` }),
    ApiPermissao(PERMISSAO_PLANEJAR),
    ApiHeaderEmpresa(),
    ApiBody({ type: corpo, required: true }),
    ApiResponse({ status: 200, description: "Successful Response", type: resposta }),
    ...[400, 401, 403].map((status) => ApiResponse({ status, description: DESCRICAO_ERRO[status], type: ErroPlanejamento })),
    ApiResponse({ status: 503, description: descricao503, type: ErroPlanejamento }),
    comAnexos ? ApiResposta422ComAnexos() : ApiResposta422(),
  );
}

function identificador(valor: string) {
  if (!/^[0-9a-f]{64}$/.test(valor)) throw new ErroAcesso(400, "Identificador de planejamento inválido");
  return valor;
}

function ApiConsultaPlanejamento(operationId: string, summary: string, resposta: Type<unknown>, ...params: string[]) {
  return applyDecorators(
    ApiOperation({ operationId, summary }),
    ApiPermissao(PERMISSAO_PLANEJAR),
    ApiHeaderEmpresa(),
    ...params.map((name) => ApiParam({ name, schema: { type: "string", pattern: "^[0-9a-f]{64}$" } })),
    ApiResponse({ status: 200, type: resposta }),
    ...[400, 401, 403, 404, 503].map((status) => ApiResponse({ status, type: ErroPlanejamento })),
  );
}

/** Entrada recusada pelo domínio vira o erro de validação público, sobre `loc`. */
function revisaoInvalida(erro: RevisaoInvalida) {
  return new UnprocessableEntityException({
    detail: [{ type: "value_error", loc: erro.loc, msg: `Value error, ${erro.message}`, input: serializavel(erro.entrada), ctx: { error: {} } }],
  });
}

/** O 422 do serviço de similaridade para entrada sem saída finita vira o erro de validação público, sobre o corpo recebido. */
function naoFinito(corpo: unknown) {
  return new UnprocessableEntityException({
    detail: [{ type: "value_error", loc: ["body"], msg: new RankingNaoFinito().message, input: serializavel(corpo), ctx: { error: {} } }],
  });
}

@ApiTags("Planejamento")
@ApiBearerAuth("HTTPBearer")
@UseFilters(ErroAcessoFilter, DependenciaIndisponivelFilter, ArquivoInvalidoFilter)
@UseGuards(FirebaseGuard)
@Controller("planejamento")
export class PlanejamentoController {
  constructor(private readonly planejamento: PlanejamentoService) {}

  @Post("semelhantes")
  @HttpCode(200)
  @ApiPlanejamento(
    "obras_semelhantes_planejamento_semelhantes_post", "Obras Semelhantes",
    "Obras ordenadas por semelhança aproximada ao pedido.\n\n"
      + "O Meilisearch faz uma busca livre (tipologia por texto + faixa em volta das medidas, aberta\n"
      + "até juntar ao menos 5 obras) e devolve só os ids; os campos revisados vêm\n"
      + "do Postgres (com RLS) e o scikit-learn ranqueia. Compara só os campos presentes no pedido e\n"
      + "na obra; campo ausente vai em `ausentes` e não entra na distância.",
    ChavesDoPedidoDto, ObrasSemelhantesResposta,
  )
  async semelhantes(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Body() corpo: unknown) {
    const acesso = await this.planejamento.acessar(ator, empresa);
    const dto = await validarCorpo(ChavesDoPedidoDto, corpo);
    try {
      const resultado = await this.planejamento.semelhantes(ator, acesso, chavesDoDto(dto), dto.base ?? BASE_PADRAO);
      return { ...resultado, revisao_id: dto.revisao_id ?? null };
    } catch (erro) {
      if (erro instanceof RankingNaoFinito) throw naoFinito(corpo);
      throw erro;
    }
  }

  @Post("assistente")
  @HttpCode(200)
  @ApiPlanejamento(
    "perguntar_ao_assistente_planejamento_assistente_post", "Perguntar Ao Assistente",
    "Pedido em texto livre → IA (Bedrock) monta as chaves → busca + ranking → IA comenta.\n\n"
      + "Devolve o entendimento, as chaves, a lista de obras semelhantes (a mesma de\n"
      + "`/planejamento/semelhantes`) e um texto com referências e dicas. O que não veio da base vem\n"
      + "marcado como (estimativa).\n\n"
      + "A IA pode consultar ferramentas da base da empresa (até 5 por pergunta): obras parecidas, ficha e\n"
      + "comparação de obras, itens orçados, preços de referência revisados (com `preco:ver`) e o texto dos anexos.\n\n"
      + "O corpo é JSON (`pergunta`) ou `multipart/form-data` com `pergunta` e até 3 `anexos` (PDF, XLSX, XLS, XLSB, CSV,\n"
      + "TXT ou MD, até 10 MB cada). Os anexos não são guardados.",
    PerguntaAoAssistenteDto, RespostaDoAssistenteResposta, true,
  )
  @UseGuards(PodePlanejar)
  @UseInterceptors(ReceberAnexos)
  @ApiConsumes("application/json", "multipart/form-data")
  @ApiCorpoMultipart(SCHEMA_MULTIPART)
  async assistente(
    @AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Body() corpo: unknown,
    @UploadedFiles() arquivos?: ArquivoEnviado[],
  ) {
    const acesso = await this.planejamento.acessar(ator, empresa);
    const { pergunta, base } = await validarCorpo(PerguntaAoAssistenteDto, corpo);
    const anexos = anexosDoEnvio(arquivos);
    try {
      return await this.planejamento.assistente(ator, acesso, pergunta, anexos, base ?? BASE_PADRAO);
    } catch (erro) {
      if (erro instanceof RankingNaoFinito) throw naoFinito(corpo);
      if (erro instanceof LeituraPendente) throw new UnprocessableEntityException({ detail: erro.message });
      throw erro;
    }
  }

  @Get("pedido/:registro_id")
  @ApiConsultaPlanejamento("obter_pedido_planejamento_pedido__registro_id__get", "Obter revisão do pedido", PedidoRevisavelResposta, "registro_id")
  async obterPedido(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Param("registro_id") registro: string) {
    const acesso = await this.planejamento.acessar(ator, empresa);
    return this.planejamento.obterPedido(ator, acesso, identificador(registro));
  }

  @Get("pedido/:registro_id/geracoes/:geracao_id")
  @ApiConsultaPlanejamento(
    "obter_geracao_planejamento_pedido__registro_id__geracoes__geracao_id__get",
    "Obter geração de serviços", CalculoDeServicosResposta, "registro_id", "geracao_id",
  )
  async obterGeracao(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined,
    @Param("registro_id") registro: string, @Param("geracao_id") geracao: string) {
    const acesso = await this.planejamento.acessar(ator, empresa);
    return this.planejamento.obterGeracao(ator, acesso, identificador(registro), identificador(geracao));
  }

  @Post("pedido/revisar")
  @HttpCode(200)
  @ApiPlanejamento(
    "revisar_pedido_planejamento_pedido_revisar_post", "Revisar Pedido",
    "Corrige ou confirma campos do pedido revisável devolvido por `/planejamento/assistente`.\n\n"
      + "Recebe a revisão anterior completa e só os campos corrigidos. O servidor renormaliza tudo, confere `revisao_id` com o\n"
      + "conteúdo e a empresa ativa, aplica as correções como `confirmado`, resolve o conflito desses campos e devolve a nova\n"
      + "revisão com os resultados invalidados. Com `registro_id`, as evidências dos campos preservados vêm do servidor.\n"
      + "Sem registro, pedidos anteriores continuam aceitos e evidência de anexo reenviada tem origem `usuario`.",
    RevisarPedidoDto, RevisaoDoPedidoResposta,
  )
  async revisar(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Body() corpo: unknown) {
    const acesso = await this.planejamento.acessar(ator, empresa);
    const { revisao, correcoes, especificacoes } = await validarCorpo(RevisarPedidoDto, corpo);
    try {
      return await this.planejamento.revisarPedidoGravado(ator, acesso, revisao, correcoes, especificacoes);
    } catch (erro) {
      if (erro instanceof RevisaoInvalida) throw revisaoInvalida(erro);
      throw erro;
    }
  }

  @Post("servicos/calcular")
  @HttpCode(200)
  @ApiPlanejamento(
    "calcular_servicos_planejamento_servicos_calcular_post", "Calcular Servicos",
    "Serviços, insumos e horas a partir das medidas da revisão do pedido e das composições vigentes na data-base.\n\n"
      + "O servidor confere `revisao_id` com o conteúdo e a empresa ativa. Cada serviço é medido pela regra pedida (fórmula,\n"
      + "parâmetros e conta na resposta) ou pela quantidade adotada à mão, com justificativa. A quantidade multiplica os\n"
      + "coeficientes da composição: filhas `filhos` são expandidas, filhas `fechado` ficam como serviço auxiliar, insumos iguais\n"
      + "somam por código e unidade e a perda entra uma vez. Medida, composição, coeficiente ou unidade que faltam viram\n"
      + "pendência do serviço, nunca zero. `geracao_id` identifica a geração. Com um pedido registrado e permissão de criar orçamento, o servidor guarda o resultado. Repetir o cálculo com os mesmos dados e preços devolve o mesmo id.\n\n"
      + "**Preço por linha.** Cada insumo e cada composição fechada que dá o custo do serviço passa pelo resolvedor de preços do\n"
      + "acervo, na data-base, pelas fontes de `fontes` (padrão: tabela própria e depois fornecedor; `sinapi` exige `sinapi.uf` e\n"
      + "`sinapi.regime`). Cada linha traz preço unitário, fonte, vigência, motivo e custo (quantidade × preço, 2 casas). O serviço\n"
      + "traz o custo direto conhecido (só o que tem preço), os itens precificados e os pendentes; preço ausente vira pendência\n"
      + "`preco_pendente`, nunca zero. Com `custo_pela: \"insumos\"` o custo é a soma dos insumos. Com `custo_pela: \"composicao\"`\n"
      + "(composição `fechado` no topo) o custo é a quantidade × o preço da própria composição (`preco_composicao`): os insumos\n"
      + "vêm só para conferência (`entra_no_custo: false`) e não devem ser somados.\n\n"
      + "**Permissões.** Sem `insumo:ver` o cálculo segue: cada serviço traz a pendência `composicao_sem_permissao`, sem insumos.\n"
      + "Sem `orcamento:criar` as linhas vêm `sem_permissao`, com a pendência `preco_sem_permissao`. Sem `preco:ver` preço, custo\n"
      + "e custo direto vêm `null`, com fonte, vigência e motivo.",
    CalcularServicosDto, CalculoDeServicosResposta, false, DESCRICAO_503_COMPOSICOES,
  )
  async calcularServicos(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Body() corpo: unknown) {
    const acesso = await this.planejamento.acessar(ator, empresa);
    const dto = await validarCorpo(CalcularServicosDto, corpo);
    try {
      return await this.planejamento.calcularServicos(ator, acesso, dto);
    } catch (erro) {
      if (erro instanceof RevisaoInvalida) throw revisaoInvalida(erro);
      throw erro;
    }
  }

  @Post("indicadores")
  @HttpCode(200)
  @ApiPlanejamento(
    "indicadores_historicos_planejamento_indicadores_post", "Indicadores Historicos",
    "Indicador histórico de cada serviço nas obras da empresa e nas versões do catálogo comum escolhidas.\n\n"
      + "Só extrapola com um denominador pertinente ao serviço: área de piso da obra (concreto, piso, cobertura), volume de\n"
      + "concreto estrutural dos itens (aço, fôrma) ou número de peças do mesmo serviço (estacas). Devolve as obras usadas, o\n"
      + "indicador (mediana), a média, a amostra e a dispersão disponível. Sem denominador pertinente, custo fixo de mobilização\n"
      + "ou nenhuma obra com o denominador, o indicador é nulo e vem o motivo: nunca zero nem valor presumido.",
    PedidoDeIndicadoresDto, IndicadoresHistoricosResposta,
  )
  @ApiResponse({ status: 404, description: "Obra ou versão do catálogo inexistente ou de outra empresa", type: ErroPlanejamento })
  async indicadores(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Body() corpo: unknown) {
    const acesso = await this.planejamento.acessar(ator, empresa);
    const { obras, modelos } = await validarCorpo(PedidoDeIndicadoresDto, corpo);
    return this.planejamento.indicadores(ator, acesso, { obras: obras ?? [], modelos: modelos ?? [] });
  }
}
