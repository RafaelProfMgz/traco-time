import { ApiProperty, ApiSchema } from "@nestjs/swagger";
import { ORIGENS_COMPOSICAO, TIPOS_ITEM_COMPOSICAO, USOS_CUSTO } from "../../domain/composicao";

const anulavel = (description: string) => ApiProperty({ type: String, nullable: true, description });

@ApiSchema({ name: "ItemComposicao" })
export class ItemComposicaoResposta {
  @ApiProperty({ enum: TIPOS_ITEM_COMPOSICAO }) tipo!: string;
  @ApiProperty({ description: "Código do insumo ou serviço" }) codigo!: string;
  @ApiProperty() descricao!: string;
  @ApiProperty() unidade!: string;
  @ApiProperty({ type: String, description: "Consumo por unidade da composição (10 casas)" }) coeficiente!: string;
  @anulavel("Só em mão de obra; null = não declarada") especialidade!: string | null;
  @anulavel("Perda em % (4 casas); null = sem perda declarada") perda_pct!: string | null;
  @ApiProperty({ description: "O coeficiente já contém a perda (não aplicar de novo)" }) perda_inclusa_no_coeficiente!: boolean;
  @anulavel("Item servico que expande outra composição (da empresa e, se ela não tiver, comum)")
  composicao_filha_codigo!: string | null;
}

@ApiSchema({ name: "Composicao", description: "Versão imutável de uma composição da empresa ou comum." })
export class ComposicaoResposta {
  @ApiProperty({ format: "uuid", description: "Id da versão" }) id!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) versao!: number;
  @ApiProperty() codigo!: string;
  @ApiProperty() descricao!: string;
  @ApiProperty({ description: "Unidade do serviço" }) unidade!: string;
  @ApiProperty({ enum: ORIGENS_COMPOSICAO }) origem!: string;
  @ApiProperty({ format: "date", description: "Vale para data-base a partir deste dia" }) vigente_desde!: string;
  @ApiProperty({ enum: USOS_CUSTO, description: "fechado: custo da própria composição; filhos: soma dos itens" }) usa_custo!: string;
  @ApiProperty({ type: [ItemComposicaoResposta] }) itens!: ItemComposicaoResposta[];
}
