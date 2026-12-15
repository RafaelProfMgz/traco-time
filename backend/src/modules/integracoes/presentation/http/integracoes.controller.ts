import { Body, Controller, Get, Param, Put, UnprocessableEntityException, UseFilters, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import { ApiPermissao } from "../../../../infra/http/http";
import { ApiHeaderEmpresa } from "../../../../infra/http/openapi";
import type { Ator } from "../../../empresa/application/empresa.service";
import { AtorAtual, EmpresaAtiva, ErroAcessoFilter, FirebaseGuard } from "../../../empresa/presentation/http/acesso.http";
import { IntegracoesService, PERMISSAO_GERENCIAR_INTEGRACOES } from "../../application/integracoes.service";
import { ApiErrosIntegracoes, EDICAO_INTEGRACAO, IntegracaoResposta, IntegracoesResposta } from "./integracoes.openapi";

@ApiTags("Integrações")
@ApiBearerAuth("HTTPBearer")
@ApiHeaderEmpresa()
@UseFilters(ErroAcessoFilter)
@UseGuards(FirebaseGuard)
@Controller("integracoes")
export class IntegracoesController {
  constructor(private readonly integracoes: IntegracoesService) {}

  @Get()
  @ApiOperation({
    operationId: "listar_integracoes_integracoes_get", summary: "Listar integrações",
    description: "Exibe o catálogo e o estado das integrações da empresa ativa. Disponível a todos os membros.",
  })
  @ApiOkResponse({ type: IntegracoesResposta })
  @ApiErrosIntegracoes()
  obter(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa?: string) {
    return this.integracoes.obter(ator, empresa);
  }

  @Put(":id")
  @ApiOperation({
    operationId: "gravar_integracao_integracoes_id_put", summary: "Alterar integração",
    description: "Substitui o estado e a configuração de uma integração disponível da empresa ativa. Exige a permissão `empresa:editar`.",
  })
  @ApiParam({ name: "id", type: String, example: "sinapi" })
  @ApiPermissao(PERMISSAO_GERENCIAR_INTEGRACOES)
  @ApiBody({ schema: EDICAO_INTEGRACAO })
  @ApiOkResponse({ type: IntegracaoResposta })
  @ApiErrosIntegracoes(true)
  async gravar(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Param("id") id: string, @Body() corpo: unknown) {
    const resultado = await this.integracoes.gravar(ator, empresa, id, corpo);
    if (resultado.invalido) throw new UnprocessableEntityException({ detail: resultado.invalido });
    return resultado.integracao;
  }
}
