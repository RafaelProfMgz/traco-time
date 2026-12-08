import { lerNumero, ROTULOS } from "@/lib/extracao";
import type {
  BaseDaBusca,
  CampoDoPedido,
  ChavesPedido,
  ConflitoDoPedido,
  CorrecaoDoCampo,
  CorrecoesDoPedido,
  EvidenciaDoCampo,
  Fundacao,
  NaturezaDoValor,
  ObraSemelhante,
  PedidoRevisavel,
  PendenciaDoPedido,
  ResultadoInvalidado,
  Tipologia,
  ValorDoPedido,
} from "@/lib/tipos";

export const ROTULOS_DO_PEDIDO: Record<CampoDoPedido, string> = { ...ROTULOS, espessura: "Espessura" };

export const ORDEM_DO_PEDIDO: readonly CampoDoPedido[] = [
  "tipologia", "cidade", "uf", "area", "comprimento", "largura", "altura", "espessura", "capacidade", "fundacao",
];

const NUMERICOS = new Set<CampoDoPedido>(["area", "comprimento", "largura", "altura", "espessura", "capacidade"]);
const MAXIMO_TEXTO = 80;

export const ROTULOS_DA_BASE: Record<BaseDaBusca, string> = {
  minhas: "Minhas obras",
  comum: "Base comum",
  ambas: "Ambas",
};

const NATUREZAS: Record<NaturezaDoValor, string> = {
  declarado: "digitado",
  extraido: "extraído",
  inferido: "inferido, confira",
  confirmado: "confirmado",
};

const RECALCULOS: Record<ResultadoInvalidado, string> = {
  semelhantes: "obras parecidas",
  volume: "volume",
  itens_por_m2: "itens por m²",
  precos: "preços",
};

export const rotuloDaNatureza = (natureza: NaturezaDoValor) => NATUREZAS[natureza];

export const rotuloDoRecalculo = (resultado: ResultadoInvalidado) => RECALCULOS[resultado];

/** Texto do valor como o servidor o normalizou: "1.000 m²", "0,1 m" ou o texto do campo. */
export function formatarValorDoPedido(v: Pick<ValorDoPedido, "valor" | "unidade">) {
  const numero = Number(v.valor);
  const texto = v.unidade && v.valor.trim() !== "" && Number.isFinite(numero)
    ? numero.toLocaleString("pt-BR", { maximumFractionDigits: 4 })
    : v.valor;
  return v.unidade ? `${texto} ${v.unidade}` : texto;
}

/** De onde veio o valor: "digitado no pedido", "memorial.pdf, página 2, linha 14" ou "informado por você". */
export function descreverEvidencia(origem: EvidenciaDoCampo, anexos: readonly string[] = []) {
  if (origem.fonte === "pedido") return "digitado no pedido";
  if (origem.fonte === "usuario") return "informado por você";
  const nome = origem.nome ?? (origem.anexo ? anexos[origem.anexo - 1] : undefined) ?? (origem.anexo ? `anexo ${origem.anexo}` : "anexo");
  return [
    nome,
    origem.pagina ? `página ${origem.pagina}` : null,
    origem.aba ? `aba ${origem.aba}` : null,
    origem.linha ? `linha ${origem.linha}` : null,
  ].filter(Boolean).join(", ");
}

/** Pendência de leitura que aponta a página: diz qual página faltou e o que fazer. Sem página, a mensagem da API. */
export function descreverPendenciaDeLeitura(pendencia: PendenciaDoPedido, anexos: readonly string[] = []) {
  const pagina = pendencia.pagina ?? pendencia.origem?.pagina;
  if (pendencia.tipo !== "leitura" || !pagina) return { titulo: null, mensagem: pendencia.mensagem };
  const origem = pendencia.origem;
  const nome = origem?.nome ?? (origem?.anexo ? anexos[origem.anexo - 1] ?? `anexo ${origem.anexo}` : null);
  return {
    titulo: `Não foi possível ler a página ${pagina}${nome ? ` de ${nome}` : ""}`,
    mensagem: `${pendencia.mensagem} Informe o valor que está nessa página ou envie um arquivo mais legível.`,
  };
}

/** Chaves da busca a partir da revisão: campo nulo (lacuna ou conflito) fica nulo, nunca presumido. */
export function chavesDaRevisao(pedido: PedidoRevisavel): ChavesPedido {
  const texto = (campo: keyof ChavesPedido) => pedido.campos[campo]?.valor ?? null;
  const numero = (campo: keyof ChavesPedido) => {
    const valor = texto(campo);
    if (valor === null) return null;
    const n = Number(valor);
    return Number.isFinite(n) ? n : null;
  };
  return {
    tipologia: texto("tipologia") as Tipologia | null,
    area: numero("area"),
    comprimento: numero("comprimento"),
    largura: numero("largura"),
    altura: numero("altura"),
    capacidade: numero("capacidade"),
    cidade: texto("cidade"),
    uf: texto("uf"),
    fundacao: texto("fundacao") as Fundacao | null,
  };
}

export type MedidasDoPedido = {
  medidas: { campo: CampoDoPedido; valor: ValorDoPedido }[];
  conflitos: ConflitoDoPedido[];
  lacunas: CampoDoPedido[];
};

/** Medidas lidas, conflitos e lacunas na ordem do pedido. Campo em conflito não aparece como lacuna. */
export function medidasDoPedido(pedido: PedidoRevisavel): MedidasDoPedido {
  const emConflito = new Set(pedido.conflitos.map((c) => c.campo));
  const posicao = (campo: CampoDoPedido) => ORDEM_DO_PEDIDO.indexOf(campo);
  return {
    medidas: ORDEM_DO_PEDIDO.flatMap((campo) => {
      const valor = pedido.campos[campo];
      return valor && !emConflito.has(campo) ? [{ campo, valor }] : [];
    }),
    conflitos: [...pedido.conflitos].sort((a, b) => posicao(a.campo) - posicao(b.campo)),
    lacunas: ORDEM_DO_PEDIDO.filter((campo) => pedido.lacunas.includes(campo) && !emConflito.has(campo)),
  };
}

const textoDaCorrecao = (c: CorrecaoDoCampo | undefined) => (c === undefined ? "" : String(c.valor).trim());

/** Confirmar um valor lido: medida vai como número na unidade normalizada, para não ser relida como texto pt-BR. */
export function correcaoDoValor(v: Pick<ValorDoPedido, "valor" | "unidade">): CorrecaoDoCampo {
  const numero = Number(v.valor);
  return v.unidade && Number.isFinite(numero) ? { valor: numero, unidade: v.unidade } : { valor: v.valor };
}

/** Campos com resposta que o servidor não vai conseguir ler: vazio é ignorado; medida sem número ou texto longo é inválido. */
export function correcoesInvalidas(correcoes: CorrecoesDoPedido): CampoDoPedido[] {
  return (Object.entries(correcoes) as [CampoDoPedido, CorrecaoDoCampo | undefined][]).flatMap(([campo, correcao]) => {
    if (typeof correcao?.valor === "number") return Number.isFinite(correcao.valor) && correcao.valor > 0 ? [] : [campo];
    const texto = textoDaCorrecao(correcao);
    if (!texto) return [];
    if (texto.length > MAXIMO_TEXTO) return [campo];
    if (NUMERICOS.has(campo)) {
      const numero = /^\d[\d.]*(?:,\d+)?/.exec(texto);
      const valor = numero ? lerNumero(numero[0]) : null;
      return valor !== null && valor > 0 ? [] : [campo];
    }
    return [];
  });
}

/** Só as respostas preenchidas, aparadas. */
export function correcoesPreenchidas(correcoes: CorrecoesDoPedido): CorrecoesDoPedido {
  return Object.fromEntries(
    (Object.entries(correcoes) as [CampoDoPedido, CorrecaoDoCampo | undefined][]).flatMap(([campo, c]) => {
      if (!c) return [];
      if (typeof c.valor === "number") return [[campo, c]];
      const valor = c.valor.trim();
      return valor ? [[campo, { ...c, valor }]] : [];
    }),
  );
}

/** Texto das correções, uma por linha ("Altura: 12 m"), para o balão da conversa e o pedido salvo. */
export function textoDasCorrecoes(correcoes: CorrecoesDoPedido) {
  return ORDEM_DO_PEDIDO.flatMap((campo) => {
    const c = correcoes[campo];
    if (!c) return [];
    if (typeof c.valor === "number") {
      return [`${ROTULOS_DO_PEDIDO[campo]}: ${formatarValorDoPedido({ valor: String(c.valor), unidade: (c.unidade ?? null) as ValorDoPedido["unidade"] })}`];
    }
    const valor = c.valor.trim();
    if (!valor) return [];
    return [`${ROTULOS_DO_PEDIDO[campo]}: ${valor}${c.unidade && !valor.endsWith(c.unidade) ? ` ${c.unidade}` : ""}`];
  }).join("\n");
}

/** O que ainda precisa ser recalculado: acumula entre revisões; as obras parecidas saem porque a busca é refeita. */
export function pendentesDeRecalculo(
  anteriores: readonly ResultadoInvalidado[] = [],
  novos: readonly ResultadoInvalidado[] = [],
): ResultadoInvalidado[] {
  const todos = new Set([...anteriores, ...novos]);
  todos.delete("semelhantes");
  return (Object.keys(RECALCULOS) as ResultadoInvalidado[]).filter((r) => todos.has(r));
}

/** Mensagem para o 422 de /planejamento/pedido/revisar, pelo campo em `loc`. */
export function mensagemDaRevisaoInvalida(detalhe: unknown) {
  if (!Array.isArray(detalhe)) return null;
  const loc = (detalhe[0] as { loc?: (string | number)[] } | undefined)?.loc ?? [];
  if (loc[1] === "revisao") return "O pedido mudou desde a última leitura. Envie o pedido de novo.";
  const campo = loc[1] === "correcoes" ? loc[2] : undefined;
  if (typeof campo === "string" && campo in ROTULOS_DO_PEDIDO) {
    return `Não entendi ${ROTULOS_DO_PEDIDO[campo as CampoDoPedido].toLowerCase()}. Informe só o valor, como "1.200" ou "12 m".`;
  }
  return null;
}

/** Como a referência aparece na tela: obra da empresa ou modelo comum com a versão. */
export function descreverOrigemDaReferencia(s: Pick<ObraSemelhante, "origem" | "versao" | "modeloVersaoId">) {
  if (s.origem !== "comum") return "Minha obra";
  if (s.versao) return `Modelo comum, versão ${s.versao}`;
  return s.modeloVersaoId ? `Modelo comum, versão do catálogo nº ${s.modeloVersaoId}` : "Modelo comum";
}

/** Referências marcadas separadas pelo que o POST /orcamentos aceita: obras da empresa e versões do catálogo. */
export function referenciasParaSalvar(semelhantes: readonly ObraSemelhante[], selecionadas: ReadonlySet<string>) {
  const marcadas = semelhantes.filter((s) => selecionadas.has(s.obra.id));
  return {
    privadas: marcadas.flatMap((s) => (s.origem === "comum" ? [] : [{ id: s.obra.id, similaridade: s.similaridade }])),
    comuns: marcadas.flatMap((s) =>
      s.origem === "comum" && s.modeloVersaoId ? [{ modeloVersaoId: s.modeloVersaoId, similaridade: s.similaridade }] : [],
    ),
  };
}
