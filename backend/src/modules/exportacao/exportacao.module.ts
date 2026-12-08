import { Module } from "@nestjs/common";
import { AcervoModule, AcervoPublico } from "../acervo/acervo.module";
import { EmpresaModule } from "../empresa/empresa.module";
import { ExportacaoService } from "./application/exportacao.service";
import { PlanilhaRevisaoService } from "./application/planilha-revisao.service";
import { ExportacaoPostgres } from "./infra/exportacao-postgres";
import { gerarXlsx, gerarXlsxDaRevisao } from "./infra/xlsx";
import { ExportacaoController } from "./presentation/http/exportacao.controller";
import { RevisaoPlanilhaController } from "./presentation/http/revisao-planilha.controller";

@Module({
  imports: [EmpresaModule, AcervoModule],
  controllers: [ExportacaoController, RevisaoPlanilhaController],
  providers: [
    ExportacaoPostgres,
    {
      provide: ExportacaoService,
      inject: [ExportacaoPostgres],
      useFactory: (dados: ExportacaoPostgres) => new ExportacaoService(dados, gerarXlsx),
    },
    {
      provide: PlanilhaRevisaoService,
      inject: [ExportacaoPostgres, AcervoPublico],
      useFactory: (dados: ExportacaoPostgres, acervo: AcervoPublico) => new PlanilhaRevisaoService(dados, acervo, gerarXlsxDaRevisao),
    },
  ],
})
export class ExportacaoModule {}
