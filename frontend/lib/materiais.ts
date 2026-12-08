import { resumir } from "@/lib/estatistica";
import type { IndicadorHistorico, Material, Obra, ReferenciaDoIndicador, UsoMaterial } from "@/lib/tipos";

// Agrupamento dos itens de planilha por material (M11).

type Regra = { padrao: RegExp; chave: string; descricao: string };

/** Sinônimos e abreviações das planilhas ("conc." = "concreto"). */
const REGRAS: Regra[] = [
  { padrao: /conc\w*\.?\s*magro|lastro/i, chave: "concreto-magro", descricao: "Concreto magro (lastro)" },
  { padrao: /piso/i, chave: "piso-industrial", descricao: "Piso industrial de concreto" },
  { padrao: /conc\w*\.?.*fck\s*[-=]?\s*30/i, chave: "concreto-fck30", descricao: "Concreto estrutural fck 30 MPa" },
  { padrao: /a[çc]o\s*ca\s*-?\s*50/i, chave: "aco-ca50", descricao: "Aço CA-50" },
  { padrao: /a[çc]o\s*ca\s*-?\s*60/i, chave: "aco-ca60", descricao: "Aço CA-60" },
  { padrao: /f[oô]rma/i, chave: "forma-madeira", descricao: "Fôrma de madeira" },
  { padrao: /h[ée]lice/i, chave: "estaca-helice", descricao: "Estaca hélice contínua Ø 40 cm" },
  { padrao: /pr[ée]\s*-?\s*moldada/i, chave: "estaca-pre-moldada", descricao: "Estaca pré-moldada 25 × 25 cm" },
  { padrao: /telha/i, chave: "telha-trapezoidal", descricao: "Telha metálica trapezoidal" },
  { padrao: /estr\w*\.?\s*met/i, chave: "estrutura-metalica", descricao: "Estrutura metálica de cobertura" },
  { padrao: /escav/i, chave: "escavacao", descricao: "Escavação mecânica" },
];

function semAcento(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function normalizarDescricao(descricao: string): { chave: string; descricao: string } {
  const regra = REGRAS.find((r) => r.padrao.test(descricao));
  if (regra) return { chave: regra.chave, descricao: regra.descricao };
  const chave = semAcento(descricao).toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return { chave, descricao: descricao.trim() };
}

/** Normaliza a unidade (t vira kg) e converte quantidade e custo unitário junto. */
export function normalizarUnidade(
  unidade: string,
  quantidade: number,
  custoUnitario: number | null,
): { unidade: string; quantidade: number; custoUnitario: number | null } {
  const u = semAcento(unidade).toLowerCase().replace(/\s+/g, "");
  if (u === "t" || u === "ton") {
    return {
      unidade: "kg",
      quantidade: quantidade * 1000,
      custoUnitario: custoUnitario === null ? null : custoUnitario / 1000,
    };
  }
  const mapa: Record<string, string> = {
    m3: "m³",
    "m³": "m³",
    m2: "m²",
    "m²": "m²",
    m: "m",
    ml: "m",
    kg: "kg",
    un: "un",
    und: "un",
    pc: "un",
  };
  return { unidade: mapa[u] ?? unidade, quantidade, custoUnitario };
}

/** O mesmo id que `Obra.id` tem no Planejar: o número da obra ou `comum:<versão>` na obra-modelo. */
export function idDaReferencia(r: ReferenciaDoIndicador): string {
  return r.origem === "comum" ? `comum:${r.modelo_versao_id}` : String(r.obra_id);
}

/** Indicador da obra no serviço ou o motivo de ela não entrar. Nulo quando o serviço não tem indicador. */
export function indicadorDaObra(
  indicador: IndicadorHistorico,
  obraId: string,
): { valor: number; motivo: null } | { valor: null; motivo: string } | null {
  const usada = indicador.obras_usadas.find((u) => idDaReferencia(u) === obraId);
  if (usada) return { valor: Number(usada.indicador), motivo: null };
  const fora = indicador.obras_sem_denominador.find((u) => idDaReferencia(u) === obraId);
  return fora ? { valor: null, motivo: fora.motivo } : null;
}

/**
 * Agrupa por material (descrição normalizada + unidade normalizada) e calcula as estatísticas.
 * Itens com unidades diferentes depois da normalização ficam em grupos separados.
 */
export function agregarMateriais(obras: Obra[]): Material[] {
  const grupos = new Map<string, { chave: string; descricao: string; unidade: string; usos: UsoMaterial[] }>();

  for (const obra of obras) {
    for (const item of obra.itens) {
      const { chave, descricao } = normalizarDescricao(item.descricao);
      const norm = normalizarUnidade(item.unidade, item.quantidade, item.custoUnitario);
      const id = `${chave}|${norm.unidade}`;
      let grupo = grupos.get(id);
      if (!grupo) {
        grupo = { chave: id, descricao, unidade: norm.unidade, usos: [] };
        grupos.set(id, grupo);
      }
      grupo.usos.push({
        obraId: obra.id,
        obraNome: obra.nome,
        ano: obra.ano,
        quantidade: norm.quantidade,
        custoUnitario: norm.custoUnitario,
        descricaoOriginal: item.descricao,
        unidadeOriginal: item.unidade,
        origem: item.origem,
      });
    }
  }

  const materiais: Material[] = [];
  for (const g of grupos.values()) {
    const custos = g.usos.flatMap((u) => (u.custoUnitario === null ? [] : [u.custoUnitario]));
    materiais.push({
      ...g,
      quantidade: resumir(
        g.usos.map((u) => u.quantidade),
        2,
      )!,
      custo: resumir(custos, 2),
    });
  }
  // Materiais presentes em mais obras primeiro.
  return materiais.sort((a, b) => b.usos.length - a.usos.length || a.descricao.localeCompare(b.descricao));
}
