import type { AcervoPublico, PrecosDasLinhas } from "../../acervo/acervo.module";
import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import type { Acesso, PedidoDePrecosDoCalculo, PrecosPort } from "../application/portas";
import { PrecosIndisponiveis, PrecosSemPermissao, type PrecosResolvidos } from "../domain/custos";

/** `MAXIMO_LINHAS` do resolvedor do acervo: um pedido maior é dividido. */
const LINHAS_POR_PEDIDO = 1000;
const CODIGO_NUMERICO = /^\d{1,20}$/;

/**
 * Preço por linha pela interface pública do acervo, que exige `orcamento:criar` e omite os valores sem `preco:ver`. Código
 * só de dígitos também segue como código SINAPI: o acervo só o usa quando a fonte `sinapi` está habilitada, e exige a
 * mesma unidade. Banco fora do ar (503) vira `PrecosIndisponiveis`; o 403 só vira `PrecosSemPermissao` quando o acesso
 * de fato não tem `orcamento:criar`.
 */
export class PrecosDoAcervo implements PrecosPort {
  constructor(private readonly acervo: AcervoPublico) {}

  async resolver(ator: Ator, acesso: Acesso, pedido: PedidoDePrecosDoCalculo, paraGravar?: boolean): Promise<PrecosResolvidos> {
    const partes: PrecosDasLinhas[] = [];
    try {
      for (let inicio = 0; inicio < pedido.linhas.length || !partes.length; inicio += LINHAS_POR_PEDIDO) {
        partes.push(await this.acervo.resolverPrecos(ator, acesso.empresa, {
          data_base: pedido.data_base,
          ...(pedido.fontes ? { fontes: pedido.fontes } : {}),
          ...(pedido.sinapi ? { sinapi: pedido.sinapi } : {}),
          linhas: pedido.linhas.slice(inicio, inicio + LINHAS_POR_PEDIDO).map(({ codigo, descricao, unidade }) => ({
            codigo, descricao, unidade, codigo_sinapi: CODIGO_NUMERICO.test(codigo) ? codigo : null,
          })),
        }, paraGravar));
      }
    } catch (erro) {
      if (erro instanceof ErroAcesso && erro.status === 503) throw new PrecosIndisponiveis();
      if (erro instanceof ErroAcesso && erro.status === 403 && !acesso.permissoes.includes("orcamento:criar")) throw new PrecosSemPermissao();
      throw erro;
    }
    return {
      fontes: partes[0].fontes,
      pode_ver_precos: partes.every(({ pode_ver_precos }) => pode_ver_precos),
      linhas: partes.flatMap(({ linhas }) => linhas.map(({ situacao, motivo, detalhe, preco_unitario, fonte, vigente_desde }) => ({
        situacao, motivo, detalhe, preco_unitario, fonte, vigente_desde,
      }))),
    };
  }
}
