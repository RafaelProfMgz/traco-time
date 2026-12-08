import { FONTES_PADRAO, fontesDaPolitica, type FontePreco } from "./preco-por-linha";

export interface FornecedorPreferido {
  id: string;
  /** `null` para quem não tem `fornecedor:ver`. */
  razao_social: string | null;
  ativo: boolean;
}

/** Política de preço da empresa como o resolvedor a aplica quando o pedido não traz `fontes` nem `fornecedores`. */
export interface PoliticaDaEmpresa {
  fontes: FontePreco[];
  fornecedor_preferido: FornecedorPreferido | null;
  /** Verdadeiro quando a empresa não salvou política: vale a ordem padrão. */
  padrao: boolean;
  atualizada_em: string | null;
}

export interface NovaPolitica {
  fontes: string[];
  fornecedor_preferido_id: string | null;
}

export const politicaPadrao = (): PoliticaDaEmpresa =>
  ({ fontes: [...FONTES_PADRAO], fornecedor_preferido: null, padrao: true, atualizada_em: null });

/** Sem `fornecedor:ver`, o leitor sabe que há preferido e se está ativo, mas não quem é. */
export function politicaParaLeitor(politica: PoliticaDaEmpresa, verFornecedores: boolean): PoliticaDaEmpresa {
  const preferido = politica.fornecedor_preferido;
  if (verFornecedores || !preferido) return politica;
  return { ...politica, fornecedor_preferido: { ...preferido, razao_social: null } };
}

/** Fontes válidas e sem repetição; o fornecedor preferido só vale com a fonte `fornecedor` habilitada. */
export function validarPolitica(nova: NovaPolitica): { fontes: FontePreco[] } | { invalido: string } {
  let fontes: FontePreco[];
  try {
    fontes = fontesDaPolitica({ fontes: nova.fontes as FontePreco[] });
  } catch (erro) {
    if (erro instanceof RangeError) return { invalido: erro.message };
    throw erro;
  }
  if (!fontes.length) return { invalido: "habilite ao menos uma fonte de preço" };
  if (nova.fornecedor_preferido_id !== null && !fontes.includes("fornecedor")) {
    return { invalido: "o fornecedor preferido exige a fonte fornecedor habilitada" };
  }
  return { fontes };
}
