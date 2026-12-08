import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { TotalForaDoLimite } from "../domain/orcamento";
import {
  fecharRevisao, paraLeitor,
  type Cobertura, type EstadoRevisao, type Fechamento, type LinhaDoRascunho, type RevisaoGravada, type RevisaoOrcamento,
  type CalculoVinculavel, type ServicoEmitido,
} from "../domain/revisao";
import type { Leitura } from "./orcamentos.service";
import type { SessaoEmpresa } from "./precos.service";

export interface PedidoDeRevisao {
  chave_idempotencia: string;
  estado: EstadoRevisao;
  escopo: string | null;
  exclusoes: string | null;
  premissas: string | null;
  bdi_pct: string | null;
  data_base: string | null;
  servicos: ServicoEmitido[];
  rascunho_versao: string | null;
}

export interface RevisaoParaGravar extends Fechamento {
  numero: number;
  chave_idempotencia: string;
  estado: EstadoRevisao;
  orcamento_codigo: string;
  titulo: string;
  responsavel: { id: string; nome: string | null };
  data_base: string | null;
  escopo: string | null;
  exclusoes: string | null;
  premissas: string | null;
  rascunho_versao: string;
  bdi_pct: string | null;
  servicos: ServicoEmitido[];
}

export interface ResumoGravado {
  id: string;
  numero: number;
  estado: EstadoRevisao;
  criada_em: string;
  responsavel: { id: string; nome: string | null };
  data_base: string | null;
  cobertura: Cobertura;
  custo_direto: string | null;
  custo_direto_conhecido: string | null;
  bdi_pct: string | null;
  preco_final: string | null;
  n_pendencias: number;
}

export type ResumoDaRevisao = ResumoGravado & { pode_ver_precos: boolean };

export interface RevisoesTransacao {
  /** Trava o orçamento até o fim da transação (emissões do mesmo orçamento em fila). `undefined` fora da empresa. */
  bloquearOrcamento(id: string): Promise<{ codigo: string; titulo: string } | undefined>;
  orcamentoExiste(id: string): Promise<boolean>;
  numeroDaChave(orcamentoId: string, chave: string): Promise<number | null>;
  versaoDoRascunho(orcamentoId: string): Promise<string>;
  /** Linhas na ordem do rascunho, com o custo gravado (sem a máscara de preço) e os itens de planilha de origem. */
  linhasDoRascunho(orcamentoId: string): Promise<LinhaDoRascunho[]>;
  calculoDoRascunho?(orcamentoId: string): Promise<CalculoVinculavel | null>;
  proximoNumero(orcamentoId: string): Promise<number>;
  nomeDoUsuario(id: string): Promise<string | null>;
  inserir(orcamentoId: string, revisao: RevisaoParaGravar): Promise<void>;
  revisao(orcamentoId: string, numero: number): Promise<RevisaoGravada | undefined>;
  resumos(orcamentoId: string): Promise<ResumoGravado[]>;
}

export interface RevisoesRepositorio {
  transacao<T>(
    ator: Ator, empresa: string | undefined, permissao: string,
    executar: (tx: RevisoesTransacao, sessao: SessaoEmpresa) => Promise<T>,
  ): Promise<T>;
}

export type Lida<T> = { ok: T } | { invalido: object[] };

export type Emissao =
  | { criada: RevisaoOrcamento } | { repetida: RevisaoOrcamento } | { invalido: object[] } | { interno: true };

const EMITIR = "orcamento:criar";
const LER = "orcamento:ver";
export const EXPORTAR = "orcamento:exportar";

const leitor = (sessao: SessaoEmpresa) =>
  (revisao: RevisaoGravada) => paraLeitor(revisao, sessao.permissoes.includes("preco:ver"), sessao.permissoes.includes("projeto:ver"));

export class RevisoesService {
  constructor(private readonly repositorio: RevisoesRepositorio) {}

  /**
   * Grava a revisão seguinte a partir do rascunho atual, numa transação. A mesma chave devolve a revisão já gravada
   * (`repetida`), mesmo que o rascunho tenha mudado depois. `rascunho_versao` diferente da atual dá 409.
   */
  emitir(ator: Ator, empresa: string | undefined, ler: () => Leitura<{ id: string; dados: PedidoDeRevisao }>): Promise<Emissao> {
    return this.repositorio.transacao(ator, empresa, EMITIR, async (tx, sessao): Promise<Emissao> => {
      const lido = ler();
      if (!lido.ok) return { invalido: lido.detail };
      const { id, dados } = lido.valor;
      const orcamento = await tx.bloquearOrcamento(id);
      if (!orcamento) throw new ErroAcesso(404, "Orçamento não encontrado");
      const paraOLeitor = leitor(sessao);
      const existente = await tx.numeroDaChave(id, dados.chave_idempotencia);
      if (existente !== null) return { repetida: paraOLeitor((await tx.revisao(id, existente))!) };
      const versao = await tx.versaoDoRascunho(id);
      if (dados.rascunho_versao !== null && dados.rascunho_versao !== versao) {
        throw new ErroAcesso(409, "O rascunho mudou desde a última leitura: recarregue o orçamento e confira antes de emitir a revisão");
      }
      const calculo = await tx.calculoDoRascunho?.(id);
      const servicos = calculo?.servicos ?? [];
      let fechamento: Fechamento;
      try {
        fechamento = fecharRevisao(await tx.linhasDoRascunho(id), dados.bdi_pct, servicos);
      } catch (erro) {
        if (erro instanceof TotalForaDoLimite) return { interno: true };
        throw erro;
      }
      const numero = await tx.proximoNumero(id);
      await tx.inserir(id, {
        ...fechamento, numero, chave_idempotencia: dados.chave_idempotencia, estado: dados.estado,
        orcamento_codigo: orcamento.codigo, titulo: orcamento.titulo,
        responsavel: { id: sessao.usuarioId, nome: await tx.nomeDoUsuario(sessao.usuarioId) },
        data_base: calculo?.data_base ?? dados.data_base, escopo: dados.escopo, exclusoes: dados.exclusoes, premissas: dados.premissas,
        rascunho_versao: versao, bdi_pct: dados.bdi_pct, servicos,
      });
      return { criada: paraOLeitor((await tx.revisao(id, numero))!) };
    });
  }

  /** Revisões do orçamento, da mais nova para a mais antiga. Exige `orcamento:ver`. */
  listar(ator: Ator, empresa: string | undefined, ler: () => Leitura<string>) {
    return this.repositorio.transacao(ator, empresa, LER, async (tx, sessao): Promise<Lida<ResumoDaRevisao[]>> => {
      const lido = ler();
      if (!lido.ok) return { invalido: lido.detail };
      if (!(await tx.orcamentoExiste(lido.valor))) throw new ErroAcesso(404, "Orçamento não encontrado");
      const precos = sessao.permissoes.includes("preco:ver");
      return {
        ok: (await tx.resumos(lido.valor)).map((resumo): ResumoDaRevisao => ({
          ...resumo, ...(!precos && { custo_direto: null, custo_direto_conhecido: null, preco_final: null }), pode_ver_precos: precos,
        })),
      };
    });
  }

  /** A revisão gravada, com a máscara de preço do leitor. Exige `orcamento:ver` (ou a permissão indicada). */
  obter(ator: Ator, empresa: string | undefined, ler: () => Leitura<{ id: string; numero: number }>, permissao = LER) {
    return this.repositorio.transacao(ator, empresa, permissao, async (tx, sessao): Promise<Lida<RevisaoOrcamento>> => {
      const lido = ler();
      if (!lido.ok) return { invalido: lido.detail };
      const revisao = await tx.revisao(lido.valor.id, lido.valor.numero);
      if (!revisao) throw new ErroAcesso(404, "Revisão não encontrada neste orçamento");
      return { ok: leitor(sessao)(revisao) };
    });
  }
}
