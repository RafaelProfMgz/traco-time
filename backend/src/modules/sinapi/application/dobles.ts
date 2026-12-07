import type { Composicao, Criterio, Insumo, ItemComposicao, Referencia, Regime, TipoSinapi, Uf } from "../domain/sinapi";
import type { ChaveReferencia, SinapiDados } from "./portas";

export interface ReferenciaFalsa {
  referencia: Referencia;
  insumos: Insumo[];
  composicoes: (Composicao & { itens?: ItemComposicao[] })[];
}

/** Base SINAPI em memória: cada item só volta na referência (UF, mês, regime) em que foi gravado. */
export class SinapiFalso implements SinapiDados {
  readonly consultas: {
    chave: ChaveReferencia; tipo?: TipoSinapi; criterio?: Criterio; limite?: number; codigo?: string; codigos?: string[];
  }[] = [];
  constructor(readonly referencias: ReferenciaFalsa[]) {}

  async referencia(uf: Uf, regime: Regime, mes: string | null) {
    const candidatas = this.referencias
      .map((r) => r.referencia)
      .filter((r) => r.uf === uf && r.regime === regime && (mes === null || r.mes === mes))
      .sort((a, b) => (a.mes < b.mes ? 1 : -1));
    return candidatas[0] ?? null;
  }

  async referenciaAte(uf: Uf, regime: Regime, ate: string) {
    const candidatas = this.referencias
      .map((r) => r.referencia)
      .filter((r) => r.uf === uf && r.regime === regime && r.mes <= ate)
      .sort((a, b) => (a.mes < b.mes ? 1 : -1));
    return candidatas[0] ?? null;
  }

  async porCodigos(chave: ChaveReferencia, codigos: string[]) {
    this.consultas.push({ chave, codigos });
    const ref = this.achar(chave);
    return [...ref.insumos, ...ref.composicoes.map((c) => this.semItens(c))].filter((item) => codigos.includes(item.codigo));
  }

  async buscar(chave: ChaveReferencia, tipo: TipoSinapi, criterio: Criterio, limite: number) {
    this.consultas.push({ chave, tipo, criterio, limite });
    const ref = this.achar(chave);
    const itens = tipo === "insumo" ? ref.insumos : ref.composicoes.map((c) => this.semItens(c));
    return itens
      .filter((item) => "codigo" in criterio
        ? item.codigo === criterio.codigo
        : criterio.termos.every((t) => item.descricao.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes(t)))
      .slice(0, limite);
  }

  async composicao(chave: ChaveReferencia, codigo: string) {
    this.consultas.push({ chave, codigo });
    const achada = this.achar(chave).composicoes.find((c) => c.codigo === codigo);
    if (!achada) return null;
    const { itens, ...composicao } = achada;
    return { composicao, itens: itens ?? [] };
  }

  private semItens(c: ReferenciaFalsa["composicoes"][number]): Composicao {
    const { tipo, codigo, descricao, unidade, grupo, situacao, custo, percentual_as } = c;
    return { tipo, codigo, descricao, unidade, grupo, situacao, custo, percentual_as };
  }

  private achar({ uf, regime, mes }: ChaveReferencia): ReferenciaFalsa {
    const ref = this.referencias.find((r) => r.referencia.uf === uf && r.referencia.regime === regime && r.referencia.mes === mes);
    if (!ref) throw new Error(`referência ${uf} ${mes} ${regime} não gravada`);
    return ref;
  }
}

export const referencia = (extra: Partial<Referencia> = {}): Referencia => ({
  uf: "MT", mes: "2026-08", regime: "nao_desonerado", arquivo: "SINAPI_Referencia_ficticia.xlsx",
  importado_em: "2026-09-15T12:00:00.000Z", ...extra,
});

export const insumo = (codigo: string, descricao: string, preco: string | null): Insumo => ({
  tipo: "insumo", codigo, descricao, unidade: "UN", classificacao: "MATERIAL", origem_preco: "C", preco,
});

export const composicao = (codigo: string, descricao: string, custo: string | null, itens: ItemComposicao[] = []) => ({
  tipo: "composicao" as const, codigo, descricao, unidade: "M2", grupo: "GRUPO FICTICIO", situacao: "ATIVA", custo,
  percentual_as: "0.000000", itens,
});
