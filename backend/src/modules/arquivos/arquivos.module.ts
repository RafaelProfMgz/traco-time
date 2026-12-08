import { Module } from "@nestjs/common";
import { CONFIG, type Config } from "../../infra/config/config";
import { EmpresaModule } from "../empresa/empresa.module";
import { ArquivosService } from "./application/arquivos.service";
import { ArmazenamentoS3 } from "./infra/armazenamento-s3";
import { ArquivosPostgres } from "./infra/arquivos-postgres";
import { ArquivosController } from "./presentation/http/arquivos.controller";

/** Operações internas do armazenamento privado, com chave derivada da empresa pelo módulo chamador. */
export abstract class ArmazenamentoPrivado {
  abstract tamanho(chave: string): Promise<number | null>;
  abstract urlParaObjetoVerificado(chave: string, tamanho: number, checksum: string): Promise<string>;
  abstract lerObjetoLimitado(chave: string, limite: number): Promise<Buffer | null>;
}

@Module({
  imports: [EmpresaModule],
  controllers: [ArquivosController],
  exports: [ArmazenamentoPrivado],
  providers: [
    ArquivosPostgres,
    { provide: ArmazenamentoPrivado, useExisting: ArmazenamentoS3 },
    { provide: ArmazenamentoS3, inject: [CONFIG], useFactory: (config: Config) => new ArmazenamentoS3(config.aws, config.timeout, config.s3EndpointPublico) },
    {
      provide: ArquivosService, inject: [ArquivosPostgres, ArmazenamentoS3],
      useFactory: (repositorio: ArquivosPostgres, armazenamento: ArmazenamentoS3) => new ArquivosService(repositorio, armazenamento),
    },
  ],
})
export class ArquivosModule {}
