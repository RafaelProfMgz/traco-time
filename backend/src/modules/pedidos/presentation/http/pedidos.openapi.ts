import { applyDecorators } from "@nestjs/common";
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse } from "@nestjs/swagger";
import type { SchemaObject } from "@nestjs/swagger";
import { ApiPermissao } from "../../../../infra/http/http";
import { ApiHeaderEmpresa, ApiResposta422 } from "../../../../infra/http/openapi";
import { Erro, TextoDoPedido } from "./pedidos.response";

const PERMISSAO = "orcamento:criar";

const DESCRICAO_ERRO: Record<number, string> = {
  400: "`X-Empresa-Id` ausente quando o usuário tem várias empresas",
  401: "Token ausente, inválido, expirado ou revogado",
  403: "Sem vínculo com a empresa ou sem a permissão exigida",
  503: "Autenticação não configurada no servidor",
};

interface Pedido {
  operationId: string;
  summary: string;
  detalhe: string;
  campo: "arquivo" | "audio";
  descricaoCampo: string;
  resposta?: typeof TextoDoPedido;
}

export function ApiPedido({ operationId, summary, detalhe, campo, descricaoCampo, resposta = TextoDoPedido }: Pedido) {
  const titulo = campo === "arquivo" ? "Arquivo" : "Audio";
  const corpo = {
    title: `Body_${operationId}`,
    type: "object",
    required: [campo],
    properties: {
      [campo]: { title: titulo, description: descricaoCampo, type: "string", contentMediaType: "application/octet-stream" },
    },
  } as unknown as SchemaObject;
  return applyDecorators(
    ApiOperation({ operationId, summary, description: `**Permissão:** \`${PERMISSAO}\`\n\n${detalhe}` }),
    ApiPermissao(PERMISSAO),
    ApiConsumes("multipart/form-data"),
    ApiBody({ required: true, schema: corpo }),
    ApiHeaderEmpresa(),
    ApiResponse({ status: 200, description: "Successful Response", type: resposta }),
    ...[400, 401, 403, 503].map((status) => ApiResponse({ status, description: DESCRICAO_ERRO[status], type: Erro })),
    ApiResposta422(),
  );
}
