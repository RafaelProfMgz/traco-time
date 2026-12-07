import { ApiExtraModels, ApiProperty, ApiPropertyOptional, ApiSchema, getSchemaPath } from "@nestjs/swagger";
import { CODIGO_COMPOSICAO, MAXIMO_ITENS, TIPOS_ITEM_COMPOSICAO, USOS_CUSTO } from "../../domain/composicao";

const decimal = (description: string, anulavel = false) => ({
  anyOf: [{ type: "number", minimum: 0 }, { type: "string" }, ...(anulavel ? [{ type: "null" }] : [])], description,
});
const texto = (maxLength: number) => ApiProperty({ type: String, minLength: 1, maxLength });

@ApiSchema({ name: "NovoItemComposicao" })
export class NovoItemComposicaoDto {
  @ApiProperty({ enum: TIPOS_ITEM_COMPOSICAO }) tipo!: string;
  @texto(60) codigo!: string;
  @texto(255) descricao!: string;
  @texto(20) unidade!: string;
  @ApiProperty(decimal("Consumo por unidade da composição, >= 0, até 10 casas")) coeficiente!: string | number;
  @ApiPropertyOptional({ type: String, nullable: true, minLength: 1, maxLength: 80, description: "Só em item mao_de_obra" })
  especialidade?: string | null;
  @ApiPropertyOptional(decimal("Perda em %, >= 0, até 4 casas; null ou ausente = sem perda declarada", true))
  perda_pct?: string | number | null;
  @ApiPropertyOptional({ type: Boolean, default: false }) perda_inclusa_no_coeficiente?: boolean;
  @ApiPropertyOptional({
    type: String, nullable: true, maxLength: 60, pattern: CODIGO_COMPOSICAO.source,
    description: "Só em item servico: composição filha, vigente na data da versão (da empresa ou comum)",
  })
  composicao_filha_codigo?: string | null;
}

@ApiExtraModels(NovoItemComposicaoDto)
@ApiSchema({
  name: "NovaComposicao",
  description: "Versão nova de uma composição da empresa. Campos desconhecidos são recusados.",
})
export class NovaComposicaoDto {
  @ApiProperty({ type: String, minLength: 1, maxLength: 60, pattern: CODIGO_COMPOSICAO.source }) codigo!: string;
  @texto(255) descricao!: string;
  @texto(20) unidade!: string;
  @ApiProperty({ type: String, format: "date", description: "Igual ou posterior à vigência da última versão do código" })
  vigente_desde!: string;
  @ApiProperty({ enum: USOS_CUSTO }) usa_custo!: string;
  @ApiProperty({ type: "array", items: { $ref: getSchemaPath(NovoItemComposicaoDto) }, minItems: 1, maxItems: MAXIMO_ITENS })
  itens!: NovoItemComposicaoDto[];
}
