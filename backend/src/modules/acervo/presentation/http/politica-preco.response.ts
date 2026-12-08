import { ApiProperty, ApiSchema } from "@nestjs/swagger";
import { FONTES_PRECO } from "../../domain/preco-por-linha";

export const FONTES_DA_POLITICA = {
  type: String, isArray: true, enum: [...FONTES_PRECO], minItems: 1, maxItems: FONTES_PRECO.length, uniqueItems: true,
  description: "Fontes habilitadas, da preferida à última. `cotacao_externa` ainda não tem provedor: cede à seguinte com aviso.",
};

@ApiSchema({ name: "FornecedorPreferido" })
export class FornecedorPreferidoResposta {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String, nullable: true }) razao_social!: string | null;
  @ApiProperty({ description: "Fornecedor inativo não dá preço: a prioridade fica sem efeito até reativá-lo" }) ativo!: boolean;
}

@ApiSchema({
  name: "PoliticaPreco",
  description: "Ordem das fontes e fornecedor preferido que o resolvedor aplica quando o pedido não traz `fontes`. "
    + "Uma fonte indisponível cede à próxima habilitada, com aviso na linha.",
})
export class PoliticaPrecoResposta {
  @ApiProperty(FONTES_DA_POLITICA) fontes!: string[];
  @ApiProperty({
    type: () => FornecedorPreferidoResposta, nullable: true,
    description: "Vem antes dos demais fornecedores ativos, que seguem com a mesma prioridade",
  }) fornecedor_preferido!: FornecedorPreferidoResposta | null;
  @ApiProperty({ description: "Verdadeiro quando a empresa não salvou política: vale a ordem padrão" }) padrao!: boolean;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) atualizada_em!: string | null;
}
