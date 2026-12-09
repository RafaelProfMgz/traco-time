// Gravação das planilhas de gestão. Toda escrita roda na transação da empresa (RLS):
// `app.empresa_id` é fixado antes de qualquer consulta, e cada registro é único pela origem.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { origemDoLote, semValores } from "../erro-banco";
import { cortar } from "./celulas";
import type { Extraido, Registro } from "./extracao";

export const NAO_IDENTIFICADO = "não identificado";
export const LOTE = 1000;

export interface Cliente {
  query<T = Record<string, unknown>>(sql: string, valores?: unknown[]): Promise<{ rows: T[] }>;
}

type Tipos = Partial<Record<"texto" | "numerico" | "data" | "smallint" | "jsonb", string[]>>;

const TABELAS: Record<string, { colunas: Tipos; temObra: boolean; conflito: string[] }> = {
  orcamento_planilha_item: {
    temObra: true,
    conflito: ["documento_id", "aba", "linha"],
    colunas: {
      texto: [
        "fonte", "nivel", "item", "codigo_gc", "descricao", "descricao_normalizada", "unidade",
        "memorial_parametro", "memorial_unidade", "memorial_texto",
      ],
      numerico: [
        "quantidade", "custo_unitario", "custo_total", "material", "mao_de_obra", "equipamento", "verbas",
        "eletromecanica", "risco", "fd", "margem", "venda_unitaria", "venda_total", "memorial_valor",
      ],
    },
  },
  planilha_linha: { temObra: true, conflito: ["documento_id", "aba", "linha"], colunas: { jsonb: ["valores"] } },
  armazem_graneleiro: {
    temObra: true,
    conflito: ["documento_id", "aba", "linha"],
    colunas: {
      smallint: ["ano"],
      texto: ["obra_referencia", "parede", "projeto", "tipo", "produto", "tipo_estaca"],
      numerico: ["vao", "comprimento", "area", "capacidade", "peso_aco_total", "taxa_aco_m2"],
    },
  },
  controle_proposta: {
    temObra: true,
    conflito: ["documento_id", "aba", "linha"],
    colunas: {
      smallint: ["ano"],
      data: ["solicitacao", "inicio", "meta", "entrega", "data_fechamento"],
      jsonb: ["extras"],
      texto: [
        "numero", "codificacao", "cliente", "descricao", "municipio", "uf", "captacao", "status_orcamento",
        "status_elaboracao", "revisao", "categoria", "segmento", "tipo", "porte", "obra_codigo", "obra_nome",
        "prazo_contratado", "orcamentista", "responsavel_execucao", "analista_projeto", "observacao",
      ],
      numerico: [
        "percentual_orcado", "custo_direto", "percentual_impostos", "impostos", "percentual_margem", "margem",
        "ir_csll", "percentual_margem_liquida", "margem_liquida", "venda", "venda_civil", "aco_civil_kg",
        "aco_ca_kg", "concreto_m3", "pre_moldado_m3", "telha", "isopainel_m2", "area_m2",
      ],
    },
  },
  custo_centro_obra: {
    temObra: true,
    conflito: ["documento_id", "aba", "linha"],
    colunas: {
      smallint: ["ano"],
      texto: [
        "obra_referencia", "familia_codigo", "familia", "centro_custo_codigo", "centro_custo_descricao",
        "centro_custo_original_codigo", "centro_custo_original_descricao", "classe_custo", "tipo_obra",
        "caracteristica", "status_obra",
      ],
      numerico: ["orcado", "realizado", "comprometido", "area_construida_m2", "capacidade_armazenagem"],
    },
  },
  centro_custo: {
    temObra: false,
    conflito: ["empresa_id", "codigo"],
    colunas: { texto: ["codigo", "nome", "familia_codigo", "familia_nome"] },
  },
  centro_custo_descricao: {
    temObra: false,
    conflito: ["documento_id", "aba", "linha"],
    colunas: { texto: ["descricao", "descricao_normalizada", "centro_custo_codigo", "especificacao"] },
  },
  quantitativo_servico: {
    temObra: true,
    conflito: ["documento_id", "aba", "linha"],
    colunas: {
      texto: [
        "unidade_construtiva", "etapa", "subetapa", "projeto", "nivel", "item", "descricao",
        "descricao_normalizada", "codigo_gc", "unidade", "tipo_desvio", "observacao",
      ],
      numerico: [
        "quantidade_orcada", "preco_unitario_orcado", "valor_orcado", "quantidade_projeto", "valor_projeto",
        "desvio_quantidade", "desvio_valor",
      ],
    },
  },
  custo_insumo_referencia: {
    temObra: false,
    conflito: ["documento_id", "aba", "linha"],
    colunas: {
      texto: [
        "categoria", "centro_custo_codigo", "descricao", "descricao_normalizada", "unidade", "tipo", "referencia",
      ],
      numerico: ["preco_unitario", "quantidade", "custo_orcado"],
    },
  },
  obra_indicador: {
    temObra: true,
    conflito: ["documento_id", "aba", "linha", "coluna"],
    colunas: {
      smallint: ["coluna"],
      texto: ["obra_referencia", "fonte", "grupo", "indicador", "chave", "valor_texto"],
      numerico: ["valor"],
    },
  },
};

export const TABELAS_IMPORTADAS = Object.keys(TABELAS);
export const COM_OBRA = new Set(Object.entries(TABELAS).filter(([, t]) => t.temObra).map(([nome]) => nome));

const TIPOS_SQL = { texto: "text", numerico: "numeric", data: "date", smallint: "smallint", jsonb: "jsonb" } as const;

function sqlInsercao(tabela: string): string {
  const { colunas, temObra, conflito } = TABELAS[tabela] as (typeof TABELAS)[string];
  const definicao: [string, string][] = [
    ["empresa_id", "uuid"], ["documento_id", "integer"], ["aba", "text"], ["linha", "integer"],
  ];
  if (temObra) definicao.push(["obra_id", "integer"]);
  for (const [tipo, nomes] of Object.entries(colunas) as [keyof typeof TIPOS_SQL, string[]][]) {
    for (const nome of nomes) definicao.push([nome, TIPOS_SQL[tipo]]);
  }
  const nomes = definicao.map(([nome]) => `"${nome}"`).join(", ");
  const tipos = definicao.map(([nome, tipo]) => `"${nome}" ${tipo}`).join(", ");
  return (
    `INSERT INTO ${tabela} (${nomes}) SELECT ${nomes} FROM jsonb_to_recordset($1::jsonb) AS x(${tipos}) ` +
    `ON CONFLICT (${conflito.join(", ")}) DO NOTHING RETURNING id`
  );
}

const SQL = Object.fromEntries(TABELAS_IMPORTADAS.map((t) => [t, sqlInsercao(t)]));

export interface Resumo {
  arquivos: number;
  documentosNovos: number;
  obrasCriadas: string[];
  gravados: Map<string, number>;
  lidos: Map<string, number>;
  semObra: Map<string, number>;
  abasIgnoradas: Map<string, string[]>;
  erros: string[];
}

export function novoResumo(): Resumo {
  return {
    arquivos: 0,
    documentosNovos: 0,
    obrasCriadas: [],
    gravados: new Map(),
    lidos: new Map(),
    semObra: new Map(),
    abasIgnoradas: new Map(),
    erros: [],
  };
}

function somar(mapa: Map<string, number>, chave: string, valor: number) {
  mapa.set(chave, (mapa.get(chave) ?? 0) + valor);
}

/** Resolve o número da obra (`728`) para o id, criando só quando há status informado. */
export class Obras {
  private readonly cache = new Map<string, number | null>();

  constructor(
    private readonly db: Cliente,
    private readonly empresaId: string,
    private readonly resumo: Resumo,
  ) {}

  async achar(codigo: string): Promise<number | null> {
    const guardado = this.cache.get(codigo);
    if (guardado !== undefined) return guardado;
    const { rows } = await this.db.query<{ id: number }>(
      `SELECT id FROM obra
       WHERE empresa_id = $1 AND (codigo = $2 OR (codigo IS NULL AND nome LIKE $3))
       ORDER BY id LIMIT 1`,
      [this.empresaId, codigo, `${codigo} -%`],
    );
    const id = rows[0]?.id ?? null;
    this.cache.set(codigo, id);
    return id;
  }

  async criarSeFaltar(codigo: string, nome: string, status: string, classe: string | null): Promise<void> {
    if ((await this.achar(codigo)) !== null) return;
    const { rows } = await this.db.query<{ id: number }>(
      `INSERT INTO obra (empresa_id, codigo, nome, tipologia, status) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [this.empresaId, cortar(codigo, 30), cortar(nome, 200), classe ?? NAO_IDENTIFICADO, status],
    );
    this.cache.set(codigo, (rows[0] as { id: number }).id);
    this.resumo.obrasCriadas.push(nome);
  }
}

export async function sha256DoArquivo(caminho: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const bloco of createReadStream(caminho)) hash.update(bloco as Buffer);
  return hash.digest("hex");
}

export interface Documento {
  id: number;
  obraId: number | null;
}

/**
 * Documento da planilha de gestão. Se a planilha é de uma obra (`obraId`, como o COP) e o mesmo arquivo já está
 * catalogado nela (pelo importar-obra), reaproveita esse documento: o par empresa, obra e SHA-256 é único. Senão,
 * reaproveita o mesmo arquivo já catalogado na empresa; só arquivo novo vira documento de gestão (sem obra).
 */
export async function documento(db: Cliente, empresaId: string, caminho: string, resumo: Resumo, obraId: number | null = null): Promise<Documento> {
  const sha = await sha256DoArquivo(caminho);
  if (obraId !== null) {
    const naObra = await db.query<{ id: number }>(
      "SELECT id FROM documento WHERE empresa_id = $1 AND obra_id = $2 AND sha256 = $3",
      [empresaId, obraId, sha],
    );
    if (naObra.rows[0]) return { id: naObra.rows[0].id, obraId };
  }
  // O mesmo arquivo já catalogado na empresa (de gestão ou de uma obra) é reaproveitado: nada de documento nem de
  // linhas brutas em dobro. Preferência ao de gestão, depois ao mais antigo.
  const existente = await db.query<{ id: number; obra_id: number | null }>(
    "SELECT id, obra_id FROM documento WHERE empresa_id = $1 AND sha256 = $2 ORDER BY obra_id IS NOT NULL, id LIMIT 1",
    [empresaId, sha],
  );
  if (existente.rows[0]) return { id: existente.rows[0].id, obraId: existente.rows[0].obra_id };
  const extensao = extname(caminho).toLowerCase();
  const nome = basename(caminho);
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO documento
       (empresa_id, obra_id, nome_arquivo, caminho_relativo, extensao, tamanho_bytes, disciplina, s3_key, sha256, status)
     VALUES ($1, NULL, $2, $3, $4, $5, 'Gestão', $6, $7, 'concluido')
     ON CONFLICT (empresa_id, obra_id, sha256) DO NOTHING RETURNING id`,
    [
      empresaId,
      cortar(nome, 255),
      nome,
      cortar(extensao.replace(/^\./, ""), 10),
      (await stat(caminho)).size,
      `local/${empresaId}/gestao/${sha}${extensao}`,
      sha,
    ],
  );
  if (!rows.length) {
    const concorrente = await db.query<{ id: number }>(
      "SELECT id FROM documento WHERE empresa_id = $1 AND sha256 = $2 AND obra_id IS NULL",
      [empresaId, sha],
    );
    if (concorrente.rows[0]) return { id: concorrente.rows[0].id, obraId: null };
    throw new Error("Documento de gestão não encontrado após catalogação");
  }
  resumo.documentosNovos += 1;
  return { id: (rows[0] as { id: number }).id, obraId: null };
}

export async function gravar(
  db: Cliente,
  empresaId: string,
  doc: Documento,
  ext: Extraido,
  obras: Obras,
  resumo: Resumo,
): Promise<void> {
  for (const [cod, [nome, status, classe]] of ext.obrasComStatus) await obras.criarSeFaltar(cod, nome, status, classe);
  if (ext.obraDoDocumento && doc.obraId === null) {
    doc.obraId = await obras.achar(ext.obraDoDocumento);
    if (doc.obraId !== null) await db.query("UPDATE documento SET obra_id = $1 WHERE id = $2", [doc.obraId, doc.id]);
  }

  for (const [tabela, registros] of ext.registros) {
    const comObra = COM_OBRA.has(tabela);
    const linhas: Record<string, unknown>[] = [];
    for (const reg of registros) {
      const linha: Record<string, unknown> = {
        ...reg.campos,
        aba: reg.aba,
        linha: reg.linha,
        empresa_id: empresaId,
        documento_id: doc.id,
      };
      if (comObra) {
        const ref = referenciaDe(reg, ext);
        linha.obra_id = ref ? await obras.achar(ref) : null;
        if (linha.obra_id === null) somar(resumo.semObra, tabela, 1);
      }
      linhas.push(linha);
    }
    somar(resumo.lidos, tabela, linhas.length);
    for (let i = 0; i < linhas.length; i += LOTE) {
      const lote = linhas.slice(i, i + LOTE);
      try {
        const { rows } = await db.query(SQL[tabela] as string, [JSON.stringify(lote)]);
        somar(resumo.gravados, tabela, rows.length);
      } catch (erro) {
        // A mensagem do `pg` traz o valor da célula: saem só o código, a tabela e a origem do lote.
        throw semValores(erro, tabela, origemDoLote(lote as { aba: string; linha: number }[]));
      }
    }
  }
}

function referenciaDe(reg: Registro, ext: Extraido): string | null {
  if (reg.doDocumento) return ext.obraDoDocumento; // linha de um arquivo de obra (COP)
  return reg.obra ? reg.obra[0] : null;
}
