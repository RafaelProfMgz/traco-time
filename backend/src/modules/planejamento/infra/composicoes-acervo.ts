import type { ComposicoesPort } from "../application/portas";
import { ComposicoesIndisponiveis } from "../domain/servicos";

/**
 * Composições enquanto o acervo não publica `obterComposicoes`: toda chamada responde como fonte fora do ar (503),
 * nunca como mapa vazio. shortcut: troque pelo adaptador da interface pública do acervo quando ela entrar.
 */
export class ComposicoesAindaIndisponiveis implements ComposicoesPort {
  async obterComposicoes(): Promise<never> {
    throw new ComposicoesIndisponiveis();
  }
}
