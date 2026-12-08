import {
  ApiExtraModels, ApiProperty, ApiPropertyOptional, ApiSchema, getSchemaPath, type ApiPropertyOptions,
} from "@nestjs/swagger";
import { ESTADOS_REVISAO, MAXIMO_SERVICOS } from "../../domain/revisao";
import { MAXIMO_TEXTO_LIVRE, UUID, VERSAO_DO_RASCUNHO } from "./revisoes.schema";

const ref = (nome: string) => `#/components/schemas/${nome}`;
const lista = (nome: string) => ({ type: "array" as const, items: { $ref: ref(nome) } });
const anulavel = (nome: string, description?: string) =>
  ({ nullable: true, type: "object", allOf: [{ $ref: ref(nome) }], ...(description && { description }) }) as ApiPropertyOptions;
const textoAnulavel = (description?: string) => ({ type: String, nullable: true, ...(description && { description }) });
const DECIMAL = "Decimal em texto";

@ApiSchema({
  name: "ServicoEmitido",
  description: "Serviço calculado em `POST /planejar/servicos` (`ServicoCalculado`), copiado como veio: composição, versão, "
    + "coeficientes, insumos, horas e pendências ficam gravados na revisão.",
})
export class ServicoEmitidoDto {
  @ApiProperty({ type: String, minLength: 1, maxLength: 60 }) codigo!: string;
  @ApiProperty(textoAnulavel()) medicao!: string | null;
  @ApiProperty(textoAnulavel(DECIMAL)) quantidade_calculada!: string | null;
  @ApiProperty(textoAnulavel(DECIMAL)) quantidade_adotada!: string | null;
  @ApiProperty(textoAnulavel()) unidade!: string | null;
  @ApiProperty(textoAnulavel()) formula!: string | null;
  @ApiProperty(textoAnulavel()) conta!: string | null;
  @ApiProperty(lista("ParametroDaMedicao")) parametros!: object[];
  @ApiProperty(anulavel("AjusteManualDoServico")) ajuste_manual!: object | null;
  @ApiProperty(anulavel("OrigemDoServico", "Composição usada e a versão")) origem!: object | null;
  @ApiProperty(textoAnulavel()) custo_pela!: string | null;
  @ApiProperty(lista("InsumoCalculado")) insumos!: object[];
  @ApiProperty(lista("HorasDaEspecialidade")) horas_por_especialidade!: object[];
  @ApiProperty(textoAnulavel()) chave_medicao!: string | null;
  @ApiProperty(textoAnulavel()) recalculo!: string | null;
  @ApiProperty(lista("PendenciaDoServico")) pendencias!: object[];
}

@ApiExtraModels(ServicoEmitidoDto)
@ApiSchema({ name: "NovaRevisaoOrcamento", description: "Emite a revisão a partir do rascunho atual do orçamento." })
export class NovaRevisaoDto {
  @ApiProperty({ type: String, format: "uuid", pattern: UUID.source, description: "A mesma chave devolve a mesma revisão (200)" })
  chave_idempotencia!: string;
  @ApiProperty({ type: String, enum: ESTADOS_REVISAO }) estado!: string;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: MAXIMO_TEXTO_LIVRE, description: "Escopo coberto" }) escopo?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: MAXIMO_TEXTO_LIVRE }) exclusoes?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: MAXIMO_TEXTO_LIVRE }) premissas?: string | null;
  @ApiPropertyOptional({
    anyOf: [{ type: "number", minimum: 0 }, { type: "string" }, { type: "null" }],
    description: "BDI em %, até duas casas (ex.: `\"10\"`). Ausente: o preço final fica em aberto.",
  }) bdi_pct?: string | number | null;
  @ApiPropertyOptional({ type: String, format: "date", nullable: true, description: "Data-base dos preços `AAAA-MM-DD`" })
  data_base?: string | null;
  @ApiPropertyOptional({
    type: "array", items: { $ref: getSchemaPath(ServicoEmitidoDto) }, maxItems: MAXIMO_SERVICOS, nullable: true, deprecated: true,
    description: "Obsoleto e ignorado: os serviços da revisão vêm do cálculo vinculado ao orçamento. Continua aceito para clientes antigos.",
  })
  servicos?: ServicoEmitidoDto[] | null;
  @ApiPropertyOptional({
    type: String, nullable: true, pattern: VERSAO_DO_RASCUNHO.source,
    description: "`rascunho_versao` do orçamento lido. Diferente da atual: 409.",
  }) rascunho_versao?: string | null;
}
