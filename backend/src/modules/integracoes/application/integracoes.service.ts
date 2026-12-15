import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { CATALOGO, definicao, validarConfiguracao, type ConfiguracaoIntegracao, type DefinicaoIntegracao } from "../domain/catalogo";

export const PERMISSAO_GERENCIAR_INTEGRACOES = "empresa:editar";

export type EstadoIntegracao = DefinicaoIntegracao["padrao"] & {
  atualizado_em: string | null;
  atualizado_por_nome: string | null;
};
export type Integracao = DefinicaoIntegracao & EstadoIntegracao;

export interface IntegracoesTransacao {
  listar(): Promise<(EstadoIntegracao & { integracao_id: string })[]>;
  gravar(def: DefinicaoIntegracao, estado: DefinicaoIntegracao["padrao"]): Promise<EstadoIntegracao>;
}

export interface IntegracoesRepositorio {
  transacao<T>(ator: Ator, empresa: string | undefined, permissao: string | undefined,
    executar: (tx: IntegracoesTransacao, permissoes: string[]) => Promise<T>): Promise<T>;
}

function registro(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function estadoPadrao(def: DefinicaoIntegracao): EstadoIntegracao {
  return { ...def.padrao, atualizado_em: null, atualizado_por_nome: null };
}

export class IntegracoesService {
  constructor(private readonly repositorio: IntegracoesRepositorio) {}

  obter(ator: Ator, empresa: string | undefined) {
    return this.repositorio.transacao(ator, empresa, undefined, async (tx, permissoes) => {
      const salvas = await tx.listar();
      const estados = new Map(salvas.map(({ integracao_id, ...estado }) => [integracao_id, estado]));
      const integracoes: Integracao[] = CATALOGO.map((def) => ({
        ...def, ...(def.situacao === "disponivel" && estados.get(def.id) || estadoPadrao(def)),
      }));
      return { integracoes, pode_gerenciar: permissoes.includes(PERMISSAO_GERENCIAR_INTEGRACOES) };
    });
  }

  gravar(ator: Ator, empresa: string | undefined, id: string, corpo: unknown) {
    return this.repositorio.transacao(ator, empresa, PERMISSAO_GERENCIAR_INTEGRACOES, async (tx) => {
      const def = definicao(id);
      if (!def) throw new ErroAcesso(404, "Integração não encontrada.");
      if (def.situacao === "em_desenvolvimento") throw new ErroAcesso(409, "Esta integração ainda está em desenvolvimento.");

      const { ativa, configuracao } = registro(corpo) ? corpo : {};
      if (typeof ativa !== "boolean" || !registro(configuracao)) {
        const invalido = {
          ...(typeof ativa !== "boolean" && { ativa: "Informe um valor booleano." }),
          ...(!registro(configuracao) && { configuracao: "Informe um objeto de configuração." }),
        };
        return { invalido };
      }

      const invalido = validarConfiguracao(def, configuracao);
      if (Object.keys(invalido).length) return { invalido };

      const campos: ConfiguracaoIntegracao = Object.fromEntries(def.campos.map(({ chave }) => {
        const valor = configuracao[chave] as string | boolean | null | undefined;
        return [chave, typeof valor === "string" && !valor.trim() ? null : valor ?? null];
      }));
      const estado = await tx.gravar(def, { ativa, configuracao: campos });
      return { integracao: { ...def, ...estado } };
    });
  }
}
