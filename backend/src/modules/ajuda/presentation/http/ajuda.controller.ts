import { Body, Controller, HttpCode, Post, UseFilters, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { ApiResposta422 } from "../../../../infra/http/openapi";
import { ErroAcessoFilter, FirebaseGuard } from "../../../empresa/presentation/http/acesso.http";
import { AjudaService } from "../../application/ajuda.service";
import { PerguntaDeAjudaDto, validarPergunta } from "./ajuda.dto";
import { ErroDeAjuda, RespostaDeAjudaResposta } from "./ajuda.response";

@ApiTags("Ajuda")
@ApiBearerAuth("HTTPBearer")
@UseFilters(ErroAcessoFilter)
@UseGuards(FirebaseGuard)
@Controller("ajuda")
export class AjudaController {
  constructor(private readonly ajuda: AjudaService) {}

  @Post("perguntar")
  @HttpCode(200)
  @ApiOperation({
    operationId: "perguntar_a_ajuda_ajuda_perguntar_post",
    summary: "Perguntar À Ajuda",
    description: "Tira dúvidas sobre como usar o TRAÇO. Qualquer usuário logado.\n\n"
      + "Procura os artigos de ajuda mais próximos da pergunta e pede ao modelo (Bedrock) uma resposta curta só com eles.\n"
      + "Não lê obras, preços nem orçamentos da empresa. Sem o modelo, devolve o texto do artigo (`origem: artigos`).",
  })
  @ApiBody({ type: PerguntaDeAjudaDto, required: true })
  @ApiResponse({ status: 200, description: "Successful Response", type: RespostaDeAjudaResposta })
  @ApiResponse({ status: 401, description: "Token ausente ou inválido", type: ErroDeAjuda })
  @ApiResposta422()
  async perguntar(@Body() corpo: unknown) {
    const { pergunta, historico, tela } = await validarPergunta(corpo);
    return await this.ajuda.perguntar(pergunta.trim(), (historico ?? []).map(({ papel, texto }) => ({ papel, texto })), tela ?? null);
  }
}
