import { Module } from "@nestjs/common";
import { EmpresaModule } from "../empresa/empresa.module";
import { IntegracoesService } from "./application/integracoes.service";
import { IntegracoesPostgres } from "./infra/integracoes-postgres";
import { IntegracoesController } from "./presentation/http/integracoes.controller";

@Module({
  imports: [EmpresaModule],
  controllers: [IntegracoesController],
  providers: [
    IntegracoesPostgres,
    {
      provide: IntegracoesService,
      inject: [IntegracoesPostgres],
      useFactory: (repositorio: IntegracoesPostgres) => new IntegracoesService(repositorio),
    },
  ],
})
export class IntegracoesModule {}
