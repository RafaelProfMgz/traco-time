/**
 * Biblioteca de construção: os elementos que se medem numa prancha e as contas que saem de cada medição.
 *
 * É a mesma lista que a IA usa para ajudar (ver `comandos.ts`): ela escolhe o elemento e a medição, e as contas
 * ficam aqui, determinísticas e testadas. Nenhuma conta presume parâmetro: sem altura, espessura ou inclinação
 * informada, o resultado é `null` e a tela mostra "não identificado".
 */

export type TipoMedicao = "comprimento" | "area" | "contagem";
export type Unidade = "m" | "m²" | "m³" | "un";

export type Parametro = {
  id: string;
  nome: string;
  unidade: "m" | "%" | "m²" | "un";
  ajuda: string;
};

/** Quantidade calculada a partir da medição base (área de parede a partir do comprimento, volume a partir da área…). */
export type Derivado = {
  id: string;
  nome: string;
  unidade: Unidade;
  /** Fórmula em texto, mostrada ao lado do resultado e guardada na origem. */
  formula: string;
  parametros: string[];
  calcular: (base: number, p: Record<string, number>) => number;
};

export type Categoria =
  | "Fundação"
  | "Estrutura"
  | "Vedação e esquadrias"
  | "Cobertura"
  | "Pisos e revestimentos"
  | "Instalações"
  | "Terraplenagem e urbanização";

export type Elemento = {
  id: string;
  nome: string;
  categoria: Categoria;
  medicao: TipoMedicao;
  /** Palavras que a busca e a IA reconhecem para chegar ao elemento. */
  termos: string[];
  derivados: Derivado[];
  /** Cor da camada de medição no canvas (hex). */
  cor: number;
};

export const UNIDADE_BASE: Record<TipoMedicao, Unidade> = { comprimento: "m", area: "m²", contagem: "un" };

export const PARAMETROS: Record<string, Parametro> = {
  altura: { id: "altura", nome: "Altura", unidade: "m", ajuda: "Pé-direito ou altura do elemento, conforme o projeto." },
  espessura: { id: "espessura", nome: "Espessura", unidade: "m", ajuda: "Espessura indicada no projeto ou no memorial." },
  largura: { id: "largura", nome: "Largura", unidade: "m", ajuda: "Largura da seção (base da viga, largura da vala)." },
  profundidade: { id: "profundidade", nome: "Profundidade", unidade: "m", ajuda: "Profundidade de escavação ou comprimento da estaca." },
  secao: { id: "secao", nome: "Área da seção", unidade: "m²", ajuda: "Área da seção transversal (ex.: pilar 0,20 × 0,40 = 0,08 m²)." },
  inclinacao: { id: "inclinacao", nome: "Inclinação", unidade: "%", ajuda: "Caimento do telhado em porcentagem, conforme o projeto." },
  descontos: { id: "descontos", nome: "Vãos a descontar", unidade: "m²", ajuda: "Soma das áreas de portas e janelas a descontar." },
};

const volumePorEspessura: Derivado = {
  id: "volume", nome: "Volume", unidade: "m³", formula: "área × espessura", parametros: ["espessura"],
  calcular: (a, p) => a * p.espessura,
};

export const ELEMENTOS: Elemento[] = [
  // Fundação
  {
    id: "estaca", nome: "Estaca", categoria: "Fundação", medicao: "contagem", termos: ["estacas", "fundação profunda", "hélice"], cor: 0x7c3aed,
    derivados: [
      { id: "metragem", nome: "Metragem total", unidade: "m", formula: "quantidade × profundidade", parametros: ["profundidade"], calcular: (n, p) => n * p.profundidade },
      { id: "volume", nome: "Volume de concreto", unidade: "m³", formula: "quantidade × área da seção × profundidade", parametros: ["secao", "profundidade"], calcular: (n, p) => n * p.secao * p.profundidade },
    ],
  },
  {
    id: "sapata", nome: "Sapata / bloco", categoria: "Fundação", medicao: "contagem", termos: ["sapatas", "bloco de coroamento", "blocos"], cor: 0x6d28d9,
    derivados: [],
  },
  {
    id: "baldrame", nome: "Viga baldrame", categoria: "Fundação", medicao: "comprimento", termos: ["baldrame", "cinta"], cor: 0x5b21b6,
    derivados: [
      { id: "volume", nome: "Volume de concreto", unidade: "m³", formula: "comprimento × largura × altura", parametros: ["largura", "altura"], calcular: (c, p) => c * p.largura * p.altura },
      { id: "escavacao", nome: "Escavação de vala", unidade: "m³", formula: "comprimento × largura × profundidade", parametros: ["largura", "profundidade"], calcular: (c, p) => c * p.largura * p.profundidade },
    ],
  },
  // Estrutura
  {
    id: "pilar", nome: "Pilar", categoria: "Estrutura", medicao: "contagem", termos: ["pilares", "coluna", "colunas"], cor: 0xb91c1c,
    derivados: [
      { id: "volume", nome: "Volume de concreto", unidade: "m³", formula: "quantidade × área da seção × altura", parametros: ["secao", "altura"], calcular: (n, p) => n * p.secao * p.altura },
    ],
  },
  {
    id: "viga", nome: "Viga", categoria: "Estrutura", medicao: "comprimento", termos: ["vigas", "viga metálica", "terça"], cor: 0xdc2626,
    derivados: [
      { id: "volume", nome: "Volume de concreto", unidade: "m³", formula: "comprimento × largura × altura", parametros: ["largura", "altura"], calcular: (c, p) => c * p.largura * p.altura },
    ],
  },
  {
    id: "laje", nome: "Laje", categoria: "Estrutura", medicao: "area", termos: ["lajes", "laje maciça", "laje pré-moldada"], cor: 0xef4444,
    derivados: [volumePorEspessura],
  },
  // Vedação e esquadrias
  {
    id: "parede", nome: "Parede / alvenaria", categoria: "Vedação e esquadrias", medicao: "comprimento", termos: ["paredes", "alvenaria", "bloco", "vedação", "drywall"], cor: 0xea580c,
    derivados: [
      { id: "area", nome: "Área de parede", unidade: "m²", formula: "comprimento × altura − vãos", parametros: ["altura", "descontos"], calcular: (c, p) => Math.max(0, c * p.altura - p.descontos) },
      { id: "area-bruta", nome: "Área sem descontos", unidade: "m²", formula: "comprimento × altura", parametros: ["altura"], calcular: (c, p) => c * p.altura },
    ],
  },
  { id: "porta", nome: "Porta", categoria: "Vedação e esquadrias", medicao: "contagem", termos: ["portas", "portão"], cor: 0xc2410c, derivados: [] },
  { id: "janela", nome: "Janela", categoria: "Vedação e esquadrias", medicao: "contagem", termos: ["janelas", "esquadria", "basculante", "veneziana"], cor: 0x9a3412, derivados: [] },
  {
    id: "muro", nome: "Muro / cerca", categoria: "Vedação e esquadrias", medicao: "comprimento", termos: ["muro", "cerca", "alambrado", "divisa"], cor: 0xf97316,
    derivados: [{ id: "area", nome: "Área de muro", unidade: "m²", formula: "comprimento × altura", parametros: ["altura"], calcular: (c, p) => c * p.altura }],
  },
  // Cobertura
  {
    id: "telhado", nome: "Telhado (projeção)", categoria: "Cobertura", medicao: "area", termos: ["telha", "telhas", "cobertura", "telhado"], cor: 0x0e7490,
    derivados: [
      {
        id: "area-real", nome: "Área inclinada", unidade: "m²", formula: "projeção × √(1 + (inclinação/100)²)", parametros: ["inclinacao"],
        calcular: (a, p) => a * Math.sqrt(1 + (p.inclinacao / 100) ** 2),
      },
    ],
  },
  { id: "calha", nome: "Calha", categoria: "Cobertura", medicao: "comprimento", termos: ["calhas", "água-furtada"], cor: 0x0891b2, derivados: [] },
  { id: "rufo", nome: "Rufo / cumeeira", categoria: "Cobertura", medicao: "comprimento", termos: ["rufos", "cumeeira", "pingadeira"], cor: 0x06b6d4, derivados: [] },
  // Pisos e revestimentos
  {
    id: "piso", nome: "Piso", categoria: "Pisos e revestimentos", medicao: "area", termos: ["pisos", "porcelanato", "cerâmica", "piso industrial"], cor: 0x15803d,
    derivados: [{ ...volumePorEspessura, nome: "Volume (piso de concreto)" }],
  },
  {
    id: "contrapiso", nome: "Contrapiso", categoria: "Pisos e revestimentos", medicao: "area", termos: ["regularização", "contra-piso"], cor: 0x16a34a,
    derivados: [volumePorEspessura],
  },
  { id: "forro", nome: "Forro", categoria: "Pisos e revestimentos", medicao: "area", termos: ["forros", "gesso", "pvc"], cor: 0x22c55e, derivados: [] },
  {
    id: "pintura", nome: "Pintura de parede", categoria: "Pisos e revestimentos", medicao: "comprimento", termos: ["pintura", "tinta", "reboco", "revestimento"], cor: 0x4ade80,
    derivados: [{ id: "area", nome: "Área a pintar", unidade: "m²", formula: "comprimento × altura − vãos", parametros: ["altura", "descontos"], calcular: (c, p) => Math.max(0, c * p.altura - p.descontos) }],
  },
  // Instalações
  { id: "tubulacao", nome: "Tubulação", categoria: "Instalações", medicao: "comprimento", termos: ["tubo", "cano", "eletroduto", "rede", "drenagem"], cor: 0x1d4ed8, derivados: [] },
  { id: "ponto-eletrico", nome: "Ponto elétrico", categoria: "Instalações", medicao: "contagem", termos: ["tomada", "tomadas", "interruptor", "luminária", "ponto de luz"], cor: 0x2563eb, derivados: [] },
  { id: "ponto-hidraulico", nome: "Ponto hidráulico", categoria: "Instalações", medicao: "contagem", termos: ["ralo", "torneira", "registro", "caixa sifonada"], cor: 0x3b82f6, derivados: [] },
  // Terraplenagem e urbanização
  {
    id: "terraplenagem", nome: "Terraplenagem", categoria: "Terraplenagem e urbanização", medicao: "area", termos: ["corte", "aterro", "escavação", "limpeza do terreno"], cor: 0xa16207,
    derivados: [{ id: "volume", nome: "Volume", unidade: "m³", formula: "área × profundidade média", parametros: ["profundidade"], calcular: (a, p) => a * p.profundidade }],
  },
  { id: "pavimentacao", nome: "Pavimentação", categoria: "Terraplenagem e urbanização", medicao: "area", termos: ["asfalto", "pavimento", "bloquete", "paver", "calçada"], cor: 0xca8a04, derivados: [] },
  { id: "meio-fio", nome: "Meio-fio / sarjeta", categoria: "Terraplenagem e urbanização", medicao: "comprimento", termos: ["guia", "sarjeta", "meio fio"], cor: 0xeab308, derivados: [] },
];

/** Medição sem elemento (só a geometria), para quem quer medir antes de classificar. */
export const SEM_ELEMENTO = "livre";

export const CATEGORIAS: Categoria[] = [...new Set(ELEMENTOS.map((e) => e.categoria))];

export const elementoPorId = (id: string) => ELEMENTOS.find((e) => e.id === id) ?? null;

const normalizar = (t: string) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/** Busca por nome ou termo (sem acento). Usada no seletor e pela IA para mapear "telha" → telhado. */
export function buscarElementos(texto: string, medicao?: TipoMedicao): Elemento[] {
  const q = normalizar(texto);
  return ELEMENTOS.filter((e) => (!medicao || e.medicao === medicao) && (!q || [e.nome, ...e.termos].some((t) => normalizar(t).includes(q))));
}

export type Resultado = {
  derivado: Derivado;
  /** `null` quando falta parâmetro: nunca estimar. */
  valor: number | null;
  faltando: Parametro[];
};

/** Calcula um derivado. Parâmetro ausente, negativo ou não numérico entra em `faltando` e o valor fica `null`. */
export function calcular(derivado: Derivado, base: number, valores: Record<string, number | null | undefined>): Resultado {
  const faltando = derivado.parametros
    .filter((id) => {
      const v = valores[id];
      return typeof v !== "number" || !Number.isFinite(v) || v < 0;
    })
    .map((id) => PARAMETROS[id]);
  if (faltando.length > 0 || !Number.isFinite(base)) return { derivado, valor: null, faltando };
  return { derivado, valor: derivado.calcular(base, valores as Record<string, number>), faltando: [] };
}

const casas: Record<Unidade, number> = { m: 2, "m²": 2, "m³": 3, un: 0 };

export function formatarQuantidade(valor: number, unidade: Unidade): string {
  return `${valor.toLocaleString("pt-BR", { minimumFractionDigits: casas[unidade], maximumFractionDigits: casas[unidade] })} ${unidade}`;
}
