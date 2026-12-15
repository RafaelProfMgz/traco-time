import { Module, type DynamicModule } from "@nestjs/common";
import { ConfigModule } from "./infra/config/config.module";
import type { Config } from "./infra/config/config";
import { HealthModule } from "./modules/health/health.module";
import { EmpresaModule } from "./modules/empresa/empresa.module";
import { AcervoModule } from "./modules/acervo/acervo.module";
import { BuscaModule } from "./modules/busca/busca.module";
import { ArquivosModule } from "./modules/arquivos/arquivos.module";
import { PedidosModule } from "./modules/pedidos/pedidos.module";
import { PlanejamentoModule } from "./modules/planejamento/planejamento.module";
import { ExportacaoModule } from "./modules/exportacao/exportacao.module";
import { SinapiModule } from "./modules/sinapi/sinapi.module";
import { AdminModule } from "./modules/admin/admin.module";
import { AjudaModule } from "./modules/ajuda/ajuda.module";
import { IntegracoesModule } from "./modules/integracoes/integracoes.module";

@Module({
  imports: [HealthModule, EmpresaModule, AcervoModule, BuscaModule, ArquivosModule, PedidosModule, PlanejamentoModule, ExportacaoModule, SinapiModule, AdminModule, AjudaModule, IntegracoesModule],
})
export class AppModule {
  static register(config: Config): DynamicModule {
    return { module: AppModule, imports: [ConfigModule.register(config)] };
  }
}
