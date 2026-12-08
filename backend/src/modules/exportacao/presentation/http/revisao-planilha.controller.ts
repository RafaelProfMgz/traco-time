import { Controller, Get, Param, Query, Res, UnprocessableEntityException, UseFilters, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { ApiPermissao } from "../../../../infra/http/http";
import { ApiHeaderEmpresa, ApiResposta422 } from "../../../../infra/http/openapi";
import { erro, lerInteiro, lerLiteral, lerTexto, type Loc, type Resultado } from "../../../../infra/http/pydantic";
import type { Ator } from "../../../empresa/application/empresa.service";
import { AtorAtual, EmpresaAtiva, ErroAcessoFilter, FirebaseGuard } from "../../../empresa/presentation/http/acesso.http";
import { PlanilhaRevisaoService } from "../../application/planilha-revisao.service";
import { FORMATOS, type Formato } from "../../domain/exportacao";
import { PERMISSAO_PLANILHA_REVISAO } from "../../domain/planilha-revisao";
import { Erro } from "./exportacao.controller";

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const MAXIMO_NUMERO = 2147483647;

const DESCRICAO_ERRO: Record<number, string> = {
  400: "`X-Empresa-Id` ausente quando o usuário tem várias empresas",
  401: "Token ausente, inválido, expirado ou revogado",
  403: "Sem vínculo com a empresa ou sem a permissão exigida",
  404: "Orçamento ou revisão não encontrados na empresa ativa",
  503: "Autenticação não configurada no servidor",
};

function ler(id: string, numero: string, formato: unknown) {
  const falhas: object[] = [];
  const campo = <T>(loc: Loc, valor: unknown, lido: Resultado<T>) => {
    if (lido.ok) return lido.value;
    falhas.push(erro(loc, valor, lido));
    return undefined;
  };
  const orcamento = campo(["path", "orcamento_id"], id, lerTexto(id, { pattern: UUID }));
  const n = campo(["path", "numero"], numero, lerInteiro(numero, { ge: 1, le: MAXIMO_NUMERO }));
  const f = campo(["query", "formato"], formato, formato === undefined ? { ok: true, value: "xlsx" } : lerLiteral(formato, FORMATOS));
  if (falhas.length) throw new UnprocessableEntityException({ detail: falhas });
  return { id: (orcamento as string).toLowerCase(), numero: n as number, formato: f as Formato };
}

@ApiTags("Exportação")
@ApiBearerAuth("HTTPBearer")
@UseFilters(ErroAcessoFilter)
@UseGuards(FirebaseGuard)
@Controller("orcamentos")
export class RevisaoPlanilhaController {
  constructor(private readonly planilhas: PlanilhaRevisaoService) {}

  @Get(":orcamento_id/revisoes/:numero/planilha")
  @ApiOperation({
    operationId: "planilha_da_revisao_orcamentos__orcamento_id__revisoes__numero__planilha_get",
    summary: "Planilha Da Revisao",
    description: `**Permissão:** \`${PERMISSAO_PLANILHA_REVISAO}\`\n\n`
      + "Planilha da revisão gravada: identificação, cobertura, totais (custo direto, conhecido, BDI e preço final), as\n"
      + "linhas com quantidade, preço, custo, fonte, vigência, origem e situação, os serviços e as pendências. Os valores\n"
      + "são os da revisão, não os da tabela de preços atual. Valor ausente sai em branco com o motivo ao lado, nunca zero;\n"
      + "sem `preco:ver`, preços, custos e totais saem em branco e as quantidades ficam.\n\n"
      + "`xlsx` (padrão) traz todas as células como texto. `csv` sai em UTF-8 com BOM, separado por `;`.",
  })
  @ApiPermissao(PERMISSAO_PLANILHA_REVISAO)
  @ApiParam({ name: "orcamento_id", required: true, schema: { type: "string", format: "uuid" } })
  @ApiParam({ name: "numero", required: true, schema: { type: "integer", minimum: 1, maximum: MAXIMO_NUMERO } })
  @ApiQuery({ name: "formato", required: false, schema: { type: "string", enum: [...FORMATOS], default: "xlsx" } })
  @ApiHeaderEmpresa()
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
  async planilha(
    @AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Param("orcamento_id") id: string,
    @Param("numero") numero: string, @Query("formato") formato: unknown, @Res() resposta: Response,
  ) {
    const lido = ler(id, numero, formato);
    const arquivo = await this.planilhas.gerar(ator, empresa, lido.id, lido.numero, lido.formato);
    resposta.status(200).set({
      "Content-Type": arquivo.tipo,
      "Content-Disposition": `attachment; filename="${arquivo.nome}"`,
      "Cache-Control": "no-store",
    }).send(arquivo.corpo);
  }
}
