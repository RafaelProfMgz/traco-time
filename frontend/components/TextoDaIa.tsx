import { Fragment, type ReactNode } from "react";

/** Negrito (**x**) e itálico (_x_ ou *x*) dentro de uma linha. Sem HTML: só texto do React. */
function emLinha(texto: string): ReactNode[] {
  const partes = texto.split(/(\*\*[^*]+\*\*|_[^_]+_|\*[^*\s][^*]*\*)/g);
  return partes.map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**") && p.length > 4) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if ((p.startsWith("_") && p.endsWith("_")) || (p.startsWith("*") && p.endsWith("*") && p.length > 2))
      return <em key={i}>{p.slice(1, -1)}</em>;
    return <Fragment key={i}>{p}</Fragment>;
  });
}

const TITULOS: Record<number, string> = {
  1: "mt-3 text-xl font-semibold tracking-tight",
  2: "mt-3 text-base font-semibold",
  3: "mt-2 text-sm font-semibold",
  4: "mt-2 text-sm font-medium",
  5: "mt-2 text-xs font-semibold tracking-wide text-muted uppercase",
  6: "mt-2 text-xs font-medium tracking-wide text-muted uppercase",
};

const ehLinhaDeTabela = (linha: string) => linha.startsWith("|") && linha.endsWith("|") && linha.length > 2;
const ehSeparador = (linha: string) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(linha);

function celulas(linha: string): string[] {
  return linha.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

function alinhamentos(separador: string): ("left" | "right" | "center")[] {
  return celulas(separador).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left"));
}

const ALINHAR = { left: "text-left", right: "text-right", center: "text-center" } as const;

function Tabela({ cabecalho, alinhar, linhas }: { cabecalho: string[]; alinhar: ("left" | "right" | "center")[]; linhas: string[][] }) {
  return (
    <div role="region" aria-label="Tabela da resposta da IA" tabIndex={0} className="overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      <table className="w-full border-collapse text-sm">
        <thead className="bg-surface-muted text-xs tracking-wide text-muted uppercase">
          <tr>
            {cabecalho.map((c, i) => (
              <th key={i} scope="col" className={`px-3 py-2 font-medium whitespace-nowrap ${ALINHAR[alinhar[i] ?? "left"]}`}>
                {emLinha(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((linha, r) => (
            <tr key={r} className="border-t border-border">
              {cabecalho.map((_, i) => (
                <td key={i} className={`px-3 py-2 tabular-nums ${ALINHAR[alinhar[i] ?? "left"]}`}>
                  {emLinha(linha[i] ?? "")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Markdown simples que a IA escreve: títulos, listas, tabelas, citação e parágrafos. */
export function Conteudo({ texto }: { texto: string }) {
  const blocos: ReactNode[] = [];
  let lista: { ordenada: boolean; itens: string[] } | null = null;
  const fecharLista = () => {
    if (!lista) return;
    const Tag = lista.ordenada ? "ol" : "ul";
    blocos.push(
      <Tag key={blocos.length} className={`${lista.ordenada ? "list-decimal" : "list-disc"} flex max-w-prose flex-col gap-1 pl-5`}>
        {lista.itens.map((item, i) => (
          <li key={i}>{emLinha(item)}</li>
        ))}
      </Tag>,
    );
    lista = null;
  };

  const linhas = texto.split("\n");
  for (let n = 0; n < linhas.length; n++) {
    const bruta = linhas[n];
    const linha = bruta.trim();

    if (ehLinhaDeTabela(linha) && n + 1 < linhas.length && ehSeparador(linhas[n + 1].trim())) {
      fecharLista();
      const cabecalho = celulas(linha);
      const alinhar = alinhamentos(linhas[n + 1].trim());
      const corpo: string[][] = [];
      n += 2;
      while (n < linhas.length && ehLinhaDeTabela(linhas[n].trim())) {
        corpo.push(celulas(linhas[n].trim()));
        n++;
      }
      n--;
      blocos.push(<Tabela key={blocos.length} cabecalho={cabecalho} alinhar={alinhar} linhas={corpo} />);
      continue;
    }

    const item = linha.match(/^(?:[-*•]|(\d+)[.)])\s+(.*)$/);
    if (item) {
      const ordenada = item[1] !== undefined;
      if (lista && lista.ordenada !== ordenada) fecharLista();
      lista ??= { ordenada, itens: [] };
      lista.itens.push(item[2]);
      continue;
    }
    if (lista && linha && bruta.startsWith("  ")) {
      lista.itens[lista.itens.length - 1] += ` ${linha}`; // continuação do item
      continue;
    }
    fecharLista();
    if (!linha) continue;
    const titulo = linha.match(/^(#{1,6})\s+(.*)$/);
    if (titulo) {
      const nivel = titulo[1].length;
      const Tag = `h${Math.min(nivel + 2, 6)}` as "h3" | "h4" | "h5" | "h6";
      blocos.push(
        <Tag key={blocos.length} className={`max-w-prose ${TITULOS[nivel]}`}>
          {emLinha(titulo[2])}
        </Tag>,
      );
    } else if (linha.startsWith(">")) {
      blocos.push(
        <p key={blocos.length} className="max-w-prose border-l-2 border-border pl-3 text-muted">
          {emLinha(linha.replace(/^>\s*/, ""))}
        </p>,
      );
    } else {
      blocos.push(<p key={blocos.length} className="max-w-prose">{emLinha(linha)}</p>);
    }
  }
  fecharLista();
  return <div className="flex flex-col gap-2 text-sm leading-relaxed">{blocos}</div>;
}

/** Texto escrito pela IA, sempre dentro de um bloco rotulado: não é dado do acervo nem foi validado. */
export function TextoDaIa({ texto }: { texto: string }) {
  return (
    <section aria-label="Resposta da IA, não validada" className="overflow-hidden rounded-md border border-dashed border-border-input">
      <p className="border-b border-dashed border-border-input bg-surface-muted px-3 py-1.5 text-xs font-medium text-muted">
        Resposta da IA, não validada. Valores marcados como estimativa não vêm de obras do acervo; confira-os antes de usar.
      </p>
      <div className="p-3">
        <Conteudo texto={texto} />
      </div>
    </section>
  );
}
