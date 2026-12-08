import { ApiProperty, ApiPropertyOptional, ApiSchema } from "@nestjs/swagger";
import { ESTADOS_COBERTURA, ESTADOS_REVISAO, FONTES_DA_LINHA } from "../../domain/revisao";
import { OrcamentoOrigemResposta } from "./orcamentos.response";
import { ServicoEmitidoDto } from "./revisoes.dto";

const SEM_PRECO = "Nulo sem `preco:ver`.";
const dinheiro = (description: string) => ApiProperty({ type: String, nullable: true, description });

@ApiSchema({ name: "ResponsavelDaRevisao" })
export class ResponsavelDaRevisaoResposta {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String, nullable: true }) nome!: string | null;
}

@ApiSchema({ name: "CoberturaDaRevisao", description: "Regra do B3: zero confirmado conta como precificado; preço ausente, como pendente." })
export class CoberturaDaRevisaoResposta {
  @ApiProperty({ type: String, enum: ESTADOS_COBERTURA }) estado!: string;
  @ApiProperty({ type: "integer" }) itens_precificados!: number;
  @ApiProperty({ type: "integer" }) itens_pendentes!: number;
}

@ApiSchema({ name: "OrigemCalculadaDaLinha", description: "Serviço e item do cálculo do planejamento que geraram a linha." })
export class OrigemCalculadaDaLinhaResposta {
  @ApiProperty({ type: String, description: "Código do serviço calculado" }) servico_codigo!: string;
  @ApiProperty({ type: String, description: "Código do insumo ou da composição fechada" }) item_codigo!: string;
  @ApiProperty({ type: String, nullable: true, enum: FONTES_DA_LINHA }) fonte!: string | null;
  @ApiProperty({ type: String, format: "date", nullable: true }) vigencia!: string | null;
}

@ApiSchema({ name: "OrigemDaLinhaEmitida", description: "De onde veio a linha do rascunho e quem a ajustou." })
export class OrigemDaLinhaEmitidaResposta {
  @ApiProperty({ type: String, format: "uuid", description: "Id do item no rascunho no momento da emissão" }) item_id!: string;
  @ApiProperty() estatistica!: string;
  @ApiProperty({ type: String, nullable: true }) estatistica_custo!: string | null;
  @ApiProperty({ type: "integer", nullable: true }) n_obras!: number | null;
  @ApiProperty() ajustado!: boolean;
  @ApiProperty({ type: String, nullable: true }) justificativa_ajuste!: string | null;
  @ApiProperty({ type: [OrcamentoOrigemResposta], description: "Itens de planilha de origem. Vazia sem `projeto:ver`." })
  itens_planilha!: OrcamentoOrigemResposta[];
  @ApiPropertyOptional({ type: () => OrigemCalculadaDaLinhaResposta, description: "Só nas linhas geradas pelo cálculo de serviços" })
  planejamento?: OrigemCalculadaDaLinhaResposta;
}

@ApiSchema({ name: "LinhaEmitida" })
export class LinhaEmitidaResposta {
  @ApiProperty({ type: "integer", minimum: 1 }) ordem!: number;
  @ApiProperty() descricao!: string;
  @ApiProperty() unidade!: string;
  @ApiProperty({ description: "Decimal em texto com 4 casas" }) quantidade!: string;
  @dinheiro(`Decimal com 4 casas. Nulo: preço ausente (pendência). ${SEM_PRECO}`) preco_unitario!: string | null;
  @dinheiro(`quantidade × preço, 2 casas. ${SEM_PRECO}`) custo!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: FONTES_DA_LINHA, description: "Nulo quando a linha não tem preço ou a fonte não foi registrada" })
  fonte!: string | null;
  @ApiProperty({ type: String, format: "date", nullable: true, description: "Vigência do preço; nula quando o rascunho não a registra" })
  vigencia!: string | null;
  @ApiProperty({ type: () => OrigemDaLinhaEmitidaResposta }) origem!: OrigemDaLinhaEmitidaResposta;
}

@ApiSchema({ name: "PendenciaDaRevisao" })
export class PendenciaDaRevisaoResposta {
  @ApiProperty({ description: "`preco_ausente`, `bdi_ausente` ou o tipo da pendência do serviço (E3)" }) tipo!: string;
  @ApiProperty() mensagem!: string;
  @ApiPropertyOptional({ type: "integer", description: "`ordem` da linha" }) linha?: number;
  @ApiPropertyOptional({ type: String, description: "Código do serviço" }) servico?: string;
}

const TOTAIS = {
  custo_direto: `Soma das linhas, só com cobertura completa. ${SEM_PRECO}`,
  custo_direto_conhecido: `Soma das linhas com preço (zero confirmado conta). Nulo sem nenhuma. ${SEM_PRECO}`,
  preco_final: `custo_direto × (1 + bdi_pct / 100), uma vez. Nulo com cobertura incompleta ou sem BDI. ${SEM_PRECO}`,
};

@ApiSchema({ name: "RevisaoOrcamentoResumo" })
export class RevisaoOrcamentoResumoResposta {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) numero!: number;
  @ApiProperty({ type: String, enum: ESTADOS_REVISAO }) estado!: string;
  @ApiProperty({ type: String, format: "date-time" }) criada_em!: string;
  @ApiProperty({ type: () => ResponsavelDaRevisaoResposta }) responsavel!: ResponsavelDaRevisaoResposta;
  @ApiProperty({ type: String, format: "date", nullable: true }) data_base!: string | null;
  @ApiProperty({ type: () => CoberturaDaRevisaoResposta }) cobertura!: CoberturaDaRevisaoResposta;
  @dinheiro(TOTAIS.custo_direto) custo_direto!: string | null;
  @dinheiro(TOTAIS.custo_direto_conhecido) custo_direto_conhecido!: string | null;
  @ApiProperty({ type: String, nullable: true, description: "BDI em %, 2 casas" }) bdi_pct!: string | null;
  @dinheiro(TOTAIS.preco_final) preco_final!: string | null;
  @ApiProperty({ type: "integer" }) n_pendencias!: number;
  @ApiProperty() pode_ver_precos!: boolean;
}

@ApiSchema({ name: "RevisaoOrcamento", description: "Cópia imutável do rascunho no momento da emissão." })
export class RevisaoOrcamentoResposta {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) numero!: number;
  @ApiProperty({ type: String, format: "uuid" }) orcamento_id!: string;
  @ApiProperty({ description: "Código do orçamento" }) orcamento_codigo!: string;
  @ApiProperty({ description: "Título do orçamento na emissão" }) titulo!: string;
  @ApiProperty({ type: String, enum: ESTADOS_REVISAO }) estado!: string;
  @ApiProperty({ type: String, format: "date-time" }) criada_em!: string;
  @ApiProperty({ type: () => ResponsavelDaRevisaoResposta }) responsavel!: ResponsavelDaRevisaoResposta;
  @ApiProperty({ type: String, format: "date", nullable: true }) data_base!: string | null;
  @ApiProperty({ type: String, nullable: true }) escopo!: string | null;
  @ApiProperty({ type: String, nullable: true }) exclusoes!: string | null;
  @ApiProperty({ type: String, nullable: true }) premissas!: string | null;
  @ApiProperty({ type: String, pattern: "^[0-9a-f]{64}$", description: "Versão do rascunho usada na emissão" }) rascunho_versao!: string;
  @ApiProperty({ type: [LinhaEmitidaResposta] }) linhas!: LinhaEmitidaResposta[];
  @ApiProperty({ type: [ServicoEmitidoDto] }) servicos!: ServicoEmitidoDto[];
  @ApiProperty({ type: () => CoberturaDaRevisaoResposta }) cobertura!: CoberturaDaRevisaoResposta;
  @dinheiro(TOTAIS.custo_direto) custo_direto!: string | null;
  @dinheiro(TOTAIS.custo_direto_conhecido) custo_direto_conhecido!: string | null;
  @ApiProperty({ type: String, nullable: true, description: "BDI em %, 2 casas" }) bdi_pct!: string | null;
  @dinheiro(TOTAIS.preco_final) preco_final!: string | null;
  @ApiProperty({ type: [PendenciaDaRevisaoResposta] }) pendencias!: PendenciaDaRevisaoResposta[];
  @ApiProperty({ description: "Falso: preços, custos e totais vêm nulos por falta de `preco:ver`, não por ausência" })
  pode_ver_precos!: boolean;
}
