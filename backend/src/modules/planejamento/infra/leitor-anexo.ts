import { ArquivoInvalido, ProcessamentoIndisponivel, type PedidosPublico } from "../../pedidos/pedidos.module";
import type { LeitorDeAnexo } from "../application/portas";
import { AnexoIndisponivel, ErroFerramenta } from "../domain/ferramentas";

/** Texto dos anexos pelo caminho de `POST /pedidos/arquivo` (módulo de pedidos). O arquivo não é guardado. */
export class LeitorDeAnexoDePedidos implements LeitorDeAnexo {
  constructor(private readonly pedidos: PedidosPublico) {}

  async ler(nome: string, conteudo: Buffer) {
    try {
      return await this.pedidos.lerArquivo(nome, conteudo);
    } catch (erro) {
      if (erro instanceof ArquivoInvalido) throw new ErroFerramenta(erro.message);
      if (erro instanceof ProcessamentoIndisponivel) throw new AnexoIndisponivel();
      throw erro;
    }
  }
}
