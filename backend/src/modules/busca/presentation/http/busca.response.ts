import { ApiProperty } from "@nestjs/swagger";
import { TIPOS_HISTORICO } from "../../domain/busca";

const texto = (nullable = false) => ApiProperty({ type: String, nullable });
const inteiro = (nullable = false) => ApiProperty({ type: "integer", nullable });

export class ItemEncontrado {
  @texto() id!: string;
  @inteiro() obra_id!: number;
  @texto() obra_nome!: string;
  @inteiro() documento_id!: number;
  @texto() nome_arquivo!: string;
  @texto(true) revisao!: string | null;
  @texto() aba!: string;
  @inteiro() linha!: number;
  @texto() descricao!: string;
  @texto(true) unidade!: string | null;
  @texto(true) quantidade!: string | null;
  @ApiProperty({ type: String, format: "uuid", nullable: true, required: false }) insumo_id?: string | null;
  @ApiProperty({ type: String, nullable: true, required: false }) insumo_codigo?: string | null;
  @ApiProperty({ type: String, nullable: true, required: false }) insumo_nome?: string | null;
}

export class ResultadoBuscaItens {
  @ApiProperty({ type: [ItemEncontrado] }) itens!: ItemEncontrado[];
  @inteiro(true) proximo_offset!: number | null;
  @ApiProperty({
    type: Number, nullable: true, required: false,
    description: "Quantidade entre valor ÷ fator e valor × fator. Nulo = sem filtro.",
  }) fator_faixa?: number | null;
  @ApiProperty({
    type: [String], nullable: true, required: false,
    description: "Fornecedores com nome parecido ao pedido (filtro `fornecedor`).",
  }) fornecedores?: string[] | null;
}

export class TextoEncontrado {
  @texto() id!: string;
  @inteiro() obra_id!: number;
  @texto() obra_nome!: string;
  @inteiro() documento_id!: number;
  @texto() nome_arquivo!: string;
  @texto(true) caminho!: string | null;
  @texto(true) revisao!: string | null;
  @inteiro(true) pagina!: number | null;
  @texto() metodo!: string;
  @texto() trecho!: string;
}

export class ResultadoBuscaTextos {
  @ApiProperty({ type: [TextoEncontrado] }) textos!: TextoEncontrado[];
  @inteiro(true) proximo_offset!: number | null;
  @ApiProperty({ type: Boolean, default: false, required: false }) revisado?: boolean;
}

export class RegistroHistorico {
  @ApiProperty({ type: String, enum: TIPOS_HISTORICO }) tipo!: string;
  @inteiro() registro_id!: number;
  @texto() titulo!: string;
  @texto(true) codigo!: string | null;
  @inteiro(true) obra_id!: number | null;
  @texto() status!: string;
  @inteiro() documento_id!: number;
  @texto() arquivo!: string;
  @texto() aba!: string;
  @inteiro() linha!: number;
}

export class ResultadoBuscaHistorico {
  @ApiProperty({
    type: "integer",
    description: "Total estimado pelo índice de busca. Não desconta os resultados que o Postgres descarta (fora da empresa ativa, não revisados ou fora do filtro), então pode ser maior que a quantidade de registros devolvidos.",
  }) total_estimado!: number;
  @ApiProperty({ type: [RegistroHistorico] }) registros!: RegistroHistorico[];
}

export class OrcamentoResumo {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @texto() codigo!: string;
  @texto() titulo!: string;
  @texto() status!: string;
  @ApiProperty({ type: String, format: "date-time" }) criado_em!: string;
  @texto(true) total!: string | null;
  @ApiProperty({ type: String, nullable: true, required: false }) autor?: string | null;
  @ApiProperty({ type: "integer", default: 0, required: false }) n_itens?: number;
  @ApiProperty({ type: "integer", default: 0, required: false }) itens_sem_custo?: number;
  @ApiProperty({ type: String, nullable: true, required: false }) cliente?: string | null;
}

export class ObraGlobal {
  @inteiro() id!: number;
  @texto() nome!: string;
  @texto(true) codigo!: string | null;
  @texto(true) tipologia!: string | null;
  @texto(true) cidade!: string | null;
  @texto(true) uf!: string | null;
}

export class OrcamentoGlobal {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @texto() codigo!: string;
  @texto() titulo!: string;
  @texto() status!: string;
  @texto(true) cliente!: string | null;
}

export class FornecedorGlobal {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @texto() nome!: string;
  @texto(true) cidade!: string | null;
  @texto(true) uf!: string | null;
}

export class DocumentoGlobal {
  @texto() id!: string;
  @inteiro() obra_id!: number;
  @texto() obra_nome!: string;
  @inteiro() documento_id!: number;
  @texto() nome_arquivo!: string;
  @inteiro(true) pagina!: number | null;
  @ApiProperty({ type: String, description: "Trecho com o termo entre « »; texto bruto, sem revisão humana" }) trecho!: string;
}

export class ResultadoBuscaGlobal {
  @ApiProperty({ type: [ObraGlobal], nullable: true, description: "Nulo sem `obra:ver`" }) obras!: ObraGlobal[] | null;
  @ApiProperty({ type: [OrcamentoGlobal], nullable: true, description: "Nulo sem `orcamento:ver`" }) orcamentos!: OrcamentoGlobal[] | null;
  @ApiProperty({ type: [FornecedorGlobal], nullable: true, description: "Nulo sem `fornecedor:ver`" }) fornecedores!: FornecedorGlobal[] | null;
  @ApiProperty({ type: [DocumentoGlobal], nullable: true, description: "Nulo sem `projeto:ver`" }) documentos!: DocumentoGlobal[] | null;
}
