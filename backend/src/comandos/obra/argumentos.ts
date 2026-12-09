import { statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ErroDeUso } from "./erros";
import type { IdentidadeObra } from "./banco";

export interface ArgumentosImportar extends IdentidadeObra {
  pasta: string;
  empresaId?: string;
  criarEmpresa?: string;
  nomeObra: string;
  dryRun: boolean;
}

export interface ArgumentosExtrair extends IdentidadeObra {
  pasta: string;
  empresa: string;
  nomeObra: string;
  refazer: boolean;
}

export const USO_IMPORTAR =
  "Uso: node dist/src/comandos/importar-obra.js <pasta> [--empresa-id UUID | --criar-empresa NOME] [--obra-id ID | --chave-obra CHAVE] [--nome-obra NOME] [--tipologia TIPO] [--status-obra STATUS] [--dry-run]";
export const USO_EXTRAIR = "Uso: node dist/src/comandos/extrair-textos.js <pasta> [--empresa NOME] [--obra-id ID | --chave-obra CHAVE | --nome-obra NOME] [--refazer]";

/** Erro de sintaxe da linha de comando (o `argparse` do legado sai com código 2). */
export class ErroDeSintaxe extends Error {}

function pastaExistente(pasta: string | undefined): string {
  if (!pasta) throw new ErroDeSintaxe("a pasta da obra é obrigatória");
  const absoluta = resolve(pasta);
  if (!statSync(absoluta, { throwIfNoEntry: false })?.isDirectory()) throw new ErroDeUso(`Pasta não encontrada: ${absoluta}`);
  return absoluta;
}

type Opcoes = Record<string, { type: "string" | "boolean" }>;
const opcoesObra = { "obra-id": { type: "string" }, "chave-obra": { type: "string" } } satisfies Opcoes;

function identidadeObra(values: Record<string, string | boolean | undefined>): IdentidadeObra {
  const id = values["obra-id"] as string | undefined;
  const chave = (values["chave-obra"] as string | undefined)?.trim();
  if (id !== undefined && values["chave-obra"] !== undefined) throw new ErroDeSintaxe("Use apenas --obra-id ou --chave-obra.");
  if (id !== undefined) {
    const obraId = Number(id);
    if (!/^[0-9]+$/.test(id) || obraId < 1 || obraId > 2147483647) throw new ErroDeSintaxe("--obra-id inválido.");
    return { obraId };
  }
  if (values["chave-obra"] !== undefined) {
    if (!chave || [...chave].length > 255) throw new ErroDeSintaxe("--chave-obra deve ter entre 1 e 255 caracteres.");
    return { chaveObra: chave };
  }
  return {};
}

function ler(argv: string[], opcoes: Opcoes) {
  try {
    const r = parseArgs({ args: argv, options: { ...opcoes, help: { type: "boolean", short: "h" } }, allowPositionals: true });
    return { values: r.values as Record<string, string | boolean | undefined>, positionals: r.positionals };
  } catch (erro) {
    throw new ErroDeSintaxe(erro instanceof Error ? erro.message : "argumentos inválidos");
  }
}

export function lerArgumentosImportar(argv: string[]): ArgumentosImportar | "ajuda" {
  const { values, positionals } = ler(argv, {
    ...opcoesObra,
    "empresa-id": { type: "string" },
    "criar-empresa": { type: "string" },
    "nome-obra": { type: "string" },
    "dry-run": { type: "boolean" },
    tipologia: { type: "string" },
    "status-obra": { type: "string" },
  });
  if (values.help) return "ajuda";
  if (positionals.length !== 1) throw new ErroDeSintaxe("informe exatamente uma pasta");
  const empresaId = values["empresa-id"] as string | undefined;
  const criarEmpresa = values["criar-empresa"] as string | undefined;
  if (empresaId !== undefined && criarEmpresa !== undefined) {
    throw new ErroDeSintaxe("--criar-empresa não pode ser usado com --empresa-id");
  }
  const pasta = pastaExistente(positionals[0]);
  const dryRun = values["dry-run"] === true;
  if (!dryRun && empresaId === undefined && criarEmpresa === undefined) {
    throw new ErroDeUso("Informe --empresa-id ou --criar-empresa (ou use --dry-run).");
  }
  const identidade = identidadeObra(values);
  const tipologia = (values.tipologia as string | undefined)?.trim();
  const statusObra = values["status-obra"] as string | undefined;
  if (values.tipologia !== undefined && (!tipologia || [...tipologia].length > 80)) {
    throw new ErroDeSintaxe("--tipologia deve ter entre 1 e 80 caracteres.");
  }
  if (statusObra !== undefined && !["planejada", "em_andamento", "concluida"].includes(statusObra)) {
    throw new ErroDeSintaxe("--status-obra deve ser planejada, em_andamento ou concluida.");
  }
  if (tipologia) identidade.tipologia = tipologia;
  if (statusObra) identidade.statusObra = statusObra;
  return { pasta, empresaId, criarEmpresa, dryRun, nomeObra: (values["nome-obra"] as string | undefined) || basename(pasta), ...identidade };
}

export function lerArgumentosExtrair(argv: string[]): ArgumentosExtrair | "ajuda" {
  const { values, positionals } = ler(argv, {
    ...opcoesObra,
    empresa: { type: "string" },
    "nome-obra": { type: "string" },
    refazer: { type: "boolean" },
  });
  if (values.help) return "ajuda";
  if (positionals.length !== 1) throw new ErroDeSintaxe("informe exatamente uma pasta");
  const pasta = pastaExistente(positionals[0]);
  return {
    pasta,
    empresa: (values.empresa as string | undefined) ?? "BDR",
    nomeObra: (values["nome-obra"] as string | undefined) || basename(pasta),
    refazer: values.refazer === true,
    ...identidadeObra(values),
  };
}
