import { ApiProperty, ApiSchema } from "@nestjs/swagger";
import { ESTADOS_MODELO } from "../../domain/catalogo";
import { PoliticaPrecoResposta } from "./politica-preco.response";

const texto = () => ApiProperty({ type: String, nullable: true });
const opcional = () => ApiProperty({ type: String, nullable: true, required: false });

@ApiSchema({ name: "OrcamentoCriado" })
export class OrcamentoCriadoResposta {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty() codigo!: string;
}

@ApiSchema({ name: "OrcamentoOrigem" })
export class OrcamentoOrigemResposta {
  @ApiProperty() nome_arquivo!: string;
  @texto() revisao!: string | null;
  @ApiProperty() aba!: string;
  @ApiProperty({ type: "integer" }) linha!: number;
  @ApiProperty() item_planilha_id!: string;
  @ApiProperty({ type: "integer" }) obra_id!: number;
  @ApiProperty() obra_nome!: string;
}

@ApiSchema({ name: "LinhaDoOrcamento" })
export class LinhaDoOrcamentoResposta {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty() descricao!: string;
  @ApiProperty() unidade!: string;
  @ApiProperty() quantidade!: string;
  @texto() custo_unitario!: string | null;
  @ApiProperty() estatistica!: string;
  @texto() estatistica_custo!: string | null;
  @ApiProperty() ajustado!: boolean;
  @ApiProperty({ type: "integer", nullable: true }) n_obras!: number | null;
  @ApiProperty({ type: [OrcamentoOrigemResposta] }) origens!: OrcamentoOrigemResposta[];
}

@ApiSchema({ name: "ReferenciaDoOrcamento" })
export class ReferenciaDoOrcamentoResposta {
  @ApiProperty({ type: "integer" }) obra_id!: number;
  @ApiProperty() obra_nome!: string;
  @texto() similaridade!: string | null;
}

@ApiSchema({ name: "ReferenciaComumDoOrcamento", description: "Versão do catálogo comum citada; continua aqui depois de retirada." })
export class ReferenciaComumDoOrcamentoResposta {
  @ApiProperty({ type: "integer" }) modelo_versao_id!: number;
  @ApiProperty() codigo!: string;
  @ApiProperty({ type: "integer" }) versao!: number;
  @ApiProperty() titulo!: string;
  @ApiProperty({ enum: ESTADOS_MODELO }) estado!: string;
  @texto() similaridade!: string | null;
}

@ApiSchema({ name: "OrcamentoDetalhe" })
export class OrcamentoDetalheResposta {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty() codigo!: string;
  @ApiProperty() titulo!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ type: String, format: "date-time" }) criado_em!: string;
  @texto() total!: string | null;
  @opcional() autor?: string | null;
  @ApiProperty({ type: "integer", default: 0, required: false }) n_itens?: number;
  @ApiProperty({ type: "integer", default: 0, required: false }) itens_sem_custo?: number;
  @opcional() cliente?: string | null;
  @texto() pedido_texto!: string | null;
  @opcional() observacao?: string | null;
  @ApiProperty({ type: [ReferenciaDoOrcamentoResposta] }) referencias!: ReferenciaDoOrcamentoResposta[];
  @ApiProperty({ type: [ReferenciaComumDoOrcamentoResposta] }) referencias_comuns!: ReferenciaComumDoOrcamentoResposta[];
  @ApiProperty({ type: [LinhaDoOrcamentoResposta] }) itens!: LinhaDoOrcamentoResposta[];
  @ApiProperty() pode_ver_precos!: boolean;
  @ApiProperty({
    type: String, pattern: "^[0-9a-f]{64}$",
    description: "Versão do rascunho lido. Envie em `rascunho_versao` ao emitir a revisão: se o rascunho mudou, a emissão dá 409.",
  }) rascunho_versao!: string;
  @ApiProperty({
    type: () => PoliticaPrecoResposta,
    description: "Política de preço atual da empresa, a que o resolvedor aplica a cálculos novos deste orçamento",
  }) politica_preco!: PoliticaPrecoResposta;
}
