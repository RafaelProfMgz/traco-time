import type { AcervoPublico } from "../../acervo/acervo.module";
import type { Ator } from "../../empresa/application/empresa.service";
import type { Acesso, ReferenciasDoIndicador } from "../application/portas";

/** Itens revisados das obras e quantitativos das obras-modelo pela interface pública do acervo; erros de acesso propagam. */
export class ReferenciasDoAcervo implements ReferenciasDoIndicador {
  constructor(private readonly acervo: AcervoPublico) {}

  async obra(ator: Ator, acesso: Acesso, obraId: number) {
    const { obra, itens } = await this.acervo.detalharObra(ator, acesso.empresa, obraId);
    return {
      origem: "privada" as const, obra_id: obra.id, modelo_versao_id: null, nome: obra.nome, area_m2: obra.area_m2,
      itens: itens.map(({ descricao, unidade, quantidade }) => ({ descricao, unidade, quantidade })),
    };
  }

  async modelo(ator: Ator, acesso: Acesso, modeloVersaoId: number) {
    const modelo = await this.acervo.detalharModelo(ator, acesso.empresa, String(modeloVersaoId));
    return {
      estado: modelo.estado,
      obra: {
        origem: "comum" as const, obra_id: null, modelo_versao_id: modelo.id, nome: `${modelo.titulo} (versão ${modelo.versao})`,
        area_m2: modelo.area_m2,
        itens: modelo.quantitativos.map(({ item, unidade, quantidade }) => ({ descricao: item, unidade, quantidade })),
      },
    };
  }
}
