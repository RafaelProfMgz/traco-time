/** Valor público, conhecido por qualquer um que leia o repositório: só serve onde não há dado real (local e testes). */
export const SEGREDO_REVISAO_LOCAL = "traco-local-revisao-do-pedido-nao-usar-fora-do-ambiente-local";
const TAMANHO_MINIMO = 32;

/**
 * Chave do HMAC da revisão do pedido, lida ao subir o módulo. Fora de `APP_ENV=local` a variável é obrigatória e não
 * pode ser o valor local: a API não sobe sem ela, em vez de assinar revisões com uma chave que o cliente conhece.
 * `APP_ENV` ausente só acontece em teste que monta a API com uma config própria: `readConfig()` recusa subir sem ele.
 */
export function segredoDaRevisao(env: NodeJS.ProcessEnv = process.env): string {
  const valor = env.PLANEJAMENTO_REVISAO_SEGREDO?.trim();
  const local = env.APP_ENV === undefined || env.APP_ENV === "local";
  if (!valor) {
    if (local) return SEGREDO_REVISAO_LOCAL;
    throw new Error("PLANEJAMENTO_REVISAO_SEGREDO é obrigatório fora de APP_ENV=local");
  }
  if (/[\x00-\x20\x7f]/.test(valor)) throw new Error("PLANEJAMENTO_REVISAO_SEGREDO contém caracteres inválidos");
  if (valor.length < TAMANHO_MINIMO) throw new Error(`PLANEJAMENTO_REVISAO_SEGREDO deve ter ao menos ${TAMANHO_MINIMO} caracteres`);
  if (!local && valor === SEGREDO_REVISAO_LOCAL) throw new Error("PLANEJAMENTO_REVISAO_SEGREDO não pode ser o valor local fora de APP_ENV=local");
  return valor;
}
