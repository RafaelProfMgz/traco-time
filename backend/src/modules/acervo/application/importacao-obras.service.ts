import type { ArmazenamentoPrivado } from "../../arquivos/arquivos.module";
import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { CAMPOS_OBRA, lerItensDaObra, type ArquivoObra, type ArquivoParaObra, type LeituraObra, type PedidoImportacaoObra } from "../domain/importacao-obra";
import { sha256 } from "../domain/importacao/lote";
import { errosDoMapeamento, mapeamentoCompleto, sugerirMapeamento } from "../domain/importacao/mapeamento";
import { ArquivoRecusado, formatoDoNome, type Tabela } from "../domain/importacao/planilha";
import { validarAprovacao } from "../domain/revisao-lote";
import type { LeitorDePlanilha } from "./importacao/lotes";

export interface ArquivoPreparado {
  arquivo: ArquivoParaObra;
  chave: string;
  tabela: Tabela;
  mapeamento: ReturnType<typeof mapeamentoCompleto>;
  itens: ReturnType<typeof lerItensDaObra>;
}

export interface ObraImportada {
  obra_id: number;
  reaproveitada: boolean;
  arquivos: { documento_id: number; aba: string; aprovadas: number; pendentes: number }[];
}

export interface ImportacaoObrasRepositorio {
  autorizar(ator: Ator, empresa: string | undefined, aprovar: boolean): Promise<string>;
  existente(ator: Ator, empresa: string, chave: string): Promise<ObraImportada | undefined>;
  gravar(
    ator: Ator, empresa: string, chave: string, pedido: PedidoImportacaoObra, arquivos: ArquivoPreparado[],
  ): Promise<ObraImportada>;
}

const chaveDoObjeto = (empresa: string, arquivo: ArquivoObra) =>
  `empresas/${empresa}/importacoes-obra/${arquivo.sha256}.${formatoDoNome(arquivo.nome_arquivo)}`;

export class ImportacaoObrasService {
  constructor(
    private readonly repositorio: ImportacaoObrasRepositorio,
    private readonly armazenamento: ArmazenamentoPrivado,
    private readonly ler: LeitorDePlanilha,
  ) {}

  async prepararEnvio(ator: Ator, empresa: string | undefined, arquivo: ArquivoObra) {
    const id = await this.repositorio.autorizar(ator, empresa, false);
    const chave = chaveDoObjeto(id, arquivo);
    const tamanho = await this.armazenamento.tamanho(chave);
    if (tamanho === arquivo.tamanho_bytes) return { upload_url: null, headers: {} };
    if (tamanho !== null) throw new ErroAcesso(409, "O arquivo armazenado tem um tamanho diferente do declarado.");

    const checksum = Buffer.from(arquivo.sha256, "hex").toString("base64");
    return {
      upload_url: await this.armazenamento.urlParaObjetoVerificado(chave, arquivo.tamanho_bytes, checksum),
      headers: { "x-amz-checksum-sha256": checksum, "if-none-match": "*", "content-type": "application/octet-stream" },
    };
  }

  async previa(ator: Ator, empresa: string | undefined, arquivo: LeituraObra) {
    const id = await this.repositorio.autorizar(ator, empresa, false);
    const { tabela, mapeamento, errosMapeamento, itens } = await this.lerArquivo(id, arquivo);
    const comErro = itens.filter(({ erros }) => erros.length);
    const comAlerta = itens.filter(({ item, alertas }) => item && alertas.length);
    return {
      formato: tabela.formato, aba: tabela.aba, abas: tabela.abas, linha_cabecalho: tabela.linha_cabecalho, separador: tabela.separador,
      campos: CAMPOS_OBRA.map(({ campo, rotulo, obrigatorio }) => ({ campo, rotulo, obrigatorio })),
      cabecalhos: tabela.cabecalhos, amostra: tabela.linhas.slice(0, 8).map(({ numero, celulas }) => ({
        numero, celulas: celulas.map((celula) => celula?.texto ?? null),
      })),
      mapeamento, erros_mapeamento: errosMapeamento, alertas: tabela.alertas, total_linhas: tabela.linhas.length,
      total_com_erro: comErro.length, total_com_alerta: comAlerta.length,
      linhas_com_erro: comErro.slice(0, 50).map(({ numero, erros }) => ({ numero, mensagens: erros })),
      linhas_com_alerta: comAlerta.slice(0, 50).map(({ numero, alertas }) => ({ numero, mensagens: alertas })),
    };
  }

  async aprovar(ator: Ator, empresa: string | undefined, pedido: PedidoImportacaoObra) {
    const id = await this.repositorio.autorizar(ator, empresa, true);
    const erro = validarAprovacao({ incluirAlertas: pedido.incluir_alertas ?? false, justificativa: pedido.justificativa });
    if (erro) throw new ArquivoRecusado(erro);

    const hashes = pedido.arquivos.map(({ sha256 }) => sha256);
    if (new Set(hashes).size !== hashes.length) throw new ArquivoRecusado("O lote contém o mesmo arquivo mais de uma vez.");
    const chave = sha256(hashes.sort().join(","));
    const existente = await this.repositorio.existente(ator, id, chave);
    if (existente) return existente;

    const arquivos: ArquivoPreparado[] = [];
    for (const arquivo of pedido.arquivos) {
      const lido = await this.lerArquivo(id, arquivo);
      if (lido.errosMapeamento.length) {
        throw new ArquivoRecusado(`${arquivo.nome_arquivo}: ${lido.errosMapeamento.map(({ mensagem }) => mensagem).join(" ")}`);
      }
      if (!arquivo.ignorar_linhas_com_erro && lido.itens.some(({ erros }) => erros.length)) {
        throw new ArquivoRecusado(`${arquivo.nome_arquivo}: corrija as linhas com erro ou confirme que elas podem ser ignoradas.`);
      }
      if (!lido.itens.some(({ item }) => item)) {
        throw new ArquivoRecusado(`${arquivo.nome_arquivo}: nenhuma linha pode ser importada.`);
      }
      arquivos.push({ ...lido, arquivo });
    }
    if (!arquivos.some(({ itens }) => itens.some(({ item, alertas }) => item && (!alertas.length || pedido.incluir_alertas)))) {
      throw new ArquivoRecusado("Confira os alertas e selecione pelo menos uma linha apta para aprovação.");
    }

    return this.repositorio.gravar(ator, id, chave, pedido, arquivos);
  }

  private async lerArquivo(empresa: string, arquivo: LeituraObra) {
    const chave = chaveDoObjeto(empresa, arquivo);
    const conteudo = await this.armazenamento.lerObjetoLimitado(chave, arquivo.tamanho_bytes);
    if (!conteudo || conteudo.length !== arquivo.tamanho_bytes || sha256(conteudo) !== arquivo.sha256) {
      throw new ErroAcesso(409, "O arquivo ainda não foi recebido ou a integridade do envio não pôde ser confirmada.");
    }
    const tabela = await this.ler(arquivo.nome_arquivo, conteudo, {
      aba: arquivo.aba ?? undefined, linha_cabecalho: arquivo.linha_cabecalho ?? undefined, separador: arquivo.separador ?? undefined,
    });
    const recebido = arquivo.mapeamento ?? sugerirMapeamento(tabela.cabecalhos, CAMPOS_OBRA);
    const errosMapeamento = errosDoMapeamento(recebido, CAMPOS_OBRA, tabela.cabecalhos.length);
    const mapeamento = mapeamentoCompleto(recebido, CAMPOS_OBRA);
    const itens = errosMapeamento.length ? [] : lerItensDaObra(tabela, mapeamento, arquivo.convencao_decimal);
    return { chave, tabela, errosMapeamento, mapeamento, itens };
  }
}
