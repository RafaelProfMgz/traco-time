import {
  ArquivoInvalido, ProcessamentoIndisponivel, type LeituraDoArquivo, type PedidosPublico,
} from "../../pedidos/pedidos.module";
import type { AnexoLido, LeitorDeAnexo } from "../application/portas";
import { AnexoIndisponivel, ErroFerramenta } from "../domain/ferramentas";
import { marcadorDePagina } from "../domain/pedido";

/**
 * Com páginas, o texto é refeito página a página, cada uma aberta pelo marcador com o seu número, para a evidência
 * apontar a página certa. Página ilegível fica de fora e não gera medida. Sem páginas (formato sem página ou serviço
 * anterior ao OCR), o texto vem como o serviço devolveu.
 */
function textoPorPagina({ texto, paginas, avisos }: LeituraDoArquivo): string {
  if (!paginas) return texto;
  const ilegiveis = new Set(avisos.flatMap(({ tipo, pagina }) => (tipo === "pagina_ilegivel" && pagina !== null ? [pagina] : [])));
  return [...paginas].sort((a, b) => a.numero - b.numero)
    .filter(({ numero }) => !ilegiveis.has(numero))
    .map(({ numero, texto: daPagina }) => `${marcadorDePagina(numero)}\n${daPagina.replace(/^(?=## Página )/gmu, " ")}`)
    .join("\n");
}

/** Texto dos anexos pelo caminho de `POST /pedidos/arquivo` (módulo de pedidos). O arquivo não é guardado. */
export class LeitorDeAnexoDePedidos implements LeitorDeAnexo {
  constructor(private readonly pedidos: PedidosPublico) {}

  async ler(nome: string, conteudo: Buffer): Promise<AnexoLido> {
    try {
      const leitura = await this.pedidos.lerArquivo(nome, conteudo);
      return { texto: textoPorPagina(leitura), avisos: leitura.avisos.map(({ pagina, mensagem }) => ({ pagina, mensagem })) };
    } catch (erro) {
      if (erro instanceof ArquivoInvalido) throw new ErroFerramenta(erro.message);
      if (erro instanceof ProcessamentoIndisponivel) throw new AnexoIndisponivel();
      throw erro;
    }
  }
}
