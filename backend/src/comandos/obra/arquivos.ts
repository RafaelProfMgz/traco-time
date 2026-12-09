import { createHash } from "node:crypto";
import { createReadStream, readdirSync, statSync } from "node:fs";
import { join, posix, sep } from "node:path";
import { compararPython, cortar, sufixo } from "./texto";

export const EXT_PLANILHA = new Set([".xlsx", ".xlsm", ".xlsb", ".xls"]);
const IGNORAR_SUFIXOS = new Set([".dwl", ".dwl2"]); // arquivos de trava do AutoCAD

export interface ArquivoDaObra {
  /** Caminho absoluto. */
  caminho: string;
  /** Caminho relativo à pasta da obra, com `/`. */
  relativo: string;
  nome: string;
}

const REVISAO = /(?<![A-Za-z0-9])(?:R|REV\.?\s?)(\d{1,3})(?![A-Za-z0-9])/gi;

export function extensaoMinuscula(nome: string): string {
  return sufixo(nome).toLowerCase();
}

/** Última revisão que aparece no nome (`_R07`, `REV.005`); `null` se não houver. */
export function revisaoDoNome(nome: string): string | null {
  const ext = sufixo(nome);
  const stem = ext ? nome.slice(0, -ext.length) : nome;
  const achados = [...stem.matchAll(REVISAO)];
  const ultimo = achados[achados.length - 1];
  return ultimo ? `R${ultimo[1]}` : null;
}

/** Pasta onde o arquivo está, conforme a organização da obra (sem interpretar o nome). */
export function disciplinaDoCaminho(relativo: string): string | null {
  const pastas = relativo.split("/").slice(0, -1);
  if (!pastas.length) return null;
  return cortar((pastas.length > 1 ? pastas[1] : pastas[0]) as string, 80);
}

/** Arquivos da pasta em ordem estável (a mesma do `sorted(rglob)` do legado), sem trava do AutoCAD nem temporários do Office. */
export function listarArquivos(pasta: string): ArquivoDaObra[] {
  const achados: { partes: string[]; caminho: string }[] = [];
  const visitar = (dir: string, partes: string[]) => {
    for (const entrada of readdirSync(dir, { withFileTypes: true })) {
      const caminho = join(dir, entrada.name);
      const atuais = [...partes, entrada.name];
      if (entrada.isDirectory()) {
        visitar(caminho, atuais);
        continue;
      }
      const arquivo = entrada.isFile() || (entrada.isSymbolicLink() && statSync(caminho, { throwIfNoEntry: false })?.isFile());
      if (!arquivo || entrada.name.startsWith("~$") || IGNORAR_SUFIXOS.has(extensaoMinuscula(entrada.name))) continue;
      achados.push({ partes: atuais, caminho });
    }
  };
  visitar(pasta, []);
  achados.sort((a, b) => {
    const n = Math.min(a.partes.length, b.partes.length);
    for (let i = 0; i < n; i++) {
      const c = compararPython(a.partes[i] as string, b.partes[i] as string);
      if (c) return c;
    }
    return a.partes.length - b.partes.length;
  });
  return achados.map(({ partes, caminho }) => ({
    caminho,
    relativo: partes.join(posix.sep).split(sep).join(posix.sep),
    nome: partes[partes.length - 1] as string,
  }));
}

export async function sha256DoArquivo(caminho: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const bloco of createReadStream(caminho, { highWaterMark: 1024 * 1024 })) hash.update(bloco as Buffer);
  return hash.digest("hex");
}
