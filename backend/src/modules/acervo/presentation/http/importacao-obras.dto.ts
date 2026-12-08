import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Matches,
  Max, MaxLength, Min, MinLength, ValidateNested,
} from "class-validator";
import {
  CONVENCOES_OBRA, MAX_ARQUIVOS_OBRA, SITUACOES_OBRA,
  type ArquivoObra, type ArquivoParaObra, type LeituraObra, type PedidoImportacaoObra,
} from "../../domain/importacao-obra";
import { ABA_MAX, LINHA_CABECALHO_MAXIMA, SEPARADORES, TAMANHO_MAXIMO } from "../../domain/importacao/planilha";
import type { Mapeamento } from "../../domain/importacao/mapeamento";

const aparar = ({ value }: { value: unknown }) => typeof value === "string" ? value.trim() : value;
const SEM_NUL = /^[^\u0000]*$/u;

export class ArquivoObraDto implements ArquivoObra {
  @ApiProperty({ maxLength: 255, description: "Nome com extensão .csv, .xlsx ou .xlsm" })
  @IsString() @MaxLength(255) @Matches(/^[^/\\\u0000-\u001F]+\.(?:csv|xlsx|xlsm)$/iu)
  nome_arquivo!: string;

  @ApiProperty({ pattern: "^[a-f0-9]{64}$" })
  @IsString() @Matches(/^[a-f0-9]{64}$/)
  sha256!: string;

  @ApiProperty({ minimum: 1, maximum: TAMANHO_MAXIMO })
  @IsInt() @Min(1) @Max(TAMANHO_MAXIMO)
  tamanho_bytes!: number;
}

export class LeituraObraDto extends ArquivoObraDto implements LeituraObra {
  @ApiPropertyOptional({ minLength: 1, maxLength: ABA_MAX })
  @IsOptional() @IsString() @MinLength(1) @MaxLength(ABA_MAX) @Matches(SEM_NUL)
  aba?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: LINHA_CABECALHO_MAXIMA })
  @IsOptional() @IsInt() @Min(1) @Max(LINHA_CABECALHO_MAXIMA)
  linha_cabecalho?: number;

  @ApiPropertyOptional({ enum: SEPARADORES })
  @IsOptional() @IsIn(SEPARADORES)
  separador?: LeituraObra["separador"];

  @ApiPropertyOptional({ type: "object", additionalProperties: { type: "integer", minimum: 0, nullable: true } })
  @IsOptional() @IsObject()
  mapeamento?: Mapeamento;

  @ApiPropertyOptional({ enum: CONVENCOES_OBRA, default: "virgula" })
  @IsOptional() @IsIn(CONVENCOES_OBRA)
  convencao_decimal?: LeituraObra["convencao_decimal"];
}

class ArquivoParaObraDto extends LeituraObraDto implements ArquivoParaObra {
  @ApiPropertyOptional({ maxLength: 80 })
  @IsOptional() @Transform(aparar) @IsString() @MaxLength(80) @Matches(SEM_NUL)
  disciplina?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional() @Transform(aparar) @IsString() @MaxLength(20) @Matches(SEM_NUL)
  revisao?: string;

  @ApiPropertyOptional({ type: Boolean, default: false })
  @IsOptional() @IsBoolean()
  ignorar_linhas_com_erro?: boolean;
}

export class PedidoImportacaoObraDto implements PedidoImportacaoObra {
  @ApiProperty({ minLength: 1, maxLength: 200 })
  @Transform(aparar) @IsString() @MinLength(1) @MaxLength(200) @Matches(SEM_NUL)
  nome!: string;

  @ApiPropertyOptional({ maxLength: 80 })
  @IsOptional() @Transform(aparar) @IsString() @MaxLength(80) @Matches(SEM_NUL)
  tipologia?: string;

  @ApiProperty({ enum: SITUACOES_OBRA })
  @IsIn(SITUACOES_OBRA)
  status!: PedidoImportacaoObra["status"];

  @ApiProperty({ type: [ArquivoParaObraDto], minItems: 1, maxItems: MAX_ARQUIVOS_OBRA })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_ARQUIVOS_OBRA) @ValidateNested({ each: true }) @Type(() => ArquivoParaObraDto)
  arquivos!: ArquivoParaObraDto[];

  @ApiPropertyOptional({ type: Boolean, default: false })
  @IsOptional() @IsBoolean()
  incluir_alertas?: boolean;

  @ApiPropertyOptional({ minLength: 5, maxLength: 500 })
  @IsOptional() @Transform(aparar) @IsString() @MinLength(5) @MaxLength(500) @Matches(SEM_NUL)
  justificativa?: string;
}
