import { applyDecorators } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional, ApiResponse, type SchemaObject } from "@nestjs/swagger";
import { ApiResposta422 } from "../../../../infra/http/openapi";
import type { Integracao } from "../../application/integracoes.service";
import { CATALOGO, type Categoria, type ConfiguracaoIntegracao, type Situacao } from "../../domain/catalogo";

const CONFIGURACAO = {
  type: "object" as const,
  additionalProperties: { anyOf: [{ type: "string", nullable: true }, { type: "boolean" }] },
} satisfies SchemaObject;

export const EDICAO_INTEGRACAO = {
  type: "object" as const,
  required: ["ativa", "configuracao"],
  properties: { ativa: { type: "boolean" as const }, configuracao: CONFIGURACAO },
} satisfies SchemaObject;

class CampoResposta {
  @ApiProperty() chave!: string;
  @ApiProperty() rotulo!: string;
  @ApiProperty({ enum: ["texto", "url", "email", "selecao", "booleano"] }) tipo!: string;
  @ApiPropertyOptional() obrigatorio?: boolean;
  @ApiPropertyOptional() ajuda?: string;
  @ApiPropertyOptional() max?: number;
  @ApiPropertyOptional({
    type: "array", items: {
      type: "object", required: ["valor", "rotulo"], properties: { valor: { type: "string" }, rotulo: { type: "string" } },
    },
  })
  opcoes?: { valor: string; rotulo: string }[];
}

export class IntegracaoResposta {
  @ApiProperty({ example: "sinapi" }) id!: string;
  @ApiProperty() nome!: string;
  @ApiProperty() fornecedor!: string;
  @ApiProperty({ enum: [...new Set(CATALOGO.map(({ categoria }) => categoria))] }) categoria!: Categoria;
  @ApiProperty({ enum: ["disponivel", "em_desenvolvimento"] }) situacao!: Situacao;
  @ApiProperty() resumo!: string;
  @ApiProperty() descricao!: string;
  @ApiProperty() dadosQueSaem!: string;
  @ApiPropertyOptional({ type: "integer" }) issue?: number;
  @ApiProperty({ type: [CampoResposta] }) campos!: Integracao["campos"];
  @ApiProperty(EDICAO_INTEGRACAO) padrao!: Integracao["padrao"];
  @ApiProperty() ativa!: boolean;
  @ApiProperty(CONFIGURACAO) configuracao!: ConfiguracaoIntegracao;
  @ApiProperty({ type: "string", format: "date-time", nullable: true }) atualizado_em!: string | null;
  @ApiProperty({ type: "string", nullable: true }) atualizado_por_nome!: string | null;
}

export class IntegracoesResposta {
  @ApiProperty({ type: [IntegracaoResposta] }) integracoes!: Integracao[];
  @ApiProperty() pode_gerenciar!: boolean;
}

class ErroIntegracoes {
  @ApiProperty() detail!: string;
}

export function ApiErrosIntegracoes(edicao = false) {
  const comuns = [
    ApiResponse({ status: 400, description: "Selecione uma empresa ativa", type: ErroIntegracoes }),
    ApiResponse({ status: 401, description: "Autenticação necessária", type: ErroIntegracoes }),
    ApiResponse({ status: 403, description: "Acesso à empresa ou permissão negada", type: ErroIntegracoes }),
    ApiResponse({ status: 503, description: "Serviço temporariamente indisponível", type: ErroIntegracoes }),
  ];
  if (!edicao) return applyDecorators(...comuns, ApiResposta422());
  return applyDecorators(
    ...comuns,
    ApiResponse({ status: 404, description: "Integração não encontrada", type: ErroIntegracoes }),
    ApiResponse({ status: 409, description: "Integração em desenvolvimento", type: ErroIntegracoes }),
    ApiResponse({
      status: 422,
      description: "Configuração, corpo ou cabeçalho de empresa inválido",
      schema: {
        oneOf: [
          {
            type: "object", required: ["detail"],
            properties: { detail: { type: "object", additionalProperties: { type: "string" } } },
          },
          { $ref: "#/components/schemas/HTTPValidationError" },
        ],
      },
    }),
  );
}
