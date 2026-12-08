import { Controller, Get, Param, Query, UseFilters, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Ator } from "../../../empresa/application/empresa.service";
import { AtorAtual, EmpresaAtiva, ErroAcessoFilter, FirebaseGuard } from "../../../empresa/presentation/http/acesso.http";
import { lerDecimal, lerLiteral } from "../../../../infra/http/pydantic";
import { CatalogoService } from "../../application/catalogo.service";
import { UFS, type FiltroCatalogo, type Uf } from "../../domain/catalogo";
import { ApiLeitura, ID_BIGINT } from "./acervo.openapi";
import { ModeloDoCatalogoDetalheResposta, ModeloDoCatalogoResposta } from "./catalogo.response";
import { coletar, escalar, inteiro, invalido, texto } from "./parametros.http";

const MODELO = [{ name: "modelo_versao_id", schema: ID_BIGINT }];
const FILTROS = [
  { name: "tipologia", description: "Tipologia, sem diferenciar maiúsculas nem acentos",
    schema: { type: "string", maxLength: 80, nullable: true } },
  { name: "uf", schema: { type: "string", enum: [...UFS], nullable: true } },
  { name: "area_m2", description: "Porte: só versões cuja faixa de porte contém esta área (m²)",
    schema: { anyOf: [{ type: "number", minimum: 0 }, { type: "string" }, { type: "null" }] } },
  { name: "limite", schema: { type: "integer", default: 100, minimum: 1, maximum: 500 } },
];

function filtro(tipologia?: string, uf?: string, area?: string, limite?: string) {
  return coletar({
    tipologia: () => texto(tipologia, "tipologia", 80),
    uf: () => {
      if (uf === undefined) return undefined;
      const lido = lerLiteral(uf, UFS);
      return lido.ok ? uf as Uf : invalido(lido.type, "query", "uf", uf, lido.msg, lido.ctx);
    },
    area_m2: () => {
      if (area === undefined) return undefined;
      const lido = lerDecimal(area, { ge: 0, maxDigits: 18, decimalPlaces: 4 });
      return lido.ok ? lido.value : invalido(lido.type, "query", "area_m2", area, lido.msg, lido.ctx);
    },
    limite: () => Number(inteiro(limite ?? "100", "query", "limite", 500n, { ge: 1n })),
  });
}

@ApiTags("Acervo")
@ApiBearerAuth("HTTPBearer")
@UseFilters(ErroAcessoFilter)
@UseGuards(FirebaseGuard)
@Controller("catalogo/modelos")
export class CatalogoController {
  constructor(private readonly catalogo: CatalogoService) {}

  @Get()
  @ApiLeitura({
    operationId: "listar_modelos_catalogo_modelos_get", summary: "Listar Modelos Do Catalogo", permissao: "obra:ver",
    detalhe: "Versões publicadas do catálogo comum de obras-modelo, iguais para qualquer empresa (só leitura).\n"
      + "Versão retirada não aparece aqui, mas continua aberta por id.",
    consulta: FILTROS, resposta: [ModeloDoCatalogoResposta],
  })
  listar(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined,
    @Query("tipologia") tipologia?: string | string[], @Query("uf") uf?: string | string[],
    @Query("area_m2") area?: string | string[], @Query("limite") limite?: string | string[]) {
    const { limite: maximo, ...filtros } = filtro(escalar(tipologia), escalar(uf), escalar(area), escalar(limite));
    return this.catalogo.listar(ator, empresa, filtros as FiltroCatalogo, maximo);
  }

  @Get(":modelo_versao_id")
  @ApiLeitura({
    operationId: "detalhar_modelo_catalogo_modelos__modelo_versao_id__get", summary: "Detalhar Modelo Do Catalogo",
    permissao: "obra:ver",
    detalhe: "Versão de obra-modelo com quantitativos e fatores de consumo, publicada ou retirada (estado).",
    naoEncontrado: true, caminho: MODELO, resposta: ModeloDoCatalogoDetalheResposta,
  })
  detalhar(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Param("modelo_versao_id") id: string) {
    return this.catalogo.detalhar(ator, empresa, inteiro(id, "path", "modelo_versao_id", 9223372036854775807n).toString());
  }
}
