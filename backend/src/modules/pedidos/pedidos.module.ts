import { Module } from "@nestjs/common";
import { CONFIG, type Config } from "../../infra/config/config";
import { EmpresaModule } from "../empresa/empresa.module";
import { PedidosService } from "./application/pedidos.service";
import { ProcessamentoHttp } from "./infra/processamento-http";
import { TranscribeStreaming } from "./infra/transcribe-streaming";
import { TAMANHO_MAXIMO, validarFormato } from "./domain/pedido";
import { PedidosController } from "./presentation/http/pedidos.controller";
import { PodeCriarOrcamento } from "./presentation/http/permissao.guard";
import type { LeituraDoArquivo } from "./application/portas";

export { ArquivoInvalido, MENSAGEM_ARQUIVO_GRANDE, ProcessamentoIndisponivel } from "./domain/pedido";
export type { AvisoDeLeitura, LeituraDoArquivo, PaginaLida } from "./application/portas";

/** Maior arquivo de pedido aceito, em bytes (o mesmo de `POST /pedidos/arquivo`). */
export const TAMANHO_MAXIMO_ARQUIVO = TAMANHO_MAXIMO;

/**
 * Interface pública do módulo de pedidos para os outros módulos (injete `PedidosPublico`).
 * Quem chama já autorizou o ator e a empresa; esta interface não revalida acesso.
 */
export abstract class PedidosPublico {
  /** Recusa o nome com formato fora de PDF, XLSX, XLS, XLSB, CSV, TXT e MD. Lança `ArquivoInvalido`. */
  abstract validarNome(nome: string): void;

  /**
   * Texto do arquivo, pelo mesmo caminho de `POST /pedidos/arquivo`, com as páginas e os avisos quando o serviço informa.
   * Lança `ArquivoInvalido` ou `ProcessamentoIndisponivel`.
   */
  abstract lerArquivo(nome: string, conteudo: Buffer): Promise<LeituraDoArquivo>;
}

class PedidosPublicoImpl extends PedidosPublico {
  constructor(private readonly pedidos: PedidosService) {
    super();
  }

  validarNome(nome: string) {
    validarFormato(nome);
  }

  lerArquivo(nome: string, conteudo: Buffer) {
    return this.pedidos.lerArquivo(nome, conteudo);
  }
}

@Module({
  imports: [EmpresaModule],
  exports: [PedidosPublico],
  controllers: [PedidosController],
  providers: [
    PodeCriarOrcamento,
    { provide: PedidosPublico, inject: [PedidosService], useFactory: (pedidos: PedidosService) => new PedidosPublicoImpl(pedidos) },
    {
      provide: PedidosService,
      inject: [CONFIG],
      useFactory: (config: Config) => new PedidosService(
        new ProcessamentoHttp({ url: config.processamentoUrl, timeoutTextoMs: config.processamentoTimeoutMs }),
        new TranscribeStreaming({ region: config.transcribeRegion, timeoutMs: config.transcribeTimeoutMs }),
      ),
    },
  ],
})
export class PedidosModule {}
