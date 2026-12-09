import { ApiProperty, ApiPropertyOptional, ApiSchema } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from "class-validator";
import { legacyValidation } from "../../../../infra/http/http";

export const MAX_HISTORICO_AJUDA = 6;

@ApiSchema({ name: "TurnoDaAjuda" })
export class TurnoDaAjudaDto {
  @ApiProperty({ type: String, enum: ["usuario", "assistente"] })
  @IsIn(["usuario", "assistente"]) papel!: "usuario" | "assistente";

  @ApiProperty({ type: String, minLength: 1, maxLength: 1500 })
  @IsString() @MinLength(1) @MaxLength(1500) texto!: string;
}

@ApiSchema({ name: "PerguntaDeAjuda", description: "Dúvida sobre como usar o TRAÇO. Não acessa dados da empresa." })
export class PerguntaDeAjudaDto {
  @ApiProperty({ type: String, minLength: 2, maxLength: 500, description: "Dúvida em texto livre" })
  @IsString() @MinLength(2) @MaxLength(500) pergunta!: string;

  @ApiPropertyOptional({
    type: () => [TurnoDaAjudaDto], nullable: true, maxItems: MAX_HISTORICO_AJUDA,
    description: "Últimas mensagens da conversa, da mais antiga para a mais recente",
  })
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_HISTORICO_AJUDA) @ValidateNested({ each: true }) @Type(() => TurnoDaAjudaDto)
  historico?: TurnoDaAjudaDto[] | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200, description: "Caminho da tela aberta (ex.: `/obras`), para priorizar os artigos dela" })
  @IsOptional() @IsString() @MaxLength(200) tela?: string | null;
}

export async function validarPergunta(corpo: unknown) {
  return await legacyValidation().transform(corpo, { type: "body", metatype: PerguntaDeAjudaDto, data: undefined }) as PerguntaDeAjudaDto;
}
