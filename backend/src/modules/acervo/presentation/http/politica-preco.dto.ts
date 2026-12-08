import { ApiProperty, ApiPropertyOptional, ApiSchema } from "@nestjs/swagger";
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsOptional, IsUUID } from "class-validator";
import { FONTES_PRECO } from "../../domain/preco-por-linha";
import { opcoes } from "./mensagens.http";
import { FONTES_DA_POLITICA } from "./politica-preco.response";

@ApiSchema({ name: "NovaPoliticaPreco" })
export class NovaPoliticaPrecoDto {
  @ApiProperty(FONTES_DA_POLITICA)
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(FONTES_PRECO.length) @ArrayUnique()
  @IsIn([...FONTES_PRECO], { each: true, ...opcoes(FONTES_PRECO) })
  fontes!: string[];

  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true, description: "Exige a fonte `fornecedor` habilitada" })
  @IsOptional() @IsUUID()
  fornecedor_preferido_id?: string | null;
}
