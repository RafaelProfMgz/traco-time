import type { ObraDeReferenciaDoAcervo } from "@/lib/acervo";
import type { Transcricao } from "@/lib/audio-enviado";
import { ApiErro, chamarApi, consultarAcervo } from "@/lib/api";
import { extrairChaves, gerarMarkdown, lacunasDoPedido, ROTULOS, UNIDADES, type Extracao } from "@/lib/extracao";
import { chavesDaRevisao, mensagemDaRevisaoInvalida, pendentesDeRecalculo, textoDasCorrecoes } from "@/lib/pedido";
import { aplicarRespostas, camposRefinados, chavesConfirmadas, descreverOrigens, type Respostas } from "@/lib/refinamento";
import type {
  BaseDaBusca,
  CampoConsolidado,
  CampoDaBusca,
  ChavesPedido,
  CorrecoesDoPedido,
  FonteIndisponivel,
  Fundacao,
  IndicadorHistorico,
  ItemOrcamento,
  ItemPlanilha,
  Obra,
  ObraSemelhante,
  PedidoRevisavel,
  PendenciaDoPedido,
  ResultadoInvalidado,
  ResultadoPlanejamento,
  Tipologia,
} from "@/lib/tipos";

// Fachada de dados do Planejar. As obras e os itens vêm da API (só o que foi revisado).
// A extração das chaves roda no front; o ranking por semelhança roda no backend (scikit-learn).

export class ErroPedido extends Error {
  constructor(
    message: string,
    public readonly lacunas: string[] = [],
  ) {
    super(message);
    this.name = "ErroPedido";
  }
}

export const FORMATOS_ACEITOS = [".pdf", ".xlsx", ".xls", ".xlsb", ".csv", ".txt", ".md"];
export const TAMANHO_MAXIMO = 10 * 1024 * 1024;
export const MAXIMO_ANEXOS = 3;
const PEDIDO_NOS_ANEXOS = "Pedido nos anexos.";
/** Quantas obras semelhantes têm os itens carregados para o quadro de materiais. */
const MAXIMO_DETALHADAS = 30;

type DetalheDaApi = ObraDeReferenciaDoAcervo & {
  itens: {
    id: string;
    descricao: string;
    unidade: string | null;
    quantidade: string | null;
    custo_unitario: string | null;
    nome_arquivo: string;
    revisao: string | null;
    aba: string;
    linha: number;
  }[];
};

const numero = (v: string | null) => (v === null ? null : Number(v));

function obraDaApi(o: ObraDeReferenciaDoAcervo, itens: ItemPlanilha[] = [], id = String(o.id)): Obra {
  return {
    id,
    nome: o.nome,
    tipologia: o.tipologia as Tipologia,
    cidade: o.cidade,
    uf: o.uf,
    ano: o.ano,
    comprimento: numero(o.comprimento),
    largura: numero(o.largura),
    altura: numero(o.altura),
    area: numero(o.area_m2),
    capacidade: numero(o.capacidade),
    fundacao: o.fundacao as Fundacao | null,
    arquivo: o.arquivo,
    itens,
  };
}

function itensDaApi(d: DetalheDaApi): ItemPlanilha[] {
  // Item sem quantidade não entra no quadro: não há valor a comparar (nunca vira zero).
  return d.itens.flatMap((i) =>
    i.quantidade === null
      ? []
      : [{
          id: i.id,
          descricao: i.descricao,
          unidade: i.unidade ?? "",
          quantidade: Number(i.quantidade),
          custoUnitario: numero(i.custo_unitario),
          origem: { obra: d.nome, arquivo: i.nome_arquivo, aba: i.aba, linha: i.linha, itemId: i.id },
        }],
  );
}

type SemelhanteDaApi = {
  obra: Omit<ObraDeReferenciaDoAcervo, "id"> & { id: number | null };
  similaridade: number;
  comparados: { campo: string; diferenca_pct: number }[];
  ausentes: string[];
  origem?: "privada" | "comum";
  modelo_versao_id?: number | null;
};

type FonteIndisponivelDaApi = { fonte: string; mensagem: string };

type ModeloDoCatalogoDetalhe = {
  id: number;
  versao: number;
  titulo: string;
  quantitativos: { item: string; unidade: string; quantidade: string }[];
};

/** Busca em que base procurou e quais fontes não responderam, como a API devolveu (ausente = só as minhas obras). */
type BuscaNaBase = { semelhantes: ObraSemelhante[]; base: BaseDaBusca; fontesIndisponiveis: FonteIndisponivel[] };

function lerBusca(r: { semelhantes: SemelhanteDaApi[]; base?: BaseDaBusca; fontes_indisponiveis?: FonteIndisponivelDaApi[] }, pedida: BaseDaBusca): BuscaNaBase {
  return {
    semelhantes: r.semelhantes.map(deSemelhanteDaApi),
    base: r.base ?? pedida,
    fontesIndisponiveis: (r.fontes_indisponiveis ?? []).map((f) => ({ fonte: f.fonte, mensagem: f.mensagem })),
  };
}

const CAMPOS_COMPARAVEIS = ["area", "capacidade", "comprimento", "largura", "altura", "fundacao", "uf"] as const;

function temChaveComparavel(chaves: ChavesPedido): boolean {
  return CAMPOS_COMPARAVEIS.some((c) => chaves[c] !== null);
}

/** Obras ordenadas por semelhança aproximada (POST /planejamento/semelhantes). */
async function buscarSemelhantes(
  empresa: string,
  chaves: ChavesPedido,
  base: BaseDaBusca,
  revisaoId: string | null = null,
): Promise<BuscaNaBase> {
  const resposta = await chamarApi<{ semelhantes: SemelhanteDaApi[]; base?: BaseDaBusca; fontes_indisponiveis?: FonteIndisponivelDaApi[] }>(
    empresa,
    "/planejamento/semelhantes",
    "POST",
    {
      base,
      revisao_id: revisaoId,
      tipologia: chaves.tipologia,
      area: chaves.area,
      capacidade: chaves.capacidade,
      comprimento: chaves.comprimento,
      largura: chaves.largura,
      altura: chaves.altura,
      fundacao: chaves.fundacao,
      uf: chaves.uf,
    },
  );
  return lerBusca(resposta, base);
}

async function detalhar(empresa: string, id: string): Promise<Obra> {
  const d = await consultarAcervo<DetalheDaApi>(empresa, `/referencias/${encodeURIComponent(id)}`);
  return obraDaApi(d, itensDaApi(d));
}

/** Obra-modelo do catálogo comum: os quantitativos entram como itens, sem preço e sem id de planilha. */
async function detalharModelo(empresa: string, s: ObraSemelhante): Promise<ObraSemelhante> {
  if (!s.modeloVersaoId) return s;
  const m = await consultarAcervo<ModeloDoCatalogoDetalhe>(empresa, `/catalogo/modelos/${s.modeloVersaoId}`);
  const obra = `${m.titulo} (versão ${m.versao})`;
  const itens: ItemPlanilha[] = m.quantitativos.map((q, posicao) => ({
    id: `${s.obra.id}:${posicao + 1}`,
    descricao: q.item,
    unidade: q.unidade,
    quantidade: Number(q.quantidade),
    custoUnitario: null,
    origem: { obra, arquivo: "Base comum", aba: "quantitativos", linha: posicao + 1 },
  }));
  return { ...s, versao: m.versao, obra: { ...s.obra, itens } };
}

/** Indicador histórico de cada serviço das referências escolhidas, calculado na API (POST /planejamento/indicadores). */
export async function buscarIndicadores(
  empresa: string,
  referencias: ObraSemelhante[],
  signal?: AbortSignal,
): Promise<IndicadorHistorico[]> {
  const obras = referencias.flatMap((s) => (s.origem === "comum" ? [] : [Number(s.obra.id)]));
  const modelos = referencias.flatMap((s) => (s.origem === "comum" && s.modeloVersaoId ? [s.modeloVersaoId] : []));
  const r = await chamarApi<{ indicadores: IndicadorHistorico[] }>(empresa, "/planejamento/indicadores", "POST", {
    obras: obras.slice(0, MAXIMO_DETALHADAS),
    modelos: modelos.slice(0, MAXIMO_DETALHADAS),
  }, signal);
  return r.indicadores;
}

function validarAnexo(arquivo: File) {
  const ext = arquivo.name.slice(arquivo.name.lastIndexOf(".")).toLowerCase();
  if (!FORMATOS_ACEITOS.includes(ext)) {
    throw new ErroPedido(`Formato ${ext || "desconhecido"} não aceito. Envie PDF, XLSX, XLS, XLSB, CSV, TXT ou MD.`);
  }
  if (arquivo.size > TAMANHO_MAXIMO) {
    throw new ErroPedido("Arquivo maior que 10 MB. Envie um arquivo menor ou cole o texto.");
  }
}

/** Texto do arquivo anexado ao pedido. A leitura (PDF, XLSX, XLS, XLSB, CSV, TXT, MD) é feita na API. */
export async function lerArquivoDoPedido(empresa: string, arquivo: File): Promise<string> {
  validarAnexo(arquivo);
  const corpo = new FormData();
  corpo.append("arquivo", arquivo);
  const { texto } = await chamarApi<{ texto: string }>(empresa, "/pedidos/arquivo", "POST", corpo);
  return texto;
}

/**
 * Converte em texto o WAV gravado (PCM, 16 kHz, 16 bits, mono) ou o áudio enviado (MP3, M4A, OGG, Opus).
 * A API transcreve com o Amazon Transcribe e não guarda o áudio.
 */
export function transcreverAudio(empresa: string, audio: Blob, nome = "pedido.wav", sinal?: AbortSignal): Promise<Transcricao> {
  const corpo = new FormData();
  corpo.append("audio", audio, nome);
  return chamarApi<Transcricao>(empresa, "/pedidos/transcricao", "POST", corpo, sinal);
}

type RespostaDoAssistente = {
  base?: BaseDaBusca;
  fontes_indisponiveis?: FonteIndisponivelDaApi[];
  pedido?: PedidoRevisavel | null;
  entendimento: string;
  chaves: {
    tipologia: string;
    area: string | null;
    capacidade: string | null;
    comprimento: string | null;
    largura: string | null;
    altura: string | null;
    fundacao: string | null;
    uf: string | null;
  };
  resposta: string | null;
  semelhantes: SemelhanteDaApi[];
  campos?: Partial<Record<CampoDaBusca, CampoConsolidado>>;
  pendencias?: PendenciaDoPedido[];
};

function deSemelhanteDaApi(s: SemelhanteDaApi): ObraSemelhante {
  const comum = s.origem === "comum";
  const modeloVersaoId = comum ? (s.modelo_versao_id ?? null) : null;
  const id = comum ? `comum:${modeloVersaoId ?? s.obra.id}` : String(s.obra.id);
  return {
    obra: obraDaApi({ ...s.obra, id: s.obra.id ?? 0 }, [], id),
    similaridade: s.similaridade,
    comparados: s.comparados.map((c) => ({ campo: c.campo, diferencaPct: c.diferenca_pct })),
    ausentes: s.ausentes,
    origem: comum ? "comum" : "privada",
    modeloVersaoId,
  };
}

/** IA (Bedrock) entende o pedido, monta as chaves, busca e comenta (POST /planejamento/assistente). */
async function perguntarAoAssistente(
  empresa: string,
  pedido: string,
  cidade: string | null,
  anexos: File[],
  base: BaseDaBusca,
): Promise<Pick<ResultadoPlanejamento, "chaves" | "campos" | "pendencias" | "revisao"> & BuscaNaBase & { entendimento: string; resposta: string | null }> {
  const pergunta = pedido.slice(0, 2000);
  const formulario = new FormData();
  formulario.append("pergunta", pergunta);
  formulario.append("base", base);
  for (const anexo of anexos) formulario.append("anexos", anexo);
  const corpo = anexos.length ? formulario : { pergunta, base };
  const r = await chamarApi<RespostaDoAssistente>(empresa, "/planejamento/assistente", "POST", corpo);
  const chaves: ChavesPedido = {
    tipologia: r.chaves.tipologia as Tipologia,
    area: numero(r.chaves.area),
    capacidade: numero(r.chaves.capacidade),
    comprimento: numero(r.chaves.comprimento),
    largura: numero(r.chaves.largura),
    altura: numero(r.chaves.altura),
    fundacao: r.chaves.fundacao as Fundacao | null,
    uf: r.chaves.uf,
    cidade,
  };
  return {
    ...lerBusca(r, base),
    entendimento: r.entendimento,
    resposta: r.resposta,
    revisao: r.pedido ?? null,
    chaves: chavesConfirmadas(chaves, r.campos, r.pendencias),
    campos: r.campos,
    pendencias: r.pendencias ?? [],
  };
}

/** Sem IA: chaves pela extração local e lista por /planejamento/semelhantes. */
async function planejarSemIa(empresa: string, chaves: ChavesPedido, lacunas: string[], base: BaseDaBusca, revisaoId: string | null = null) {
  if (!chaves.tipologia) {
    throw new ErroPedido(
      "Não identifiquei a tipologia da obra. Informe, por exemplo: armazém graneleiro, silo metálico, barracão industrial, galpão de classificação, casa de máquinas ou unidade de beneficiamento de grãos.",
      lacunas,
    );
  }
  if (!temChaveComparavel(chaves)) {
    throw new ErroPedido(
      "O pedido não traz medidas para comparar. Informe área, capacidade, dimensões, UF ou tipo de fundação.",
      lacunas,
    );
  }
  return buscarSemelhantes(empresa, chaves, base, revisaoId);
}

async function comItens(empresa: string, semelhantes: ObraSemelhante[]) {
  const detalhadas = await Promise.all(
    semelhantes.slice(0, MAXIMO_DETALHADAS).map(async (s) =>
      s.origem === "comum" ? detalharModelo(empresa, s) : { ...s, obra: await detalhar(empresa, s.obra.id) },
    ),
  );
  const porId = new Map(detalhadas.map((d) => [d.obra.id, d]));
  return semelhantes.map((s) => porId.get(s.obra.id) ?? s);
}

export async function planejar(empresa: string, pedido: string, anexos: File[] = [], base: BaseDaBusca = "minhas"): Promise<ResultadoPlanejamento> {
  const inicio = performance.now();
  const texto = pedido.trim();
  if (!texto && !anexos.length) throw new ErroPedido("Descreva o pedido ou anexe um arquivo.");
  if (anexos.length > MAXIMO_ANEXOS) throw new ErroPedido(`Envie no máximo ${MAXIMO_ANEXOS} anexos.`);
  for (const anexo of anexos) validarAnexo(anexo);

  let extracao = extrairChaves(texto);
  let chaves = extracao.chaves;
  let entendimento: string | null = null;
  let respostaIa: string | null = null;
  let busca: BuscaNaBase;
  let campos: ResultadoPlanejamento["campos"];
  let pendencias: ResultadoPlanejamento["pendencias"];
  let revisao: ResultadoPlanejamento["revisao"] = null;
  try {
    const ia = await perguntarAoAssistente(empresa, texto || PEDIDO_NOS_ANEXOS, extracao.chaves.cidade, anexos, base);
    ({ chaves, entendimento, campos, pendencias, revisao } = ia);
    busca = ia;
    respostaIa = ia.resposta;
  } catch (erro) {
    // IA fora do ar: segue com a extração local, a lista continua funcionando.
    if (!(erro instanceof ApiErro && erro.status === 503)) throw erro;
    const conteudos = await Promise.all(anexos.map((anexo) => lerArquivoDoPedido(empresa, anexo)));
    extracao = extrairChaves([texto, ...conteudos].filter(Boolean).join("\n\n"));
    chaves = extracao.chaves;
    busca = await planejarSemIa(empresa, chaves, lacunasDoPedido(chaves), base);
  }

  return {
    pedido: texto || `${PEDIDO_NOS_ANEXOS} ${anexos.map((anexo) => anexo.name).join(", ")}`,
    chaves,
    markdown: gerarMarkdown({ ...extracao, chaves }),
    lacunas: lacunasDoPedido(chaves),
    semelhantes: await comItens(empresa, busca.semelhantes),
    tempoMs: Math.round(performance.now() - inicio),
    entendimento,
    respostaIa,
    campos,
    pendencias,
    revisao,
    invalidados: [],
    base: busca.base,
    fontesIndisponiveis: busca.fontesIndisponiveis,
  };
}

/** Texto das respostas, uma por linha ("UF: MT"), para o balão da conversa e o pedido salvo. */
export function textoDasRespostas(respostas: Respostas) {
  return (Object.entries(respostas) as [keyof ChavesPedido, string | undefined][])
    .flatMap(([campo, valor]) => (valor?.trim() ? [`${ROTULOS[campo]}: ${valor.trim()}`] : []))
    .join("\n");
}

/**
 * Refina o mesmo pedido: parte das chaves consolidadas do turno anterior, aplica só os campos respondidos
 * e refaz o ranking por /planejamento/semelhantes (igual com ou sem IA, sem reenviar os anexos).
 */
export async function refinarPlanejamento(
  empresa: string,
  anterior: ResultadoPlanejamento,
  respostas: Respostas,
  base: BaseDaBusca = anterior.base ?? "minhas",
): Promise<ResultadoPlanejamento> {
  const inicio = performance.now();
  const { chaves, alterados } = aplicarRespostas(anterior.chaves, respostas);
  const busca = await planejarSemIa(empresa, chaves, lacunasDoPedido(chaves), base, anterior.revisao?.revisao_id ?? null);
  const { campos, pendencias } = camposRefinados(anterior, chaves, alterados);
  const trechos: Extracao["trechos"] = {};
  for (const campo of Object.keys(ROTULOS) as (keyof ChavesPedido)[]) {
    if (chaves[campo] === null) continue;
    const origens = campo === "cidade" ? undefined : campos[campo]?.origens;
    if (alterados.includes(campo)) trechos[campo] = `Resposta: ${respostas[campo]?.trim()}`;
    else if (origens?.length) trechos[campo] = descreverOrigens(origens);
  }
  return {
    pedido: [anterior.pedido, textoDasRespostas(respostas)].filter(Boolean).join("\n"),
    chaves,
    markdown: gerarMarkdown({ chaves, trechos }),
    lacunas: lacunasDoPedido(chaves),
    semelhantes: await comItens(empresa, busca.semelhantes),
    tempoMs: Math.round(performance.now() - inicio),
    entendimento: fraseDaBusca(chaves),
    respostaIa: null,
    campos,
    pendencias,
    revisao: anterior.revisao ?? null,
    invalidados: anterior.invalidados ?? [],
    base: busca.base,
    fontesIndisponiveis: busca.fontesIndisponiveis,
  };
}

function fraseDaBusca(chaves: ChavesPedido) {
  return `Refiz a busca com ${(Object.keys(ROTULOS) as (keyof ChavesPedido)[])
    .flatMap((campo) => {
      const valor = chaves[campo];
      return valor === null ? [] : [`${ROTULOS[campo]} ${typeof valor === "number" ? valor.toLocaleString("pt-BR") : valor}${UNIDADES[campo] ? ` ${UNIDADES[campo]}` : ""}`];
    })
    .join(", ")}.`;
}

/**
 * Corrige ou confirma campos do pedido revisável (POST /planejamento/pedido/revisar) e refaz a busca com a
 * nova revisão só quando as obras parecidas foram invalidadas. Os demais resultados invalidados ficam
 * marcados para recalcular.
 */
export async function revisarPlanejamento(
  empresa: string,
  anterior: ResultadoPlanejamento,
  correcoes: CorrecoesDoPedido,
): Promise<ResultadoPlanejamento> {
  if (!anterior.revisao) throw new ErroPedido("Este pedido não tem revisão para corrigir. Envie o pedido de novo.");
  const inicio = performance.now();
  const { pedido, invalidados } = await chamarApi<{ pedido: PedidoRevisavel; invalidados: ResultadoInvalidado[] }>(
    empresa,
    "/planejamento/pedido/revisar",
    "POST",
    { revisao: anterior.revisao, correcoes },
  ).catch((erro: unknown) => {
    if (erro instanceof ApiErro && erro.status === 422) {
      const mensagem = mensagemDaRevisaoInvalida(erro.detalhe);
      if (mensagem) throw new ApiErro(422, mensagem, erro.detalhe);
    }
    throw erro;
  });
  const chaves = chavesDaRevisao(pedido);
  const base = anterior.base ?? "minhas";
  const busca: BuscaNaBase = invalidados.includes("semelhantes")
    ? await planejarSemIa(empresa, chaves, lacunasDoPedido(chaves), base, pedido.revisao_id)
    : { semelhantes: anterior.semelhantes, base, fontesIndisponiveis: anterior.fontesIndisponiveis ?? [] };
  const trechos: Extracao["trechos"] = {};
  for (const campo of Object.keys(ROTULOS) as (keyof ChavesPedido)[]) {
    const valor = pedido.campos[campo];
    if (valor?.origem.trecho) trechos[campo] = valor.origem.trecho;
  }
  return {
    pedido: [anterior.pedido, textoDasCorrecoes(correcoes)].filter(Boolean).join("\n"),
    chaves,
    markdown: gerarMarkdown({ chaves, trechos }),
    lacunas: lacunasDoPedido(chaves),
    semelhantes: invalidados.includes("semelhantes") ? await comItens(empresa, busca.semelhantes) : busca.semelhantes,
    tempoMs: Math.round(performance.now() - inicio),
    entendimento: invalidados.includes("semelhantes") ? fraseDaBusca(chaves) : "Atualizei o pedido. As obras parecidas continuam as mesmas.",
    respostaIa: null,
    campos: undefined,
    pendencias: (anterior.pendencias ?? []).filter((p) => p.tipo !== "conflito"),
    revisao: pedido,
    invalidados: pendentesDeRecalculo(anterior.invalidados, invalidados),
    base: busca.base,
    fontesIndisponiveis: busca.fontesIndisponiveis,
  };
}

export function obterObra(empresa: string, id: string): Promise<Obra> {
  return detalhar(empresa, id);
}

export type OrcamentoParaSalvar = {
  nome: string;
  pedido: string;
  markdown: string;
  itens: ItemOrcamento[];
  obrasReferencia: { id: string; similaridade: number }[];
  referenciasComuns?: { modeloVersaoId: number; similaridade: number }[];
};

function mensagemOrcamentoInvalido(detalhe: unknown) {
  if (!Array.isArray(detalhe)) return null;
  const erro = detalhe[0] as { loc?: (string | number)[]; ctx?: { max_length?: number } } | undefined;
  const [, campo, indice] = erro?.loc ?? [];
  if (campo === "itens" && typeof indice === "number") {
    return `Revise os dados do item ${indice + 1} do orçamento.`;
  }
  if (campo === "itens" && typeof erro?.ctx?.max_length === "number") {
    return `O orçamento pode ter até ${erro.ctx.max_length.toLocaleString("pt-BR")} itens.`;
  }
  if (campo === "titulo") return "Confira o nome do orçamento.";
  if (campo === "pedido_texto" || campo === "pedido_md") return "O pedido é longo demais para ser salvo neste orçamento.";
  return null;
}

/** Grava o rascunho na API (POST /orcamentos) e devolve o id criado. */
export async function salvarOrcamento(empresa: string, o: OrcamentoParaSalvar): Promise<string> {
  const { id } = await chamarApi<{ id: string }>(empresa, "/orcamentos", "POST", {
    titulo: o.nome,
    pedido_texto: o.pedido,
    pedido_md: o.markdown,
    referencias: o.obrasReferencia.map((r) => ({ obra_id: Number(r.id), similaridade: r.similaridade })),
    ...(o.referenciasComuns?.length
      ? { referencias_comuns: o.referenciasComuns.map((r) => ({ modelo_versao_id: r.modeloVersaoId, similaridade: r.similaridade })) }
      : {}),
    itens: o.itens.map((i) => ({
      descricao: i.descricao,
      unidade: i.unidade,
      quantidade: Number(i.quantidade.toFixed(4)),
      custo_unitario: i.custoUnitario === null ? null : Number(i.custoUnitario.toFixed(4)),
      estatistica_quantidade: i.estatisticaQuantidade,
      estatistica_custo: i.custoUnitario === null ? null : i.estatisticaCusto,
      ajustado: i.ajustado,
      n_obras: i.n,
      origens: [...new Set(i.origens.flatMap((og) => (og.itemId ? [Number(og.itemId)] : [])))],
    })),
  }).catch((erro: unknown) => {
    if (erro instanceof ApiErro && erro.status === 422) {
      const mensagem = mensagemOrcamentoInvalido(erro.detalhe);
      if (mensagem) throw new ApiErro(422, mensagem, erro.detalhe);
    }
    throw erro;
  });
  return id;
}
