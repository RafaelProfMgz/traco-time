import { Module } from "@nestjs/common";
import { EmpresaModule } from "../empresa/empresa.module";
import { ConversaPublica, PlanejamentoModule } from "../planejamento/planejamento.module";
import { AjudaService } from "./application/ajuda.service";
import { ARTIGOS } from "./domain/artigos";
import { AjudaController } from "./presentation/http/ajuda.controller";

@Module({
  imports: [EmpresaModule, PlanejamentoModule],
  controllers: [AjudaController],
  providers: [{ provide: AjudaService, inject: [ConversaPublica], useFactory: (conversa: ConversaPublica) => new AjudaService(ARTIGOS, conversa) }],
})
export class AjudaModule {}
