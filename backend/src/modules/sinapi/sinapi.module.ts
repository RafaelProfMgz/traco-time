import { Module } from "@nestjs/common";
import { PostgresModule } from "../../infra/database/postgres.module";
import { SinapiService } from "./application/sinapi.service";
import type {
  ComposicaoAberta, ParametrosBusca, ParametrosCodigos, ParametrosComposicao, ResultadoBusca,
} from "./domain/sinapi";
import { SinapiPostgres } from "./infra/sinapi-postgres";

export { CODIGOS_MAXIMOS, ParametroSinapiInvalido, ReferenciaSinapiAusente, REGIMES, TIPOS, UFS } from "./domain/sinapi";
export type {
  Composicao, ComposicaoAberta, Insumo, ItemComposicao, ItemSinapi, ParametrosBusca, ParametrosCodigos, ParametrosComposicao,
  Referencia, Regime, ResultadoBusca, TipoSinapi, Uf,
} from "./domain/sinapi";

/**
 * Leitura pública da base SINAPI para os outros módulos (injete `SinapiPublica`). O dado é público e igual para
 * todas as empresas; quem chama decide quem pode ver preço.
 * Sem `mes`, vale o mês mais recente importado para a UF e o regime. Sem referência importada lança
 * `ReferenciaSinapiAusente`, nunca troca de UF, mês ou regime. Parâmetro inválido lança `ParametroSinapiInvalido`.
 * Preço, custo e coeficiente são string decimal com a escala da coluna, ou null quando a planilha não traz.
 */
export abstract class SinapiPublica {
  /** Insumos ou composições por código exato ou por texto (todas as palavras, sem acento). */
  abstract buscar(parametros: ParametrosBusca): Promise<ResultadoBusca>;
  /** A composição com seus itens (insumos e composições filhas) e o preço de cada item na mesma referência. */
  abstract abrirComposicao(parametros: ParametrosComposicao): Promise<ComposicaoAberta | null>;
  /**
   * Insumos e composições com esses códigos na referência mais recente da UF e do regime com mês até `ate` (nunca uma
   * posterior). Sem nenhuma até `ate` lança `ReferenciaSinapiAusente`. Código que não existe na referência não aparece.
   */
  abstract consultarCodigos(parametros: ParametrosCodigos): Promise<ResultadoBusca>;
}

class SinapiPublicaImpl extends SinapiPublica {
  constructor(private readonly sinapi: SinapiService) {
    super();
  }

  buscar(parametros: ParametrosBusca) {
    return this.sinapi.buscar(parametros);
  }

  consultarCodigos(parametros: ParametrosCodigos) {
    return this.sinapi.consultarCodigos(parametros);
  }

  abrirComposicao(parametros: ParametrosComposicao) {
    return this.sinapi.abrirComposicao(parametros);
  }
}

@Module({
  imports: [PostgresModule],
  exports: [SinapiPublica],
  providers: [
    SinapiPostgres,
    { provide: SinapiService, inject: [SinapiPostgres], useFactory: (dados: SinapiPostgres) => new SinapiService(dados) },
    { provide: SinapiPublica, inject: [SinapiService], useFactory: (sinapi: SinapiService) => new SinapiPublicaImpl(sinapi) },
  ],
})
export class SinapiModule {}
