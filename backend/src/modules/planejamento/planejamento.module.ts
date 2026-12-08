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

@Module({
  imports: [EmpresaModule, BuscaModule, AcervoModule, PedidosModule],
  controllers: [PlanejamentoController],
  providers: [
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
