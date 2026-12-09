const PALAVRAS_IGNORADAS = new Set(["de", "da", "do", "das", "dos", "e", "ltda", "me", "sa", "eireli", "epp"]);
const SEMELHANCA_NOME = 0.8;

export function palavras(texto: string): string[] {
  const semAcento = texto.normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase();
  return (semAcento.match(/[a-z0-9]+/g) ?? []).filter((palavra) => !PALAVRAS_IGNORADAS.has(palavra));
}

type Bloco = { i: number; j: number; k: number };

function maiorBloco(a: string, b: string, alo: number, ahi: number, blo: number, bhi: number): Bloco {
  let melhor: Bloco = { i: alo, j: blo, k: 0 };
  let anterior = new Array<number>(bhi - blo + 1).fill(0);
  for (let i = alo; i < ahi; i++) {
    const atual = new Array<number>(bhi - blo + 1).fill(0);
    for (let j = blo; j < bhi; j++) {
      if (a[i] !== b[j]) continue;
      const k = anterior[j - blo] + 1;
      atual[j - blo + 1] = k;
      const inicioI = i - k + 1;
      const inicioJ = j - k + 1;
      if (k > melhor.k || (k === melhor.k && (inicioI < melhor.i || (inicioI === melhor.i && inicioJ < melhor.j)))) {
        melhor = { i: inicioI, j: inicioJ, k };
      }
    }
    anterior = atual;
  }
  return melhor;
}

// Equivale a difflib.SequenceMatcher(None, a, b).ratio() para palavras curtas (sem autojunk).
export function razaoDeSemelhanca(a: string, b: string): number {
  if (!a.length && !b.length) return 1;
  let casados = 0;
  const fila: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  while (fila.length) {
    const [alo, ahi, blo, bhi] = fila.pop()!;
    const { i, j, k } = maiorBloco(a, b, alo, ahi, blo, bhi);
    if (!k) continue;
    casados += k;
    if (alo < i && blo < j) fila.push([alo, i, blo, j]);
    if (i + k < ahi && j + k < bhi) fila.push([i + k, ahi, j + k, bhi]);
  }
  return (2 * casados) / (a.length + b.length);
}

/** Cada palavra do termo bate com uma do nome: começo da palavra ou erro de digitação leve. */
export function nomeParecido(termo: string, nome: string): boolean {
  const doNome = palavras(nome);
  const doTermo = palavras(termo);
  return doTermo.length > 0 && doTermo.every((t) =>
    doNome.some((p) => p.startsWith(t) || razaoDeSemelhanca(t, p) >= SEMELHANCA_NOME));
}

export interface FornecedorNome {
  id: string;
  razao_social: string;
  nome_fantasia: string | null;
}

export function fornecedoresParecidos<T extends FornecedorNome>(termo: string, fornecedores: T[]): T[] {
  return fornecedores.filter((f) => nomeParecido(termo, ` ${f.razao_social} ${f.nome_fantasia ?? ""}`));
}
