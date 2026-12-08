import type { AcervoPublico } from "../../acervo/acervo.module";
import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import type { Acesso, ComposicoesPort, FiltroDeComposicoes } from "../application/portas";
import { ComposicoesIndisponiveis, ComposicoesSemPermissao, type Composicao } from "../domain/servicos";

/** `MAXIMO_CODIGOS` do acervo: um pedido maior é dividido. */
const CODIGOS_POR_PEDIDO = 500;

/**
 * Composições pela interface pública do acervo, que volta a autorizar `insumo:ver` sob o RLS do ator na empresa ativa.
 * Banco fora do ar (503) vira `ComposicoesIndisponiveis`. O 403 só vira `ComposicoesSemPermissao` quando o acesso de fato
 * não tem `insumo:ver`; qualquer outro 403 (vínculo perdido no meio do pedido) segue como 403.
 */
export class ComposicoesDoAcervo implements ComposicoesPort {
  constructor(private readonly acervo: AcervoPublico) {}

  async obterComposicoes(ator: Ator, acesso: Acesso, filtro: FiltroDeComposicoes) {
    const achadas = new Map<string, Composicao>();
    try {
      for (let inicio = 0; inicio < filtro.codigos.length; inicio += CODIGOS_POR_PEDIDO) {
        const codigos = filtro.codigos.slice(inicio, inicio + CODIGOS_POR_PEDIDO);
        for (const [codigo, composicao] of await this.acervo.obterComposicoes(ator, acesso.empresa, { ...filtro, codigos })) {
          achadas.set(codigo, composicao);
        }
      }
    } catch (erro) {
      if (erro instanceof ErroAcesso && erro.status === 503) throw new ComposicoesIndisponiveis();
      if (erro instanceof ErroAcesso && erro.status === 403 && !acesso.permissoes.includes("insumo:ver")) throw new ComposicoesSemPermissao();
      throw erro;
    }
    return achadas;
  }
}
