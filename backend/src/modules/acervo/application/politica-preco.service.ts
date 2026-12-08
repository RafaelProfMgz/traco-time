import type { Ator } from "../../empresa/application/empresa.service";
import { politicaParaLeitor, validarPolitica, type NovaPolitica, type PoliticaDaEmpresa } from "../domain/politica-preco";
import type { FontePreco } from "../domain/preco-por-linha";
import type { SessaoEmpresa } from "./precos.service";

export const PERMISSAO_VER_POLITICA = "orcamento:ver";
export const PERMISSAO_GRAVAR_POLITICA = "empresa:editar";
export const PERMISSAO_VER_FORNECEDORES = "fornecedor:ver";

export interface PoliticaPrecoTransacao {
  ler(): Promise<PoliticaDaEmpresa>;
  /** Fornecedor com o id na empresa da transação, ativo ou não. */
  fornecedorExiste(id: string): Promise<boolean>;
  gravar(fontes: FontePreco[], fornecedorId: string | null, usuarioId: string): Promise<void>;
}

export interface PoliticaPrecoRepositorio {
  transacao<T>(
    ator: Ator, empresa: string | undefined, permissao: string,
    executar: (tx: PoliticaPrecoTransacao, sessao: SessaoEmpresa) => Promise<T>,
  ): Promise<T>;
}

export type GravacaoDaPolitica = { politica: PoliticaDaEmpresa } | { invalido: string };

export class PoliticaPrecoService {
  constructor(private readonly repositorio: PoliticaPrecoRepositorio) {}

  obter(ator: Ator, empresa: string | undefined) {
    return this.repositorio.transacao(ator, empresa, PERMISSAO_VER_POLITICA, async (tx, sessao) =>
      politicaParaLeitor(await tx.ler(), sessao.permissoes.includes(PERMISSAO_VER_FORNECEDORES)));
  }

  /** Substitui a política da empresa. Fornecedor de outra empresa responde como inexistente. */
  gravar(ator: Ator, empresa: string | undefined, nova: NovaPolitica): Promise<GravacaoDaPolitica> {
    return this.repositorio.transacao(ator, empresa, PERMISSAO_GRAVAR_POLITICA, async (tx, sessao) => {
      const validada = validarPolitica(nova);
      if ("invalido" in validada) return validada;
      const fornecedor = nova.fornecedor_preferido_id;
      if (fornecedor !== null && !(await tx.fornecedorExiste(fornecedor))) {
        return { invalido: "fornecedor preferido não encontrado nesta empresa" };
      }
      await tx.gravar(validada.fontes, fornecedor, sessao.usuarioId);
      return { politica: politicaParaLeitor(await tx.ler(), sessao.permissoes.includes(PERMISSAO_VER_FORNECEDORES)) };
    });
  }
}
