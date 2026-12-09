import { UnprocessableEntityException } from "@nestjs/common";
import type { ParametrosHistorico, ParametrosItens, ParametrosTextos } from "../../application/busca.service";
import { TIPOS_HISTORICO, type TipoHistorico } from "../../domain/busca";

type Erro = { type: string; loc: string[]; msg: string; input: unknown; ctx?: Record<string, unknown> };
type Limites = { gt?: number; ge?: number; lt?: number; le?: number };

const INT_MAXIMO = 2147483647;
const INTEIRO = /^[+-]?\d+(?:_\d+)*(?:\.0*)?$/;
// O ponto só aparece antes da parte fracionária: com `\.?` opcional, uma sequência de dígitos tinha várias divisões (ReDoS).
const FLOAT = /^[+-]?(?:(?:\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:[eE][+-]?\d+)?|inf(?:inity)?|nan)$/i;
const BOOLEANOS: Record<string, boolean> = {
  "1": true, true: true, t: true, yes: true, y: true, on: true,
  "0": false, false: false, f: false, no: false, n: false, off: false,
};

const comprimento = (texto: string) => [...texto].length;
const plural = (n: number) => `${n} character${n === 1 ? "" : "s"}`;

/** Valida a query como o FastAPI: acumula todos os erros e responde um 422 só. */
export class Consulta {
  private readonly erros: Erro[] = [];

  constructor(private readonly query: Record<string, unknown>) {}

  private bruto(campo: string): string | undefined {
    const valor = this.query[campo];
    const ultimo = Array.isArray(valor) ? valor[valor.length - 1] : valor;
    return typeof ultimo === "string" ? ultimo : undefined;
  }

  private falha(campo: string, type: string, msg: string, input: unknown, ctx?: Record<string, unknown>) {
    this.erros.push({ type, loc: ["query", campo], msg, input, ...(ctx && { ctx }) });
  }

  consulta(campo: string): string {
    const bruto = this.bruto(campo);
    if (bruto === undefined) {
      this.falha(campo, "missing", "Field required", null);
      return "";
    }
    const valor = bruto.trim();
    if (!valor) this.falha(campo, "string_too_short", `String should have at least ${plural(1)}`, bruto, { min_length: 1 });
    else if (comprimento(valor) > 200) this.falha(campo, "string_too_long", `String should have at most ${plural(200)}`, bruto, { max_length: 200 });
    return valor;
  }

  texto(campo: string, minimo: number, maximo: number): string | undefined {
    const valor = this.bruto(campo);
    if (valor === undefined) return undefined;
    if (comprimento(valor) < minimo) this.falha(campo, "string_too_short", `String should have at least ${plural(minimo)}`, valor, { min_length: minimo });
    else if (comprimento(valor) > maximo) this.falha(campo, "string_too_long", `String should have at most ${plural(maximo)}`, valor, { max_length: maximo });
    return valor;
  }

  private limites(campo: string, valor: number, bruto: string, { gt, ge, lt, le }: Limites) {
    const regras: [boolean, string, string, string, number | undefined][] = [
      [gt !== undefined && !(valor > gt), "greater_than", "greater than", "gt", gt],
      [ge !== undefined && !(valor >= ge), "greater_than_equal", "greater than or equal to", "ge", ge],
      [lt !== undefined && !(valor < lt), "less_than", "less than", "lt", lt],
      [le !== undefined && !(valor <= le), "less_than_equal", "less than or equal to", "le", le],
    ];
    const quebrada = regras.find(([falhou]) => falhou);
    if (!quebrada) return true;
    const [, type, descricao, chave, limite] = quebrada;
    this.falha(campo, type, `Input should be ${descricao} ${limite}`, bruto, { [chave]: limite });
    return false;
  }

  inteiro(campo: string, limites: Limites, padrao: number): number;
  inteiro(campo: string, limites: Limites): number | undefined;
  inteiro(campo: string, limites: Limites, padrao?: number): number | undefined {
    const bruto = this.bruto(campo);
    if (bruto === undefined) return padrao;
    const texto = bruto.trim();
    if (!INTEIRO.test(texto)) {
      this.falha(campo, "int_parsing", "Input should be a valid integer, unable to parse string as an integer", bruto);
      return padrao;
    }
    const valor = Number(texto.replaceAll("_", "").split(".")[0]);
    return this.limites(campo, valor, bruto, limites) ? valor : padrao;
  }

  numero(campo: string, limites: Limites): number | undefined {
    const bruto = this.bruto(campo);
    if (bruto === undefined) return undefined;
    const texto = bruto.trim();
    if (!FLOAT.test(texto)) {
      this.falha(campo, "float_parsing", "Input should be a valid number, unable to parse string as a number", bruto);
      return undefined;
    }
    const valor = /nan/i.test(texto) ? Number.NaN : Number(texto.replaceAll("_", "").replace(/^([+-]?)inf(inity)?$/i, "$1Infinity"));
    if (Number.isNaN(valor)) {
      this.falha(campo, "less_than_equal", `Input should be less than or equal to ${limites.le}`, bruto, { le: limites.le });
      return undefined;
    }
    return this.limites(campo, valor, bruto, limites) ? valor : undefined;
  }

  uuid(campo: string): string | undefined {
    const bruto = this.bruto(campo);
    if (bruto === undefined) return undefined;
    const problema = problemaDoUuid(bruto);
    if (problema) {
      this.falha(campo, "uuid_parsing", `Input should be a valid UUID, ${problema}`, bruto, { error: problema });
      return undefined;
    }
    return bruto.replace(/^urn:uuid:|[{}-]/gi, "").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5").toLowerCase();
  }

  booleano(campo: string, padrao: boolean): boolean {
    const bruto = this.bruto(campo);
    if (bruto === undefined) return padrao;
    const valor = BOOLEANOS[bruto.trim().toLowerCase()];
    if (valor === undefined) {
      this.falha(campo, "bool_parsing", "Input should be a valid boolean, unable to interpret input", bruto);
      return padrao;
    }
    return valor;
  }

  tipoHistorico(campo: string): TipoHistorico | undefined {
    const bruto = this.bruto(campo);
    if (bruto === undefined) return undefined;
    if (TIPOS_HISTORICO.includes(bruto as TipoHistorico)) return bruto as TipoHistorico;
    const aspas = TIPOS_HISTORICO.map((tipo) => `'${tipo}'`);
    const esperado = `${aspas.slice(0, -1).join(", ")} or ${aspas[aspas.length - 1]}`;
    this.falha(campo, "literal_error", `Input should be ${esperado}`, bruto, { expected: esperado });
    return undefined;
  }

  concluir() {
    if (this.erros.length) throw new UnprocessableEntityException({ detail: this.erros });
  }
}

const TAMANHOS_UUID = [8, 4, 4, 4, 12];

function problemaDoUuid(entrada: string): string | undefined {
  const texto = entrada.replace(/^urn:uuid:/i, "").replace(/^\{(.*)\}$/, "$1");
  const invalido = [...texto].findIndex((c) => !/[0-9a-f-]/i.test(c));
  if (invalido >= 0) return `invalid character: found \`${[...texto][invalido]}\` at ${invalido}`;
  if (!texto.includes("-")) return texto.length === 32 ? undefined : `invalid length: found ${comprimento(entrada)}`;
  const grupos = texto.split("-");
  if (grupos.length !== 5) return `invalid group count: expected 5, found ${grupos.length}`;
  const errado = grupos.findIndex((grupo, i) => grupo.length !== TAMANHOS_UUID[i]);
  return errado < 0 ? undefined
    : `invalid group length in group ${errado}: expected ${TAMANHOS_UUID[errado]}, found ${grupos[errado].length}`;
}

const OBRA = { gt: 0, le: INT_MAXIMO };

export function parametrosItens(query: Record<string, unknown>): ParametrosItens {
  const c = new Consulta(query);
  const parametros = {
    q: c.consulta("q"),
    obraId: c.inteiro("obra_id", OBRA),
    insumoId: c.uuid("insumo_id"),
    quantidade: c.numero("quantidade", { gt: 0, le: 10 ** 12 }),
    fornecedor: c.texto("fornecedor", 2, 200),
    limite: c.inteiro("limite", { ge: 1, le: 100 }, 20),
    offset: c.inteiro("offset", { ge: 0, lt: 1000 }, 0),
  };
  c.concluir();
  return parametros;
}

export function parametrosTextos(query: Record<string, unknown>): ParametrosTextos {
  const c = new Consulta(query);
  const parametros = {
    q: c.consulta("q"),
    obraId: c.inteiro("obra_id", OBRA),
    limite: c.inteiro("limite", { ge: 1, le: 50 }, 10),
    offset: c.inteiro("offset", { ge: 0, lt: 1000 }, 0),
  };
  c.concluir();
  return parametros;
}

export function parametrosOrcamentos(query: Record<string, unknown>) {
  const c = new Consulta(query);
  const parametros = { q: c.consulta("q"), limite: c.inteiro("limite", { ge: 1, le: 50 }, 10) };
  c.concluir();
  return parametros;
}

export function parametrosGlobal(query: Record<string, unknown>) {
  const c = new Consulta(query);
  const parametros = { q: c.consulta("q"), limite: c.inteiro("limite", { ge: 1, le: 10 }, 5) };
  c.concluir();
  return parametros;
}

export function parametrosHistorico(query: Record<string, unknown>): ParametrosHistorico {
  const c = new Consulta(query);
  const parametros = {
    q: c.consulta("q"),
    tipo: c.tipoHistorico("tipo"),
    obraId: c.inteiro("obra_id", OBRA),
    incluirPendentes: c.booleano("incluir_pendentes", false),
    limite: c.inteiro("limite", { ge: 1, le: 100 }, 20),
    offset: c.inteiro("offset", { ge: 0, lt: 1000 }, 0),
  };
  c.concluir();
  return parametros;
}
