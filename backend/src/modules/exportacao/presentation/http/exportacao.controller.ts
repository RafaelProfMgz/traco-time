import {
  Body, Catch, Controller, HttpCode, Post, Res, UseFilters, UseGuards,
  type ArgumentsHost, type ExceptionFilter,
} from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiOperation, ApiProperty, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { ApiPermissao } from "../../../../infra/http/http";
import { ApiHeaderEmpresa, ApiResposta422 } from "../../../../infra/http/openapi";
import type { Ator } from "../../../empresa/application/empresa.service";
import { AtorAtual, EmpresaAtiva, ErroAcessoFilter, FirebaseGuard } from "../../../empresa/presentation/http/acesso.http";
import { ExportacaoService } from "../../application/exportacao.service";
import { PERMISSAO_EXPORTAR, ReferenciasNaoEncontradas } from "../../domain/exportacao";
import { ExportarReferenciasDto, lerPedidoDeExportacao } from "./exportacao.schema";

@Catch(ReferenciasNaoEncontradas)
export class ReferenciasNaoEncontradasFilter implements ExceptionFilter<ReferenciasNaoEncontradas> {
  catch(erro: ReferenciasNaoEncontradas, host: ArgumentsHost) {
    host.switchToHttp().getResponse<Response>().status(404).json({ detail: erro.message });
  }
}

export class Erro {
  @ApiProperty({ example: "exige a permissão orcamento:criar" }) detail!: string;
}

const DESCRICAO_ERRO: Record<number, string> = {
  400: "`X-Empresa-Id` ausente quando o usuário tem várias empresas",
  401: "Token ausente, inválido, expirado ou revogado",
  403: "Sem vínculo com a empresa ou sem a permissão exigida",
  404: "Algum item não existe na empresa ativa ou ainda não foi revisado",
  503: "Autenticação não configurada no servidor",
};

@ApiTags("Exportação")
@ApiBearerAuth("HTTPBearer")
@UseFilters(ErroAcessoFilter, ReferenciasNaoEncontradasFilter)
@UseGuards(FirebaseGuard)
@Controller("exportacao")
export class ExportacaoController {
  constructor(private readonly exportacao: ExportacaoService) {}

  @Post("referencias")
  @HttpCode(200)
  @ApiOperation({
    operationId: "exportar_referencias_exportacao_referencias_post",
    summary: "Exportar Referencias",
    description: `**Permissão:** \`${PERMISSAO_EXPORTAR}\`\n\n`
      + "Arquivo com uma linha por item revisado (aprovado ou corrigido), no layout da aba de importação:\n"
      + "valor, unidade, obra, arquivo, revisão, página, status de validação e justificativa.\n\n"
      + "`xlsx` traz todas as células como texto. `csv` sai em UTF-8 com BOM, separado por `;`. Em ambos o valor\n"
      + "é o decimal em texto, com a escala do campo; item sem quantidade sai em branco, nunca zero.",
  })
  @ApiPermissao(PERMISSAO_EXPORTAR)
  @ApiHeaderEmpresa()
  @ApiBody({ type: ExportarReferenciasDto, required: true })
  @ApiResponse({
    status: 200, description: "Arquivo gerado",
    content: {
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { schema: { type: "string", format: "binary" } },
      "text/csv": { schema: { type: "string", format: "binary" } },
    },
  })
  @ApiResponse({ status: 400, description: DESCRICAO_ERRO[400], type: Erro })
  @ApiResponse({ status: 401, description: DESCRICAO_ERRO[401], type: Erro })
  @ApiResponse({ status: 403, description: DESCRICAO_ERRO[403], type: Erro })
  @ApiResponse({ status: 404, description: DESCRICAO_ERRO[404], type: Erro })
  @ApiResponse({ status: 503, description: DESCRICAO_ERRO[503], type: Erro })
  @ApiResposta422()
  async referencias(
    @AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Body() corpo: unknown, @Res() resposta: Response,
  ) {
    const acesso = await this.exportacao.acessar(ator, empresa);
    const arquivo = await this.exportacao.exportar(ator, acesso, lerPedidoDeExportacao(corpo));
    resposta.status(200).set({
      "Content-Type": arquivo.tipo,
      "Content-Disposition": `attachment; filename="${arquivo.nome}"`,
      "Cache-Control": "no-store",
    }).send(arquivo.corpo);
  }
}
