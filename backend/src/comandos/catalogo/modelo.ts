import { createHash } from "node:crypto";

export const UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
  "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;

export interface Quantitativo {
  item: string;
  unidade: string;
  quantidade: string;
}

export interface Fator {
  servico: string | null;
  insumo: string;
  unidade: string;
  por_unidade: string;
  fator: string;
}

/** Obra-modelo validada, com os decimais na escala da coluna (`"100"` vira `"100.0000"`). */
export interface ObraModelo {
  codigo: string;
  titulo: string;
  tipologia: string;
  uf: (typeof UFS)[number];
  porte_min_m2: string;
  porte_max_m2: string | null;
  area_m2: string | null;
  data_base: string;
  origem: string;
  autorizacao_uso: string;
  quantitativos: Quantitativo[];
  fatores: Fator[];
}

/** O JSON não é uma obra-modelo publicável: a lista diz cada campo recusado, e nada é gravado. */
export class ModeloInvalido extends Error {
  constructor(readonly problemas: string[]) {
    super(`obra-modelo inválida: ${problemas.length} problema(s)`);
    this.name = "ModeloInvalido";
  }
}

const CAMPOS = ["codigo", "titulo", "tipologia", "uf", "porte_min_m2", "porte_max_m2", "area_m2", "data_base", "origem",
  "autorizacao_uso", "quantitativos", "fatores"];
const CAMPOS_QUANTITATIVO = ["item", "unidade", "quantidade"];
const CAMPOS_FATOR = ["servico", "insumo", "unidade", "por_unidade", "fator"];
const MAXIMO_LINHAS = 5000;
const CODIGO = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DECIMAL = /^(\d+)(?:\.(\d+))?$/;
const CONTROLE = /[\u0000-\u001f\u007f]/;

type Escala = { inteiros: number; casas: number };
const AREA: Escala = { inteiros: 14, casas: 4 };
const QUANTIDADE: Escala = { inteiros: 14, casas: 4 };
const FATOR: Escala = { inteiros: 10, casas: 10 };

/** Decimal já na escala da coluna como inteiro, para comparar sem ponto flutuante. */
const escalado = (decimal: string) => BigInt(decimal.replace(".", ""));

const registro = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor);

class Leitor {
  readonly problemas: string[] = [];

  chavesConhecidas(objeto: Record<string, unknown>, conhecidas: string[], onde: string) {
    for (const chave of Object.keys(objeto)) {
      if (!conhecidas.includes(chave)) this.problemas.push(`${onde}${chave}: campo desconhecido`);
    }
  }

  texto(objeto: Record<string, unknown>, campo: string, onde: string, maximo: number, opcional = false): string | null {
    const valor = objeto[campo];
    if (valor === undefined || valor === null) {
      if (!opcional) this.problemas.push(`${onde}${campo}: obrigatório`);
      return null;
    }
    if (typeof valor !== "string") {
      this.problemas.push(`${onde}${campo}: deve ser texto`);
      return null;
    }
    const aparado = valor.trim();
    if (!aparado) this.problemas.push(`${onde}${campo}: vazio`);
    else if (aparado.length > maximo) this.problemas.push(`${onde}${campo}: mais de ${maximo} caracteres`);
    else if (CONTROLE.test(aparado)) this.problemas.push(`${onde}${campo}: caractere de controle`);
    else return aparado;
    return null;
  }

  unidade(objeto: Record<string, unknown>, campo: string, onde: string): string | null {
    return this.texto(objeto, campo, onde, 20);
  }

  /** Decimal não negativo, como texto (número JSON perde precisão), sem arredondar: casas a mais são recusadas. */
  decimal(objeto: Record<string, unknown>, campo: string, onde: string, escala: Escala, opcional = false): string | null {
    const valor = objeto[campo];
    if (valor === undefined || valor === null) {
      if (!opcional) this.problemas.push(`${onde}${campo}: obrigatório`);
      return null;
    }
    const partes = typeof valor === "string" ? DECIMAL.exec(valor.trim()) : null;
    if (!partes) {
      this.problemas.push(`${onde}${campo}: decimal não negativo em texto, com ponto (ex.: "100.5")`);
      return null;
    }
    const inteiros = (partes[1] as string).replace(/^0+(?=\d)/, "");
    const casas = partes[2] ?? "";
    if (inteiros.length > escala.inteiros) {
      this.problemas.push(`${onde}${campo}: mais de ${escala.inteiros} dígitos antes do ponto`);
      return null;
    }
    if (casas.length > escala.casas) {
      this.problemas.push(`${onde}${campo}: mais de ${escala.casas} casas decimais`);
      return null;
    }
    return `${inteiros}.${casas.padEnd(escala.casas, "0")}`;
  }

  linhas<T>(objeto: Record<string, unknown>, campo: string, minimo: number, ler: (linha: Record<string, unknown>, onde: string) => T | null) {
    const lista = objeto[campo];
    if (!Array.isArray(lista)) {
      this.problemas.push(`${campo}: obrigatório, uma lista`);
      return [];
    }
    if (lista.length < minimo) this.problemas.push(`${campo}: ao menos ${minimo} linha(s)`);
    if (lista.length > MAXIMO_LINHAS) {
      this.problemas.push(`${campo}: mais de ${MAXIMO_LINHAS} linhas`);
      return [];
    }
    return lista.flatMap((linha, indice) => {
      const onde = `${campo}[${indice}].`;
      if (!registro(linha)) {
        this.problemas.push(`${campo}[${indice}]: deve ser um objeto`);
        return [];
      }
      const lida = ler(linha, onde);
      return lida === null ? [] : [lida];
    });
  }
}

function dataBase(leitor: Leitor, objeto: Record<string, unknown>): string | null {
  const valor = objeto.data_base;
  if (typeof valor === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(valor.trim())) return valor.trim();
  leitor.problemas.push(valor === undefined || valor === null ? "data_base: obrigatório" : "data_base: mês AAAA-MM");
  return null;
}

/** Valida o JSON de curadoria inteiro e devolve todos os problemas de uma vez. */
export function lerObraModelo(entrada: unknown): ObraModelo {
  const leitor = new Leitor();
  if (!registro(entrada)) throw new ModeloInvalido(["o arquivo deve conter um objeto JSON"]);
  leitor.chavesConhecidas(entrada, CAMPOS, "");

  const codigo = leitor.texto(entrada, "codigo", "", 60);
  if (codigo !== null && !CODIGO.test(codigo)) leitor.problemas.push("codigo: só minúsculas, dígitos e hífen (ex.: galpao-piso-teste)");
  const uf = leitor.texto(entrada, "uf", "", 2);
  if (uf !== null && !(UFS as readonly string[]).includes(uf)) leitor.problemas.push(`uf: sigla desconhecida (${uf})`);
  const porteMin = leitor.decimal(entrada, "porte_min_m2", "", AREA);
  const porteMax = leitor.decimal(entrada, "porte_max_m2", "", AREA, true);
  if (porteMin !== null && porteMax !== null && escalado(porteMax) < escalado(porteMin)) {
    leitor.problemas.push("porte_max_m2: menor que porte_min_m2");
  }
  const area = leitor.decimal(entrada, "area_m2", "", AREA, true);
  if (area !== null && escalado(area) === 0n) leitor.problemas.push("area_m2: deve ser maior que zero (ausente = null)");

  const modelo = {
    codigo,
    titulo: leitor.texto(entrada, "titulo", "", 200),
    tipologia: leitor.texto(entrada, "tipologia", "", 80),
    uf,
    porte_min_m2: porteMin,
    porte_max_m2: porteMax,
    area_m2: area,
    data_base: dataBase(leitor, entrada),
    origem: leitor.texto(entrada, "origem", "", 2000),
    autorizacao_uso: leitor.texto(entrada, "autorizacao_uso", "", 2000),
    quantitativos: leitor.linhas(entrada, "quantitativos", 1, (linha, onde): Quantitativo | null => {
      leitor.chavesConhecidas(linha, CAMPOS_QUANTITATIVO, onde);
      const item = leitor.texto(linha, "item", onde, 255);
      const unidade = leitor.unidade(linha, "unidade", onde);
      const quantidade = leitor.decimal(linha, "quantidade", onde, QUANTIDADE);
      return item !== null && unidade !== null && quantidade !== null ? { item, unidade, quantidade } : null;
    }),
    fatores: leitor.linhas(entrada, "fatores", 0, (linha, onde): Fator | null => {
      leitor.chavesConhecidas(linha, CAMPOS_FATOR, onde);
      const servico = leitor.texto(linha, "servico", onde, 255, true);
      const insumo = leitor.texto(linha, "insumo", onde, 255);
      const unidade = leitor.unidade(linha, "unidade", onde);
      const porUnidade = leitor.unidade(linha, "por_unidade", onde);
      const fator = leitor.decimal(linha, "fator", onde, FATOR);
      return insumo !== null && unidade !== null && porUnidade !== null && fator !== null
        ? { servico, insumo, unidade, por_unidade: porUnidade, fator } : null;
    }),
  };
  if (leitor.problemas.length) throw new ModeloInvalido(leitor.problemas);
  return modelo as ObraModelo;
}

/** Identidade do conteúdo: mesmos campos e linhas, na mesma ordem, dão o mesmo hash (republicar não cria versão). */
export function conteudoSha256(modelo: ObraModelo): string {
  const canonico = [
    modelo.codigo, modelo.titulo, modelo.tipologia, modelo.uf, modelo.porte_min_m2, modelo.porte_max_m2, modelo.area_m2,
    modelo.data_base, modelo.origem, modelo.autorizacao_uso,
    modelo.quantitativos.map((q) => [q.item, q.unidade, q.quantidade]),
    modelo.fatores.map((f) => [f.servico, f.insumo, f.unidade, f.por_unidade, f.fator]),
  ];
  return createHash("sha256").update(JSON.stringify(canonico)).digest("hex");
}
