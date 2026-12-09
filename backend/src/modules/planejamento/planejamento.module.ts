import { Module } from "@nestjs/common";
import { CONFIG, type Config } from "../../infra/config/config";
import { logger } from "../../infra/logging/log";
import { AcervoModule, AcervoPublico } from "../acervo/acervo.module";
import { BuscaModule, BuscaPublica } from "../busca/busca.module";
import { EmpresaModule } from "../empresa/empresa.module";
import { PedidosModule, PedidosPublico } from "../pedidos/pedidos.module";
import { PlanejamentoService } from "./application/planejamento.service";
import { AcervoDoModulo } from "./infra/acervo-planejamento";
import { CandidatosDaBusca } from "./infra/candidatos-busca";
import { CatalogoDoAcervo } from "./infra/catalogo-comum";
import { ComposicoesDoAcervo } from "./infra/composicoes-acervo";
import { ItensDaBusca } from "./infra/itens-busca";
import { LeitorDeAnexoDePedidos } from "./infra/leitor-anexo";
import { ModeloBedrock } from "./infra/modelo-linguagem";
import { PlanejamentoPostgres } from "./infra/planejamento-postgres";
import { PrecosDoAcervo } from "./infra/precos-acervo";
import { ReferenciasDoAcervo } from "./infra/referencias-indicador";
import { RegistrosPlanejamentoPostgres } from "./infra/registros-planejamento-postgres";
import { segredoDaRevisao } from "./infra/segredo-revisao";
import { SimilaridadeHttp } from "./infra/similaridade-http";
import { PodePlanejar, ReceberAnexos } from "./presentation/http/anexos.http";
import { validarChaves } from "./presentation/http/planejamento.dto";
import { PlanejamentoController } from "./presentation/http/planejamento.controller";
import type { Mensagem } from "./domain/assistente";

/** Turno de uma conversa curta, sem ferramentas: só texto. */
export interface TurnoDeConversa {
  papel: "usuario" | "assistente";
  texto: string;
}

/**
 * Interface pública do modelo de linguagem para os outros módulos (injete `ConversaPublica`): uma resposta em texto,
 * sem ferramentas nem acesso a dados. Devolve `null` quando o modelo está desligado, fora do ar ou respondeu vazio.
 */
export abstract class ConversaPublica {
  abstract responder(sistema: string, turnos: TurnoDeConversa[], maxTokens: number): Promise<string | null>;
}

class ConversaPublicaImpl extends ConversaPublica {
  constructor(private readonly modelo: ModeloBedrock) {
    super();
  }

  async responder(sistema: string, turnos: TurnoDeConversa[], maxTokens: number) {
    const mensagens: Mensagem[] = turnos.map((t) => ({ role: t.papel === "usuario" ? "user" : "assistant", content: [{ text: t.texto }] }));
    try {
      const { mensagem } = await this.modelo.conversar(sistema, mensagens, undefined, { maxTokens });
      const texto = mensagem.content.map((bloco) => (typeof bloco.text === "string" ? bloco.text : "")).join("").trim();
      return texto || null;
    } catch {
      return null;
    }
  }
}

@Module({
  imports: [EmpresaModule, BuscaModule, AcervoModule, PedidosModule],
  controllers: [PlanejamentoController],
  exports: [ConversaPublica],
  providers: [
    { provide: ConversaPublica, inject: [CONFIG], useFactory: (config: Config) => new ConversaPublicaImpl(new ModeloBedrock(config)) },
    PlanejamentoPostgres,
    RegistrosPlanejamentoPostgres,
    PodePlanejar,
    ReceberAnexos,
    {
      provide: PlanejamentoService,
      inject: [CONFIG, PlanejamentoPostgres, BuscaPublica, AcervoPublico, PedidosPublico, RegistrosPlanejamentoPostgres],
      useFactory: (
        config: Config, dados: PlanejamentoPostgres, busca: BuscaPublica, acervo: AcervoPublico, pedidos: PedidosPublico,
        registros: RegistrosPlanejamentoPostgres,
      ) => new PlanejamentoService({
        dados,
        registros,
        candidatos: new CandidatosDaBusca(busca),
        itens: new ItensDaBusca(busca),
        acervo: new AcervoDoModulo(acervo),
        catalogo: new CatalogoDoAcervo(acervo),
        composicoes: new ComposicoesDoAcervo(acervo),
        precos: new PrecosDoAcervo(acervo),
        referenciasDoIndicador: new ReferenciasDoAcervo(acervo),
        anexos: new LeitorDeAnexoDePedidos(pedidos),
        ranking: new SimilaridadeHttp({
          url: config.similaridadeUrl,
          timeoutMs: config.similaridadeTimeoutMs,
          maxCorpoBytes: config.similaridadeMaxCorpoBytes,
          maxRespostaBytes: config.similaridadeMaxRespostaBytes,
        }),
        modelo: new ModeloBedrock(config),
        segredoDaRevisao: segredoDaRevisao(),
        validarChaves,
        nomeDoModelo: config.bedrockModelo,
        avisar: (mensagem) => logger.warn(mensagem, "Assistente"),
      }),
    },
  ],
})
export class PlanejamentoModule {}
