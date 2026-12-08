import { Body, Controller, HttpCode, Post, UseFilters, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { ApiPermissao } from "../../../../infra/http/http";
import type { Ator } from "../../../empresa/application/empresa.service";
import { AtorAtual, EmpresaAtiva, ErroAcessoFilter, FirebaseGuard } from "../../../empresa/presentation/http/acesso.http";
import { ImportacaoObrasService } from "../../application/importacao-obras.service";
import { PERMISSAO_IMPORTACAO_OBRAS } from "../../infra/importacao-obras-postgres";
import { ArquivoRecusadoFilter } from "./importacao.http";
import { ArquivoObraDto, LeituraObraDto, PedidoImportacaoObraDto } from "./importacao-obras.dto";

@ApiTags("Histórico")
@ApiBearerAuth("HTTPBearer")
@ApiPermissao(PERMISSAO_IMPORTACAO_OBRAS)
@ApiResponse({ status: 403, description: "Empresa ou permissões de importação e revisão incompatíveis" })
@ApiResponse({ status: 409, description: "Upload incompleto, integridade inválida ou documento já vinculado" })
@ApiResponse({ status: 422, description: "Entrada ou planilha inválida" })
@UseFilters(ErroAcessoFilter, ArquivoRecusadoFilter)
@UseGuards(FirebaseGuard)
@Controller("obras/importacoes")
export class ImportacaoObrasController {
  constructor(private readonly importacao: ImportacaoObrasService) {}

  @Post("envio")
  @HttpCode(200)
  @ApiOperation({ operationId: "preparar_envio_importacao_obra", summary: "Preparar upload privado de planilha de obra",
    description: "Exige projeto:importar e obra:gerenciar. Devolve URL assinada e os cabeçalhos do PUT, ou URL nula se o arquivo já foi enviado." })
  @ApiResponse({ status: 200, description: "URL assinada e cabeçalhos de envio",
    schema: { type: "object", required: ["upload_url", "headers"], properties: {
      upload_url: { type: "string", nullable: true }, headers: { type: "object", additionalProperties: { type: "string" } },
    } } })
  enviar(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Body() corpo: ArquivoObraDto) {
    return this.importacao.prepararEnvio(ator, empresa, corpo);
  }

  @Post("previa")
  @HttpCode(200)
  @ApiOperation({ operationId: "prever_importacao_obra", summary: "Conferir mapeamento e linhas de planilha de obra",
    description: "Exige projeto:importar e obra:gerenciar. Lê o arquivo privado e valida a aba, o mapeamento e as linhas antes de gravar a obra." })
  @ApiResponse({ status: 200, description: "Amostra, mapeamento sugerido ou validado, contagens e problemas por linha" })
  previa(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Body() corpo: LeituraObraDto) {
    return this.importacao.previa(ator, empresa, corpo);
  }

  @Post("confirmacao")
  @HttpCode(200)
  @ApiOperation({ operationId: "confirmar_importacao_obra", summary: "Aprovar e importar obra privada",
    description: "Exige projeto:importar, obra:gerenciar e insumo:gerenciar. O mesmo conjunto de arquivos por empresa devolve a obra já importada." })
  @ApiResponse({ status: 200, description: "Obra privada e documentos importados",
    schema: { type: "object", required: ["obra_id", "reaproveitada", "arquivos"], properties: {
      obra_id: { type: "integer" }, reaproveitada: { type: "boolean" },
      arquivos: { type: "array", items: { type: "object", required: ["documento_id", "aba", "aprovadas", "pendentes"], properties: {
        documento_id: { type: "integer" }, aba: { type: "string" }, aprovadas: { type: "integer" }, pendentes: { type: "integer" },
      } } },
    } } })
  aprovar(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Body() corpo: PedidoImportacaoObraDto) {
    return this.importacao.aprovar(ator, empresa, corpo);
  }
}
