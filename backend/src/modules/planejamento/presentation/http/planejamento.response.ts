import { ApiProperty, ApiPropertyOptional, ApiSchema } from "@nestjs/swagger";

const texto = (nullable = false) => ApiProperty({ type: String, nullable });

@ApiSchema({ name: "Erro" })
export class ErroPlanejamento {
  @ApiProperty({ example: "exige a permissão orcamento:criar" }) detail!: string;
}

@ApiSchema({ name: "ObraReferencia", description: "Obra candidata a referência, com os campos de projeto revisados (nulo = não identificado)." })
export class ObraReferenciaResposta {
  @ApiProperty({ type: "integer" }) id!: number;
  @texto() nome!: string;
  @texto() tipologia!: string;
  @texto(true) cidade!: string | null;
  @texto(true) uf!: string | null;
  @ApiProperty({ type: "integer", nullable: true }) ano!: number | null;
  @texto(true) area_m2!: string | null;
  @texto() status!: string;
  @texto(true) comprimento!: string | null;
  @texto(true) largura!: string | null;
  @texto(true) altura!: string | null;
  @texto(true) capacidade!: string | null;
  @texto(true) fundacao!: string | null;
  @texto(true) arquivo!: string | null;
}

@ApiSchema({ name: "CampoComparado" })
export class CampoComparadoResposta {
  @texto() campo!: string;
  @ApiProperty({ type: Number, description: "(valor da obra − valor do pedido) / pedido × 100" }) diferenca_pct!: number;
}

@ApiSchema({ name: "ObraSemelhante" })
export class ObraSemelhanteResposta {
  @ApiProperty({ type: () => ObraReferenciaResposta }) obra!: ObraReferenciaResposta;
  @ApiProperty({ type: "integer", minimum: 0, maximum: 100 }) similaridade!: number;
  @ApiProperty({ type: () => [CampoComparadoResposta] }) comparados!: CampoComparadoResposta[];
  @ApiProperty({ type: [String], description: "Campos do pedido sem valor na obra" }) ausentes!: string[];
}

const FATOR_FAIXA = "Faixa usada no pré-filtro: medidas entre valor ÷ fator e valor × fator. "
  + "Nulo = sem filtro de medida (toda a tipologia foi ranqueada).";

@ApiSchema({ name: "ObrasSemelhantes" })
export class ObrasSemelhantesResposta {
  @ApiProperty({ type: () => [ObraSemelhanteResposta] }) semelhantes!: ObraSemelhanteResposta[];
  @ApiPropertyOptional({ type: Number, nullable: true, description: FATOR_FAIXA }) fator_faixa?: number | null;
}

@ApiSchema({ name: "ChavesDoPedido-Output", description: "Chaves extraídas do pedido. Nulo = não informado (nunca é preenchido com estimativa)." })
export class ChavesDoPedidoResposta {
  @ApiProperty({ type: String, minLength: 1, maxLength: 80 }) tipologia!: string;
  @ApiPropertyOptional({ type: String, nullable: true, description: "Área construída em m²" }) area?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) capacidade?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: "Em metros" }) comprimento?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: "Em metros" }) largura?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: "Em metros" }) altura?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, minLength: 1, maxLength: 80 }) fundacao?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, pattern: "^[A-Z]{2}$" }) uf?: string | null;
}

@ApiSchema({ name: "OrigemDoCampo", description: "De onde veio o valor: o texto digitado (`pedido`) ou um anexo, pelo número e nome." })
export class OrigemDoCampoResposta {
  @ApiProperty({ type: String, enum: ["pedido", "anexo"] }) fonte!: "pedido" | "anexo";
  @ApiPropertyOptional({ type: "integer", minimum: 1, maximum: 3, description: "Número do anexo, na ordem do envio" }) anexo?: number;
  @ApiPropertyOptional({ type: String }) nome?: string;
}

@ApiSchema({ name: "CampoConsolidado" })
export class CampoConsolidadoResposta {
  @ApiProperty({ type: String, description: "O mesmo valor de `chaves`" }) valor!: string;
  @ApiProperty({ type: String, nullable: true, description: "m², t ou m; nulo para campo sem unidade" }) unidade!: string | null;
  @ApiProperty({ type: () => [OrigemDoCampoResposta], description: "Fontes que informaram o valor. Vazia quando a fonte não foi indicada." })
  origens!: OrigemDoCampoResposta[];
}

const campo = () => ApiPropertyOptional({ type: () => CampoConsolidadoResposta });

@ApiSchema({ name: "CamposConsolidados", description: "Chaves da busca com unidade e origem. Campo sem valor ou em conflito fica de fora." })
export class CamposConsolidadosResposta {
  @campo() tipologia?: CampoConsolidadoResposta;
  @campo() area?: CampoConsolidadoResposta;
  @campo() capacidade?: CampoConsolidadoResposta;
  @campo() comprimento?: CampoConsolidadoResposta;
  @campo() largura?: CampoConsolidadoResposta;
  @campo() altura?: CampoConsolidadoResposta;
  @campo() fundacao?: CampoConsolidadoResposta;
  @campo() uf?: CampoConsolidadoResposta;
}

@ApiSchema({ name: "ValorDeFonte" })
export class ValorDeFonteResposta {
  @ApiProperty({ type: String }) valor!: string;
  @ApiProperty({ type: String, nullable: true }) unidade!: string | null;
  @ApiProperty({ type: () => OrigemDoCampoResposta }) origem!: OrigemDoCampoResposta;
}

@ApiSchema({
  name: "PendenciaDoPedido",
  description: "`conflito`: fontes com valores diferentes para `campo` (fora das chaves, salvo a tipologia, que a busca exige). "
    + "`leitura`: anexo ilegível ou leitor fora do ar. `leitura_cortada`: só o início do anexo foi lido.",
})
export class PendenciaDoPedidoResposta {
  @ApiProperty({ type: String, enum: ["conflito", "leitura", "leitura_cortada"] }) tipo!: string;
  @ApiProperty({ type: String }) mensagem!: string;
  @ApiPropertyOptional({ type: String, enum: ["tipologia", "area", "capacidade", "comprimento", "largura", "altura", "fundacao", "uf"] })
  campo?: string;
  @ApiPropertyOptional({ type: () => OrigemDoCampoResposta }) origem?: OrigemDoCampoResposta;
  @ApiPropertyOptional({ type: () => [ValorDeFonteResposta] }) valores?: ValorDeFonteResposta[];
}

@ApiSchema({ name: "RespostaDoAssistente" })
export class RespostaDoAssistenteResposta {
  @ApiProperty({ type: () => [ObraSemelhanteResposta] }) semelhantes!: ObraSemelhanteResposta[];
  @ApiPropertyOptional({ type: Number, nullable: true, description: FATOR_FAIXA }) fator_faixa?: number | null;
  @ApiProperty({ type: String, description: "O que a IA entendeu do pedido, em uma ou duas frases" }) entendimento!: string;
  @ApiProperty({ type: () => ChavesDoPedidoResposta }) chaves!: ChavesDoPedidoResposta;
  @ApiProperty({
    type: String, nullable: true,
    description: "Descrição e dicas em markdown. Valores fora da base vêm marcados como (estimativa). "
      + "Nulo se a IA falhou nesta etapa (a lista continua válida).",
  }) resposta!: string | null;
  @texto() modelo!: string;
  @ApiPropertyOptional({ type: () => CamposConsolidadosResposta }) campos?: CamposConsolidadosResposta;
  @ApiPropertyOptional({ type: () => [PendenciaDoPedidoResposta] }) pendencias?: PendenciaDoPedidoResposta[];
}
