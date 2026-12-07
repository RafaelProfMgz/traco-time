import { ApiExtraModels, ApiProperty, ApiPropertyOptional, ApiSchema, getSchemaPath } from "@nestjs/swagger";
import { ESTATISTICAS, STATUS_ORCAMENTO } from "../../domain/orcamento";

const decimal = (obrigatorio: boolean, maximo?: number) => ({
  anyOf: [{ type: "number", minimum: 0, ...(maximo !== undefined && { maximum: maximo }) }, { type: "string" },
    ...(obrigatorio ? [] : [{ type: "null" }])],
});

const opcional = (maxLength: number) => ApiPropertyOptional({ type: String, nullable: true, maxLength });
const texto = (minLength: number | undefined, maxLength: number) => ApiProperty({ type: String, minLength, maxLength });

@ApiSchema({ name: "ReferenciaNova" })
export class ReferenciaNovaDto {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) obra_id!: number;
  @ApiProperty(decimal(true, 100)) similaridade!: string | number;
}

@ApiSchema({ name: "ItemNovo" })
export class ItemNovoDto {
  @texto(1, 255) descricao!: string;
  @texto(undefined, 20) unidade!: string;
  @ApiProperty(decimal(true)) quantidade!: string | number;
  @ApiPropertyOptional(decimal(false)) custo_unitario?: string | number | null;
  @ApiProperty({ enum: ESTATISTICAS }) estatistica_quantidade!: string;
  @ApiPropertyOptional({ type: String, nullable: true, enum: ESTATISTICAS }) estatistica_custo?: string | null;
  @ApiPropertyOptional({ type: Boolean, default: false }) ajustado?: boolean;
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) n_obras!: number;
  @ApiPropertyOptional({ type: "array", items: { type: "integer" }, maxItems: 500 }) origens?: number[];
}

@ApiSchema({ name: "ReferenciaComumNova", description: "Versão publicada do catálogo comum (id de GET /catalogo/modelos)." })
export class ReferenciaComumNovaDto {
  @ApiProperty({ type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }) modelo_versao_id!: number;
  @ApiProperty(decimal(true, 100)) similaridade!: string | number;
}

@ApiExtraModels(ReferenciaNovaDto, ReferenciaComumNovaDto, ItemNovoDto)
@ApiSchema({ name: "OrcamentoNovo" })
export class OrcamentoNovoDto {
  @texto(1, 200) titulo!: string;
  @texto(undefined, 20000) pedido_texto!: string;
  @opcional(20000) pedido_md?: string | null;
  @ApiPropertyOptional({ type: "array", items: { $ref: getSchemaPath(ReferenciaNovaDto) }, maxItems: 50 })
  referencias?: ReferenciaNovaDto[];
  @ApiPropertyOptional({ type: "array", items: { $ref: getSchemaPath(ReferenciaComumNovaDto) }, maxItems: 50 })
  referencias_comuns?: ReferenciaComumNovaDto[];
  @ApiProperty({ type: "array", items: { $ref: getSchemaPath(ItemNovoDto) }, minItems: 1, maxItems: 5000 })
  itens!: ItemNovoDto[];
}

@ApiSchema({ name: "OrcamentoEdicao", description: "Campos enviados são alterados; os ausentes ficam como estão." })
export class OrcamentoEdicaoDto {
  @ApiPropertyOptional({ type: String, nullable: true, minLength: 1, maxLength: 200 }) titulo?: string | null;
  @opcional(20000) pedido_texto?: string | null;
  @opcional(5000) observacao?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, enum: STATUS_ORCAMENTO }) status?: string | null;
}

@ApiSchema({ name: "ItemEdicao", description: "Campos enviados são alterados. `custo_unitario: null` apaga o custo (não identificado)." })
export class ItemEdicaoDto {
  @ApiPropertyOptional({ type: String, nullable: true, minLength: 1, maxLength: 255 }) descricao?: string | null;
  @opcional(20) unidade?: string | null;
  @ApiPropertyOptional(decimal(false)) quantidade?: string | number | null;
  @ApiPropertyOptional(decimal(false)) custo_unitario?: string | number | null;
  @opcional(2000) justificativa?: string | null;
}

@ApiSchema({ name: "ItemManual", description: "Item digitado pelo orçamentista, sem obra de origem (estatística `manual`)." })
export class ItemManualDto {
  @texto(1, 255) descricao!: string;
  @texto(undefined, 20) unidade!: string;
  @ApiProperty(decimal(true)) quantidade!: string | number;
  @ApiPropertyOptional(decimal(false)) custo_unitario?: string | number | null;
}
