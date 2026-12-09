import { ApiProperty, ApiSchema } from "@nestjs/swagger";

@ApiSchema({ name: "ArtigoDeAjuda" })
export class ArtigoDeAjudaResposta {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ type: String }) titulo!: string;
  @ApiProperty({ type: String, nullable: true, description: "Tela do app onde a tarefa é feita" }) rota!: string | null;
}

@ApiSchema({ name: "RespostaDeAjuda" })
export class RespostaDeAjudaResposta {
  @ApiProperty({ type: String, description: "Resposta em markdown simples" }) resposta!: string;
  @ApiProperty({
    type: String, enum: ["ia", "artigos"],
    description: "`ia`: escrita pelo modelo a partir dos artigos; `artigos`: o texto do artigo, quando o modelo está fora do ar ou nada foi encontrado",
  }) origem!: "ia" | "artigos";
  @ApiProperty({ type: () => [ArtigoDeAjudaResposta], description: "Artigos usados na resposta" }) artigos!: ArtigoDeAjudaResposta[];
}

export class ErroDeAjuda {
  @ApiProperty({ example: "Not authenticated" }) detail!: string;
}
