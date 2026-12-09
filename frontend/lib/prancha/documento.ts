import { calcular, elementoPorId, UNIDADE_BASE, type TipoMedicao, type Unidade } from "./biblioteca";
import { emMetros, emMetrosQuadrados, type Escala } from "./escala";
import { area, comprimento } from "./geometria";

/**
 * Modelo da prancha editável. O PDF original nunca muda: o documento guarda os objetos extraídos e as edições,
 * e cada salvamento vira uma versão própria.
 */

export type Estilo = { cor: number; espessura: number };
/** pdf = veio do arquivo; usuario = desenhado na tela; ia = criado por comando da IA, depois de confirmado. */
export type Autoria = "pdf" | "usuario" | "ia";

type Base = { id: number; estilo: Estilo; autoria: Autoria; apagado?: boolean };

/** Linha, polilinha ou polígono. `pontos` é plano: [x0, y0, x1, y1, …] em pontos do PDF. */
export type Traco = Base & {
  tipo: "traco";
  pontos: ArrayLike<number>;
  fechado: boolean;
  preenchido: boolean;
  /** Furos do preenchimento (o miolo do "O" de um texto convertido em contorno, um vão numa laje). */
  furos?: ArrayLike<number>[];
};
/** Texto com a linha de base em (x, y); `tamanho` em pontos do PDF e `angulo` em radianos. */
export type Rotulo = Base & {
  tipo: "texto"; x: number; y: number; tamanho: number; angulo: number; texto: string;
  /** Texto invisível do PDF (o CAD já o desenhou como traço): entra na busca e na contagem, mas não é desenhado. */
  oculto?: boolean;
};
export type ObjetoPrancha = Traco | Rotulo;
export type NovoObjeto = Omit<Traco, "id"> | Omit<Rotulo, "id">;

export type StatusMedicao = "pendente" | "revisada";

export type Medicao = {
  id: string;
  tipo: TipoMedicao;
  /** Comprimento: polilinha. Área: polígono. Contagem: um ponto por item. */
  pontos: number[];
  /** Id do elemento da biblioteca ou "livre". */
  elemento: string;
  parametros: Record<string, number>;
  status: StatusMedicao;
  criadaEm: string;
  autoria: Exclude<Autoria, "pdf">;
};

export type Arquivo = { nome: string; paginas: number; /** SHA-256 do arquivo: identifica a prancha sem guardar o conteúdo. */ impressao: string };

export type Documento = {
  arquivo: Arquivo;
  pagina: number;
  largura: number;
  altura: number;
  objetos: ObjetoPrancha[];
  medicoes: Medicao[];
  escala: Escala | null;
  /** Denominador da escala achada no texto da prancha ("1:100" → 100). Só confere; nunca é usado na conta. */
  escalaDeclarada: number | null;
};

export type Acao =
  | { tipo: "mover"; ids: number[]; dx: number; dy: number }
  | { tipo: "apagar"; ids: number[] }
  | { tipo: "criar"; objetos: NovoObjeto[] }
  | { tipo: "editar-texto"; id: number; texto: string }
  | { tipo: "estilo"; ids: number[]; estilo: Partial<Estilo> }
  | { tipo: "escala"; escala: Escala | null }
  | { tipo: "medir"; medicao: Medicao }
  | { tipo: "atualizar-medicao"; id: string; mudancas: Partial<Pick<Medicao, "elemento" | "parametros" | "status">> }
  | { tipo: "remover-medicao"; id: string };

/** Desfazer guarda só o que mudou: numa prancha de 500 mil traços, copiar tudo a cada passo não cabe na memória. */
export type Passo = {
  rotulo: string;
  objetos: { i: number; antes: ObjetoPrancha | undefined; depois: ObjetoPrancha | undefined }[];
  medicoes?: [Medicao[], Medicao[]];
  escala?: [Escala | null, Escala | null];
};

function deslocar(pts: ArrayLike<number>, dx: number, dy: number): Float32Array {
  const saida = new Float32Array(pts.length);
  for (let i = 0; i < saida.length; i += 2) {
    saida[i] = pts[i] + dx;
    saida[i + 1] = pts[i + 1] + dy;
  }
  return saida;
}

function moverObjeto(o: ObjetoPrancha, dx: number, dy: number): ObjetoPrancha {
  if (o.tipo === "texto") return { ...o, x: o.x + dx, y: o.y + dy };
  const movido: Traco = { ...o, pontos: deslocar(o.pontos, dx, dy) };
  if (o.furos) movido.furos = o.furos.map((f) => deslocar(f, dx, dy));
  return movido;
}

const ROTULOS: Record<Acao["tipo"], string> = {
  mover: "Mover", apagar: "Apagar", criar: "Desenhar", "editar-texto": "Editar texto", estilo: "Mudar estilo",
  escala: "Calibrar escala", medir: "Medir", "atualizar-medicao": "Ajustar medição", "remover-medicao": "Remover medição",
};

/** Aplica a ação e devolve o documento novo e o passo para desfazer. Ação sem efeito devolve `passo: null`. */
export function aplicar(doc: Documento, acao: Acao): { doc: Documento; passo: Passo | null } {
  const passo: Passo = { rotulo: ROTULOS[acao.tipo], objetos: [] };
  const trocar = (i: number, depois: ObjetoPrancha | undefined) => passo.objetos.push({ i, antes: doc.objetos[i], depois });
  const vivos = (ids: number[]) => ids.filter((i) => doc.objetos[i] && !doc.objetos[i].apagado);

  switch (acao.tipo) {
    case "mover":
      if (acao.dx === 0 && acao.dy === 0) return { doc, passo: null };
      for (const i of vivos(acao.ids)) trocar(i, moverObjeto(doc.objetos[i], acao.dx, acao.dy));
      break;
    case "apagar":
      for (const i of vivos(acao.ids)) trocar(i, { ...doc.objetos[i], apagado: true });
      break;
    case "criar":
      acao.objetos.forEach((o, k) => {
        const i = doc.objetos.length + k;
        passo.objetos.push({ i, antes: undefined, depois: { ...o, id: i } as ObjetoPrancha });
      });
      break;
    case "editar-texto": {
      const o = doc.objetos[acao.id];
      if (!o || o.tipo !== "texto" || o.apagado || o.texto === acao.texto) return { doc, passo: null };
      trocar(acao.id, { ...o, texto: acao.texto });
      break;
    }
    case "estilo":
      for (const i of vivos(acao.ids)) trocar(i, { ...doc.objetos[i], estilo: { ...doc.objetos[i].estilo, ...acao.estilo } });
      break;
    case "escala":
      passo.escala = [doc.escala, acao.escala];
      break;
    case "medir":
      passo.medicoes = [doc.medicoes, [...doc.medicoes, acao.medicao]];
      break;
    case "atualizar-medicao":
      passo.medicoes = [doc.medicoes, doc.medicoes.map((m) => (m.id === acao.id ? { ...m, ...acao.mudancas } : m))];
      break;
    case "remover-medicao":
      passo.medicoes = [doc.medicoes, doc.medicoes.filter((m) => m.id !== acao.id)];
      break;
  }
  if (passo.objetos.length === 0 && !passo.medicoes && !passo.escala) return { doc, passo: null };
  return { doc: refazer(doc, passo), passo };
}

export function refazer(doc: Documento, passo: Passo): Documento {
  const objetos = passo.objetos.length ? doc.objetos.slice() : doc.objetos;
  for (const { i, depois } of passo.objetos) if (depois) objetos[i] = depois;
  return {
    ...doc,
    objetos,
    medicoes: passo.medicoes ? passo.medicoes[1] : doc.medicoes,
    escala: passo.escala ? passo.escala[1] : doc.escala,
  };
}

export function desfazer(doc: Documento, passo: Passo): Documento {
  let objetos = passo.objetos.length ? doc.objetos.slice() : doc.objetos;
  let corte = objetos.length;
  for (const { i, antes } of passo.objetos) {
    if (antes) objetos[i] = antes;
    else corte = Math.min(corte, i);
  }
  if (corte < objetos.length) objetos = objetos.slice(0, corte);
  return {
    ...doc,
    objetos,
    medicoes: passo.medicoes ? passo.medicoes[0] : doc.medicoes,
    escala: passo.escala ? passo.escala[0] : doc.escala,
  };
}

/** Histórico com limite de passos; o mais antigo sai primeiro. */
export type Historico = { doc: Documento; passado: Passo[]; futuro: Passo[] };
export const LIMITE_HISTORICO = 100;

export function executar(h: Historico, acao: Acao): Historico {
  const { doc, passo } = aplicar(h.doc, acao);
  if (!passo) return h;
  return { doc, passado: [...h.passado, passo].slice(-LIMITE_HISTORICO), futuro: [] };
}

export function voltar(h: Historico): Historico {
  const passo = h.passado.at(-1);
  if (!passo) return h;
  return { doc: desfazer(h.doc, passo), passado: h.passado.slice(0, -1), futuro: [passo, ...h.futuro] };
}

export function avancar(h: Historico): Historico {
  const [passo, ...resto] = h.futuro;
  if (!passo) return h;
  return { doc: refazer(h.doc, passo), passado: [...h.passado, passo], futuro: resto };
}

/** Valor da medição em unidade real. Sem escala calibrada não há comprimento nem área (contagem não depende dela). */
export function valorBase(m: Medicao, escala: Escala | null): { valor: number | null; unidade: Unidade } {
  const unidade = UNIDADE_BASE[m.tipo];
  if (m.tipo === "contagem") return { valor: m.pontos.length / 2, unidade };
  if (!escala) return { valor: null, unidade };
  if (m.tipo === "comprimento") return { valor: emMetros(comprimento(m.pontos), escala), unidade };
  return { valor: emMetrosQuadrados(area(m.pontos), escala), unidade };
}

/** Linhas da medição: a base e cada derivado do elemento, com a fórmula e o que falta informar. */
export function quantidades(m: Medicao, escala: Escala | null) {
  const base = valorBase(m, escala);
  const elemento = elementoPorId(m.elemento);
  const derivados = base.valor === null || !elemento ? [] : elemento.derivados.map((d) => calcular(d, base.valor!, m.parametros));
  return { base, elemento, derivados };
}

export const objetosVivos = (doc: Documento) => doc.objetos.filter((o) => !o.apagado);

/** Mesmo estilo (cor e espessura), o "selecionar semelhantes" dos programas de CAD. */
export function semelhantes(doc: Documento, id: number): number[] {
  const ref = doc.objetos[id];
  if (!ref) return [];
  return doc.objetos
    .filter((o) => !o.apagado && o.tipo === ref.tipo && o.estilo.cor === ref.estilo.cor && Math.abs(o.estilo.espessura - ref.estilo.espessura) < 0.01)
    .map((o) => o.id);
}
