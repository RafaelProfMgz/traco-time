import { createHash } from "node:crypto";
import { mascararPrecosDeServico } from "../domain/mascara-de-precos";
import { ErroAcesso } from "../../empresa/domain/acesso";
import type { Ator } from "../../empresa/application/empresa.service";
import {
  BUSCAR_ITENS, LIMITE_ITENS, LIMITE_TEXTO_ITENS, LIMITE_TIPOLOGIAS, MAX_TOKENS_ENTENDIMENTO,
  MAX_TOKENS_RESPOSTA, MONTAR_BUSCA, aparar, chavesDaIa, chavesParaIa, contextoDaEmpresa, ehObjeto,
  floatPython, instrucaoDaResposta, prefixo, resumoDasObras, semPrecos, sistema, textoDaMensagem,
  quantidadeFloat, textoPython, usoDaFerramenta, type Bloco, type ContextoTecnico, type Ferramenta, type Json, type Mensagem,
} from "../domain/assistente";
import { aplicarBdi, calcularQuantitativo, converterUnidade } from "../domain/calculos";
import {
  MAX_TOKENS_ENTENDIMENTO_COM_ANEXOS, consolidar, fontesDoModelo, mensagemDoPedido, montarBuscaComFontes, pedidoDigitado,
  pendenciasDeLeitura, type CamposConsolidados, type LeituraDeAnexo, type Origem, type Pendencia,
} from "../domain/consolidacao";
import {
  APLICAR_BDI, AnexoIndisponivel, CALCULAR_QUANTITATIVO, COMPARAR_OBRAS, CONSULTAR_PRECOS, CONVERTER_UNIDADE, DETALHAR_OBRA,
  ErroFerramenta, FERRAMENTAS_DE_CALCULO, ITENS_FALTANTES, LER_ANEXO, LIMITE_CHAMADAS, LIMITE_ITENS_OBRA, LIMITE_TEXTO_ANEXO, MAX_RODADAS,
  MENSAGEM_LIMITE_CHAMADAS, MENSAGEM_SEM_TEXTO, OBRAS_PARECIDAS, SECAO_PRECOS, filtroDePreco, idDeObra, idsDeObras,
  indiceDoAnexo, jsonPlano, nomeDoAnexo, textoDoAnexo, type Anexo,
} from "../domain/ferramentas";
import {
  DETALHE_INDICADORES_INDISPONIVEIS, MOTIVO_RETIRADA, calcularIndicadores, type ObraParaIndicador, type ReferenciaDoIndicador,
} from "../domain/indicador-historico";
import { itensFaltantes } from "../domain/itens-faltantes";
import { lerRevisao, pedidoDasFontes, revisar, type PedidoRevisavel, type Resultado } from "../domain/pedido";
import {
  BASE_PADRAO, BuscaIndisponivel, ComumSemPermissao, IaErro, LIMITE_MODELOS, LeituraIndisponivel, LeituraPendente, MENSAGEM_FONTE, MINIMO_REFERENCIAS,
  PERMISSAO_PLANEJAR, RankingIndisponivel, RankingNaoFinito, atributosDaObra, atributosDoModelo, atributosDoPedido, chavesJson,
  idsPrivados, lacunasDasChaves, medidasDoPedido, recompor, recomporModelos, type Base, type Chaves, type FonteIndisponivel,
  type ObraSemelhante, type ObrasSemelhantes,
} from "../domain/planejamento";
import {
  PrecosIndisponiveis, PrecosSemPermissao, custearServicos, linhasParaPrecificar, type CalculoComCustos, type PrecosResolvidos,
} from "../domain/custos";
import {
  ComposicoesIndisponiveis, ComposicoesSemPermissao, FONTES_PADRAO_DE_PRECO, MAX_PROFUNDIDADE, calcularServicos, codigosDasFilhas,
  lerPedidoDeCalculo, type Composicao, type PedidoDeCalculo,
} from "../domain/servicos";
import type { Acesso, DependenciasPlanejamento } from "./portas";

export interface RespostaDoAssistente extends ObrasSemelhantes {
  entendimento: string;
  chaves: Chaves;
  resposta: string | null;
  modelo: string;
  /** As mesmas chaves da busca, com unidade e origem de cada valor. */
  campos: CamposConsolidados;
  pendencias: Pendencia[];
  /** O pedido com cada medida, unidade, origem e natureza, identificado por revisão. */
  pedido: PedidoRevisavel;
}

export class PlanejamentoService {
  constructor(private readonly d: DependenciasPlanejamento) {}

  acessar(ator: Ator, empresa: string | undefined) {
    return this.d.dados.acessar(ator, empresa, PERMISSAO_PLANEJAR);
  }

  validarChaves(dados: Record<string, unknown>) {
    return this.d.validarChaves(dados);
  }

  /**
   * Referências da base escolhida. `minhas`: candidatos da busca, obras autorizadas do Postgres (RLS) e ordem do
   * serviço de similaridade. `comum`: versões publicadas do catálogo com a tipologia, lidas no Postgres e ranqueadas
   * do mesmo jeito. `ambas`: as privadas primeiro e o catálogo completando até `MINIMO_REFERENCIAS`. Com mais de uma
   * fonte, a que falhar entra em `fontes_indisponiveis` e a lista traz o que a outra devolveu; com todas fora do ar,
   * a falha propaga (`BuscaIndisponivel`), como antes.
   */
  async semelhantes(ator: Ator, acesso: Acesso, chaves: Chaves, base: Base = BASE_PADRAO): Promise<ObrasSemelhantes> {
    const fontes_indisponiveis: FonteIndisponivel[] = [];
    const lacunas = lacunasDasChaves(chaves);
    let privadas: ObraSemelhante[] = [];
    let fator_faixa: number | null = null;
    if (base !== "comum") {
      try {
        ({ semelhantes: privadas, fator_faixa } = await this.privadas(ator, acesso, chaves));
      } catch (erro) {
        if (base === "minhas" || !(erro instanceof BuscaIndisponivel)) throw erro;
        fontes_indisponiveis.push({ fonte: "privada", mensagem: MENSAGEM_FONTE.privada });
      }
    }
    const vagas = base === "comum" ? LIMITE_MODELOS : base === "ambas" ? MINIMO_REFERENCIAS - privadas.length : 0;
    let comuns: ObraSemelhante[] = [];
    if (vagas > 0) {
      try {
        comuns = (await this.comuns(ator, acesso, chaves)).slice(0, vagas);
      } catch (erro) {
        if (base === "comum" && erro instanceof ComumSemPermissao) throw erro.causa;
        if (!(erro instanceof BuscaIndisponivel) || base === "comum" || fontes_indisponiveis.length) throw erro;
        fontes_indisponiveis.push({ fonte: "comum", mensagem: erro instanceof ComumSemPermissao ? erro.message : MENSAGEM_FONTE.comum });
      }
    }
    return { semelhantes: [...privadas, ...comuns], fator_faixa, base, fontes_indisponiveis, lacunas };
  }

  private async privadas(ator: Ator, acesso: Acesso, chaves: Chaves) {
    const { ids, fatorFaixa } = await this.d.candidatos.selecionar(acesso.empresa, chaves.tipologia, medidasDoPedido(chaves));
    const obras = ids.length ? await this.d.dados.referencias(ator, acesso, ids) : [];
    if (!obras.length) return { semelhantes: [], fator_faixa: fatorFaixa };
    const resultados = await this.d.ranking.ranquear(atributosDoPedido(chaves), obras.map(atributosDaObra));
    return { semelhantes: recompor(resultados, obras), fator_faixa: fatorFaixa };
  }

  private async comuns(ator: Ator, acesso: Acesso, chaves: Chaves) {
    if (!this.d.catalogo) throw new BuscaIndisponivel(MENSAGEM_FONTE.comum);
    const modelos = await this.d.catalogo.modelos(ator, acesso, chaves.tipologia, LIMITE_MODELOS);
    if (!modelos.length) return [];
    const resultados = await this.d.ranking.ranquear(atributosDoPedido(chaves), modelos.map(atributosDoModelo));
    return recomporModelos(resultados, modelos);
  }

  /**
   * Pedido livre: os anexos são lidos primeiro, a IA monta as chaves com o texto digitado e o conteúdo lido, o
   * serviço consolida as fontes (conflito vira pendência), a busca e o ranking acham as obras com essas chaves e a IA
   * comenta, podendo consultar as ferramentas (até `LIMITE_CHAMADAS` por pergunta). Sem texto digitado e sem anexo
   * legível lança `LeituraPendente`, ou `LeituraIndisponivel` se o leitor estiver fora do ar. Falha da IA no
   * entendimento lança `IaErro`; falha no comentário deixa `resposta` nula com a lista válida; falha de ferramenta volta
   * ao modelo como erro, nunca como resultado vazio.
   */
  async assistente(
    ator: Ator, acesso: Acesso, pergunta: string, anexos: Anexo[] = [], base: Base = BASE_PADRAO,
  ): Promise<RespostaDoAssistente> {
    const leituras = await this.lerAnexos(anexos);
    const digitado = anexos.length ? pedidoDigitado(pergunta) : pergunta;
    const lidas = leituras.filter(({ estado }) => estado === "lida");
    if (anexos.length && !digitado && !lidas.length) {
      if (leituras.some(({ estado }) => estado === "indisponivel")) throw new LeituraIndisponivel();
      throw new LeituraPendente(`Não há texto legível nos anexos (${leituras.map(({ nome, erro }) => `${nome}: ${erro?.message}`).join("; ")}). `
        + "Digite o pedido ou envie um arquivo com texto selecionável.");
    }

    const tipologias = await this.d.dados.tipologias(ator, acesso, LIMITE_TIPOLOGIAS);
    const ferramentas = this.ferramentasDaPergunta(acesso, anexos.length > 0);
    const comPrecos = ferramentas.some(({ name }) => name === CONSULTAR_PRECOS.name || name === APLICAR_BDI.name);
    const instrucoes = sistema(contextoDaEmpresa(tipologias), comPrecos ? [SECAO_PRECOS] : []);

    const montar = anexos.length
      ? montarBuscaComFontes([...(digitado ? ["pedido"] : []), ...lidas.map(({ numero }) => `anexo ${numero}`)])
      : MONTAR_BUSCA;
    const primeira = await this.d.modelo.conversar(
      instrucoes, [{ role: "user", content: [{ text: anexos.length ? mensagemDoPedido(digitado, leituras) : pergunta }] }], [montar],
      { forcar: montar.name, maxTokens: anexos.length ? MAX_TOKENS_ENTENDIMENTO_COM_ANEXOS : MAX_TOKENS_ENTENDIMENTO },
    );
    const uso = usoDaFerramenta(primeira.mensagem, montar.name);
    const entrada = uso && ehObjeto(uso.input) ? uso.input : {};
    const entendimento = aparar(entrada.entendimento ? textoPython(entrada.entendimento) : "") || pergunta;
    const fontes = anexos.length
      ? fontesDoModelo(entrada, digitado, leituras) ?? []
      : [{ origem: { fonte: "pedido" as const }, dados: entrada }];
    const consolidado = await consolidar(fontes, entrada, pergunta, this.d.validarChaves);
    const textoDa = (origem: Origem) => (origem.fonte === "pedido" ? digitado
      : prefixo(aparar(leituras[origem.anexo - 1].texto ?? ""), LIMITE_TEXTO_ANEXO));
    const pedido = pedidoDasFontes(
      fontes.flatMap(({ origem, dados }) => (origem ? [{ origem, dados, texto: textoDa(origem) }] : [])), acesso.empresa,
      this.d.segredoDaRevisao,
    );
    const { chaves } = consolidado;
    const pendencias = [...pendenciasDeLeitura(leituras), ...consolidado.pendencias];

    const resultado = await this.semelhantes(ator, acesso, chaves, base);

    const tecnico = await this.d.dados.contextoTecnico(ator, acesso, idsPrivados(resultado.semelhantes));
    const dados: Json = {
      pedido: pergunta,
      chaves_da_busca: chavesParaIa(chaves),
      faixa_usada: resultado.fator_faixa,
      obras_semelhantes: resumoDasObras(resultado, tecnico, Boolean(this.d.acervo)),
      ...baseParaIa(resultado),
      ...(anexos.length ? { anexos: leituras.map(({ numero, nome }) => ({ numero, nome })) } : {}),
      ...(pendencias.length ? { pendencias_do_pedido: jsonPlano(pendencias as unknown as Json) } : {}),
    };
    const mensagens: Mensagem[] = [{ role: "user", content: [{ text: instrucaoDaResposta(dados) }] }];
    const sessao: Sessao = { ator, acesso, pergunta, anexos, leituras, base, precosLiberados: false };
    let resposta: string | null = null;
    let chamadas = 0;
    try {
      for (let rodada = 0; rodada < MAX_RODADAS; rodada++) {
        const r = await this.d.modelo.conversar(instrucoes, mensagens, ferramentas.length ? ferramentas : undefined,
          { maxTokens: MAX_TOKENS_RESPOSTA });
        mensagens.push(r.mensagem);
        if (r.parada !== "tool_use") {
          const texto = textoDaMensagem(r.mensagem);
          resposta = (sessao.precosLiberados ? texto : semPrecos(texto)) || null;
          break;
        }
        const retornos: Bloco[] = [];
        for (const bloco of Array.isArray(r.mensagem.content) ? r.mensagem.content : []) {
          const pedido = bloco.toolUse;
          if (!ehObjeto(pedido)) continue;
          retornos.push(chamadas >= LIMITE_CHAMADAS
            ? resultadoComErro(pedido.toolUseId, MENSAGEM_LIMITE_CHAMADAS)
            : await this.chamar(sessao, ferramentas, pedido, ++chamadas));
        }
        if (!retornos.length) break;
        if (chamadas >= LIMITE_CHAMADAS) retornos.push({ text: MENSAGEM_LIMITE_CHAMADAS });
        mensagens.push({ role: "user", content: retornos });
      }
    } catch (erro) {
      if (!(erro instanceof IaErro || erro instanceof BuscaIndisponivel)) throw erro;
      this.d.avisar?.(`Assistente sem descrição: ${erro.constructor.name}`);
    }

    return {
      semelhantes: resultado.semelhantes,
      fator_faixa: resultado.fator_faixa,
      entendimento,
      chaves: chavesJson(chaves),
      resposta,
      modelo: this.d.nomeDoModelo,
      campos: consolidado.campos,
      pendencias,
      pedido: this.d.registros ? await this.d.registros.gravarPedido(ator, acesso, pedido) : pedido,
      base: resultado.base,
      fontes_indisponiveis: resultado.fontes_indisponiveis,
      lacunas: resultado.lacunas,
    };
  }

  /** Nova revisão do pedido com as correções do usuário. A empresa é a do acesso, nunca a do corpo. */
  revisarPedido(acesso: Acesso, revisao: unknown, correcoes: unknown, especificacoes: unknown): { pedido: PedidoRevisavel; invalidados: Resultado[] } {
    return revisar(revisao, correcoes, especificacoes, acesso.empresa, this.d.segredoDaRevisao);
  }

  async revisarPedidoGravado(ator: Ator, acesso: Acesso, revisao: unknown, correcoes: unknown, especificacoes: unknown) {
    const anterior = await this.pedidoGravado(ator, acesso, revisao);
    const resultado = revisar(revisao, correcoes, especificacoes, acesso.empresa, this.d.segredoDaRevisao, anterior);
    if (!this.d.registros) return resultado;
    if (anterior && anterior.revisao_id === resultado.pedido.revisao_id) return { ...resultado, pedido: anterior };
    return { ...resultado, pedido: await this.d.registros.gravarPedido(ator, acesso, resultado.pedido) };
  }

  async obterPedido(ator: Ator, acesso: Acesso, registro: string) {
    const pedido = await this.d.registros?.pedido(ator, acesso, registro);
    if (!pedido) throw new ErroAcesso(404, "Pedido não encontrado nesta empresa");
    return pedido;
  }

  async obterGeracao(ator: Ator, acesso: Acesso, registro: string, geracao: string) {
    const calculo = await this.d.registros?.geracao(ator, acesso, registro, geracao);
    if (!calculo) throw new ErroAcesso(404, "Cálculo não encontrado para este pedido");
    return acesso.permissoes.includes("preco:ver")
      ? { ...calculo, pode_ver_precos: true }
      : mascararPrecosDeServico({ ...calculo, pode_ver_precos: false });
  }

  private async pedidoGravado(ator: Ator, acesso: Acesso, revisao: unknown) {
    if (!ehObjeto(revisao) || revisao.registro_id === undefined || !this.d.registros) return undefined;
    const registro = revisao.registro_id;
    if (typeof registro !== "string" || !/^[0-9a-f]{64}$/.test(registro)) {
      throw new ErroAcesso(400, "Registro do pedido inválido");
    }
    const pedido = await this.d.registros.pedido(ator, acesso, registro);
    if (!pedido || pedido.revisao_id !== revisao.revisao_id) {
      throw new ErroAcesso(400, "Registro do pedido não encontrado para esta revisão");
    }
    return pedido;
  }

  /**
   * Serviços, insumos, horas e custos a partir da revisão do pedido (HMAC conferido na empresa ativa), das composições
   * vigentes na data-base e do resolvedor de preços do acervo. Sem `insumo:ver`, cada serviço traz a pendência
   * `composicao_sem_permissao`; sem `orcamento:criar`, as linhas ficam `sem_permissao`. Falha das composições lança
   * `ComposicoesIndisponiveis`, a dos preços `PrecosIndisponiveis`; entrada inválida lança `RevisaoInvalida`.
   */
  async calcularServicos(
    ator: Ator, acesso: Acesso, corpo: { revisao: unknown; data_base: unknown; servicos: unknown; fontes?: unknown; sinapi?: unknown },
  ): Promise<CalculoComCustos> {
    const gravado = await this.pedidoGravado(ator, acesso, corpo.revisao);
    const pedido = gravado ?? lerRevisao(corpo.revisao, acesso.empresa, this.d.segredoDaRevisao);
    const paraGravar = Boolean(gravado?.registro_id && acesso.permissoes.includes("orcamento:criar"));
    const entrada = lerPedidoDeCalculo(corpo);
    let composicoes = new Map<string, Composicao>();
    let semPermissao = false;
    try {
      composicoes = await this.composicoesDaArvore(ator, acesso, entrada);
    } catch (erro) {
      if (!(erro instanceof ComposicoesSemPermissao)) throw erro;
      semPermissao = true;
    }
    const calculo = calcularServicos(pedido, entrada, composicoes, acesso.empresa, semPermissao);
    const linhas = linhasParaPrecificar(calculo);
    const fontes = entrada.fontes ?? FONTES_PADRAO_DE_PRECO;
    const resposta = custearServicos(calculo, linhas, await this.precosDasLinhas(ator, acesso, entrada, linhas, paraGravar), fontes);
    if (!paraGravar || !gravado?.registro_id || !this.d.registros) return resposta;
    const dados = { ...resposta, pode_ver_precos: false };
    const geracao_id = createHash("sha256").update(JSON.stringify([gravado.registro_id, dados])).digest("hex");
    const salva = await this.d.registros.gravarGeracao(ator, acesso, gravado.registro_id, { ...dados, geracao_id });
    return resposta.pode_ver_precos ? { ...salva, pode_ver_precos: true } : mascararPrecosDeServico(salva);
  }

  /**
   * Indicador histórico de cada serviço das obras e obras-modelo escolhidas, lidas no acervo com a autorização do ator.
   * Versão retirada do catálogo fica em `obras_fora`. Ids repetidos contam uma vez.
   */
  async indicadores(ator: Ator, acesso: Acesso, pedido: { obras: number[]; modelos: number[] }) {
    if (!this.d.referenciasDoIndicador) throw new ErroAcesso(503, DETALHE_INDICADORES_INDISPONIVEIS);
    const referencias = this.d.referenciasDoIndicador;
    const obras: ObraParaIndicador[] = [];
    const obras_fora: (ReferenciaDoIndicador & { motivo: string })[] = [];
    for (const id of new Set(pedido.obras)) obras.push(await referencias.obra(ator, acesso, id));
    for (const id of new Set(pedido.modelos)) {
      const { obra, estado } = await referencias.modelo(ator, acesso, id);
      if (estado === "publicada") obras.push(obra);
      else obras_fora.push({ origem: obra.origem, obra_id: obra.obra_id, modelo_versao_id: obra.modelo_versao_id, nome: obra.nome, motivo: MOTIVO_RETIRADA });
    }
    return { indicadores: calcularIndicadores(obras), obras_fora };
  }

  /** Nulo quando o ator não pode precificar. Sem linha, não consulta o acervo. */
  private async precosDasLinhas(
    ator: Ator, acesso: Acesso, entrada: PedidoDeCalculo, linhas: ReturnType<typeof linhasParaPrecificar>, paraGravar: boolean,
  ): Promise<PrecosResolvidos | null> {
    if (!linhas.length) {
      return { fontes: [...(entrada.fontes ?? FONTES_PADRAO_DE_PRECO)], pode_ver_precos: acesso.permissoes.includes("preco:ver"), linhas: [] };
    }
    if (!this.d.precos) throw new PrecosIndisponiveis();
    try {
      return await this.d.precos.resolver(ator, acesso, {
        data_base: entrada.data_base, linhas,
        ...(entrada.fontes ? { fontes: entrada.fontes } : {}),
        ...(entrada.sinapi ? { sinapi: entrada.sinapi } : {}),
      }, paraGravar || undefined);
    } catch (erro) {
      if (erro instanceof PrecosSemPermissao) return null;
      throw erro;
    }
  }

  /** As composições pedidas e as filhas, um nível por chamada, até `MAX_PROFUNDIDADE`. Código pedido uma vez só. */
  private async composicoesDaArvore(ator: Ator, acesso: Acesso, entrada: PedidoDeCalculo) {
    const porta = this.d.composicoes;
    if (!porta) throw new ComposicoesIndisponiveis();
    const achadas = new Map<string, Composicao>();
    const pedidos = new Set<string>();
    let faltam = entrada.servicos.map(({ codigo }) => codigo);
    for (let nivel = 0; faltam.length && nivel <= MAX_PROFUNDIDADE; nivel++) {
      for (const codigo of faltam) pedidos.add(codigo);
      const resposta = await porta.obterComposicoes(ator, acesso, { codigos: faltam, data_base: entrada.data_base });
      const novas = faltam.flatMap((codigo) => {
        const composicao = resposta.get(codigo);
        if (composicao) achadas.set(codigo, composicao);
        return composicao ?? [];
      });
      faltam = codigosDasFilhas(novas).filter((codigo) => !pedidos.has(codigo));
    }
    return achadas;
  }

  /** Lê cada anexo uma vez, antes da busca. Arquivo ilegível ou leitor fora do ar viram estado; erro inesperado propaga. */
  private async lerAnexos(anexos: Anexo[]): Promise<LeituraDeAnexo[]> {
    return Promise.all(anexos.map(async (anexo, indice): Promise<LeituraDeAnexo> => {
      const base = { numero: indice + 1, nome: nomeDoAnexo(anexo.nome) };
      if (!this.d.anexos) return { ...base, estado: "indisponivel", erro: new AnexoIndisponivel() };
      try {
        const { texto, avisos } = await this.d.anexos.ler(anexo.nome, anexo.conteudo);
        const comAvisos = avisos.length ? { ...base, avisos } : base;
        return aparar(texto) ? { ...comAvisos, estado: "lida", texto }
          : { ...comAvisos, estado: "ilegivel", erro: new ErroFerramenta(MENSAGEM_SEM_TEXTO) };
      } catch (erro) {
        if (erro instanceof AnexoIndisponivel) return { ...base, estado: "indisponivel", erro };
        if (erro instanceof ErroFerramenta) return { ...base, estado: "ilegivel", erro };
        throw erro;
      }
    }));
  }

  private ferramentasDaPergunta(acesso: Acesso, comAnexos: boolean): Ferramenta[] {
    const ferramentas = [OBRAS_PARECIDAS];
    if (acesso.permissoes.includes("projeto:ver") && this.d.itens) ferramentas.push(BUSCAR_ITENS);
    if (this.d.acervo) {
      ferramentas.push(DETALHAR_OBRA, COMPARAR_OBRAS);
      if (acesso.permissoes.includes("preco:ver")) ferramentas.push(CONSULTAR_PRECOS);
    }
    ferramentas.push(...FERRAMENTAS_DE_CALCULO);
    if (acesso.permissoes.includes("preco:ver")) ferramentas.push(APLICAR_BDI);
    if (comAnexos && this.d.anexos) ferramentas.push(LER_ANEXO);
    return ferramentas;
  }

  private async chamar(sessao: Sessao, ferramentas: Ferramenta[], pedido: Record<string, unknown>, ordem: number): Promise<Bloco> {
    const nome = typeof pedido.name === "string" ? pedido.name : "";
    try {
      if (!ferramentas.some((ferramenta) => ferramenta.name === nome)) throw new ErroFerramenta("ferramenta desconhecida");
      const saida = await this.executar(sessao, nome, ehObjeto(pedido.input) ? pedido.input : {});
      return { toolResult: { toolUseId: pedido.toolUseId, content: [{ json: saida }] } };
    } catch (erro) {
      return resultadoComErro(pedido.toolUseId, this.mensagemDoErro(nome, ordem, erro));
    }
  }

  private mensagemDoErro(ferramenta: string, ordem: number, erro: unknown) {
    if (erro instanceof ErroFerramenta) return erro.message;
    if (erro instanceof BuscaIndisponivel) return "a busca está indisponível no momento";
    if (erro instanceof RankingIndisponivel) return "o ranking de semelhança está indisponível no momento";
    if (erro instanceof RankingNaoFinito) return "as medidas informadas não permitem comparar as obras";
    this.d.avisar?.(`Ferramenta ${ferramenta} (chamada ${ordem}) falhou: ${erro instanceof Error ? erro.constructor.name : "desconhecido"}`);
    return "falha ao executar a ferramenta";
  }

  private async executar(sessao: Sessao, nome: string, entrada: Record<string, unknown>): Promise<Json> {
    switch (nome) {
      case OBRAS_PARECIDAS.name: return this.executarParecidas(sessao, entrada);
      case BUSCAR_ITENS.name: return this.executarItens(sessao.ator, sessao.acesso, entrada);
      case DETALHAR_OBRA.name: return this.executarDetalhe(sessao, entrada);
      case COMPARAR_OBRAS.name: return this.executarComparacao(sessao, entrada);
      case CONSULTAR_PRECOS.name: return this.executarPrecos(sessao, entrada);
      case LER_ANEXO.name: return this.executarAnexo(sessao, entrada);
      case CALCULAR_QUANTITATIVO.name: return calcularQuantitativo(entrada);
      case CONVERTER_UNIDADE.name: return converterUnidade(entrada);
      case ITENS_FALTANTES.name: return itensFaltantes(entrada);
      case APLICAR_BDI.name: {
        const bdi = aplicarBdi(entrada);
        sessao.precosLiberados = true;
        return bdi;
      }
      default: throw new ErroFerramenta("ferramenta desconhecida");
    }
  }

  private async executarParecidas({ ator, acesso, pergunta, base }: Sessao, entrada: Record<string, unknown>): Promise<Json> {
    const chaves = await chavesDaIa(entrada, pergunta, this.d.validarChaves);
    const resultado = await this.semelhantes(ator, acesso, chaves, base);
    const tecnico = await this.d.dados.contextoTecnico(ator, acesso, idsPrivados(resultado.semelhantes));
    return jsonPlano({
      chaves_da_busca: chavesParaIa(chaves),
      faixa_usada: resultado.fator_faixa,
      obras_semelhantes: resumoDasObras(resultado, tecnico, true),
      ...baseParaIa(resultado),
      ...(resultado.semelhantes.length ? {} : { aviso: AVISO_SEM_OBRAS[base] }),
    });
  }

  private async executarDetalhe({ ator, acesso }: Sessao, entrada: Record<string, unknown>): Promise<Json> {
    const id = idDeObra(entrada.obra_id);
    if (id === null) throw new ErroFerramenta("informe obra_id: um número inteiro positivo");
    const { obra, itens } = await this.acervo().obra(ator, acesso, id);
    const historico = (await this.d.dados.contextoTecnico(ator, acesso, [id])).get(id);
    return jsonPlano({
      obra: { ...obra },
      itens: itens.slice(0, LIMITE_ITENS_OBRA).map((item) => ({
        descricao: item.descricao, unidade: item.unidade, quantidade: quantidadeFloat(item.quantidade), arquivo: item.nome_arquivo,
      })),
      itens_total: itens.length,
      itens_cortados: itens.length > LIMITE_ITENS_OBRA,
      ...(historico ? { historico_tecnico: historico as unknown as Json } : {}),
    });
  }

  private async executarComparacao({ ator, acesso }: Sessao, entrada: Record<string, unknown>): Promise<Json> {
    const ids = idsDeObras(entrada.obra_ids);
    const encontradas = await this.acervo().obras(ator, acesso, ids);
    if (!encontradas.length) throw new ErroFerramenta("nenhuma das obras foi encontrada na sua empresa");
    const tecnico = await this.d.dados.contextoTecnico(ator, acesso, encontradas.map(({ id }) => id));
    const achadas = new Set(encontradas.map(({ id }) => id));
    return jsonPlano({
      obras: [...encontradas].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)).map((obra) => {
        const historico: ContextoTecnico | undefined = tecnico.get(obra.id);
        return { ...obra, ...(historico ? { historico_tecnico: historico as unknown as Json } : {}) };
      }),
      nao_encontradas: ids.filter((id) => !achadas.has(id)),
    });
  }

  private async executarPrecos(sessao: Sessao, entrada: Record<string, unknown>): Promise<Json> {
    const { precos, truncado } = await this.acervo().precos(sessao.ator, sessao.acesso, filtroDePreco(entrada));
    if (precos.length) sessao.precosLiberados = true;
    return jsonPlano({
      precos: precos.map((preco) => ({ ...preco })),
      truncado,
      ...(precos.length ? {} : { aviso: "nenhum preço revisado encontrado para esta busca" }),
    });
  }

  private async executarAnexo(sessao: Sessao, entrada: Record<string, unknown>): Promise<Json> {
    const leitura = sessao.leituras[indiceDoAnexo(entrada.anexo, sessao.anexos)];
    if (leitura.texto === undefined) throw leitura.erro ?? new ErroFerramenta(MENSAGEM_SEM_TEXTO);
    return { anexo: leitura.nome, ...textoDoAnexo(leitura.texto) };
  }

  private acervo() {
    return this.d.acervo as NonNullable<DependenciasPlanejamento["acervo"]>;
  }

  private async executarItens(ator: Ator, acesso: Acesso, entrada: Record<string, unknown>): Promise<Json> {
    const texto = prefixo(aparar(entrada.texto ? textoPython(entrada.texto) : ""), LIMITE_TEXTO_ITENS);
    if (!texto) throw new ErroFerramenta("informe o texto");
    const fornecedor = entrada.fornecedor;
    const podeInsumo = acesso.permissoes.includes("insumo:ver");
    if (fornecedor && !podeInsumo) throw new ErroFerramenta("sem permissão para filtrar por fornecedor");
    const quantidade = entrada.quantidade ? floatPython(entrada.quantidade) : null;
    const r = await (this.d.itens as NonNullable<DependenciasPlanejamento["itens"]>).buscar(ator, acesso, {
      texto,
      limite: LIMITE_ITENS,
      ...(quantidade && quantidade > 0 && Number.isFinite(quantidade) ? { quantidade } : {}),
      ...(fornecedor ? { fornecedor: prefixo(textoPython(fornecedor), LIMITE_TEXTO_ITENS) } : {}),
    });
    return {
      itens: r.itens.map((item) => ({
        descricao: item.descricao,
        unidade: item.unidade,
        quantidade: item.quantidade === null ? null : Number(item.quantidade),
        obra: item.obra_nome,
        arquivo: item.nome_arquivo,
      })),
      faixa_de_quantidade: r.fator_faixa,
      fornecedores_encontrados: r.fornecedores,
    };
  }
}

interface Sessao {
  ator: Ator;
  acesso: Acesso;
  pergunta: string;
  anexos: Anexo[];
  /** Leitura feita antes da busca, na mesma ordem dos anexos: `ler_anexo` não relê o arquivo. */
  leituras: LeituraDeAnexo[];
  /** A base escolhida no pedido vale também para a ferramenta `obras_parecidas`. */
  base: Base;
  /** Uma consulta de preço devolveu valores ou o BDI foi aplicado: só então o comentário pode citar preço. */
  precosLiberados: boolean;
}

const AVISO_SEM_OBRAS: Record<Base, string> = {
  minhas: "nenhuma obra semelhante encontrada na base da empresa",
  comum: "nenhuma obra-modelo semelhante encontrada na base comum",
  ambas: "nenhuma obra semelhante encontrada na base da empresa nem na base comum",
};

/** Base e fontes fora do ar só vão para a IA quando saem do padrão, para o pedido em `minhas` continuar igual. */
function baseParaIa({ base, fontes_indisponiveis, lacunas, semelhantes }: ObrasSemelhantes): Record<string, Json> {
  return {
    ...(base === BASE_PADRAO ? {} : { base_consultada: base }),
    ...(fontes_indisponiveis.length ? { fontes_indisponiveis: fontes_indisponiveis.map(({ fonte, mensagem }) => ({ fonte, mensagem })) } : {}),
    ...(semelhantes.length || !lacunas.length ? {} : { dados_que_faltam: [...lacunas] }),
  };
}

const resultadoComErro = (toolUseId: unknown, erro: string): Bloco => ({
  toolResult: { toolUseId, content: [{ json: { erro } }], status: "error" },
});
