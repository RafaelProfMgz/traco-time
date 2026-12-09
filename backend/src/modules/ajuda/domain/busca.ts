import type { Artigo } from "./artigos";

const PALAVRAS_VAZIAS = new Set([
  "a", "o", "as", "os", "um", "uma", "de", "da", "do", "das", "dos", "em", "no", "na", "nos", "nas", "e", "ou", "para", "pra",
  "por", "com", "sem", "que", "como", "eu", "me", "meu", "minha", "se", "ao", "aos", "onde", "qual", "quais", "quando", "faco",
  "fazer", "posso", "consigo", "tem", "ter", "isso", "esse", "essa", "este", "esta", "ja", "nao", "sim", "mais", "muito", "la",
]);

/** Minúsculas, sem acento, só letras e números. */
export function normalizar(texto: string) {
  return texto.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Palavras úteis, com plural simples reduzido ("obras" → "obra"). */
export function termos(texto: string) {
  return normalizar(texto).split(" ")
    .filter((p) => p.length > 1 && !PALAVRAS_VAZIAS.has(p))
    .map((p) => (p.length > 4 && p.endsWith("s") ? p.slice(0, -1) : p));
}

/**
 * Artigos mais próximos da pergunta, por termos em comum: título e palavras-chave pesam mais que o texto. O artigo
 * da tela em que o usuário está ganha um empurrão pequeno, que só desempata. Artigo sem termo em comum não entra.
 */
export function melhoresArtigos(artigos: readonly Artigo[], pergunta: string, tela: string | null, limite = 3) {
  const busca = new Set(termos(pergunta));
  if (!busca.size) return [];
  const pontuados = artigos.map((artigo) => {
    const chaves = new Set([...termos(artigo.titulo), ...artigo.palavras.flatMap(termos)]);
    const corpo = new Set(termos(artigo.texto));
    let pontos = 0;
    for (const termo of busca) {
      if (chaves.has(termo)) pontos += 3;
      else if (corpo.has(termo)) pontos += 1;
    }
    // Palavra-chave de mais de um termo que aparece inteira na pergunta ("modo escuro") vale mais que os termos soltos.
    for (const frase of artigo.palavras) {
      const partes = termos(frase);
      if (partes.length > 1 && partes.every((t) => busca.has(t))) pontos += 2 * partes.length;
    }
    const naTela = tela !== null && artigo.rota !== null && tela.split("?")[0] === artigo.rota.split("?")[0];
    return { artigo, pontos: pontos > 0 && naTela ? pontos + 0.5 : pontos };
  });
  return pontuados.filter((p) => p.pontos > 0).sort((a, b) => b.pontos - a.pontos).slice(0, limite).map((p) => p.artigo);
}
