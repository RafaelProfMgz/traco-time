// Extração por aba. Cada extrator devolve false quando a aba não tem o cabeçalho esperado; a aba
// fica então só na forma bruta (planilha_linha). Toda linha guarda a origem (aba, linha).
import {
  ano,
  chave,
  codigo,
  cortar,
  data,
  json,
  MAX_COLUNAS,
  normalizar,
  numero,
  referenciaObra,
  statusDaObra,
  texto,
  type Celula,
  type Linha,
  type RefObra,
  type Valor,
} from "./celulas";

export interface Registro {
  aba: string;
  linha: number;
  obra?: RefObra | null;
  doDocumento?: boolean;
  campos: Record<string, Valor>;
}

export class Extraido {
  readonly registros = new Map<string, Registro[]>();
  readonly obrasComStatus = new Map<string, [nome: string, status: string, classe: string | null]>();
  obraDoDocumento: string | null = null;
  readonly abasLidas: string[] = [];
  readonly abasIgnoradas: string[] = [];

  adicionar(tabela: string, registro: Registro) {
    const lista = this.registros.get(tabela);
    if (lista) lista.push(registro);
    else this.registros.set(tabela, [registro]);
  }

  /** Registra uma obra que pode ser criada (a aba informa o status dela). */
  obraComStatus(ref: RefObra | null, status: Celula | undefined, classe?: Celula) {
    const st = statusDaObra(status);
    if (!ref || !st) return;
    const cls = texto(classe, 80);
    const atual = this.obrasComStatus.get(ref[0]);
    if (!atual) this.obrasComStatus.set(ref[0], [ref[1] as string, st, cls]);
    else if (atual[2] === null && cls) this.obrasComStatus.set(ref[0], [atual[0], atual[1], cls]);
  }
}

type Mapa = Map<string, number>;

function registro(aba: string, n: number, campos: Record<string, Valor>, extra: Partial<Registro> = {}): Registro {
  return { aba: cortar(aba, 120), linha: n, campos, ...extra };
}

function celulaEm(valores: Celula[], i: number): Celula {
  return i >= 0 && i < valores.length ? (valores[i] ?? null) : null;
}

/** Primeira linha (entre as `ate` primeiras) que tem todos os cabeçalhos obrigatórios. */
export function acharCabecalho(
  linhas: Linha[],
  obrigatorios: string[],
  ate = 40,
): { pos: number; mapa: Mapa } | null {
  const procurados = obrigatorios.map(normalizar);
  for (let pos = 0; pos < Math.min(ate, linhas.length); pos++) {
    const mapa: Mapa = new Map();
    (linhas[pos] as Linha).valores.forEach((v, i) => {
      const t = texto(v);
      if (!t) return;
      const base = normalizar(t);
      let k = base;
      let n = 2;
      while (mapa.has(k)) k = `${base} (${n++})`;
      mapa.set(k, i);
    });
    if (procurados.every((p) => mapa.has(p))) return { pos, mapa };
  }
  return null;
}

/** Valor da primeira coluna encontrada entre os nomes aceitos (igual ou, se não houver, cabeçalho
 * que começa pelo nome: planilhas cortam cabeçalhos longos). */
export function celula(valores: Celula[], mapa: Mapa, ...nomes: string[]): Celula {
  for (const nome of nomes) {
    const alvo = normalizar(nome);
    let i = mapa.get(alvo);
    if (i === undefined) {
      for (const [k, c] of mapa) {
        if (k.startsWith(alvo)) {
          i = c;
          break;
        }
      }
    }
    if (i !== undefined && i < valores.length) return valores[i] ?? null;
  }
  return null;
}

function cabecalhoOriginal(linhas: Linha[], pos: number): Map<number, string> {
  const originais = new Map<number, string>();
  (linhas[pos] as Linha).valores.forEach((v, i) => {
    const t = texto(v, 255);
    if (t) originais.set(i, t);
  });
  return originais;
}

const curto = (n: number) => (v: Celula) => texto(v, n);
const cod = (n: number) => (v: Celula) => codigo(v, n);

const CAMPOS_PROPOSTA: Record<string, [nomes: string[], conversor: (v: Celula) => Valor]> = {
  numero: [["Nº Proposta"], cod(20)],
  codificacao: [["Codificação Proposta"], curto(255)],
  cliente: [["Cliente"], curto(255)],
  descricao: [["Descrição Obra"], (v) => texto(v)],
  municipio: [["Município"], curto(120)],
  uf: [["Estado"], (v) => {
    const t = texto(v);
    return t && Array.from(t).length === 2 ? t : null;
  }],
  captacao: [["Captação"], curto(80)],
  solicitacao: [["Solicitação"], data],
  inicio: [["Início"], data],
  meta: [["Meta"], data],
  entrega: [["Entrega Proposta"], data],
  data_fechamento: [["Data Fechamento"], data],
  status_orcamento: [["Status Orçamento"], curto(40)],
  status_elaboracao: [["Status Elaboração"], curto(40)],
  percentual_orcado: [["% Orç"], numero],
  revisao: [["Revisão"], curto(20)],
  categoria: [["Categoria"], curto(80)],
  segmento: [["Segmento"], curto(80)],
  tipo: [["Tipo"], curto(80)],
  porte: [["Porte"], curto(40)],
  obra_codigo: [["Nº Sienge"], cod(30)],
  obra_nome: [["Nº e Nome da Obra"], curto(255)],
  prazo_contratado: [["Prazo Contratado"], curto(60)],
  custo_direto: [["Custo Direto"], numero],
  percentual_impostos: [["% Impostos"], numero],
  impostos: [["Impostos"], numero],
  percentual_margem: [["% Margem"], numero],
  margem: [["Margem"], numero],
  ir_csll: [["IR + CSLL"], numero],
  percentual_margem_liquida: [["% Margem Líquida"], numero],
  margem_liquida: [["Margem Líquida"], numero],
  venda: [["Venda"], numero],
  venda_civil: [["Venda Civil"], numero],
  aco_civil_kg: [["Aço Civil"], numero],
  aco_ca_kg: [["Aço CA-50/60"], numero],
  concreto_m3: [["Concreto"], numero],
  pre_moldado_m3: [["Pré-moldado"], numero],
  telha: [["Telha"], numero],
  isopainel_m2: [["Isopainel"], numero],
  area_m2: [["Área (m²)"], numero],
  orcamentista: [["Orçamentista"], curto(120)],
  responsavel_execucao: [["Resp. Execução"], curto(120)],
  analista_projeto: [["Analista Projeto"], curto(120)],
  observacao: [["Observação"], (v) => texto(v)],
};
const PROPOSTA_USADAS = new Set([
  ...Object.values(CAMPOS_PROPOSTA).flatMap(([nomes]) => nomes.map(normalizar)),
  "ano",
]);

function extrairControlePropostas(aba: string, linhas: Linha[], ext: Extraido): boolean {
  const achado = acharCabecalho(linhas, ["Ano", "Nº Proposta", "Cliente"]);
  if (!achado) return false;
  const { pos, mapa } = achado;
  const originais = cabecalhoOriginal(linhas, pos);
  for (const { n, valores } of linhas.slice(pos + 1)) {
    const a = ano(celula(valores, mapa, "Ano"));
    const num = codigo(celula(valores, mapa, "Nº Proposta"));
    if (a === null || num === null) continue;
    const campos: Record<string, Valor> = { ano: a };
    for (const [campo, [nomes, conversor]] of Object.entries(CAMPOS_PROPOSTA)) {
      campos[campo] = conversor(celula(valores, mapa, ...nomes));
    }
    const extras = new Map<string, Valor>();
    for (const [k, i] of mapa) {
      const original = originais.get(i);
      if (PROPOSTA_USADAS.has(k) || i >= valores.length || original === undefined) continue;
      const valor = json(valores[i]);
      if (valor !== null) extras.set(original, valor);
    }
    campos.extras = extras.size ? Object.fromEntries(extras) : null;
    const obraCodigo = campos.obra_codigo as string | null;
    ext.adicionar("controle_proposta", registro(aba, n, campos, { obra: obraCodigo ? [obraCodigo, null] : null }));
  }
  return true;
}

/** '100 - MOBILIZAÇÃO E MANUTENÇÃO' -> ['100', texto completo]. */
function familia(valor: Celula): [string | null, string | null] {
  const t = texto(valor, 255);
  if (!t) return [null, null];
  const m = /^\s*([\p{L}\p{N}_.]+)\s*-\s*/u.exec(t);
  return [m ? cortar(m[1] as string, 20) : null, t];
}

function extrairBancoGc(aba: string, linhas: Linha[], ext: Extraido): boolean {
  const achado = acharCabecalho(linhas, ["Obra", "Cód Família", "CC Atual", "Orçado"]);
  if (!achado) return false;
  const { pos, mapa } = achado;
  for (const { n, valores: v } of linhas.slice(pos + 1)) {
    const ref = referenciaObra(celula(v, mapa, "Obra"));
    if (!ref) continue;
    ext.obraComStatus(ref, celula(v, mapa, "Status da Obra"), celula(v, mapa, "Classe Custo"));
    const [famCodTexto, fam] = familia(celula(v, mapa, "Família"));
    const famCod = codigo(celula(v, mapa, "Cód Família")) ?? famCodTexto;
    const cc = codigo(celula(v, mapa, "CC Atual"));
    const ccDesc = texto(celula(v, mapa, "Descrição Atual"), 255);
    ext.adicionar(
      "custo_centro_obra",
      registro(aba, n, {
        obra_referencia: ref[1],
        ano: ano(celula(v, mapa, "Ano")),
        familia_codigo: famCod,
        familia: fam,
        centro_custo_codigo: cc,
        centro_custo_descricao: ccDesc,
        centro_custo_original_codigo: codigo(celula(v, mapa, "CC Original")),
        centro_custo_original_descricao: texto(celula(v, mapa, "Descrição"), 255),
        orcado: numero(celula(v, mapa, "Orçado")),
        realizado: numero(celula(v, mapa, "Realizado")),
        comprometido: numero(celula(v, mapa, "Comprometido")),
        classe_custo: texto(celula(v, mapa, "Classe Custo"), 120),
        tipo_obra: texto(celula(v, mapa, "Tipo Obra"), 120),
        caracteristica: texto(celula(v, mapa, "Característica"), 120),
        status_obra: texto(celula(v, mapa, "Status da Obra"), 40),
        area_construida_m2: numero(celula(v, mapa, "Área Construída")),
        capacidade_armazenagem: numero(celula(v, mapa, "Capacidade Armazenagem")),
      }, { obra: ref }),
    );
    if (cc) {
      ext.adicionar("centro_custo", registro(aba, n, { codigo: cc, nome: ccDesc, familia_codigo: famCod, familia_nome: fam }));
    }
  }
  return true;
}

function extrairDadosGc(aba: string, linhas: Linha[], ext: Extraido): boolean {
  const achado = acharCabecalho(linhas, ["Descrição", "Centro de Custo"]);
  if (!achado) return false;
  const { pos, mapa } = achado;
  for (const { n, valores: v } of linhas.slice(pos + 1)) {
    const desc = texto(celula(v, mapa, "Descrição"));
    if (!desc) continue;
    ext.adicionar(
      "centro_custo_descricao",
      registro(aba, n, {
        descricao: desc,
        descricao_normalizada: normalizar(desc),
        centro_custo_codigo: codigo(celula(v, mapa, "Centro de Custo")),
        especificacao: texto(celula(v, mapa, "Especificação"), 255),
      }),
    );
  }
  return true;
}

/**
 * COP, aba "Custo Det.": quadro por centro de custo (código, descrição, valor orçado e comprometido) da obra do arquivo.
 * A obra vem do cabeçalho da aba (número e nome numa linha acima do quadro). O projetado e os saldos não têm coluna
 * própria em `custo_centro_obra` e ficam só na forma bruta. Sem a obra no cabeçalho, nada é gravado (nada presumido).
 */
function extrairCustoDetCop(aba: string, linhas: Linha[], ext: Extraido): boolean {
  const achado = acharCabecalho(linhas, ["Centro de custo", "Descrição", "Valor orçado", "Comprometido"]);
  if (!achado) return false;
  const { pos, mapa } = achado;
  let ref: RefObra | null = null;
  for (const { valores } of linhas.slice(0, pos)) {
    const limite = Math.min(valores.length, MAX_COLUNAS - 1);
    for (let i = 0; i < limite && !ref; i++) {
      const numeroObra = codigo(valores[i], 6);
      const nome = texto(celulaEm(valores, i + 1), 200);
      if (numeroObra && /^\d+$/.test(numeroObra) && nome) ref = referenciaObra(`${numeroObra} - ${nome}`);
    }
    if (ref) break;
  }
  if (!ref) return false;
  ext.obraDoDocumento ??= ref[0];
  for (const { n, valores: v } of linhas.slice(pos + 1)) {
    const cc = codigo(celula(v, mapa, "Centro de custo"));
    const desc = texto(celula(v, mapa, "Descrição"), 255);
    if (!cc || !desc) continue;
    ext.adicionar(
      "custo_centro_obra",
      registro(aba, n, {
        obra_referencia: ref[1],
        centro_custo_codigo: cc,
        centro_custo_descricao: desc,
        orcado: numero(celula(v, mapa, "Valor orçado")),
        comprometido: numero(celula(v, mapa, "Comprometido")),
      }, { obra: ref }),
    );
    ext.adicionar("centro_custo", registro(aba, n, { codigo: cc, nome: desc }));
  }
  return true;
}

function extrairRelatorioCop(aba: string, linhas: Linha[], ext: Extraido): boolean {
  const achado = acharCabecalho(linhas, ["Unidade Construtiva", "Descrição Serviço", "Código GC"]);
  if (!achado) return false;
  const { pos, mapa } = achado;
  // A obra aparece acima do cabeçalho: célula "Obra" seguida do número e nome.
  let ref: RefObra | null = null;
  for (const { valores } of linhas.slice(0, pos)) {
    const limite = Math.min(valores.length, MAX_COLUNAS - 1);
    for (let i = 0; i < limite; i++) {
      const t = texto(valores[i]);
      if (t && normalizar(t) === "obra") {
        ref = referenciaObra(celulaEm(valores, i + 1));
        break;
      }
    }
    if (ref) break;
  }
  if (ref) ext.obraDoDocumento = ref[0];
  for (const { n, valores: v } of linhas.slice(pos + 1)) {
    const desc = texto(celula(v, mapa, "Descrição Serviço"));
    if (!desc) continue;
    ext.adicionar(
      "quantitativo_servico",
      registro(aba, n, {
        unidade_construtiva: texto(celula(v, mapa, "Unidade Construtiva"), 255),
        etapa: texto(celula(v, mapa, "Etapa"), 255),
        subetapa: texto(celula(v, mapa, "Subetapa"), 255),
        projeto: texto(celula(v, mapa, "Projeto"), 255),
        nivel: texto(celula(v, mapa, "Nivel", "Nível"), 40),
        item: codigo(celula(v, mapa, "Item"), 40),
        descricao: desc,
        descricao_normalizada: normalizar(desc),
        codigo_gc: codigo(celula(v, mapa, "Código GC")),
        unidade: texto(celula(v, mapa, "Un.", "Un"), 20),
        quantidade_orcada: numero(celula(v, mapa, "Qtd Orçado")),
        preco_unitario_orcado: numero(celula(v, mapa, "Preço Un Orç")),
        valor_orcado: numero(celula(v, mapa, "R$ Orç")),
        quantidade_projeto: numero(celula(v, mapa, "Qtd Projeto")),
        valor_projeto: numero(celula(v, mapa, "R$ Projeto")),
        desvio_quantidade: numero(celula(v, mapa, "Desvio Qtd")),
        desvio_valor: numero(celula(v, mapa, "Desvio R$ OrçxProj")),
        tipo_desvio: texto(celula(v, mapa, "Tipo Desvio"), 80),
        observacao: texto(celula(v, mapa, "Observação/Justificativa")),
      }, { obra: ref }),
    );
  }
  return true;
}

// aba -> [categoria, cabeçalhos da descrição, cabeçalhos do custo total, cabeçalhos do tipo]
const INSUMOS: Record<string, [string, string[], string[], string[]]> = {
  materiais: ["material", ["Materiais"], ["Custo Orçado"], ["Referência"]],
  "mao de obra": ["mao_de_obra", ["Mão de Obra"], ["Custo Orçado"], ["Tipo"]],
  "equipamentos e fretes": [
    "equipamento",
    ["Equipamentos e Combustível para Obra", "Equipamentos e Combustível p"],
    ["Orçado"],
    ["Categoria"],
  ],
  "verbas em geral": ["verba", ["Verbas em Geral"], ["Orçado"], []],
  eletromecanica: ["eletromecanica", ["Eletromecânica"], ["Custo Orçado"], ["Fornecedor"]],
};

function extrairInsumos(aba: string, linhas: Linha[], ext: Extraido): boolean {
  const [categoria, descNomes, totalNomes, tipoNomes] = INSUMOS[normalizar(aba)] as [string, string[], string[], string[]];
  const achado = acharCabecalho(linhas, ["Centro de Custo", "R$/un"]);
  if (!achado) return false;
  const { pos, mapa } = achado;
  // Descrição: o cabeçalho é o próprio nome da categoria (às vezes truncado); é a 2ª coluna.
  const iDesc = descNomes.map((n) => mapa.get(normalizar(n))).find((i) => i !== undefined) ?? 1;
  const cabecalhoDesc = normalizar(texto(celulaEm((linhas[pos] as Linha).valores, iDesc)) ?? "");
  for (const { n, valores: v } of linhas.slice(pos + 1)) {
    const desc = iDesc < v.length ? texto(v[iDesc]) : null;
    const ccBruto = texto(celula(v, mapa, "Centro de Custo"));
    if (
      !desc ||
      normalizar(desc) === cabecalhoDesc || // cabeçalho repetido
      (ccBruto && normalizar(ccBruto) === "centro de custo") || // subcabeçalho de seção
      normalizar(desc).startsWith("custo total") // linha de total (soma), não é preço
    ) {
      continue;
    }
    ext.adicionar(
      "custo_insumo_referencia",
      registro(aba, n, {
        categoria,
        centro_custo_codigo: codigo(celula(v, mapa, "Centro de Custo")),
        descricao: desc,
        descricao_normalizada: normalizar(desc),
        unidade: texto(celula(v, mapa, "un", "Un"), 20),
        preco_unitario: numero(celula(v, mapa, "R$/un")),
        quantidade: numero(celula(v, mapa, "Qtd.")),
        custo_orcado: numero(celula(v, mapa, ...totalNomes)),
        tipo: tipoNomes.length ? texto(celula(v, mapa, ...tipoNomes), 80) : null,
        referencia: texto(celula(v, mapa, "Referência"), 255),
      }),
    );
  }
  return true;
}

const COLUNAS_SO_ORCAMENTO = [
  "material", "mao_de_obra", "equipamento", "verbas", "eletromecanica", "risco", "fd", "margem",
  "venda_unitaria", "venda_total", "memorial_parametro", "memorial_unidade", "memorial_valor", "memorial_texto",
];

/** Abas Orçamento e MC TOTAL: hierarquia com composição do preço e memorial à esquerda. */
function extrairOrcamento(aba: string, linhas: Linha[], ext: Extraido): boolean {
  const achado = acharCabecalho(linhas, ["Item", "Descrição", "Qtde", "Custo unit insumo"]);
  if (!achado) return false;
  const { pos, mapa } = achado;
  const iItem = mapa.get("item") as number;
  const fonte = normalizar(aba) === "mc total" ? "mc_total" : "orcamento";
  for (const { n, valores: v } of linhas.slice(pos + 1)) {
    const desc = texto(celula(v, mapa, "Descrição"));
    if (!desc) continue;
    const [param, unid, valor] = [iItem - 4, iItem - 3, iItem - 2].map((i) => celulaEm(v, i));
    const unidTxt = texto(unid, 20);
    const valorNum = numero(valor);
    const valorTxt = valorNum !== null ? null : texto(valor);
    ext.adicionar(
      "orcamento_planilha_item",
      registro(aba, n, {
        fonte,
        nivel: iItem >= 1 && iItem - 1 < v.length ? codigo(v[iItem - 1], 10) : null,
        item: codigo(celula(v, mapa, "Item"), 40),
        codigo_gc: codigo(celula(v, mapa, "GC")),
        descricao: desc,
        descricao_normalizada: normalizar(desc),
        unidade: texto(celula(v, mapa, "un"), 20),
        quantidade: numero(celula(v, mapa, "Qtde")),
        custo_unitario: numero(celula(v, mapa, "Custo unit insumo")),
        custo_total: null,
        material: numero(celula(v, mapa, "Material")),
        mao_de_obra: numero(celula(v, mapa, "MDO")),
        equipamento: numero(celula(v, mapa, "Equipamento")),
        verbas: numero(celula(v, mapa, "Verbas em Geral")),
        eletromecanica: numero(celula(v, mapa, "Eletromecânica")),
        risco: numero(celula(v, mapa, "Risco")),
        fd: numero(celula(v, mapa, "FD")),
        margem: numero(celula(v, mapa, "Margem")),
        venda_unitaria: numero(celula(v, mapa, "Venda unitária")),
        venda_total: numero(celula(v, mapa, "Venda total")),
        memorial_parametro: texto(param, 255),
        memorial_unidade: unidTxt === "Unid" ? null : unidTxt,
        memorial_valor: valorNum,
        memorial_texto: valorTxt === "Qtd." ? null : valorTxt,
      }, { doDocumento: true }),
    );
  }
  return true;
}

/** Aba Custo Sienge: orçamento como foi lançado no Sienge (nível, código, quantidade, preço). */
function extrairCustoSienge(aba: string, linhas: Linha[], ext: Extraido): boolean {
  const achado = acharCabecalho(linhas, ["Nível", "Descrição", "Quant. orçada", "Preço unitário"]);
  if (!achado) return false;
  const { pos, mapa } = achado;
  const iNivel = mapa.get(normalizar("Nível")) as number;
  const iItem = iNivel + 1; // coluna sem título ("Coluna1") com o código hierárquico
  const vazios = Object.fromEntries(COLUNAS_SO_ORCAMENTO.map((c) => [c, null]));
  for (const { n, valores: v } of linhas.slice(pos + 1)) {
    const desc = texto(celula(v, mapa, "Descrição"));
    if (!desc) continue;
    ext.adicionar(
      "orcamento_planilha_item",
      registro(aba, n, {
        ...vazios,
        fonte: "custo_sienge",
        nivel: iNivel < v.length ? codigo(v[iNivel], 10) : null,
        item: iItem < v.length ? codigo(v[iItem], 40) : null,
        codigo_gc: codigo(celula(v, mapa, "Cód. auxiliar referência")),
        descricao: desc,
        descricao_normalizada: normalizar(desc),
        unidade: texto(celula(v, mapa, "Unidade"), 20),
        quantidade: numero(celula(v, mapa, "Quant. orçada")),
        custo_unitario: numero(celula(v, mapa, "Preço unitário")),
        custo_total: numero(celula(v, mapa, "Preço total")),
      }, { doDocumento: true }),
    );
  }
  return true;
}

// aba -> [fonte, cabeçalhos obrigatórios, coluna da obra, coluna do status ou null, classe ou null]
const INDICADORES: Record<string, [string, string[], string, string | null, string | null]> = {
  "quantitativos globais": ["quantitativos_globais", ["Nº OBRA", "OBRA"], "OBRA", "STATUS", null],
  "historico geral": ["historico_geral", ["OBRA", "STATUS"], "OBRA", "STATUS", "CLASSE CUSTO"],
  "historico concreto": ["historico_concreto", ["Nº e Nome da Obra", "Status"], "Nº e Nome da Obra", "Status", null],
  "historico margens": ["historico_margens", ["Obra", "Venda"], "Obra", null, null],
  "armazens graneleiros": ["armazens_graneleiros", ["Ano", "Obra"], "Obra", null, null],
};

function extrairIndicadores(aba: string, linhas: Linha[], ext: Extraido): boolean {
  const [fonte, obrigatorios, colObra, colStatus, colClasse] = INDICADORES[normalizar(aba)] as [
    string, string[], string, string | null, string | null,
  ];
  const achado = acharCabecalho(linhas, obrigatorios);
  if (!achado) return false;
  const { pos, mapa } = achado;
  const cabecalho = (linhas[pos] as Linha).valores;
  const originais = cabecalhoOriginal(linhas, pos);
  // Grupos (ex.: ESTACAS, BLOCOS): linha de cima, célula mesclada só no início do bloco.
  const grupos = new Map<number, string>();
  if (pos > 0) {
    let atual: string | null = null;
    const acima = (linhas[pos - 1] as Linha).valores;
    for (let i = 0; i < Math.max(acima.length, cabecalho.length); i++) {
      const t = i < acima.length ? texto(acima[i], 120) : null;
      atual = t || atual;
      if (atual) grupos.set(i, atual);
    }
  }
  const iObra = mapa.get(normalizar(colObra)) as number;
  const vistos = new Map<string, number>();
  const nomes = new Map<number, string>();
  for (const [i, nome] of [...originais].sort((a, b) => a[0] - b[0])) {
    const total = (vistos.get(nome) ?? 0) + 1;
    vistos.set(nome, total);
    nomes.set(i, total === 1 ? nome : `${nome} (${total})`);
  }
  for (const { n, valores: v } of linhas.slice(pos + 1)) {
    const refBruta = iObra < v.length ? texto(v[iObra], 255) : null;
    if (!refBruta) continue;
    const ref = referenciaObra(refBruta);
    if (fonte === "armazens_graneleiros") ext.adicionar("armazem_graneleiro", armazem(aba, n, v, mapa, ref, refBruta));
    if (colStatus) {
      ext.obraComStatus(ref, celula(v, mapa, colStatus), colClasse ? celula(v, mapa, colClasse) : null);
    }
    for (const [i, nome] of nomes) {
      if (i === iObra || i >= v.length) continue;
      const bruto = v[i] ?? null;
      const valor = bruto instanceof Date ? null : numero(bruto);
      const valorTexto = valor !== null ? null : texto(bruto);
      if (valor === null && valorTexto === null) continue;
      ext.adicionar(
        "obra_indicador",
        registro(aba, n, {
          obra_referencia: refBruta,
          fonte,
          coluna: i + 1,
          grupo: grupos.get(i) ?? null,
          indicador: cortar(nome, 255),
          chave: chave(nome),
          valor,
          valor_texto: valorTexto,
        }, { obra: ref }),
      );
    }
  }
  return true;
}

/** Identificação e medidas de filtro de um armazém, como estão na planilha. */
function armazem(aba: string, n: number, v: Celula[], mapa: Mapa, ref: RefObra | null, bruta: string): Registro {
  return registro(aba, n, {
    obra_referencia: bruta,
    ano: ano(celula(v, mapa, "Ano")),
    parede: texto(celula(v, mapa, "Parede"), 40),
    vao: numero(celula(v, mapa, "Vão")),
    comprimento: numero(celula(v, mapa, "Comp")),
    projeto: texto(celula(v, mapa, "Proj"), 80),
    tipo: texto(celula(v, mapa, "Tipo"), 80),
    produto: texto(celula(v, mapa, "Produto"), 120),
    area: numero(celula(v, mapa, "Área")),
    capacidade: numero(celula(v, mapa, "Capacidade")),
    tipo_estaca: texto(celula(v, mapa, "Tipo de Estaca"), 80),
    peso_aco_total: numero(celula(v, mapa, "Peso Aço TOTAL")),
    taxa_aco_m2: numero(celula(v, mapa, "Tx Aço AZ / m²")),
  }, { obra: ref });
}

type Extrator = (aba: string, linhas: Linha[], ext: Extraido) => boolean;

const EXTRATORES = new Map<string, Extrator>([
  ["controle orcamentos", extrairControlePropostas],
  ["banco de dados gc", extrairBancoGc],
  ["dados gc", extrairDadosGc],
  ["gc", extrairDadosGc], // COP: conferência por centro de custo (descrição, centro de custo, especificação)
  ["custo det", extrairCustoDetCop], // COP: "Custo Det."
  ["relatorio r01", extrairRelatorioCop],
  ["orcamento", extrairOrcamento],
  ["mc total", extrairOrcamento],
  ["custo sienge", extrairCustoSienge],
  ...Object.keys(INSUMOS).map((k): [string, Extrator] => [k, extrairInsumos]),
  ...Object.keys(INDICADORES).map((k): [string, Extrator] => [k, extrairIndicadores]),
]);

/** Valores da linha como na planilha (JSON), sem as células vazias do fim. */
function bruta(valores: Celula[]): Valor[] {
  const lista = valores.map((v) => json(v));
  while (lista.length && (lista[lista.length - 1] === null || lista[lista.length - 1] === "")) lista.pop();
  return lista;
}

export function extrair(abas: Map<string, Linha[]>): Extraido {
  const ext = new Extraido();
  for (const [nome, linhas] of abas) {
    // Toda linha de toda aba fica guardada como está (planilha_linha), com a origem.
    for (const { n, valores } of linhas) {
      const valoresBrutos = bruta(valores);
      if (valoresBrutos.length) ext.adicionar("planilha_linha", registro(nome, n, { valores: valoresBrutos }, { doDocumento: true }));
    }
    const extrator = EXTRATORES.get(normalizar(nome));
    if (extrator?.(nome, linhas, ext)) ext.abasLidas.push(nome);
    else ext.abasIgnoradas.push(nome);
  }
  return ext;
}
