import { HABILIDADES } from "./habilidades";
import { chavesJson, type Chaves, type ObrasSemelhantes } from "./planejamento";

export const LIMITE_ITENS = 10;
export const LIMITE_TIPOLOGIAS = 200;
export const LIMITE_TIPOLOGIA = 80;
export const LIMITE_TEXTO_ITENS = 200;
export const MAX_TOKENS_ENTENDIMENTO = 500;
export const MAX_TOKENS_RESPOSTA = 1500;

export type Json = null | boolean | number | string | PyFloat | Json[] | { [chave: string]: Json };
export type Bloco = Record<string, unknown>;
export interface Mensagem {
  role: string;
  content: Bloco[];
  [chave: string]: unknown;
}

export interface Ferramenta {
  name: string;
  description: string;
  inputSchema: { json: Record<string, unknown> };
}

export const MONTAR_BUSCA: Ferramenta = {
  name: "montar_busca",
  description:
    "Monta as chaves da busca de obras semelhantes a partir do pedido. Preencha só o que o "
    + "pedido disser ou indicar com clareza; o que não foi dito fica de fora.",
  inputSchema: {
    json: {
      type: "object",
      properties: {
        entendimento: { type: "string", description: "Uma ou duas frases, com suas palavras, do que o usuário quer." },
        tipologia: { type: "string", description: "Tipo da obra. Prefira uma das tipologias da empresa." },
        area: { type: "number", description: "Área construída em m²" },
        capacidade: { type: "number", description: "Capacidade em toneladas" },
        comprimento: { type: "number", description: "Em metros" },
        largura: { type: "number", description: "Em metros" },
        altura: { type: "number", description: "Em metros" },
        fundacao: { type: "string", description: "Tipo de fundação" },
        uf: { type: "string", description: "Sigla da UF, 2 letras maiúsculas" },
        cidade: { type: "string", description: "Cidade da obra" },
        espessura: { type: "number", description: "Espessura do piso ou da laje, em metros" },
        especificacoes: {
          type: "array",
          items: { type: "string" },
          description: "Especificações técnicas do pedido (material, resistência, acabamento), copiadas do texto, uma por item",
        },
      },
      required: ["entendimento", "tipologia"],
    },
  },
};

export const BUSCAR_ITENS: Ferramenta = {
  name: "buscar_itens_orcados",
  description:
    "Procura itens de planilhas revisadas da empresa (descrição, unidade, quantidade, obra). "
    + "A quantidade e o fornecedor são aproximados. Não traz preços.",
  inputSchema: {
    json: {
      type: "object",
      properties: {
        texto: { type: "string", description: "O que procurar, ex.: concreto fck 30" },
        quantidade: { type: "number", description: "Quantidade aproximada" },
        fornecedor: { type: "string", description: "Nome aproximado do fornecedor" },
      },
      required: ["texto"],
    },
  },
};

export const sistema = (contexto: string, secoes: string[] = []) =>
  [HABILIDADES, `# Contexto desta empresa\n\n${contexto}`, ...secoes].join("\n\n");

export const contextoDaEmpresa = (tipologias: string[]) =>
  `Tipologias já cadastradas: ${tipologias.join("; ") || "nenhuma ainda"}.`;

export function instrucaoDaResposta(dados: Json) {
  return "Resultado da busca na base da empresa (JSON abaixo). Escreva para o "
    + "orçamentista: ### Referências (as obras mais úteis e por quê), "
    + "### Dicas (o que conferir no orçamento) e, se precisar, ### Lacunas "
    + "(o que falta na base, com estimativas marcadas). Seja breve.\n\n"
    + jsonPython(dados);
}

// Espaços do `str.strip()` do Python, que também remove os separadores \x1c-\x1f e \x85.
const ESPACO = /[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;

export function aparar(texto: string) {
  let inicio = 0;
  let fim = texto.length;
  while (inicio < fim && ESPACO.test(texto[inicio])) inicio++;
  while (fim > inicio && ESPACO.test(texto[fim - 1])) fim--;
  return texto.slice(inicio, fim);
}

/** Fatia por caractere, como `texto[:n]` do Python (não por unidade UTF-16). */
export const prefixo = (texto: string, n: number) => [...texto].slice(0, n).join("");

/** `str(valor)` do Python para o que pode vir no JSON da IA. */
export function textoPython(valor: unknown): string {
  if (typeof valor === "string") return valor;
  if (typeof valor === "boolean") return valor ? "True" : "False";
  if (valor === null || valor === undefined) return "None";
  if (typeof valor === "number") return Number.isInteger(valor) ? String(valor) : reprFloat(valor);
  return JSON.stringify(valor);
}

export const ehObjeto = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor);

export function usoDaFerramenta(mensagem: Mensagem, nome: string): Record<string, unknown> | undefined {
  for (const bloco of Array.isArray(mensagem.content) ? mensagem.content : []) {
    const uso = bloco.toolUse;
    if (ehObjeto(uso) && uso.name === nome) return uso;
  }
  return undefined;
}

export function textoDaMensagem(mensagem: Mensagem) {
  const blocos = Array.isArray(mensagem.content) ? mensagem.content : [];
  return aparar(blocos.filter((bloco) => "text" in bloco).map((bloco) => String(bloco.text)).join("\n"));
}

// Trava final: o assistente não recebe nem deve inventar preço. `\b`, `\s` e `\d` com a semântica Unicode do `re` do Python.
const PALAVRA = "[\\p{L}\\p{N}_]";
const DINHEIRO = new RegExp(`R\\$|(?<!${PALAVRA})reais(?!${PALAVRA})|(?<!${PALAVRA})BRL(?!${PALAVRA})|\\$\\s*\\p{Nd}`, "iu");
export const AVISO_PRECO = "_(trecho com valor em dinheiro removido: o assistente não informa preços)_";
const QUEBRAS = /\r\n|[\n\v\f\r\x1c-\x1e\x85\u2028\u2029]/;

export function semPrecos(texto: string) {
  const partes = texto.split(QUEBRAS);
  if (partes.length && partes[partes.length - 1] === "" && QUEBRAS.test(texto)) partes.pop();
  const linhas: string[] = [];
  for (const linha of texto === "" ? [] : partes) {
    if (DINHEIRO.test(linha)) {
      if (!linhas.length || linhas[linhas.length - 1] !== AVISO_PRECO) linhas.push(AVISO_PRECO);
    } else linhas.push(linha);
  }
  return aparar(linhas.join("\n"));
}

/** Valida as chaves vindas da IA. Devolve as chaves ou os campos de topo inválidos. */
export type ValidarChaves = (dados: Record<string, unknown>) => Promise<
  { ok: true; chaves: Chaves } | { ok: false; campos: (string | number | undefined)[] }
>;

const CAMPOS_ACEITOS = new Set(["tipologia", "area", "capacidade", "comprimento", "largura", "altura", "fundacao", "uf"]);

/** Campo inválido é descartado (não vira valor presumido); tipologia inválida é aparada ou trocada pelo início do pedido. */
export async function chavesDaIa(bruto: Record<string, unknown>, pergunta: string, validar: ValidarChaves) {
  const dados: Record<string, unknown> = {};
  for (const [campo, valor] of Object.entries(bruto)) {
    if (CAMPOS_ACEITOS.has(campo) && valor !== "" && valor !== null && valor !== undefined) dados[campo] = valor;
  }
  if (typeof dados.uf === "string") dados.uf = aparar(dados.uf).toUpperCase();
  if (!("tipologia" in dados)) dados.tipologia = prefixo(pergunta, LIMITE_TIPOLOGIA);
  const tentativas = Object.keys(dados).length;
  for (let i = 0; i < tentativas; i++) {
    const resultado = await validar(dados);
    if (resultado.ok) return resultado.chaves;
    for (const campo of resultado.campos) {
      if (campo === "tipologia") {
        dados.tipologia = prefixo(aparar(textoPython(dados.tipologia)), LIMITE_TIPOLOGIA) || prefixo(pergunta, LIMITE_TIPOLOGIA);
      } else if (campo !== undefined) delete dados[campo];
    }
  }
  return {
    tipologia: prefixo(pergunta, LIMITE_TIPOLOGIA),
    area: null, capacidade: null, comprimento: null, largura: null, altura: null, fundacao: null, uf: null,
  };
}

/** Chaves para a IA: `model_dump(mode="json", exclude_none=True)`. */
export function chavesParaIa(chaves: Chaves): Record<string, string> {
  return Object.fromEntries(Object.entries(chavesJson(chaves)).filter(([, valor]) => valor !== null)) as Record<string, string>;
}

export interface ContextoTecnico {
  indicadores: Record<string, { valor: PyFloat; origem: string }>;
  armazens: Record<string, Json>[];
}

const CAMPOS_RESUMO = ["nome", "tipologia", "cidade", "uf", "ano", "area_m2", "comprimento", "largura", "altura", "capacidade", "fundacao"] as const;

/** Obras semelhantes para a IA, com o histórico técnico revisado (sem dinheiro) de cada uma, quando houver. */
export function resumoDasObras(resultado: ObrasSemelhantes, tecnico: Map<number, ContextoTecnico>, comId = false): Json[] {
  return resultado.semelhantes.map((s) => {
    const resumo: Record<string, Json> = comId ? { id: s.obra.id } : {};
    if (s.origem === "comum") Object.assign(resumo, { origem: "base comum", modelo_versao_id: s.modelo_versao_id });
    for (const campo of CAMPOS_RESUMO) resumo[campo] = s.obra[campo];
    resumo.similaridade_pct = s.similaridade;
    resumo.campos_sem_dado = [...s.ausentes];
    const historico = s.origem === "privada" ? tecnico.get(s.obra.id) : undefined;
    if (historico) resumo.historico_tecnico = historico as unknown as Json;
    return resumo;
  });
}

/** Número que no legado é `float`: o `json.dumps` do Python o escreve com `.0` ou expoente. */
export class PyFloat {
  constructor(readonly valor: number) {}
}

export function reprFloat(valor: number): string {
  if (Number.isNaN(valor)) return "NaN";
  if (!Number.isFinite(valor)) return valor > 0 ? "Infinity" : "-Infinity";
  if (Object.is(valor, -0)) return "-0.0";
  if (valor === 0) return "0.0";
  const [mantissa, exp] = Math.abs(valor).toExponential().split("e");
  const digitos = mantissa.replace(".", "");
  const ponto = Number(exp) + 1;
  const sinal = valor < 0 ? "-" : "";
  if (ponto > -4 && ponto <= 16) {
    if (ponto <= 0) return `${sinal}0.${"0".repeat(-ponto)}${digitos}`;
    if (ponto >= digitos.length) return `${sinal}${digitos}${"0".repeat(ponto - digitos.length)}.0`;
    return `${sinal}${digitos.slice(0, ponto)}.${digitos.slice(ponto)}`;
  }
  const expoente = ponto - 1;
  const absoluto = String(Math.abs(expoente)).padStart(2, "0");
  return `${sinal}${digitos.length > 1 ? `${digitos[0]}.${digitos.slice(1)}` : digitos}e${expoente < 0 ? "-" : "+"}${absoluto}`;
}

/** `json.dumps(valor, ensure_ascii=False)` do Python. */
export function jsonPython(valor: Json): string {
  if (valor === null) return "null";
  if (valor instanceof PyFloat) return reprFloat(valor.valor);
  if (typeof valor === "number") return Number.isInteger(valor) ? String(valor) : reprFloat(valor);
  if (typeof valor === "boolean" || typeof valor === "string") return JSON.stringify(valor);
  if (Array.isArray(valor)) return `[${valor.map(jsonPython).join(", ")}]`;
  return `{${Object.entries(valor).map(([chave, item]) => `${JSON.stringify(chave)}: ${jsonPython(item)}`).join(", ")}}`;
}

/** `float(x)` do Python para a quantidade vinda da IA; o que não converte é `null`. */
export function floatPython(valor: unknown): number | null {
  if (typeof valor === "number") return valor;
  if (typeof valor === "boolean") return Number(valor);
  if (typeof valor !== "string") return null;
  const texto = aparar(valor).replaceAll("_", "");
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(texto)) return Number(texto);
  if (/^[+-]?(?:inf|infinity)$/i.test(texto)) return texto.startsWith("-") ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(texto)) return Number.NaN;
  return null;
}

/** Quantidade em texto decimal (coluna `numeric`) como `float`. */
export const quantidadeFloat = (texto: string | null) => (texto === null ? null : Number(texto));
