import { applyDecorators, type Type } from "@nestjs/common";
import { ApiOperation, ApiProperty, ApiQuery, ApiResponse } from "@nestjs/swagger";
import { ApiPermissao } from "../../../../infra/http/http";
import { ApiHeaderEmpresa, ApiResposta422 } from "../../../../infra/http/openapi";
import { TIPOS_HISTORICO } from "../../domain/busca";

export class Erro {
  @ApiProperty({ example: "exige a permissão orcamento:criar" }) detail!: string;
}

const DESCRICAO_ERRO: Record<number, string> = {
  400: "`X-Empresa-Id` ausente quando o usuário tem várias empresas",
  401: "Token ausente, inválido, expirado ou revogado",
  403: "Sem vínculo com a empresa ou sem a permissão exigida",
  503: "Autenticação não configurada no servidor",
};

type Esquema = Record<string, unknown>;
interface Parametro {
  name: string;
  required?: boolean;
  description?: string;
  schema: Esquema;
}

const anulavel = (esquema: Esquema): Esquema => ({ anyOf: [esquema, { type: "null" }] });

export const consulta = (descricao: string): Parametro => ({
  name: "q", required: true, description: descricao,
  schema: { description: descricao, maxLength: 200, minLength: 1, title: "Q", type: "string" },
});

export const obraId: Parametro = {
  name: "obra_id",
  schema: { ...anulavel({ exclusiveMinimum: 0, maximum: 2147483647, type: "integer" }), title: "Obra Id" },
};

export const limite = (padrao: number, maximo: number): Parametro => ({
  name: "limite", schema: { default: padrao, maximum: maximo, minimum: 1, title: "Limite", type: "integer" },
});

export const offset: Parametro = {
  name: "offset", schema: { default: 0, exclusiveMaximum: 1000, minimum: 0, title: "Offset", type: "integer" },
};

export const tipoHistorico: Parametro = {
  name: "tipo", schema: { ...anulavel({ enum: [...TIPOS_HISTORICO], type: "string" }), title: "Tipo" },
};

export const incluirPendentes: Parametro = {
  name: "incluir_pendentes",
  description: "Inclui o que ainda não foi revisado (exige projeto:importar)",
  schema: {
    default: false, description: "Inclui o que ainda não foi revisado (exige projeto:importar)",
    title: "Incluir Pendentes", type: "boolean",
  },
};

export const filtrosDeItens: Parametro[] = [
  obraId,
  { name: "insumo_id", schema: { ...anulavel({ format: "uuid", type: "string" }), title: "Insumo Id" } },
  {
    name: "quantidade", description: "Quantidade aproximada: a faixa abre até 5 itens",
    schema: {
      ...anulavel({ exclusiveMinimum: 0, maximum: 1000000000000, type: "number" }),
      description: "Quantidade aproximada: a faixa abre até 5 itens", title: "Quantidade",
    },
  },
  {
    name: "fornecedor", description: "Nome aproximado do fornecedor",
    schema: {
      ...anulavel({ maxLength: 200, minLength: 2, type: "string" }),
      description: "Nome aproximado do fornecedor", title: "Fornecedor",
    },
  },
];

interface Busca {
  operationId: string;
  summary: string;
  permissao: string;
  detalhe?: string;
  parametros: Parametro[];
  resposta: Type<unknown>;
  lista?: boolean;
}

/** Busca global: qualquer membro da empresa; cada grupo da resposta exige a sua permissão. */
export function ApiBuscaGlobal(resposta: Type<unknown>) {
  return applyDecorators(
    ApiOperation({
      operationId: "buscar_global_busca_global_get", summary: "Buscar Global",
      description: "**Permissão:** membro da empresa; cada grupo exige a sua (`obra:ver`, `orcamento:ver`, `fornecedor:ver`, "
        + "`projeto:ver`) e volta nulo sem ela.\n\n"
        + "Barra \"Buscar ou ir para\": poucas obras, orçamentos, fornecedores e trechos de documentos da empresa ativa que\n"
        + "casam com o texto. Obras, orçamentos e trechos vêm do Meilisearch e são confirmados no Postgres; fornecedores, por\n"
        + "nome parecido no Postgres. Os trechos são texto bruto, sem revisão humana.",
    }),
    ApiQuery({ name: "q", required: true, description: "Texto para buscar", schema: { description: "Texto para buscar", maxLength: 200, minLength: 1, title: "Q", type: "string" } }),
    ApiQuery({ name: "limite", required: false, schema: { default: 5, maximum: 10, minimum: 1, title: "Limite", type: "integer" } }),
    ApiHeaderEmpresa(),
    ApiResponse({ status: 200, description: "Successful Response", type: resposta }),
    ...[400, 401, 403, 503].map((status) => ApiResponse({ status, description: DESCRICAO_ERRO[status], type: Erro })),
    ApiResposta422(),
  );
}

export function ApiBusca({ operationId, summary, permissao, detalhe, parametros, resposta, lista }: Busca) {
  return applyDecorators(
    ApiOperation({
      operationId, summary,
      description: `**Permissão:** \`${permissao}\`${detalhe ? `\n\n${detalhe}` : ""}`,
    }),
    ApiPermissao(permissao),
    ...parametros.map(({ name, required = false, description, schema }) => ApiQuery({ name, required, description, schema })),
    ApiHeaderEmpresa(),
    ApiResponse({ status: 200, description: "Successful Response", type: resposta, isArray: lista }),
    ...[400, 401, 403, 503].map((status) => ApiResponse({ status, description: DESCRICAO_ERRO[status], type: Erro })),
    ApiResposta422(),
  );
}
