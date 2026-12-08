import { ApiProperty, ApiPropertyOptional, ApiSchema } from "@nestjs/swagger";
import { CAMPOS_DO_PEDIDO, MAX_ESPECIFICACOES, NATUREZAS, RESULTADOS } from "../../domain/pedido";
import { BASES, CAMPOS_CHAVES } from "../../domain/planejamento";
import { SITUACOES_DE_PRECO } from "../../domain/custos";
import { DENOMINADORES, SITUACOES_INDICADOR } from "../../domain/indicador-historico";
import {
  FONTES_COM_PRECO, FONTES_DE_PRECO, ORIGENS_COMPOSICAO, REGRAS_DE_MEDICAO, TIPOS_DE_ITEM, TIPOS_DE_PENDENCIA, USOS_DE_CUSTO,
} from "../../domain/servicos";

const texto = (nullable = false) => ApiProperty({ type: String, nullable });

@ApiSchema({ name: "Erro" })
export class ErroPlanejamento {
  @ApiProperty({ example: "exige a permissão orcamento:criar" }) detail!: string;
}

@ApiSchema({
  name: "ObraOuModelo",
  description: "Obra candidata a referência, com os campos de projeto revisados (nulo = não identificado). Na obra-modelo da base "
    + "comum, `id` é nulo, `nome` é o título do modelo, `status` o estado da versão e o que o catálogo não tem vem nulo.",
})
export class ObraReferenciaResposta {
  @ApiProperty({ type: "integer", nullable: true, description: "Id da obra da empresa. Nulo na obra-modelo da base comum (veja `modelo_versao_id`)." })
  id!: number | null;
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

const ORIGENS = ["privada", "comum"] as const;

@ApiSchema({ name: "ObraSemelhante" })
export class ObraSemelhanteResposta {
  @ApiProperty({ type: () => ObraReferenciaResposta }) obra!: ObraReferenciaResposta;
  @ApiProperty({ type: String, enum: [...ORIGENS], description: "`privada`: obra da empresa. `comum`: obra-modelo do catálogo comum." })
  origem!: string;
  @ApiProperty({ type: "integer", nullable: true, description: "Versão da obra-modelo citada. Nulo na obra privada." })
  modelo_versao_id!: number | null;
  @ApiProperty({ type: "integer", minimum: 0, maximum: 100 }) similaridade!: number;
  @ApiProperty({ type: () => [CampoComparadoResposta] }) comparados!: CampoComparadoResposta[];
  @ApiProperty({ type: [String], description: "Campos do pedido sem valor na obra" }) ausentes!: string[];
}

const FATOR_FAIXA = "Faixa usada no pré-filtro: medidas entre valor ÷ fator e valor × fator. "
  + "Nulo = sem filtro de medida (toda a tipologia foi ranqueada).";

const REVISAO_ID = { type: String, pattern: "^[0-9a-f]{64}$" } as const;

@ApiSchema({ name: "FonteIndisponivel", description: "Fonte consultada que falhou: a lista traz só o que as outras devolveram." })
export class FonteIndisponivelResposta {
  @ApiProperty({ type: String, enum: [...ORIGENS] }) fonte!: string;
  @ApiProperty({ type: String }) mensagem!: string;
}

const BASE = () => ApiProperty({ type: String, enum: [...BASES], description: "A base usada na busca" });
const FONTES = () => ApiProperty({
  type: () => [FonteIndisponivelResposta], description: "Fontes que falharam. Vazia quando todas responderam.",
});
const LACUNAS = () => ApiProperty({
  type: String, isArray: true, enum: [...CAMPOS_CHAVES],
  description: "Chaves da busca sem valor: o que falta informar quando nenhuma obra é comparável.",
});

@ApiSchema({ name: "ObrasSemelhantes" })
export class ObrasSemelhantesResposta {
  @ApiProperty({
    type: () => [ObraSemelhanteResposta],
    description: "Em `ambas`, as obras da empresa vêm primeiro e as obras-modelo completam a lista.",
  }) semelhantes!: ObraSemelhanteResposta[];
  @ApiPropertyOptional({ type: Number, nullable: true, description: FATOR_FAIXA }) fator_faixa?: number | null;
  @ApiProperty({ ...REVISAO_ID, nullable: true, description: "O `revisao_id` enviado no pedido, devolvido para rastreio. Nulo quando não foi enviado." })
  revisao_id!: string | null;
  @BASE() base!: string;
  @FONTES() fontes_indisponiveis!: FonteIndisponivelResposta[];
  @LACUNAS() lacunas!: string[];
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

@ApiSchema({
  name: "OrigemDoCampo",
  description: "De onde veio o valor: o texto digitado (`pedido`) ou um anexo, pelo número e nome e, na pendência de leitura, a página.",
})
export class OrigemDoCampoResposta {
  @ApiProperty({ type: String, enum: ["pedido", "anexo"] }) fonte!: "pedido" | "anexo";
  @ApiPropertyOptional({ type: "integer", minimum: 1, maximum: 3, description: "Número do anexo, na ordem do envio" }) anexo?: number;
  @ApiPropertyOptional({ type: String }) nome?: string;
  @ApiPropertyOptional({ type: "integer", minimum: 1, description: "Página do anexo a que a pendência de leitura se refere" }) pagina?: number;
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
    + "`leitura`: anexo ilegível, leitor fora do ar ou aviso do leitor (página ilegível, OCR desligado ou indisponível, "
    + "tabela repetida como texto e imagem), com a página em `origem` quando o aviso é de uma página. "
    + "`leitura_cortada`: só o início do anexo foi lido.",
})
export class PendenciaDoPedidoResposta {
  @ApiProperty({ type: String, enum: ["conflito", "leitura", "leitura_cortada"] }) tipo!: string;
  @ApiProperty({ type: String }) mensagem!: string;
  @ApiPropertyOptional({ type: String, enum: ["tipologia", "area", "capacidade", "comprimento", "largura", "altura", "fundacao", "uf"] })
  campo?: string;
  @ApiPropertyOptional({ type: () => OrigemDoCampoResposta }) origem?: OrigemDoCampoResposta;
  @ApiPropertyOptional({ type: () => [ValorDeFonteResposta] }) valores?: ValorDeFonteResposta[];
}

@ApiSchema({
  name: "EvidenciaDoCampo",
  description: "De onde veio o valor: `pedido` (texto digitado), `anexo` (número, nome e, quando o leitor permite, página, aba, "
    + "linha do texto lido e trecho) ou `usuario` (corrigido ou reenviado pelo usuário, sem evidência que o servidor possa reconferir).",
})
export class EvidenciaDoCampoResposta {
  @ApiProperty({ type: String, enum: ["pedido", "anexo", "usuario"] }) fonte!: string;
  @ApiPropertyOptional({ type: "integer", minimum: 1, maximum: 3 }) anexo?: number;
  @ApiPropertyOptional({ type: String }) nome?: string;
  @ApiPropertyOptional({ type: "integer", minimum: 1 }) pagina?: number;
  @ApiPropertyOptional({ type: String }) aba?: string;
  @ApiPropertyOptional({ type: "integer", minimum: 1, description: "Linha no texto lido do anexo" }) linha?: number;
  @ApiPropertyOptional({ type: String, maxLength: 200, description: "Linha da fonte onde o valor aparece" }) trecho?: string;
}

const NATUREZA = "`declarado`: dito pelo usuário. `extraido`: achado no texto do anexo. `inferido`: o modelo informou, mas o valor "
  + "não aparece no texto da fonte. `confirmado`: o usuário confirmou ou corrigiu.";

@ApiSchema({ name: "ValorDoPedido" })
export class ValorDoPedidoResposta {
  @ApiProperty({ type: String, description: "Como estava na fonte ou como o usuário digitou (ex.: `1.000`, `0,10`)" }) valor_original!: string;
  @ApiProperty({ type: String, nullable: true }) unidade_original!: string | null;
  @ApiProperty({ type: String, description: "Decimal em texto na unidade normalizada (medidas) ou texto aparado" }) valor!: string;
  @ApiProperty({ type: String, nullable: true, enum: ["m²", "m", "t"], description: "Nulo em campo de texto" }) unidade!: string | null;
  @ApiProperty({ type: String, enum: [...NATUREZAS], description: NATUREZA }) natureza!: string;
  @ApiProperty({ type: () => EvidenciaDoCampoResposta }) origem!: EvidenciaDoCampoResposta;
}

const valorDoPedido = () => ApiProperty({ type: () => ValorDoPedidoResposta, nullable: true });

@ApiSchema({ name: "CamposDoPedido", description: "Todos os campos, sempre presentes. Nulo = lacuna ou conflito, nunca estimativa." })
export class CamposDoPedidoResposta {
  @valorDoPedido() tipologia!: ValorDoPedidoResposta | null;
  @valorDoPedido() cidade!: ValorDoPedidoResposta | null;
  @valorDoPedido() uf!: ValorDoPedidoResposta | null;
  @valorDoPedido() area!: ValorDoPedidoResposta | null;
  @valorDoPedido() comprimento!: ValorDoPedidoResposta | null;
  @valorDoPedido() largura!: ValorDoPedidoResposta | null;
  @valorDoPedido() altura!: ValorDoPedidoResposta | null;
  @valorDoPedido() espessura!: ValorDoPedidoResposta | null;
  @valorDoPedido() capacidade!: ValorDoPedidoResposta | null;
  @valorDoPedido() fundacao!: ValorDoPedidoResposta | null;
}

@ApiSchema({ name: "EspecificacaoDoPedido" })
export class EspecificacaoDoPedidoResposta {
  @ApiProperty({ type: String, maxLength: 200 }) texto!: string;
  @ApiProperty({ type: String, enum: [...NATUREZAS] }) natureza!: string;
  @ApiProperty({ type: () => EvidenciaDoCampoResposta }) origem!: EvidenciaDoCampoResposta;
}

@ApiSchema({ name: "ConflitoDoPedido", description: "Pergunta ao usuário: as fontes deram valores diferentes. Cada valor vem com a sua origem." })
export class ConflitoDoPedidoResposta {
  @ApiProperty({ type: String, enum: [...CAMPOS_DO_PEDIDO] }) campo!: string;
  @ApiProperty({ type: String }) mensagem!: string;
  @ApiProperty({ type: () => [ValorDoPedidoResposta] }) valores!: ValorDoPedidoResposta[];
}

@ApiSchema({
  name: "PedidoRevisavel",
  description: "Pedido identificado por revisão. `revisao_id` é o HMAC-SHA256, com segredo do servidor, do conteúdo normalizado e da "
    + "empresa: a mesma entrada dá a mesma revisão, e o cliente não consegue fabricar uma. "
    + "As pendências do pedido são `conflitos` (perguntas) e `lacunas` (campos sem fonte).",
})
export class PedidoRevisavelResposta {
  @ApiProperty(REVISAO_ID) revisao_id!: string;
  @ApiProperty({ ...REVISAO_ID, nullable: true }) revisao_anterior!: string | null;
  @ApiProperty({ type: () => CamposDoPedidoResposta }) campos!: CamposDoPedidoResposta;
  @ApiProperty({ type: () => [EspecificacaoDoPedidoResposta], maxItems: MAX_ESPECIFICACOES }) especificacoes!: EspecificacaoDoPedidoResposta[];
  @ApiProperty({ type: () => [ConflitoDoPedidoResposta] }) conflitos!: ConflitoDoPedidoResposta[];
  @ApiProperty({ type: String, isArray: true, enum: [...CAMPOS_DO_PEDIDO] }) lacunas!: string[];
}

@ApiSchema({ name: "RevisaoDoPedido" })
export class RevisaoDoPedidoResposta {
  @ApiProperty({ type: () => PedidoRevisavelResposta }) pedido!: PedidoRevisavelResposta;
  @ApiProperty({
    type: String, isArray: true, enum: [...RESULTADOS],
    description: "Resultados que dependiam de um valor que mudou e precisam ser refeitos (ex.: espessura invalida `volume`).",
  }) invalidados!: string[];
}

@ApiSchema({ name: "RespostaDoAssistente" })
export class RespostaDoAssistenteResposta {
  @ApiProperty({ type: () => [ObraSemelhanteResposta] }) semelhantes!: ObraSemelhanteResposta[];
  @ApiPropertyOptional({ type: Number, nullable: true, description: FATOR_FAIXA }) fator_faixa?: number | null;
  @BASE() base!: string;
  @FONTES() fontes_indisponiveis!: FonteIndisponivelResposta[];
  @LACUNAS() lacunas!: string[];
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
  @ApiPropertyOptional({ type: () => PedidoRevisavelResposta }) pedido?: PedidoRevisavelResposta;
}

const QUANTIDADE = "Decimal em texto com 4 casas";

@ApiSchema({ name: "AjusteManualDoServico", description: "Quantidade adotada à mão, na unidade da composição, com o motivo." })
export class AjusteManualDoServicoResposta {
  @ApiProperty({ type: String, pattern: "^\\d{1,12}(\\.\\d{1,6})?$", description: "Decimal em texto, zero ou mais" }) quantidade!: string;
  @ApiProperty({ type: String, minLength: 3, maxLength: 500 }) justificativa!: string;
}

@ApiSchema({ name: "ParametroDaMedicao", description: "Medida do pedido usada na conta, com a natureza que ela tinha na revisão." })
export class ParametroDaMedicaoResposta {
  @ApiProperty({ type: String, enum: [...CAMPOS_DO_PEDIDO] }) campo!: string;
  @ApiProperty({ type: String, description: "Decimal em texto na unidade normalizada" }) valor!: string;
  @ApiProperty({ type: String, nullable: true }) unidade!: string | null;
  @ApiProperty({ type: String, enum: [...NATUREZAS] }) natureza!: string;
}

@ApiSchema({ name: "OrigemDoServico", description: "Composição usada: id, versão vigente na data-base e se é da empresa ou da base comum." })
export class OrigemDoServicoResposta {
  @ApiProperty({ type: String, format: "uuid", description: "Id da versão da composição" }) composicao_id!: string;
  @texto() codigo!: string;
  @texto() descricao!: string;
  @ApiProperty({ type: "integer" }) versao!: number;
  @ApiProperty({ type: String, enum: [...ORIGENS_COMPOSICAO] }) origem!: string;
  @texto() unidade!: string;
  @ApiProperty({ type: String, format: "date" }) vigente_desde!: string;
  @ApiProperty({ type: String, enum: [...USOS_DE_CUSTO] }) usa_custo!: string;
}

@ApiSchema({ name: "ContribuicaoDoInsumo", description: "Uma composição e um item que somaram nesta linha." })
export class ContribuicaoDoInsumoResposta {
  @ApiProperty({ type: String, description: "Código da composição que traz o item" }) composicao!: string;
  @ApiProperty({ type: "integer" }) composicao_versao!: number;
  @ApiProperty({ type: String, description: "Por unidade da composição" }) coeficiente!: string;
  @ApiProperty({ type: String, nullable: true }) perda_pct!: string | null;
  @ApiProperty({ type: Boolean, description: "Falso quando a perda já está no coeficiente ou não foi informada" }) perda_aplicada!: boolean;
  @ApiProperty({ type: String, description: QUANTIDADE }) quantidade!: string;
}

const SITUACAO_PRECO = "`precificado`: a fonte deu um preço (zero confirmado conta). `pendente`: nenhuma fonte deu preço. `revisao`: "
  + "preços empatados ou código SINAPI ambíguo. `sem_permissao`: o usuário não tem `orcamento:criar`.";

const PRECO = {
  situacao: () => ApiProperty({ type: String, enum: [...SITUACOES_DE_PRECO], description: SITUACAO_PRECO }),
  unitario: () => ApiProperty({
    type: String, nullable: true, description: "Decimal com a escala da fonte. `null` sem preço ou sem `preco:ver`, nunca zero.",
  }),
  custo: () => ApiProperty({
    type: String, nullable: true, description: "Quantidade × preço unitário, decimal com 2 casas. `null` sem preço ou sem `preco:ver`.",
  }),
  fonte: () => ApiProperty({ type: String, nullable: true, enum: [...FONTES_COM_PRECO] }),
  vigencia: () => ApiProperty({ type: String, format: "date", nullable: true, description: "Início da vigência do preço escolhido" }),
  motivo: () => ApiProperty({
    type: String, nullable: true, description: "Motivo do resolvedor de preços do acervo (ex.: `codigo_unidade`, `sem_preco`). Nulo em `sem_permissao`.",
  }),
  detalhe: () => ApiProperty({ type: String, description: "Explicação da escolha ou da falta de preço, com as fontes que não deram preço" }),
};

@ApiSchema({
  name: "InsumoCalculado",
  description: "Material, mão de obra, equipamento ou serviço auxiliar, somado por código e unidade, com o preço e o custo da linha. "
    + "Composição filha `filhos` entra pelos itens dela; `fechado` entra como uma linha de serviço.",
})
export class InsumoCalculadoResposta {
  @ApiProperty({ type: String, enum: [...TIPOS_DE_ITEM] }) tipo!: string;
  @texto() codigo!: string;
  @texto() descricao!: string;
  @texto() unidade!: string;
  @ApiProperty({ type: String, description: QUANTIDADE }) quantidade!: string;
  @ApiProperty({ type: () => [ContribuicaoDoInsumoResposta] }) origens!: ContribuicaoDoInsumoResposta[];
  @PRECO.situacao() situacao_preco!: string;
  @PRECO.unitario() preco_unitario!: string | null;
  @PRECO.custo() custo!: string | null;
  @PRECO.fonte() fonte!: string | null;
  @PRECO.vigencia() vigencia!: string | null;
  @PRECO.motivo() motivo!: string | null;
  @PRECO.detalhe() detalhe_preco!: string;
  @ApiProperty({
    type: Boolean,
    description: "Falso quando o serviço é custeado pela composição fechada (`custo_pela: \"composicao\"`): a linha vem só para "
      + "conferência e não se soma ao custo.",
  }) entra_no_custo!: boolean;
}

@ApiSchema({
  name: "PrecoDaComposicao",
  description: "Preço da composição fechada que dá o custo do serviço: custo = quantidade adotada × preço unitário.",
})
export class PrecoDaComposicaoResposta {
  @texto() codigo!: string;
  @texto() unidade!: string;
  @PRECO.situacao() situacao_preco!: string;
  @PRECO.unitario() preco_unitario!: string | null;
  @PRECO.custo() custo!: string | null;
  @PRECO.fonte() fonte!: string | null;
  @PRECO.vigencia() vigencia!: string | null;
  @PRECO.motivo() motivo!: string | null;
  @PRECO.detalhe() detalhe_preco!: string;
}

@ApiSchema({ name: "HorasDaEspecialidade" })
export class HorasDaEspecialidadeResposta {
  @ApiProperty({ type: String, nullable: true, description: "Nulo quando a composição não informa" }) especialidade!: string | null;
  @ApiProperty({ type: String, description: QUANTIDADE }) horas!: string;
}

@ApiSchema({
  name: "PendenciaDoServico",
  description: "O que falta para avançar, localizado no serviço e, quando cabe, na composição, no item ou no campo do pedido.",
})
export class PendenciaDoServicoResposta {
  @ApiProperty({ type: String, enum: [...TIPOS_DE_PENDENCIA] }) tipo!: string;
  @texto() servico!: string;
  @texto(true) composicao!: string | null;
  @texto(true) item!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: [...CAMPOS_DO_PEDIDO] }) campo!: string | null;
  @texto() mensagem!: string;
}

@ApiSchema({ name: "ServicoCalculado" })
export class ServicoCalculadoResposta {
  @texto() codigo!: string;
  @ApiProperty({ type: String, nullable: true, enum: [...REGRAS_DE_MEDICAO] }) medicao!: string | null;
  @ApiProperty({ type: String, nullable: true, description: `${QUANTIDADE}. Nulo sem regra ou com medida pendente.` })
  quantidade_calculada!: string | null;
  @ApiProperty({ type: String, nullable: true, description: `${QUANTIDADE}. A do ajuste manual, se houver; senão a calculada.` })
  quantidade_adotada!: string | null;
  @texto(true) unidade!: string | null;
  @texto(true) formula!: string | null;
  @ApiProperty({ type: String, nullable: true, description: "A conta feita, com os valores" }) conta!: string | null;
  @ApiProperty({ type: () => [ParametroDaMedicaoResposta] }) parametros!: ParametroDaMedicaoResposta[];
  @ApiProperty({ type: () => AjusteManualDoServicoResposta, nullable: true }) ajuste_manual!: AjusteManualDoServicoResposta | null;
  @ApiProperty({ type: () => OrigemDoServicoResposta, nullable: true, description: "Nulo quando a composição não foi encontrada" })
  origem!: OrigemDoServicoResposta | null;
  @ApiProperty({
    type: String, nullable: true, enum: ["composicao", "insumos"],
    description: "`composicao`: o custo é o da composição fechada (`preco_composicao`); os `insumos` vêm só para conferência e não "
      + "devem ser somados. `insumos`: soma das linhas de `insumos`. Nulo sem composição.",
  }) custo_pela!: string | null;
  @ApiProperty({ type: () => [InsumoCalculadoResposta] }) insumos!: InsumoCalculadoResposta[];
  @ApiProperty({ type: () => [HorasDaEspecialidadeResposta] }) horas_por_especialidade!: HorasDaEspecialidadeResposta[];
  @ApiProperty({ ...REVISAO_ID, nullable: true, description: "Hash da regra e das medidas usadas. Nulo sem regra de medição." })
  chave_medicao!: string | null;
  @ApiProperty({
    type: String, nullable: true, enum: ["inalterado", "medida_alterada"],
    description: "Comparação com `chave_medicao_anterior`. Nulo quando ela não veio.",
  }) recalculo!: string | null;
  @ApiProperty({ type: () => [PendenciaDoServicoResposta] }) pendencias!: PendenciaDoServicoResposta[];
  @ApiProperty({ type: () => PrecoDaComposicaoResposta, nullable: true, description: "Só com `custo_pela: \"composicao\"`" })
  preco_composicao!: PrecoDaComposicaoResposta | null;
  @ApiProperty({
    type: String, nullable: true,
    description: "Soma dos custos conhecidos das linhas que entram no custo, decimal com 2 casas. `null` sem nenhum custo conhecido ou "
      + "sem `preco:ver`, nunca zero no lugar da ausência.",
  }) custo_direto_conhecido!: string | null;
  @ApiProperty({ type: "integer", minimum: 0, description: "Linhas que entram no custo e têm preço" }) itens_precificados!: number;
  @ApiProperty({ type: "integer", minimum: 0, description: "Linhas que entram no custo e ainda não têm preço" }) itens_pendentes!: number;
}

@ApiSchema({ name: "CalculoDeServicos" })
export class CalculoDeServicosResposta {
  @ApiProperty({ ...REVISAO_ID, description: "SHA-256 da entrada normalizada: a mesma solicitação dá o mesmo id" }) geracao_id!: string;
  @ApiProperty(REVISAO_ID) revisao_id!: string;
  @ApiProperty({ type: String, format: "date" }) data_base!: string;
  @ApiProperty({ type: () => [ServicoCalculadoResposta] }) servicos!: ServicoCalculadoResposta[];
  @ApiProperty({ type: [String], description: "Serviços cuja medida mudou desde `chave_medicao_anterior`" }) afetados!: string[];
  @ApiProperty({ type: String, isArray: true, enum: [...FONTES_DE_PRECO], description: "Fontes de preço consultadas, na ordem da política" })
  fontes_preco!: string[];
  @ApiProperty({ type: Boolean, description: "Falso sem `preco:ver`: preço, custo e custo direto vêm `null`" }) pode_ver_precos!: boolean;
}

@ApiSchema({ name: "ReferenciaDoIndicador" })
export class ReferenciaDoIndicadorResposta {
  @ApiProperty({ type: String, enum: ["privada", "comum"] }) origem!: string;
  @ApiProperty({ type: "integer", nullable: true, description: "Id da obra da empresa; nulo na obra-modelo" }) obra_id!: number | null;
  @ApiProperty({ type: "integer", nullable: true, description: "Versão do catálogo comum; nulo na obra da empresa" })
  modelo_versao_id!: number | null;
  @texto() nome!: string;
}

@ApiSchema({ name: "UsoNoIndicador" })
export class UsoNoIndicadorResposta extends ReferenciaDoIndicadorResposta {
  @ApiProperty({ type: String, description: "Soma das linhas do serviço na obra, na unidade do indicador" }) quantidade!: string;
  @ApiProperty({ type: String, description: "Valor do denominador na obra" }) denominador!: string;
  @ApiProperty({ type: String, description: "quantidade ÷ denominador, até 6 casas" }) indicador!: string;
}

@ApiSchema({ name: "ReferenciaSemDenominador" })
export class ReferenciaSemDenominadorResposta extends ReferenciaDoIndicadorResposta {
  @texto() quantidade!: string;
  @texto() motivo!: string;
}

@ApiSchema({ name: "ReferenciaForaDoIndicador" })
export class ReferenciaForaDoIndicadorResposta extends ReferenciaDoIndicadorResposta {
  @texto() motivo!: string;
}

@ApiSchema({ name: "DispersaoDoIndicador" })
export class DispersaoDoIndicadorResposta {
  @texto() minimo!: string;
  @texto() maximo!: string;
}

@ApiSchema({
  name: "IndicadorHistorico",
  description: "Quantidade do serviço por unidade de um denominador pertinente a ele, nas obras de referência. Sem denominador "
    + "pertinente, custo fixo ou nenhuma obra com o denominador, `indicador` é nulo e `motivo` diz por quê: nunca zero nem valor presumido.",
})
export class IndicadorHistoricoResposta {
  @ApiProperty({ type: String, description: "`<serviço>|<unidade>`, a mesma chave do quadro de materiais" }) chave!: string;
  @texto() descricao!: string;
  @texto() unidade!: string;
  @ApiProperty({
    type: String, enum: [...SITUACOES_INDICADOR],
    description: "`calculado`; `custo_fixo` (mobilização, canteiro, verba: não se extrapola pela área); `sem_denominador`; "
      + "`amostra_vazia` (nenhuma obra tem o denominador)",
  }) situacao!: string;
  @ApiProperty({
    type: String, nullable: true, enum: [...DENOMINADORES],
    description: "`area_piso` (m² da obra), `volume_concreto` (m³ de concreto estrutural nos itens) ou `pecas` (un do mesmo serviço)",
  }) denominador!: string | null;
  @ApiProperty({ type: String, nullable: true, description: "Ex.: `kg/m³`" }) unidade_indicador!: string | null;
  @ApiProperty({ type: "integer", minimum: 0, description: "Obras usadas no indicador" }) amostra!: number;
  @ApiProperty({ type: String, nullable: true, description: "Mediana dos indicadores das obras usadas" }) indicador!: string | null;
  @texto(true) media!: string | null;
  @ApiProperty({ type: () => DispersaoDoIndicadorResposta, nullable: true, description: "Nula com menos de duas obras" })
  dispersao!: DispersaoDoIndicadorResposta | null;
  @ApiProperty({ type: () => [UsoNoIndicadorResposta] }) obras_usadas!: UsoNoIndicadorResposta[];
  @ApiProperty({ type: () => [ReferenciaSemDenominadorResposta] }) obras_sem_denominador!: ReferenciaSemDenominadorResposta[];
  @texto(true) motivo!: string | null;
}

@ApiSchema({ name: "IndicadoresHistoricos" })
export class IndicadoresHistoricosResposta {
  @ApiProperty({ type: () => [IndicadorHistoricoResposta] }) indicadores!: IndicadorHistoricoResposta[];
  @ApiProperty({ type: () => [ReferenciaForaDoIndicadorResposta], description: "Referências pedidas que não entram (versão retirada)" })
  obras_fora!: ReferenciaForaDoIndicadorResposta[];
}
