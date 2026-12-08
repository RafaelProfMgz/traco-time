import { Body, Controller, Get, Put, UnprocessableEntityException, UseFilters, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Ator } from "../../../empresa/application/empresa.service";
import { AtorAtual, EmpresaAtiva, ErroAcessoFilter, FirebaseGuard } from "../../../empresa/presentation/http/acesso.http";
import {
  PERMISSAO_GRAVAR_POLITICA, PERMISSAO_VER_POLITICA, PoliticaPrecoService,
} from "../../application/politica-preco.service";
import { ApiLeitura } from "./acervo.openapi";
import { NovaPoliticaPrecoDto } from "./politica-preco.dto";
import { PoliticaPrecoResposta } from "./politica-preco.response";

@ApiTags("Histórico")
@ApiBearerAuth("HTTPBearer")
@UseFilters(ErroAcessoFilter)
@UseGuards(FirebaseGuard)
@Controller("politica-preco")
export class PoliticaPrecoController {
  constructor(private readonly politicas: PoliticaPrecoService) {}

  @Get()
  @ApiLeitura({
    operationId: "obter_politica_preco_politica_preco_get", summary: "Obter Politica De Preco", permissao: PERMISSAO_VER_POLITICA,
    detalhe: "Política de preço da empresa. Sem política salva, `padrao` é verdadeiro e `fontes` é a ordem padrão.",
    resposta: PoliticaPrecoResposta,
  })
  obter(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa?: string) {
    return this.politicas.obter(ator, empresa);
  }

  @Put()
  @ApiLeitura({
    operationId: "gravar_politica_preco_politica_preco_put", summary: "Gravar Politica De Preco", permissao: PERMISSAO_GRAVAR_POLITICA,
    detalhe: "Substitui a ordem das fontes e o fornecedor preferido. Orçamentos e revisões já gravados mantêm os seus valores.",
    resposta: PoliticaPrecoResposta,
  })
  async gravar(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Body() nova: NovaPoliticaPrecoDto) {
    const resultado = await this.politicas.gravar(ator, empresa, {
      fontes: nova.fontes, fornecedor_preferido_id: nova.fornecedor_preferido_id ?? null,
    });
    if ("invalido" in resultado) throw new UnprocessableEntityException({ detail: resultado.invalido });
    return resultado.politica;
  }
}
