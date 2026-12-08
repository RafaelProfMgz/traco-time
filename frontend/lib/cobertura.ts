import { formatarMoeda } from "@/lib/formato";

export type EstadoCobertura = "sem_preco" | "parcial" | "completo";

/** Quanto do orçamento tem preço: `valor` é o subtotal decimal com 2 casas, ou null quando nenhum item tem custo. */
export type Cobertura = {
  estado: EstadoCobertura;
  precificados: number;
  pendentes: number;
  valor: string | null;
};

/** Quantidade e custo em texto decimal; custo null = ausente, "0" = zero confirmado. */
export type LinhaDeCusto = {
  quantidade: string | null;
  custoUnitario: string | null;
  custoCalculado?: string | null;
  incluido?: boolean;
};

type Decimal = { coeficiente: bigint; expoente: number };

const DECIMAL = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;
const PRECISAO_PYTHON = 28;
const [ZERO, UM, DOIS, DEZ] = [0, 1, 2, 10].map(BigInt);
const potencia = (n: number) => DEZ ** BigInt(n);

/** null quando o texto não é um decimal: a linha conta como pendente em vez de derrubar a tela. */
function lerDecimal(texto: string): Decimal | null {
  const partes = DECIMAL.exec(texto.trim());
  const [, sinal = "", inteira = "", fracao = "", expoente = "0"] = partes ?? [];
  if (!partes || !`${inteira}${fracao}`) return null;
  const magnitude = BigInt(`${inteira}${fracao}`);
  return { coeficiente: sinal === "-" ? -magnitude : magnitude, expoente: Number(expoente) - fracao.length };
}

function reduzir(coeficiente: bigint, casas: number) {
  const negativo = coeficiente < ZERO;
  const absoluto = negativo ? -coeficiente : coeficiente;
  const divisor = potencia(casas);
  let quociente = absoluto / divisor;
  const dobro = (absoluto % divisor) * DOIS;
  if (dobro > divisor || (dobro === divisor && quociente % DOIS === UM)) quociente += UM;
  return negativo ? -quociente : quociente;
}

function arredondarSignificativos(valor: Decimal): Decimal {
  const excesso = (valor.coeficiente < ZERO ? -valor.coeficiente : valor.coeficiente).toString().length - PRECISAO_PYTHON;
  if (excesso <= 0) return valor;
  return { coeficiente: reduzir(valor.coeficiente, excesso), expoente: valor.expoente + excesso };
}

function somar(a: Decimal, b: Decimal): Decimal {
  const expoente = Math.min(a.expoente, b.expoente);
  return {
    coeficiente: a.coeficiente * potencia(a.expoente - expoente) + b.coeficiente * potencia(b.expoente - expoente),
    expoente,
  };
}

function emDuasCasas(valor: Decimal) {
  const deslocamento = valor.expoente + 2;
  const escalado = deslocamento >= 0 ? valor.coeficiente * potencia(deslocamento) : reduzir(valor.coeficiente, -deslocamento);
  const negativo = escalado < ZERO;
  const bruto = (negativo ? -escalado : escalado).toString().padStart(3, "0");
  return `${negativo ? "-" : ""}${bruto.slice(0, -2)}.${bruto.slice(-2)}`;
}

/** Número do montador no mesmo texto que vai para a API ao salvar (4 casas). */
export const decimalDoMontador = (valor: number | null) => (valor === null ? null : valor.toFixed(4));

function estadoDe(precificados: number, pendentes: number): EstadoCobertura {
  if (precificados === 0) return "sem_preco";
  return pendentes ? "parcial" : "completo";
}

/**
 * Cobertura a partir das linhas: só as incluídas contam, e a soma segue `totalDoRascunho` do backend
 * (Decimal de 28 dígitos, ROUND_HALF_EVEN em 2 casas). `valorGravado` preserva o total salvo de orçamentos legados.
 */
export function coberturaDasLinhas(linhas: readonly LinhaDeCusto[], valorGravado?: string | null): Cobertura {
  let precificados = 0;
  let pendentes = 0;
  let soma: Decimal | undefined;
  for (const linha of linhas) {
    if (linha.incluido === false) continue;
    const q = linha.quantidade === null ? null : lerDecimal(linha.quantidade);
    const c = linha.custoUnitario === null ? null : lerDecimal(linha.custoUnitario);
    const calculado = linha.custoCalculado === undefined ? undefined
      : linha.custoCalculado === null ? null : lerDecimal(linha.custoCalculado);
    if (!q || !c || calculado === null) {
      pendentes++;
      continue;
    }
    precificados++;
    const produto = calculado ?? arredondarSignificativos({ coeficiente: q.coeficiente * c.coeficiente, expoente: q.expoente + c.expoente });
    soma = soma ? arredondarSignificativos(somar(soma, produto)) : produto;
  }
  const valor = precificados === 0 ? null : (valorGravado ?? (soma ? emDuasCasas(soma) : null));
  return { estado: estadoDe(precificados, pendentes), precificados, pendentes, valor };
}

/** Cobertura a partir dos contadores da lista de orçamentos. */
export function coberturaDosContadores(nItens: number, semCusto: number, total: string | null): Cobertura {
  const precificados = Math.max(nItens - semCusto, 0);
  const pendentes = nItens - precificados;
  return { estado: estadoDe(precificados, pendentes), precificados, pendentes, valor: precificados === 0 ? null : total };
}

const itens = (n: number, singular: string, plural: string) => `${n} ${n === 1 ? singular : plural}`;

export type TextoDaCobertura = { estado: EstadoCobertura; titulo: string; valor: string | null; detalhe: string; completo: string };

/** Partes do rótulo: `titulo` e `detalhe` sempre existem; `valor` vem formatado em reais ou null. */
export function textoDaCobertura(c: Cobertura): TextoDaCobertura {
  const valor = c.valor === null ? null : formatarMoeda(Number(c.valor));
  if (c.estado === "sem_preco") {
    const detalhe = c.pendentes ? itens(c.pendentes, "item pendente", "itens pendentes") : "nenhum item";
    return { estado: c.estado, titulo: "Sem preço informado", valor: null, detalhe, completo: `Sem preço informado · ${detalhe}` };
  }
  const titulo = c.estado === "parcial" ? "Subtotal conhecido" : "Custo total";
  const total = c.precificados + c.pendentes;
  const detalhe = c.estado === "parcial"
    ? itens(c.pendentes, "item pendente", "itens pendentes")
    : `${c.precificados} de ${itens(total, "item precificado", "itens precificados")}`;
  return { estado: c.estado, titulo, valor, detalhe, completo: `${titulo}: ${valor ?? "não identificado"} · ${detalhe}` };
}
