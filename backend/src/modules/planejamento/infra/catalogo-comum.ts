import type { AcervoPublico } from "../../acervo/acervo.module";
import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import type { Acesso, Catalogo } from "../application/portas";
import { BuscaIndisponivel, ComumSemPermissao, MENSAGEM_FONTE } from "../domain/planejamento";

/** Catálogo comum pela interface pública do acervo: cada leitura volta a autorizar o ator na empresa ativa, no Postgres. */
export class CatalogoDoAcervo implements Catalogo {
  constructor(private readonly acervo: AcervoPublico) {}

  async modelos(ator: Ator, acesso: Acesso, tipologia: string, limite: number) {
    try {
      const modelos = await this.acervo.listarModelos(ator, acesso.empresa, { tipologia }, limite);
      return modelos.map(({ id, titulo, tipologia: tipo, uf, area_m2, estado }) => ({
        modelo_versao_id: id, titulo, tipologia: tipo, uf, area_m2, estado,
      }));
    } catch (erro) {
      if (erro instanceof ErroAcesso && erro.status === 503) throw new BuscaIndisponivel(MENSAGEM_FONTE.comum);
      if (erro instanceof ErroAcesso && erro.status === 403) throw new ComumSemPermissao(erro);
      throw erro;
    }
  }
}
