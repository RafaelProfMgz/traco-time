import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { formatarFixo } from "../domain/arredondamento";
import {
  BuscaIndisponivel, CAMPOS_BUSCA_ITEM, CAMPOS_FAIXA, FATORES_FAIXA, LIMITE_CANDIDATAS, LIMITE_PAGINACAO,
  MARCA_FIM, MARCA_INICIO, MINIMO_CANDIDATAS, STATUS_HISTORICO_CONSULTAVEL, TIPOS_HISTORICO, UUID,
  chaveHistorico, type Acesso, type Indice, type Medidas, type ParametrosItensOrcados, type ResultadoBuscaHistorico,
  type ResultadoBuscaItens, type ResultadoItensOrcados, type ResultadoBuscaTextos, type TipoHistorico, type OrcamentoResumo, type ResultadoBuscaGlobal,
} from "../domain/busca";
import type { BuscaDados, Meili } from "./portas";

export interface ParametrosItens {
  q: string;
  obraId?: number;
  insumoId?: string;
  quantidade?: number;
  fornecedor?: string;
  limite: number;
  offset: number;
}

export interface ParametrosTextos {
  q: string;
  obraId?: number;
  limite: number;
  offset: number;
}

export interface ParametrosHistorico {
  q: string;
  tipo?: TipoHistorico;
  obraId?: number;
  incluirPendentes: boolean;
  limite: number;
  offset: number;
}

type Hit = Record<string, unknown>;

const invalido = () => new BuscaIndisponivel("Resultados inválidos do Meilisearch");

function ehObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function hitsDe(resposta: Record<string, unknown>): Hit[] {
  const { hits } = resposta;
  if (!Array.isArray(hits) || !hits.every(ehObjeto)) throw invalido();
  return hits;
}

function inteiro(valor: unknown): number {
  const numero = typeof valor === "string" && /^\s*[+-]?\d+\s*$/.test(valor) ? Number(valor) : valor;
  if (typeof numero !== "number" || !Number.isSafeInteger(numero)) throw invalido();
  return numero;
}

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

/** Id `bigint` do banco como texto decimal: nunca passa por `number`, então não perde precisão. */
function idBanco(valor: unknown): string {
  let inteiroExato: bigint;
  if (typeof valor === "bigint") inteiroExato = valor;
  else if (typeof valor === "number" && Number.isSafeInteger(valor)) inteiroExato = BigInt(valor);
  else if (typeof valor === "string" && /^\s*[+-]?\d+\s*$/.test(valor)) inteiroExato = BigInt(valor.trim());
  else throw invalido();
  if (inteiroExato < INT64_MIN || inteiroExato > INT64_MAX) throw invalido();
  return inteiroExato.toString();
}

function idsInteiros(hits: Hit[]): number[] {
  return hits.map((hit) => inteiro(hit.id));
}

function idsBanco(hits: Hit[]): string[] {
  return hits.map((hit) => idBanco(hit.id));
}

function texto(valor: unknown): string {
  if (typeof valor !== "string") throw invalido();
  return valor;
}

function textoOuNulo(valor: unknown): string | null {
  return valor === null || valor === undefined ? null : texto(valor);
}

function numeroDoFiltro(x: number) {
  return formatarFixo(x, 4).replace(/0+$/, "").replace(/\.$/, "");
}

function faixas(medidas: Medidas, fator: number) {
  return Object.entries(medidas).map(([campo, v]) => `${campo} ${numeroDoFiltro(v / fator)} TO ${numeroDoFiltro(v * fator)}`);
}

export class BuscaService {
  constructor(private readonly meili: Meili, private readonly dados: BuscaDados) {}

  acessar(ator: Ator, empresa: string | undefined, permissao: string) {
    return this.dados.acessar(ator, empresa, permissao);
  }

  async itens(ator: Ator, acesso: Acesso, p: ParametrosItens): Promise<ResultadoBuscaItens> {
    const mostrarInsumo = acesso.permissoes.includes("insumo:ver");
    if ((p.insumoId !== undefined || p.fornecedor !== undefined) && !mostrarInsumo) {
      throw new ErroAcesso(403, "Sem permissão para consultar insumos");
    }
    const filtros = [`empresa_id = "${acesso.empresa}"`];
    if (p.obraId !== undefined) filtros.push(`obra_id = ${p.obraId}`);
    if (p.insumoId !== undefined) filtros.push(`insumo_id = "${p.insumoId}"`);
    let fornecedores: string[] | null = null;
    if (p.fornecedor !== undefined) {
      const achados = await this.dados.fornecedores(ator, acesso, p.fornecedor);
      fornecedores = achados.nomes;
      if (!achados.insumos.length) return { itens: [], proximo_offset: null, fator_faixa: null, fornecedores };
      filtros.push(`insumo_id IN [${achados.insumos.map((id) => `"${id}"`).join(", ")}]`);
    }
    const corpo: Record<string, unknown> = { q: p.q };
    if (!mostrarInsumo) corpo.attributesToSearchOn = CAMPOS_BUSCA_ITEM;
    // A faixa é escolhida na 1ª página e repetida nas seguintes: mesma consulta.
    const faixa = await this.escolherFaixa("itens", corpo, filtros, p.quantidade ? { quantidade: p.quantidade } : {});
    const resposta = await this.meili.buscar("itens", {
      ...corpo,
      filter: [...filtros, ...faixa.filtros],
      attributesToRetrieve: ["id"],
      // Um hit a mais indica se há próxima página.
      limit: Math.min(p.limite + 1, LIMITE_PAGINACAO - p.offset),
      offset: p.offset,
    });
    const hits = idsBanco(hitsDe(resposta));
    const ids = hits.slice(0, p.limite);
    const encontrados = ids.length
      ? await this.dados.itens(ator, acesso, ids, { obraId: p.obraId, insumoId: p.insumoId, mostrarInsumo })
      : new Map();
    return {
      itens: ids.flatMap((id) => encontrados.get(id) ?? []),
      proximo_offset: hits.length > p.limite ? p.offset + p.limite : null,
      fator_faixa: faixa.fator,
      fornecedores,
    };
  }

  /**
   * Itens revisados para outros módulos: o mesmo caminho de `itens` (filtro de empresa no índice, confirmação no
   * Postgres), sem obra nem insumo, na primeira página e só com os campos que o chamador usa.
   */
  async itensOrcados(ator: Ator, acesso: Acesso, p: ParametrosItensOrcados): Promise<ResultadoItensOrcados> {
    if (!UUID.test(acesso.empresa)) throw new TypeError("empresa deve ser um UUID em minúsculas");
    if (!Number.isSafeInteger(p.limite) || p.limite < 1 || p.limite > LIMITE_PAGINACAO) {
      throw new TypeError(`limite deve ser um inteiro entre 1 e ${LIMITE_PAGINACAO}`);
    }
    if (p.quantidade !== undefined && !(Number.isFinite(p.quantidade) && p.quantidade > 0)) {
      throw new TypeError("quantidade deve ser um número finito maior que zero");
    }
    const r = await this.itens(ator, acesso, {
      q: p.texto, limite: p.limite, offset: 0, quantidade: p.quantidade, fornecedor: p.fornecedor,
    });
    return {
      itens: r.itens.map(({ descricao, unidade, quantidade, obra_nome, nome_arquivo }) =>
        ({ descricao, unidade, quantidade, obra_nome, nome_arquivo })),
      fator_faixa: r.fator_faixa,
      fornecedores: r.fornecedores,
    };
  }

  async textos(ator: Ator, acesso: Acesso, p: ParametrosTextos): Promise<ResultadoBuscaTextos> {
    const filtros = [`empresa_id = "${acesso.empresa}"`];
    if (p.obraId !== undefined) filtros.push(`obra_id = ${p.obraId}`);
    const resposta = await this.meili.buscar("textos", {
      q: p.q,
      filter: filtros,
      attributesToRetrieve: ["id"],
      attributesToCrop: ["texto"],
      cropLength: 40,
      highlightPreTag: MARCA_INICIO,
      highlightPostTag: MARCA_FIM,
      attributesToHighlight: ["texto"],
      limit: Math.min(p.limite + 1, LIMITE_PAGINACAO - p.offset),
      offset: p.offset,
    });
    const hits = hitsDe(resposta).map((hit) => {
      if (!ehObjeto(hit._formatted)) throw invalido();
      return { id: idBanco(hit.id), trecho: texto(hit._formatted.texto).replace(/\s+/g, " ").trim() };
    });
    const pagina = hits.slice(0, p.limite);
    // Confere no Postgres: só devolve o que ainda existe e é da empresa ativa.
    const encontrados = pagina.length
      ? await this.dados.textos(ator, acesso, pagina.map(({ id }) => id), p.obraId)
      : new Map();
    return {
      textos: pagina.flatMap(({ id, trecho }) => {
        const dados = encontrados.get(id);
        return dados ? [{ ...dados, trecho }] : [];
      }),
      proximo_offset: hits.length > p.limite ? p.offset + p.limite : null,
      revisado: false,
    };
  }

  async orcamentos(ator: Ator, acesso: Acesso, q: string, limite: number): Promise<OrcamentoResumo[]> {
    const resposta = await this.meili.buscar("orcamentos", {
      q,
      filter: [`empresa_id = "${acesso.empresa}"`],
      attributesToRetrieve: ["id"],
      limit: limite,
    });
    const ids = hitsDe(resposta).map((hit) => {
      const id = typeof hit.id === "string" ? hit.id.toLowerCase() : "";
      if (!UUID.test(id)) throw invalido();
      return id;
    });
    if (!ids.length) return [];
    return this.dados.orcamentos(ator, acesso, ids, limite);
  }

  /**
   * Busca global (barra "Buscar ou ir para"): obras, orçamentos, fornecedores e trechos de documentos da empresa ativa,
   * poucos de cada. Um grupo sem a permissão do perfil volta `null` e nem é consultado. Tudo passa pelo Postgres sob
   * RLS antes de sair: o índice só diz quais registros procurar.
   */
  async global(ator: Ator, acesso: Acesso, q: string, limite: number): Promise<ResultadoBuscaGlobal> {
    const pode = (permissao: string) => acesso.permissoes.includes(permissao);
    const [obras, orcamentos, fornecedores, documentos] = await Promise.all([
      pode("obra:ver") ? this.obrasGlobais(ator, acesso, q, limite) : null,
      pode("orcamento:ver")
        ? this.orcamentos(ator, acesso, q, limite).then((lista) =>
          lista.map(({ id, codigo, titulo, status, cliente }) => ({ id, codigo, titulo, status, cliente })))
        : null,
      pode("fornecedor:ver") ? this.dados.fornecedoresEncontrados(ator, acesso, q, limite) : null,
      pode("projeto:ver")
        ? this.textos(ator, acesso, { q, limite, offset: 0 }).then(({ textos }) =>
          textos.map(({ id, obra_id, obra_nome, documento_id, nome_arquivo, pagina, trecho }) =>
            ({ id, obra_id, obra_nome, documento_id, nome_arquivo, pagina, trecho })))
        : null,
    ]);
    return { obras, orcamentos, fornecedores, documentos };
  }

  private async obrasGlobais(ator: Ator, acesso: Acesso, q: string, limite: number) {
    const resposta = await this.meili.buscar("obras", {
      q, filter: [`empresa_id = "${acesso.empresa}"`], attributesToRetrieve: ["id"], limit: limite,
    });
    const ids = hitsDe(resposta).map((hit) => {
      const id = Number(idBanco(hit.id));
      if (!Number.isSafeInteger(id)) throw invalido();
      return id;
    });
    return ids.length ? this.dados.obras(ator, acesso, ids) : [];
  }

  async historico(ator: Ator, acesso: Acesso, p: ParametrosHistorico): Promise<ResultadoBuscaHistorico> {
    if (p.incluirPendentes && !acesso.permissoes.includes("projeto:importar")) {
      throw new ErroAcesso(403, "Sem permissão para ver dados ainda não revisados");
    }
    const filtros = [`empresa_id = "${acesso.empresa}"`];
    if (!p.incluirPendentes) filtros.push(`status IN [${STATUS_HISTORICO_CONSULTAVEL.join(", ")}]`);
    if (p.tipo) filtros.push(`tipo = "${p.tipo}"`);
    if (p.obraId !== undefined) filtros.push(`obra_id = ${p.obraId}`);
    const resposta = await this.meili.buscar("historico", { q: p.q, filter: filtros, limit: p.limite, offset: p.offset });
    // O índice não exibe `empresa_id`: o hit só diz qual registro é. Quem decide se ele é da empresa
    // ativa, está revisado e satisfaz os filtros é o Postgres, sob RLS, e o que ele não confirma não sai.
    const candidatos = hitsDe(resposta)
      .filter((hit) => hit.empresa_id === undefined || hit.empresa_id === acesso.empresa)
      .map(referenciaHistorico);
    const confirmados = candidatos.length
      ? await this.dados.historico(ator, acesso, candidatos.map(({ tipo, registro_id }) => ({ tipo, registro_id })))
      : new Map();
    const registros = candidatos.flatMap(({ tipo, registro_id, titulo, codigo }) => {
      const origem = confirmados.get(chaveHistorico({ tipo, registro_id }));
      if (!origem) return [];
      if (!p.incluirPendentes && !STATUS_HISTORICO_CONSULTAVEL.includes(origem.status)) return [];
      if (p.tipo && p.tipo !== tipo) return [];
      if (p.obraId !== undefined && origem.obra_id !== p.obraId) return [];
      return [{
        tipo, registro_id, titulo, codigo, obra_id: origem.obra_id, status: origem.status,
        documento_id: origem.documento_id, arquivo: origem.arquivo, aba: origem.aba, linha: origem.linha,
      }];
    });
    const estimado = resposta.estimatedTotalHits;
    const total = typeof estimado === "number" && estimado ? Math.trunc(estimado) : registros.length;
    return { total_estimado: total, registros };
  }

  /** Pré-filtro livre do ranking: ids de obras da empresa. A empresa já foi autorizada por quem chama. */
  async selecionarCandidatos(empresa: string, tipologia: string, medidas: Medidas = {}) {
    if (!UUID.test(empresa)) throw new TypeError("empresa deve ser um UUID em minúsculas");
    const base = [`empresa_id = "${empresa}"`];
    const validas: Medidas = {};
    for (const campo of CAMPOS_FAIXA) {
      const valor = medidas[campo];
      if (valor) validas[campo] = valor;
    }
    let ids: number[] = [];
    let fator: number | null = null;
    for (const q of new Set([tipologia.trim(), ""])) {
      const faixa = await this.escolherFaixa("obras", { q }, base, validas);
      fator = faixa.fator;
      const resposta = await this.meili.buscar("obras", {
        q, filter: [...base, ...faixa.filtros], attributesToRetrieve: ["id"], limit: LIMITE_CANDIDATAS,
      });
      ids = idsInteiros(hitsDe(resposta));
      if (ids.length >= MINIMO_CANDIDATAS) break;
    }
    return { ids, fatorFaixa: fator };
  }

  /** Menor faixa com ao menos `MINIMO_CANDIDATAS` resultados; sem medida ou sem atingir o mínimo, sem faixa. */
  private async escolherFaixa(indice: Indice, corpo: Record<string, unknown>, filtros: string[], medidas: Record<string, number>) {
    const validas = Object.fromEntries(Object.entries(medidas).filter(([, v]) => v));
    if (!Object.keys(validas).length) return { filtros: [] as string[], fator: null };
    for (const fator of FATORES_FAIXA) {
      const candidatas = faixas(validas, fator);
      const resposta = await this.meili.buscar(indice, {
        ...corpo, filter: [...filtros, ...candidatas], attributesToRetrieve: ["id"], limit: MINIMO_CANDIDATAS, offset: 0,
      });
      if (hitsDe(resposta).length >= MINIMO_CANDIDATAS) return { filtros: candidatas, fator };
    }
    return { filtros: [] as string[], fator: null };
  }
}

function referenciaHistorico(hit: Hit) {
  if (!TIPOS_HISTORICO.includes(hit.tipo as TipoHistorico)) throw invalido();
  return {
    tipo: hit.tipo as TipoHistorico,
    registro_id: idBanco(hit.registro_id),
    titulo: texto(hit.titulo),
    codigo: textoOuNulo(hit.codigo),
  };
}
