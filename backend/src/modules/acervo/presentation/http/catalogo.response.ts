import { ApiProperty, ApiSchema } from "@nestjs/swagger";
import { ESTADOS_MODELO, UFS } from "../../domain/catalogo";

const decimal = (description: string, nullable = false) => ApiProperty({ type: String, nullable, description });
const instante = (nullable = false) => ApiProperty({ type: String, format: "date-time", nullable });

@ApiSchema({ name: "ModeloDoCatalogo", description: "Versão de obra-modelo do catálogo comum (igual para todas as empresas, sem preço)." })
export class ModeloDoCatalogoResposta {
  @ApiProperty({ type: "integer", description: "Id da versão (o que o orçamento cita em referencias_comuns)" }) id!: number;
  @ApiProperty({ description: "Código estável da obra-modelo; cada versão tem o mesmo código" }) codigo!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) versao!: number;
  @ApiProperty() titulo!: string;
  @ApiProperty() tipologia!: string;
  @ApiProperty({ enum: UFS }) uf!: string;
  @decimal("Início da faixa de porte, em m² (4 casas)") porte_min_m2!: string;
  @decimal("Fim da faixa de porte, em m² (4 casas); null = sem limite superior", true) porte_max_m2!: string | null;
  @decimal("Área da obra-modelo, em m² (4 casas); null = não informada", true) area_m2!: string | null;
  @ApiProperty({ description: "Mês da data-base, AAAA-MM", pattern: "^\\d{4}-\\d{2}$" }) data_base!: string;
  @ApiProperty({ description: "De onde vêm os dados" }) origem!: string;
  @ApiProperty({ description: "Autorização de uso registrada pela curadoria" }) autorizacao_uso!: string;
  @ApiProperty({ enum: ESTADOS_MODELO }) estado!: string;
  @instante() publicada_em!: string;
  @instante(true) retirada_em!: string | null;
}

@ApiSchema({ name: "QuantitativoDoModelo" })
export class QuantitativoDoModeloResposta {
  @ApiProperty() item!: string;
  @ApiProperty() unidade!: string;
  @decimal("Quantidade (4 casas)") quantidade!: string;
}

@ApiSchema({ name: "FatorDoModelo", description: "Consumo do insumo (em unidade) por unidade de referência (por_unidade)." })
export class FatorDoModeloResposta {
  @ApiProperty({ type: String, nullable: true }) servico!: string | null;
  @ApiProperty() insumo!: string;
  @ApiProperty() unidade!: string;
  @ApiProperty() por_unidade!: string;
  @decimal("Fator de consumo (10 casas)") fator!: string;
}

@ApiSchema({ name: "ModeloDoCatalogoDetalhe" })
export class ModeloDoCatalogoDetalheResposta extends ModeloDoCatalogoResposta {
  @ApiProperty({ type: String, nullable: true }) motivo_retirada!: string | null;
  @ApiProperty({ type: [QuantitativoDoModeloResposta] }) quantitativos!: QuantitativoDoModeloResposta[];
  @ApiProperty({ type: [FatorDoModeloResposta] }) fatores!: FatorDoModeloResposta[];
}
