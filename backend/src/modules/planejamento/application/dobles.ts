import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import type { ContextoTecnico, Ferramenta, Mensagem, ValidarChaves } from "../domain/assistente";
import {
  BuscaIndisponivel, IaErro, RankingIndisponivel, RankingNaoFinito, type AtributosRanking, type CandidatoRanking,
  type CampoNumerico, type Chaves, type ModeloComum, type ObraReferencia, type ResultadoRanking,
} from "../domain/planejamento";
import { ErroFerramenta, type FiltroPreco, type ObraDoAcervo, type PrecoDeReferencia } from "../domain/ferramentas";
import {
  PrecosIndisponiveis, PrecosSemPermissao, type PrecoResolvido, type PrecosResolvidos,
} from "../domain/custos";
import { ComposicoesIndisponiveis, ComposicoesSemPermissao, FONTES_PADRAO_DE_PRECO, type Composicao } from "../domain/servicos";
import type {
  Acervo, Acesso, AvisoDoAnexo, Candidatos, Catalogo, ComposicoesPort, FiltroDeComposicoes, LeitorDeAnexo, ConversaOpcoes, ItensOrcados, ModeloLinguagem,
  ParametrosItens, PedidoDePrecosDoCalculo, PlanejamentoDados, PrecosPort, Ranking, ReferenciasDoIndicador,
} from "./portas";
import type { ObraParaIndicador } from "../domain/indicador-historico";

export const EMPRESA_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const EMPRESA_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
/** Chave de HMAC só dos testes de unidade. */
export const SEGREDO = "segredo-dos-testes-de-unidade-da-revisao";
export const ATOR: Ator = { uid: "uid-teste", usuario: { id: "11111111-1111-4111-8111-111111111111", email: "a@example.test", nome: null }, origem: {} };

/** Postgres em memória: cada obra pertence a uma empresa e só volta para ela, como sob o RLS. */
export class DadosFalsos implements PlanejamentoDados {
  readonly pedidos: { empresa: string; ids: number[] }[] = [];
  constructor(
    readonly obras: (ObraReferencia & { empresa: string })[],
    readonly permissoes: Record<string, string[]>,
    readonly tecnico = new Map<number, ContextoTecnico>(),
  ) {}

  async acessar(_: Ator, empresa: string | undefined, permissao: string): Promise<Acesso> {
    if (!empresa || !(empresa in this.permissoes)) throw new ErroAcesso(403, "Você não tem acesso a esta empresa");
    if (!this.permissoes[empresa].includes(permissao)) throw new ErroAcesso(403, "Sem permissão");
    return { empresa, permissoes: this.permissoes[empresa] };
  }

  async referencias(_: Ator, acesso: Acesso, ids: number[]) {
    this.pedidos.push({ empresa: acesso.empresa, ids });
    return this.obras.filter((o) => o.empresa === acesso.empresa && ids.includes(o.id))
      .sort((a, b) => (b.ano ?? -Infinity) - (a.ano ?? -Infinity) || a.id - b.id)
      .map((o) => {
        const obra: Partial<typeof o> = { ...o };
        delete obra.empresa;
        return obra as ObraReferencia;
      });
  }

  async tipologias(_: Ator, acesso: Acesso, limite: number) {
    return [...new Set(this.obras.filter((o) => o.empresa === acesso.empresa).map((o) => o.tipologia))].sort().slice(0, limite);
  }

  async contextoTecnico(_: Ator, acesso: Acesso, ids: number[]) {
    const daEmpresa = new Set(this.obras.filter((o) => o.empresa === acesso.empresa).map((o) => o.id));
    return new Map([...this.tecnico].filter(([id]) => ids.includes(id) && daEmpresa.has(id)));
  }
}

/** Índice de busca falso: devolve os ids de todas as obras da empresa pedida. */
export class CandidatosFalsos implements Candidatos {
  indisponivel = false;
  fator: number | null = null;
  readonly chamadas: { empresa: string; tipologia: string; medidas: Partial<Record<CampoNumerico, number>> }[] = [];
  constructor(private readonly porEmpresa: Record<string, number[]>) {}

  async selecionar(empresa: string, tipologia: string, medidas: Partial<Record<CampoNumerico, number>>) {
    this.chamadas.push({ empresa, tipologia, medidas });
    if (this.indisponivel) throw new BuscaIndisponivel();
    return { ids: this.porEmpresa[empresa] ?? [], fatorFaixa: this.fator };
  }
}

/** Catálogo comum falso: as mesmas versões para qualquer empresa, filtradas pela tipologia. */
export class CatalogoFalso implements Catalogo {
  indisponivel = false;
  falha?: Error;
  readonly chamadas: { empresa: string; tipologia: string; limite: number }[] = [];
  constructor(readonly modelosDoCatalogo: ModeloComum[] = []) {}

  async modelos(_: Ator, acesso: Acesso, tipologia: string, limite: number) {
    this.chamadas.push({ empresa: acesso.empresa, tipologia, limite });
    if (this.indisponivel) throw new BuscaIndisponivel("catálogo fora do ar");
    if (this.falha) throw this.falha;
    return this.modelosDoCatalogo.filter((m) => m.tipologia.toLowerCase() === tipologia.toLowerCase()).slice(0, limite);
  }
}

/** Serviço de ranking falso: devolve a resposta programada ou falha como o serviço real. */
export class RankingFalso implements Ranking {
  falha?: "indisponivel" | "nao-finito";
  readonly chamadas: { chaves: AtributosRanking; candidatos: CandidatoRanking[] }[] = [];
  constructor(public responder: (chaves: AtributosRanking, candidatos: CandidatoRanking[]) => ResultadoRanking[] = () => []) {}

  async ranquear(chaves: AtributosRanking, candidatos: CandidatoRanking[]) {
    this.chamadas.push({ chaves, candidatos });
    if (this.falha === "indisponivel") throw new RankingIndisponivel("fora do ar");
    if (this.falha === "nao-finito") throw new RankingNaoFinito();
    return this.responder(chaves, candidatos);
  }
}

export type Resposta = { mensagem: Mensagem; parada: string | undefined } | Error;
/** Resposta calculada a partir do que o modelo recebeu, para simular a leitura do pedido. */
export type RespostaCalculada = (mensagens: Mensagem[]) => Resposta;

/** Bedrock falso: responde em ordem, e lança `IaErro` quando a fila acaba ou o item é um erro. */
export class ModeloFalso implements ModeloLinguagem {
  readonly chamadas: { sistema: string; mensagens: Mensagem[]; ferramentas?: Ferramenta[]; opcoes: ConversaOpcoes }[] = [];
  constructor(readonly respostas: (Resposta | RespostaCalculada)[] = []) {}

  async conversar(sistema: string, mensagens: Mensagem[], ferramentas: Ferramenta[] | undefined, opcoes: ConversaOpcoes) {
    this.chamadas.push({ sistema, mensagens: structuredClone(mensagens), ferramentas, opcoes });
    const item = this.respostas.shift();
    const proxima = typeof item === "function" ? item(structuredClone(mensagens)) : item;
    if (!proxima) throw new IaErro("Bedrock indisponível");
    if (proxima instanceof Error) throw proxima;
    return proxima;
  }
}

export class ItensFalsos implements ItensOrcados {
  indisponivel = false;
  readonly chamadas: { acesso: Acesso; parametros: ParametrosItens }[] = [];

  async buscar(_: Ator, acesso: Acesso, parametros: ParametrosItens) {
    this.chamadas.push({ acesso, parametros });
    if (this.indisponivel) throw new BuscaIndisponivel();
    return {
      itens: [{ descricao: "Concreto fck 30", unidade: "m³", quantidade: "120.5000", obra_nome: "Obra 1", nome_arquivo: "orc.xlsx" }],
      fator_faixa: 1.5,
      fornecedores: null,
    };
  }
}

const VAZIAS: Omit<Chaves, "tipologia"> = { area: null, capacidade: null, comprimento: null, largura: null, altura: null, fundacao: null, uf: null };

/** Validador simples para os testes do serviço; o real (regras do Pydantic) é testado na camada HTTP. */
export const validarChavesFalso: ValidarChaves = async (dados) => {
  const campos: string[] = [];
  if (typeof dados.tipologia !== "string" || !dados.tipologia || [...dados.tipologia].length > 80) campos.push("tipologia");
  for (const campo of ["area", "capacidade", "comprimento", "largura", "altura"]) {
    if (campo in dados && !(typeof dados[campo] === "number" && (dados[campo] as number) >= 0)) campos.push(campo);
  }
  if ("uf" in dados && !(typeof dados.uf === "string" && /^[A-Z]{2}$/.test(dados.uf))) campos.push("uf");
  if (campos.length) return { ok: false, campos };
  const chaves: Chaves = { ...VAZIAS, tipologia: dados.tipologia as string };
  for (const campo of ["area", "capacidade", "comprimento", "largura", "altura"] as const) {
    if (campo in dados) chaves[campo] = String(dados[campo]);
  }
  if (typeof dados.fundacao === "string") chaves.fundacao = dados.fundacao;
  if (typeof dados.uf === "string") chaves.uf = dados.uf;
  return { ok: true, chaves };
};

export type ObraFalsa = ObraDoAcervo & { empresa: string };
export type PrecoFalso = PrecoDeReferencia & { empresa: string };

function semEmpresa<T extends { empresa: string }>(item: T): Omit<T, "empresa"> {
  const copia: Partial<T> = { ...item };
  delete copia.empresa;
  return copia as Omit<T, "empresa">;
}

/** Acervo falso: cada obra e cada preço pertencem a uma empresa e só voltam para ela, como sob o RLS. */
export class AcervoFalso implements Acervo {
  readonly chamadas: { metodo: string; empresa: string }[] = [];
  falha?: Error;
  constructor(
    readonly obrasDoAcervo: ObraFalsa[] = [],
    readonly precosDoAcervo: PrecoFalso[] = [],
    readonly itens: Record<number, { descricao: string; unidade: string | null; quantidade: string | null; nome_arquivo: string }[]> = {},
  ) {}

  async obra(_: Ator, acesso: Acesso, obraId: number) {
    this.chamadas.push({ metodo: "obra", empresa: acesso.empresa });
    if (this.falha) throw this.falha;
    const achada = this.obrasDoAcervo.find((o) => o.id === obraId && o.empresa === acesso.empresa);
    if (!achada) throw new ErroFerramenta("obra não encontrada na sua empresa");
    return { obra: semEmpresa(achada), itens: this.itens[obraId] ?? [] };
  }

  async obras(_: Ator, acesso: Acesso, obraIds: number[]) {
    this.chamadas.push({ metodo: "obras", empresa: acesso.empresa });
    if (this.falha) throw this.falha;
    return this.obrasDoAcervo.filter((o) => obraIds.includes(o.id) && o.empresa === acesso.empresa)
      .map(semEmpresa);
  }

  async precos(_: Ator, acesso: Acesso, filtro: FiltroPreco) {
    this.chamadas.push({ metodo: "precos", empresa: acesso.empresa });
    if (this.falha) throw this.falha;
    const achados = this.precosDoAcervo
      .filter((p) => p.empresa === acesso.empresa && p.descricao.toLowerCase().includes(filtro.busca.toLowerCase()))
      .filter((p) => !filtro.unidade || p.unidade === filtro.unidade)
      .map(semEmpresa);
    return { precos: achados.slice(0, filtro.limite), truncado: achados.length > filtro.limite };
  }
}

/** Leitor de anexos falso: devolve o texto programado por nome do arquivo. */
export class LeitorFalso implements LeitorDeAnexo {
  readonly lidos: string[] = [];
  readonly falhas = new Map<string, Error>();
  readonly avisos = new Map<string, AvisoDoAnexo[]>();
  constructor(readonly textos: Record<string, string> = {}) {}

  async ler(nome: string) {
    this.lidos.push(nome);
    const falha = this.falhas.get(nome);
    if (falha) throw falha;
    return { texto: this.textos[nome] ?? "", avisos: this.avisos.get(nome) ?? [] };
  }
}

/** Composições falsas por empresa (e `comum` para todas): devolve só os códigos pedidos, como o acervo. */
export class ComposicoesFalsas implements ComposicoesPort {
  indisponivel = false;
  readonly chamadas: { empresa: string; filtro: FiltroDeComposicoes }[] = [];
  constructor(readonly porEmpresa: Record<string, Composicao[]> = {}) {}

  async obterComposicoes(_: Ator, { empresa, permissoes }: Acesso, filtro: FiltroDeComposicoes) {
    this.chamadas.push({ empresa, filtro: structuredClone(filtro) });
    if (this.indisponivel) throw new ComposicoesIndisponiveis();
    if (!permissoes.includes("insumo:ver")) throw new ComposicoesSemPermissao();
    const visiveis = [...(this.porEmpresa.comum ?? []), ...(this.porEmpresa[empresa] ?? [])];
    return new Map(visiveis.filter(({ codigo }) => filtro.codigos.includes(codigo)).map((c) => [c.codigo, structuredClone(c)]));
  }
}

/** Preço falso por código: o mesmo para qualquer unidade, da tabela própria. Sem `preco:ver` os valores voltam nulos, como no acervo. */
export class PrecosFalsos implements PrecosPort {
  indisponivel = false;
  readonly chamadas: { empresa: string; pedido: PedidoDePrecosDoCalculo }[] = [];
  constructor(readonly porCodigo: Record<string, string> = {}) {}

  async resolver(_: Ator, { empresa, permissoes }: Acesso, pedido: PedidoDePrecosDoCalculo): Promise<PrecosResolvidos> {
    this.chamadas.push({ empresa, pedido: structuredClone(pedido) });
    if (this.indisponivel) throw new PrecosIndisponiveis();
    if (!permissoes.includes("orcamento:criar")) throw new PrecosSemPermissao();
    const podeVer = permissoes.includes("preco:ver");
    return {
      fontes: [...(pedido.fontes ?? FONTES_PADRAO_DE_PRECO)],
      pode_ver_precos: podeVer,
      linhas: pedido.linhas.map(({ codigo }): PrecoResolvido => (codigo in this.porCodigo
        ? {
          situacao: "precificado", motivo: "codigo_unidade", detalhe: "tabela própria: vigência de 2026-01-01.",
          preco_unitario: podeVer ? this.porCodigo[codigo] : null, fonte: "tabela_propria", vigente_desde: "2026-01-01",
        }
        : { situacao: "pendente", motivo: "sem_preco", detalhe: "tabela própria: nenhum preço para o item.", preco_unitario: null, fonte: null, vigente_desde: null })),
    };
  }
}

/** Acervo em memória para o indicador: obra de outra empresa ou inexistente é 404, como na interface pública do acervo. */
export class ReferenciasFalsas implements ReferenciasDoIndicador {
  readonly chamadas: { empresa: string; tipo: "obra" | "modelo"; id: number }[] = [];
  constructor(
    readonly obras: (ObraParaIndicador & { empresa: string })[] = [],
    readonly modelos: { obra: ObraParaIndicador; estado: string }[] = [],
  ) {}

  async obra(_: Ator, acesso: Acesso, obraId: number) {
    this.chamadas.push({ empresa: acesso.empresa, tipo: "obra", id: obraId });
    const achada = this.obras.find((o) => o.empresa === acesso.empresa && o.obra_id === obraId);
    if (!achada) throw new ErroAcesso(404, "Obra não encontrada");
    const obra: Partial<typeof achada> = { ...achada };
    delete obra.empresa;
    return obra as ObraParaIndicador;
  }

  async modelo(_: Ator, acesso: Acesso, modeloVersaoId: number) {
    this.chamadas.push({ empresa: acesso.empresa, tipo: "modelo", id: modeloVersaoId });
    const achado = this.modelos.find((m) => m.obra.modelo_versao_id === modeloVersaoId);
    if (!achado) throw new ErroAcesso(404, "Versão do catálogo não encontrada");
    return achado;
  }
}
