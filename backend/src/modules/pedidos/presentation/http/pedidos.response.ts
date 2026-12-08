import { ApiProperty, ApiSchema } from "@nestjs/swagger";

export class TextoDoPedido {
  @ApiProperty({ title: "Texto", example: "Armazém graneleiro de 4.800 m²" }) texto!: string;
}

@ApiSchema({
  name: "TrechoIncerto",
  description: "Palavra que o usuário deve conferir no áudio. `numero_ambiguo`: número falado que se confunde com outro "
    + "(\"quinze\" e \"cinquenta\"). `baixa_confianca`: o Amazon Transcribe informou confiança baixa.",
})
export class TrechoIncertoResposta {
  @ApiProperty({ type: String }) texto!: string;
  @ApiProperty({ type: Number, minimum: 0, description: "Início no áudio, em segundos" }) inicio_s!: number;
  @ApiProperty({ type: Number, minimum: 0, description: "Fim no áudio, em segundos" }) fim_s!: number;
  @ApiProperty({ type: String, enum: ["numero_ambiguo", "baixa_confianca"] }) motivo!: string;
}

@ApiSchema({ name: "TranscricaoDoPedido", description: "Texto falado, editável pelo usuário antes de entrar no pedido." })
export class TranscricaoDoPedido extends TextoDoPedido {
  @ApiProperty({ type: Number, minimum: 0, description: "Duração do áudio, em segundos" }) duracao_segundos!: number;
  @ApiProperty({ type: () => [TrechoIncertoResposta] }) trechos_incertos!: TrechoIncertoResposta[];
}

export class Erro {
  @ApiProperty({ example: "exige a permissão orcamento:criar" }) detail!: string;
}
