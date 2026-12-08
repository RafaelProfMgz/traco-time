import { randomUUID } from "node:crypto";
import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import {
  custoFixo, planejarEdicaoItem, planejarEdicaoOrcamento, prefixoDoCodigo, proximoCodigo, quantidadeFixa,
  similaridadeFracao, totalDoRascunho, totalRecalculado, TotalForaDoLimite,
  type ItemAtual, type ItemEdicao, type ItemManual, type MudancasItem, type MudancasOrcamento, type OrcamentoAtual,
  type OrcamentoEdicao, type OrcamentoNovo,
} from "../domain/orcamento";
import { linhasDoServico, type CalculoVinculavel, type OrigemDeLinhaCalculada } from "../domain/revisao";
import type { SessaoEmpresa } from "./precos.service";

export type Leitura<T> = { ok: true; valor: T } | { ok: false; detail: object[] };

export interface ItemParaGravar {
  id: string;
  ordem: number;
  descricao: string;
  unidade: string;
  quantidade: string;
  custo_unitario: string | null;
  estatistica: string;
  estatistica_custo: string | null;
  ajustado: boolean;
  n_obras: number | null;
  planejamento?: OrigemDeLinhaCalculada;
}

export interface OrcamentosTransacao {
  criacaoPelaChave?(usuario: string, chave: string): Promise<{ id: string; codigo: string } | undefined>;
  planejamento?(registro: string, geracao?: string): Promise<{ calculo: CalculoVinculavel | null } | undefined>;
  vincularPlanejamento?(orcamentoId: string, registro: string, geracao?: string): Promise<void>;
  proximoCodigo(prefixo: string): Promise<number>;
  obrasDaEmpresa(ids: number[]): Promise<number[]>;
  origensConsultaveis(ids: number[]): Promise<number[]>;
  inserirOrcamento(dados: {
    codigo: string; titulo: string; pedido_texto: string; pedido_md: string | null; total: string | null; usuarioId: string; chave?: string;
  }): Promise<string>;
  inserirItens(orcamentoId: string, itens: ItemParaGravar[]): Promise<void>;
  inserirOrigens(origens: { item: string; origem: number }[]): Promise<void>;
  inserirReferencias(orcamentoId: string, referencias: { obra_id: number; similaridade: string }[]): Promise<void>;
  /** Ids, entre os pedidos, de versões do catálogo comum que existem e estão publicadas. */
  modelosPublicados(ids: number[]): Promise<number[]>;
  inserirReferenciasComuns(orcamentoId: string, referencias: { modelo_versao_id: number; similaridade: string }[]): Promise<void>;
  bloquearOrcamento(id: string): Promise<OrcamentoAtual | undefined>;
  atualizarOrcamento(id: string, mudancas: MudancasOrcamento): Promise<void>;
  item(orcamentoId: string, itemId: string): Promise<ItemAtual | undefined>;
  ultimaOrdem(orcamentoId: string): Promise<number>;
  atualizarItem(itemId: string, mudancas: MudancasItem): Promise<void>;
  removerItem(itemId: string): Promise<void>;
  somaDosItens(orcamentoId: string): Promise<{ soma: string | null; comCusto: number }>;
  gravarTotal(orcamentoId: string, total: string | null): Promise<void>;
  salvarPonto(): Promise<void>;
  voltarAoPonto(): Promise<void>;
  ficha(id: string): Promise<object>;
}

export interface OrcamentosRepositorio {
  transacao<T>(
    ator: Ator, empresa: string | undefined, permissao: string,
    executar: (tx: OrcamentosTransacao, sessao: SessaoEmpresa) => Promise<T>,
  ): Promise<T>;
}

/** `invalido`: 422 com a lista do Pydantic. `interno`: o legado responde 500 (total não cabe em `numeric(16, 2)`). */
export type Resposta<T> = { ok: T } | { invalido: object[] } | { interno: true };

const PERMISSAO = "orcamento:criar";
const MINIMO_INT64 = -(2n ** 63n);
const MAXIMO_INT64 = 2n ** 63n - 1n;
const cabeEmInt64 = (valor: number) => BigInt(valor) >= MINIMO_INT64 && BigInt(valor) <= MAXIMO_INT64;

export class OrcamentosService {
  constructor(
    private readonly repositorio: OrcamentosRepositorio,
    private readonly agora: () => Date = () => new Date(),
    private readonly novoId: () => string = randomUUID,
  ) {}

  criar(ator: Ator, empresa: string | undefined, ler: () => Leitura<OrcamentoNovo>) {
    return this.executar(ator, empresa, ler, async (tx, sessao, dados) => {
      if (dados.chave_idempotencia) {
        const existente = await tx.criacaoPelaChave!(sessao.usuarioId, dados.chave_idempotencia);
        if (existente) return existente;
      }
      const registro = dados.pedido_registro_id;
      const planejamento = registro ? await tx.planejamento!(registro, dados.geracao_id) : undefined;
      if (registro && !planejamento) throw new ErroAcesso(404, "Pedido ou cálculo não encontrado nesta empresa");
      const calculados = planejamento?.calculo?.servicos.flatMap(linhasDoServico) ?? [];
      const verPrecos = sessao.permissoes.includes("preco:ver");
      const obras = [...new Set(dados.referencias.map(({ obra_id }) => obra_id))];
      if (obras.length && (await tx.obrasDaEmpresa(obras)).length !== obras.length) {
        throw new ErroAcesso(400, "Obra de referência não encontrada nesta empresa");
      }
      const modelos = [...new Set(dados.referencias_comuns.map(({ modelo_versao_id }) => modelo_versao_id))];
      if (modelos.length && (await tx.modelosPublicados(modelos)).length !== modelos.length) {
        throw new ErroAcesso(400, "Obra-modelo não encontrada no catálogo ou retirada");
      }
      const origens = [...new Set(dados.itens.flatMap((item) => item.origens))];
      if (origens.length) {
        const validas = origens.filter(cabeEmInt64);
        if (validas.length !== origens.length || (await tx.origensConsultaveis(validas)).length !== origens.length) {
          throw new ErroAcesso(400, "Item de origem não encontrado ou ainda não revisado");
        }
      }
      const itens = dados.itens
        .map((item) => ({ ...item, id: this.novoId(), custo_unitario: verPrecos ? item.custo_unitario : null }));
      const total = totalDoRascunho([...itens, ...calculados.map((l) => ({ ...l, custo_calculado: l.planejamento.custo }))], true);
      const prefixo = prefixoDoCodigo(this.agora());
      const codigo = proximoCodigo(prefixo, await tx.proximoCodigo(prefixo));
      const id = await tx.inserirOrcamento({
        codigo, titulo: dados.titulo, pedido_texto: dados.pedido_texto, pedido_md: dados.pedido_md, total,
        usuarioId: sessao.usuarioId,
        ...(dados.chave_idempotencia && { chave: dados.chave_idempotencia }),
      });
      const itensHistoricos = itens.map((item, indice): ItemParaGravar => ({
        id: item.id,
        ordem: indice + 1,
        descricao: item.descricao,
        unidade: item.unidade,
        quantidade: quantidadeFixa(item.quantidade),
        custo_unitario: custoFixo(item.custo_unitario),
        estatistica: item.estatistica_quantidade,
        estatistica_custo: item.custo_unitario !== null ? item.estatistica_custo : null,
        ajustado: item.ajustado,
        n_obras: item.n_obras,
      }));
      const itensCalculados = calculados.map((item, indice): ItemParaGravar => ({
        ...item, id: this.novoId(), ordem: itensHistoricos.length + indice + 1,
        estatistica: "manual", estatistica_custo: null, ajustado: false, n_obras: null,
      }));
      if (registro) await tx.vincularPlanejamento!(id, registro, dados.geracao_id);
      await tx.inserirItens(id, [...itensHistoricos, ...itensCalculados]);
      await tx.inserirOrigens(itens.flatMap((item) => [...new Set(item.origens)].sort((a, b) => a - b)
        .map((origem) => ({ item: item.id, origem }))));
      const referencias = [...new Map(dados.referencias.map((r) => [r.obra_id, r])).values()];
      await tx.inserirReferencias(id, referencias.map((r) => ({
        obra_id: r.obra_id, similaridade: similaridadeFracao(r.similaridade),
      })));
      const comuns = [...new Map(dados.referencias_comuns.map((r) => [r.modelo_versao_id, r])).values()];
      await tx.inserirReferenciasComuns(id, comuns.map((r) => ({
        modelo_versao_id: r.modelo_versao_id, similaridade: similaridadeFracao(r.similaridade),
      })));
      return { id, codigo };
    });
  }

  editar(ator: Ator, empresa: string | undefined, ler: () => Leitura<{ id: string; dados: OrcamentoEdicao }>) {
    return this.executar(ator, empresa, ler, async (tx, sessao, { id, dados }) => {
      const atual = await this.orcamento(tx, id);
      const mudancas = planejarEdicaoOrcamento(atual, dados, sessao.usuarioId);
      if (Object.keys(mudancas).length) await tx.atualizarOrcamento(id, mudancas);
      return tx.ficha(id);
    });
  }

  adicionarItem(ator: Ator, empresa: string | undefined, ler: () => Leitura<{ id: string; dados: ItemManual }>) {
    return this.executar(ator, empresa, ler, async (tx, sessao, { id, dados }) => {
      await this.orcamento(tx, id);
      if (dados.custo_unitario !== null && !sessao.permissoes.includes("preco:ver")) {
        throw new ErroAcesso(403, "Sem permissão para informar custos");
      }
      const custo = custoFixo(dados.custo_unitario);
      await tx.inserirItens(id, [{
        id: this.novoId(),
        ordem: (await tx.ultimaOrdem(id)) + 1,
        descricao: dados.descricao,
        unidade: dados.unidade,
        quantidade: quantidadeFixa(dados.quantidade),
        custo_unitario: custo,
        estatistica: "manual",
        estatistica_custo: custo === null ? null : "manual",
        ajustado: false,
        n_obras: null,
      }]);
      await this.recalcular(tx, id);
      return tx.ficha(id);
    });
  }

  editarItem(
    ator: Ator, empresa: string | undefined, ler: () => Leitura<{ id: string; item: string; dados: ItemEdicao }>,
  ) {
    return this.executar(ator, empresa, ler, async (tx, sessao, { id, item, dados }) => {
      await this.orcamento(tx, id);
      const atual = await this.itemDoOrcamento(tx, id, item);
      this.exigirItemEditavel(atual);
      const mudancas = planejarEdicaoItem(atual, dados, sessao.permissoes.includes("preco:ver"));
      if (Object.keys(mudancas).length) await tx.atualizarItem(item, mudancas);
      await this.recalcular(tx, id);
      return tx.ficha(id);
    });
  }

  removerItem(ator: Ator, empresa: string | undefined, ler: () => Leitura<{ id: string; item: string }>) {
    return this.executar(ator, empresa, ler, async (tx, _sessao, { id, item }) => {
      await this.orcamento(tx, id);
      this.exigirItemEditavel(await this.itemDoOrcamento(tx, id, item));
      await tx.removerItem(item);
      await this.recalcular(tx, id);
    });
  }

  private executar<D, R>(
    ator: Ator, empresa: string | undefined, ler: () => Leitura<D>,
    corpo: (tx: OrcamentosTransacao, sessao: SessaoEmpresa, dados: D) => Promise<R>,
  ): Promise<Resposta<R>> {
    return this.repositorio.transacao(ator, empresa, PERMISSAO, async (tx, sessao): Promise<Resposta<R>> => {
      const lido = ler();
      if (!lido.ok) return { invalido: lido.detail };
      await tx.salvarPonto();
      try {
        return { ok: await corpo(tx, sessao, lido.valor) };
      } catch (erro) {
        if (!(erro instanceof TotalForaDoLimite)) throw erro;
        await tx.voltarAoPonto();
        return { interno: true };
      }
    });
  }

  private async orcamento(tx: OrcamentosTransacao, id: string) {
    const orcamento = await tx.bloquearOrcamento(id);
    if (!orcamento) throw new ErroAcesso(404, "Orçamento não encontrado");
    return orcamento;
  }

  private async itemDoOrcamento(tx: OrcamentosTransacao, id: string, item: string) {
    const atual = await tx.item(id, item);
    if (!atual) throw new ErroAcesso(404, "Item não encontrado neste orçamento");
    return atual;
  }

  private exigirItemEditavel(item: ItemAtual) {
    if (item.servico_calculado) throw new ErroAcesso(409, "Revise a medida ou o ajuste do serviço no Planejar antes de recalcular");
  }

  private async recalcular(tx: OrcamentosTransacao, id: string) {
    const { soma, comCusto } = await tx.somaDosItens(id);
    await tx.gravarTotal(id, totalRecalculado(soma, comCusto));
  }
}
