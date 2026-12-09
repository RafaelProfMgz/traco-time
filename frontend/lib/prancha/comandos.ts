import { buscarElementos, calcular, elementoPorId, SEM_ELEMENTO, type TipoMedicao } from "./biblioteca";
import { semelhantes, type Acao, type Documento, type Medicao } from "./documento";
import { cota, eixo, ESTILO_ANOTACAO, linha, nuvem, retangulo, seta, texto, type Forma } from "./formas";
import { areaComRecortes, caixaDe, caixaEntre, comprimento, type Ponto } from "./geometria";

/**
 * Comandos que a IA (ou a barra de comandos) pede ao canvas. A IA só escolhe o comando e os argumentos;
 * quem mede, calcula e desenha é este código. Todo comando vira uma prévia: nada muda antes de o usuário confirmar.
 */

export type Comando =
  | { acao: "selecionar"; por: "cor" | "semelhantes" | "texto" | "janela"; valor: string | number | number[] }
  | { acao: "medir_selecao"; elemento?: string }
  | { acao: "contar_textos"; padrao: string; elemento?: string }
  | { acao: "desenhar"; forma: Forma; pontos: number[]; texto?: string }
  | { acao: "calcular"; elemento: string; derivado: string; base: number; parametros: Record<string, number> };

export type Previa = {
  resumo: string;
  /** Ações a aplicar quando o usuário confirmar (vazio = comando só de consulta). */
  acoes: Acao[];
  selecao?: number[];
  erro?: string;
};

const novoId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).slice(0, 36);

function medicao(tipo: TipoMedicao, pontos: number[], elemento: string): Medicao {
  return { id: novoId(), tipo, pontos, elemento, parametros: {}, status: "pendente", criadaEm: new Date().toISOString(), autoria: "ia" };
}

const numeros = (v: unknown, minimo: number) => Array.isArray(v) && v.length >= minimo && v.length % 2 === 0 && v.every((n) => Number.isFinite(n));

function resolverElemento(nome: string | undefined, tipo: TipoMedicao): string | Previa {
  if (!nome) return SEM_ELEMENTO;
  if (elementoPorId(nome)?.medicao === tipo) return nome;
  const achado = buscarElementos(nome, tipo)[0];
  if (achado) return achado.id;
  return { resumo: "", acoes: [], erro: `Elemento “${nome}” não existe na biblioteca para medir ${tipo}.` };
}

export function interpretar(doc: Documento, comando: Comando, selecao: number[]): Previa {
  switch (comando.acao) {
    case "selecionar": {
      let ids: number[] = [];
      if (comando.por === "cor") {
        const cor = typeof comando.valor === "string" ? parseInt(comando.valor.replace("#", ""), 16) : Number(comando.valor);
        ids = doc.objetos.filter((o) => !o.apagado && o.estilo.cor === cor).map((o) => o.id);
      } else if (comando.por === "semelhantes") {
        ids = semelhantes(doc, Number(comando.valor));
      } else if (comando.por === "texto") {
        const re = criarPadrao(String(comando.valor));
        if (!re) return { resumo: "", acoes: [], erro: "Padrão de texto inválido." };
        ids = doc.objetos.filter((o) => !o.apagado && o.tipo === "texto" && re.test(o.texto)).map((o) => o.id);
      } else {
        if (!numeros(comando.valor, 4)) return { resumo: "", acoes: [], erro: "A janela precisa de dois cantos." };
        const [x0, y0, x1, y1] = comando.valor as number[];
        const janela = caixaEntre({ x: x0, y: y0 }, { x: x1, y: y1 });
        ids = doc.objetos.filter((o) => !o.apagado && o.tipo === "traco" && dentroDaJanela(caixaDe(o.pontos), janela)).map((o) => o.id);
      }
      return { resumo: `${ids.length} ${ids.length === 1 ? "objeto selecionado" : "objetos selecionados"}.`, acoes: [], selecao: ids };
    }

    case "medir_selecao": {
      const tracos = selecao.map((i) => doc.objetos[i]).filter((o) => o && !o.apagado && o.tipo === "traco");
      if (tracos.length === 0) return { resumo: "", acoes: [], erro: "Selecione linhas ou contornos antes de medir." };
      const fechados = tracos.filter((t) => t.tipo === "traco" && t.fechado);
      const abertos = tracos.filter((t) => t.tipo === "traco" && !t.fechado);
      const acoes: Acao[] = [];
      let recusa: Previa | null = null;
      for (const [tipo, lista] of [["area", fechados], ["comprimento", abertos]] as const) {
        if (lista.length === 0) continue;
        const elemento = resolverElemento(comando.elemento, tipo);
        if (typeof elemento !== "string") {
          recusa ??= elemento;
          continue;
        }
        for (const t of lista) if (t.tipo === "traco") acoes.push({ tipo: "medir", medicao: medicao(tipo, Array.from(t.pontos), elemento) });
      }
      if (acoes.length === 0) return recusa ?? { resumo: "", acoes: [], erro: "Nada para medir na seleção." };
      const unidades = (tipo: string) => acoes.filter((a) => a.tipo === "medir" && a.medicao.tipo === tipo).length;
      return {
        resumo: `${unidades("area")} área(s) e ${unidades("comprimento")} comprimento(s) a partir da seleção, com status pendente.`,
        acoes,
      };
    }

    case "contar_textos": {
      const re = criarPadrao(comando.padrao);
      if (!re) return { resumo: "", acoes: [], erro: "Padrão de texto inválido." };
      const elemento = resolverElemento(comando.elemento, "contagem");
      if (typeof elemento !== "string") return elemento;
      const achados = doc.objetos.filter((o) => !o.apagado && o.tipo === "texto" && re.test(o.texto));
      if (achados.length === 0) return { resumo: `Nenhum texto combina com “${comando.padrao}”.`, acoes: [] };
      const pontos = achados.flatMap((o) => (o.tipo === "texto" ? [o.x, o.y] : []));
      return {
        resumo: `${achados.length} ocorrência(s) de “${comando.padrao}” viram uma contagem pendente. Confira se cada rótulo é mesmo um item.`,
        acoes: [{ tipo: "medir", medicao: medicao("contagem", pontos, elemento) }],
        selecao: achados.map((o) => o.id),
      };
    }

    case "desenhar": {
      if (!numeros(comando.pontos, 2)) return { resumo: "", acoes: [], erro: "Pontos inválidos." };
      const p = comando.pontos;
      const a: Ponto = { x: p[0], y: p[1] }, b: Ponto = { x: p[2] ?? p[0], y: p[3] ?? p[1] };
      const objetos = {
        linha: () => linha(a, b),
        retangulo: () => retangulo(caixaEntre(a, b)),
        nuvem: () => nuvem(caixaEntre(a, b)),
        cota: () => cota(a, b, doc.escala),
        seta: () => seta(a, b),
        eixo: () => eixo(a, b, comando.texto?.slice(0, 3) || "A"),
        texto: () => (comando.texto ? [texto(a, comando.texto.slice(0, 200), 10, ESTILO_ANOTACAO)] : []),
      }[comando.forma]?.();
      if (!objetos?.length) return { resumo: "", acoes: [], erro: "Não deu para desenhar essa forma com esses pontos." };
      return { resumo: `Desenhar ${comando.forma}.`, acoes: [{ tipo: "criar", objetos: objetos.map((o) => ({ ...o, autoria: "ia" })) }] };
    }

    case "calcular": {
      const elemento = elementoPorId(comando.elemento);
      const derivado = elemento?.derivados.find((d) => d.id === comando.derivado);
      if (!elemento || !derivado) return { resumo: "", acoes: [], erro: "Cálculo não existe na biblioteca." };
      const r = calcular(derivado, comando.base, comando.parametros);
      return {
        resumo: r.valor === null
          ? `Falta informar: ${r.faltando.map((f) => f.nome.toLowerCase()).join(", ")}.`
          : `${derivado.nome} de ${elemento.nome.toLowerCase()}: ${r.valor.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ${derivado.unidade} (${derivado.formula}).`,
        acoes: [],
      };
    }
  }
}

const dentroDaJanela = (c: ReturnType<typeof caixaDe>, j: ReturnType<typeof caixaEntre>) =>
  c.x0 >= j.x0 && c.y0 >= j.y0 && c.x1 <= j.x1 && c.y1 <= j.y1;

/** Padrão simples com curinga: "P*" acha P1, P12, PA… Sem expressão regular livre, para não travar a tela. */
export function criarPadrao(padrao: string): RegExp | null {
  const limpo = padrao.trim().slice(0, 40);
  if (!limpo) return null;
  const escapado = limpo.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/#/g, "\\d+");
  return new RegExp(`^${escapado}$`, "i");
}

/** Resumo da geometria selecionada (área e comprimento em unidades do desenho), para a IA e o painel. */
export function resumoDaSelecao(doc: Documento, selecao: number[]) {
  let comprimentoTotal = 0, areaTotal = 0, textos = 0, tracos = 0;
  for (const i of selecao) {
    const o = doc.objetos[i];
    if (!o || o.apagado) continue;
    if (o.tipo === "texto") textos++;
    else {
      tracos++;
      comprimentoTotal += comprimento(o.pontos, o.fechado);
      if (o.fechado) areaTotal += areaComRecortes(o.pontos, o.furos);
    }
  }
  return { tracos, textos, comprimento: comprimentoTotal, area: areaTotal };
}

/**
 * Definição das ferramentas para o modelo (formato toolSpec do Bedrock Converse).
 * O backend repassa estas definições; a resposta volta como `Comando` e passa por `interpretar`.
 */
export const FERRAMENTAS_IA = [
  {
    name: "selecionar",
    description: "Seleciona objetos da prancha por cor (hex), por semelhança a um objeto (id), por texto com curinga (* e #) ou por janela [x0,y0,x1,y1].",
    inputSchema: {
      type: "object",
      properties: { por: { enum: ["cor", "semelhantes", "texto", "janela"] }, valor: {} },
      required: ["por", "valor"],
    },
  },
  {
    name: "medir_selecao",
    description: "Cria medições pendentes a partir da seleção: contornos fechados viram área e linhas abertas viram comprimento. 'elemento' é um id ou nome da biblioteca (ex.: parede, laje, telhado).",
    inputSchema: { type: "object", properties: { elemento: { type: "string" } } },
  },
  {
    name: "contar_textos",
    description: "Conta rótulos de texto que seguem um padrão (ex.: 'P#' para pilares P1, P2…) e cria uma contagem pendente.",
    inputSchema: { type: "object", properties: { padrao: { type: "string" }, elemento: { type: "string" } }, required: ["padrao"] },
  },
  {
    name: "desenhar",
    description: "Desenha uma forma de anotação: linha, retangulo, nuvem, cota, seta, eixo ou texto. 'pontos' em coordenadas da prancha [x0,y0,x1,y1].",
    inputSchema: {
      type: "object",
      properties: { forma: { enum: ["linha", "retangulo", "nuvem", "cota", "seta", "eixo", "texto"] }, pontos: { type: "array", items: { type: "number" } }, texto: { type: "string" } },
      required: ["forma", "pontos"],
    },
  },
  {
    name: "calcular",
    description: "Calcula uma quantidade da biblioteca (ex.: volume de laje = área × espessura). Parâmetros só com valores informados pelo usuário ou lidos no projeto; nunca estimar.",
    inputSchema: {
      type: "object",
      properties: { elemento: { type: "string" }, derivado: { type: "string" }, base: { type: "number" }, parametros: { type: "object" } },
      required: ["elemento", "derivado", "base", "parametros"],
    },
  },
] as const;
