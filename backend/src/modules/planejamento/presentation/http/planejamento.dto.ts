import { UnprocessableEntityException } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional, ApiSchema } from "@nestjs/swagger";
import {
  ArrayMaxSize, IsArray, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength,
} from "class-validator";
import { legacyValidation } from "../../../../infra/http/http";
import { IsPydanticDecimal } from "../../../../infra/http/pydantic";
import type { ValidarChaves } from "../../domain/assistente";
import { MAX_MODELOS_INDICADOR, MAX_OBRAS_INDICADOR } from "../../domain/indicador-historico";
import { MAX_ESPECIFICACOES } from "../../domain/pedido";
import { BASES, BASE_PADRAO, type Base, type Chaves } from "../../domain/planejamento";
import { FONTES_DE_PRECO, MAX_SERVICOS, REGIMES, REGRAS_DE_MEDICAO, UFS } from "../../domain/servicos";
import { AjusteManualDoServicoResposta, PedidoRevisavelResposta } from "./planejamento.response";

const UF = /^[A-Z]{2}$/;

export const DESCRICAO_BASE = "Onde buscar as referências: `minhas` (obras da empresa, padrão), `comum` (catálogo de obras-modelo) "
  + "ou `ambas` (as obras da empresa compatíveis primeiro, completadas pelo catálogo).";
const baseDaBusca = () => ApiPropertyOptional({ type: String, nullable: true, enum: [...BASES], default: BASE_PADRAO, description: DESCRICAO_BASE });
const REVISAO = /^[0-9a-f]{64}$/;
const medida = (maximo: number, description?: string) => ApiPropertyOptional({
  anyOf: [{ type: "number", minimum: 0, maximum: maximo }, { type: "string" }, { type: "null" }],
  ...(description ? { description } : {}),
});

@ApiSchema({ name: "ChavesDoPedido-Input", description: "Chaves extraídas do pedido. Nulo = não informado (nunca é preenchido com estimativa)." })
export class ChavesDoPedidoDto {
  @ApiProperty({ type: String, minLength: 1, maxLength: 80 })
  @IsString() @MinLength(1) @MaxLength(80) tipologia!: string;

  @medida(1e9, "Área construída em m²") @IsOptional() @IsPydanticDecimal({ ge: 0, le: 1e9 }) area?: string | null;
  @medida(1e9) @IsOptional() @IsPydanticDecimal({ ge: 0, le: 1e9 }) capacidade?: string | null;
  @medida(1e6, "Em metros") @IsOptional() @IsPydanticDecimal({ ge: 0, le: 1e6 }) comprimento?: string | null;
  @medida(1e6, "Em metros") @IsOptional() @IsPydanticDecimal({ ge: 0, le: 1e6 }) largura?: string | null;
  @medida(1e6, "Em metros") @IsOptional() @IsPydanticDecimal({ ge: 0, le: 1e6 }) altura?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, minLength: 1, maxLength: 80 })
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) fundacao?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, pattern: UF.source })
  @IsOptional() @IsString() @Matches(UF) uf?: string | null;

  @ApiPropertyOptional({
    type: String, nullable: true, pattern: REVISAO.source,
    description: "Revisão do pedido que originou estas chaves. Só volta na resposta, para rastreio; não muda a busca.",
  })
  @IsOptional() @IsString() @Matches(REVISAO) revisao_id?: string | null;

  @baseDaBusca() @IsOptional() @IsIn([...BASES]) base?: Base | null;
}

@ApiSchema({
  name: "CorrecaoDoCampo",
  description: "Valor dado pelo usuário. Medida em número ou texto pt-BR (`1.000`, `0,10`), com a unidade junto ou em `unidade`.",
})
export class CorrecaoDoCampoDto {
  @ApiProperty({ anyOf: [{ type: "string" }, { type: "number" }] }) valor!: string | number;
  @ApiPropertyOptional({ type: String, nullable: true, description: "m, cm, mm, m², ha, t ou kg. Sem unidade vale a do campo." })
  unidade?: string | null;
}

const correcao = () => ApiPropertyOptional({ type: () => CorrecaoDoCampoDto, nullable: true });

@ApiSchema({ name: "CorrecoesDoPedido", description: "Só os campos corrigidos ou confirmados. `null` apaga o campo, que volta a ser lacuna." })
export class CorrecoesDoPedidoDto {
  @correcao() tipologia?: CorrecaoDoCampoDto | null;
  @correcao() cidade?: CorrecaoDoCampoDto | null;
  @correcao() uf?: CorrecaoDoCampoDto | null;
  @correcao() area?: CorrecaoDoCampoDto | null;
  @correcao() comprimento?: CorrecaoDoCampoDto | null;
  @correcao() largura?: CorrecaoDoCampoDto | null;
  @correcao() altura?: CorrecaoDoCampoDto | null;
  @correcao() espessura?: CorrecaoDoCampoDto | null;
  @correcao() capacidade?: CorrecaoDoCampoDto | null;
  @correcao() fundacao?: CorrecaoDoCampoDto | null;
}

@ApiSchema({ name: "RevisarPedido" })
export class RevisarPedidoDto {
  @ApiProperty({ type: () => PedidoRevisavelResposta, description: "A revisão anterior completa, como o servidor a devolveu" })
  @IsObject() revisao!: Record<string, unknown>;

  @ApiPropertyOptional({ type: () => CorrecoesDoPedidoDto })
  @IsOptional() @IsObject() correcoes?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: String, isArray: true, maxItems: MAX_ESPECIFICACOES,
    description: "Substitui a lista de especificações, todas como confirmadas. Ausente mantém a lista anterior.",
  })
  @IsOptional() @IsArray() especificacoes?: unknown[];
}

@ApiSchema({ name: "ParametrosSinapiDoCalculo", description: "Referência SINAPI usada quando `fontes` inclui `sinapi`." })
export class ParametrosSinapiDoCalculoDto {
  @ApiProperty({ type: String, enum: [...UFS] }) uf!: string;
  @ApiProperty({ type: String, enum: [...REGIMES] }) regime!: string;
  @ApiPropertyOptional({
    type: String, nullable: true, pattern: "^\\d{4}-(0[1-9]|1[0-2])$",
    description: "Competência `AAAA-MM`, até o mês da data-base. Ausente vale o mês da data-base; sem referência importada até ela, "
      + "a linha fica pendente.",
  }) mes?: string | null;
}

@ApiSchema({
  name: "ServicoACalcular",
  description: "Serviço pelo código da composição, com a regra de medição, a quantidade adotada à mão ou as duas (a adotada vale e a "
    + "calculada fica como alternativa).",
})
export class ServicoACalcularDto {
  @ApiProperty({
    type: String, minLength: 1, maxLength: 60, pattern: "^[A-Za-z0-9]+([._-][A-Za-z0-9]+)*$",
    description: "Código da composição da empresa ou da base comum (a mesma regra do cadastro de composições)",
  }) codigo!: string;
  @ApiPropertyOptional({
    type: String, nullable: true, enum: [...REGRAS_DE_MEDICAO],
    description: "`area_x_espessura`: área × espessura do pedido, em m³. `verba`: 1 vb fixo (ex.: mobilização), não escala com a área.",
  }) medicao?: string | null;
  @ApiPropertyOptional({ type: () => AjusteManualDoServicoResposta, nullable: true }) ajuste_manual?: AjusteManualDoServicoResposta | null;
  @ApiPropertyOptional({
    type: String, nullable: true, pattern: REVISAO.source,
    description: "`chave_medicao` do cálculo anterior deste serviço: diz se a medida mudou e se um ajuste manual precisa de conciliação.",
  }) chave_medicao_anterior?: string | null;
}

@ApiSchema({ name: "CalcularServicos" })
export class CalcularServicosDto {
  @ApiProperty({ type: () => PedidoRevisavelResposta, description: "A revisão do pedido como o servidor a devolveu" })
  @IsObject() revisao!: Record<string, unknown>;

  @ApiProperty({ type: String, format: "date", description: "Data-base `AAAA-MM-DD`: escolhe a versão vigente de cada composição" })
  @IsString() data_base!: string;

  @ApiProperty({ type: () => [ServicoACalcularDto], minItems: 1, maxItems: MAX_SERVICOS })
  @IsArray() servicos!: unknown[];

  @ApiPropertyOptional({
    type: String, isArray: true, nullable: true, minItems: 1, uniqueItems: true, enum: [...FONTES_DE_PRECO],
    description: "Fontes de preço, da preferida à última. Ausente: a política salva da empresa (`GET /politica-preco`) ou, "
      + "sem ela, tabela própria e depois fornecedor. `cotacao_externa` ainda não tem provedor e cede à seguinte com aviso.",
  }) fontes?: string[] | null;

  @ApiPropertyOptional({ type: () => ParametrosSinapiDoCalculoDto, nullable: true, description: "Obrigatório quando `fontes` inclui `sinapi`." })
  sinapi?: ParametrosSinapiDoCalculoDto | null;
}

@ApiSchema({ name: "PerguntaAoAssistente" })
export class PerguntaAoAssistenteDto {
  @ApiProperty({ type: String, minLength: 3, maxLength: 2000, description: "Pedido em texto livre" })
  @IsString() @MinLength(3) @MaxLength(2000) pergunta!: string;

  @baseDaBusca() @IsOptional() @IsIn([...BASES]) base?: Base | null;
}

const ID_MAXIMO = 2_147_483_647;

@ApiSchema({ name: "PedidoDeIndicadores", description: "Obras da empresa e versões do catálogo comum escolhidas como referência." })
export class PedidoDeIndicadoresDto {
  @ApiPropertyOptional({
    type: "integer", isArray: true, nullable: true, maxItems: MAX_OBRAS_INDICADOR, minimum: 1, maximum: ID_MAXIMO,
    description: "Ids das obras da empresa",
  })
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_OBRAS_INDICADOR) @IsInt({ each: true }) @Min(1, { each: true }) @Max(ID_MAXIMO, { each: true })
  obras?: number[] | null;

  @ApiPropertyOptional({
    type: "integer", isArray: true, nullable: true, maxItems: MAX_MODELOS_INDICADOR, minimum: 1, maximum: ID_MAXIMO,
    description: "Ids das versões do catálogo comum (`modelo_versao_id`)",
  })
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_MODELOS_INDICADOR) @IsInt({ each: true }) @Min(1, { each: true }) @Max(ID_MAXIMO, { each: true })
  modelos?: number[] | null;
}

type Detalhe = { loc?: unknown[] }[];

/** Valida o corpo com as regras e mensagens do Pydantic. Inválido lança 422 no formato do FastAPI. */
export async function validarCorpo<T extends object>(classe: new () => T, corpo: unknown): Promise<T> {
  return await legacyValidation().transform(corpo, { type: "body", metatype: classe, data: undefined }) as T;
}

export function chavesDoDto(dto: ChavesDoPedidoDto): Chaves {
  return {
    tipologia: dto.tipologia,
    area: dto.area ?? null,
    capacidade: dto.capacidade ?? null,
    comprimento: dto.comprimento ?? null,
    largura: dto.largura ?? null,
    altura: dto.altura ?? null,
    fundacao: dto.fundacao ?? null,
    uf: dto.uf ?? null,
  };
}

/** As mesmas regras do corpo de `/planejamento/semelhantes`, aplicadas às chaves que a IA montou. */
export const validarChaves: ValidarChaves = async (dados) => {
  try {
    return { ok: true, chaves: chavesDoDto(await validarCorpo(ChavesDoPedidoDto, dados)) };
  } catch (erro) {
    if (!(erro instanceof UnprocessableEntityException)) throw erro;
    const detalhe = (erro.getResponse() as { detail?: Detalhe }).detail ?? [];
    return { ok: false, campos: detalhe.map(({ loc }) => loc?.[1] as string | number | undefined) };
  }
};
