import { Body, Controller, Get, Post, Query, UnprocessableEntityException, UseFilters, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiTags } from "@nestjs/swagger";
import type { Ator } from "../../../empresa/application/empresa.service";
import { AtorAtual, EmpresaAtiva, ErroAcessoFilter, FirebaseGuard } from "../../../empresa/presentation/http/acesso.http";
import { lerTexto } from "../../../../infra/http/pydantic";
import { ComposicoesService } from "../../application/composicoes.service";
import { CODIGO_COMPOSICAO } from "../../domain/composicao";
import { ApiLeitura } from "./acervo.openapi";
import { NovaComposicaoDto } from "./composicoes.dto";
import { ComposicaoResposta } from "./composicoes.response";
import { lerNovaComposicao } from "./composicoes.schema";
import { coletar, escalar, inteiro, invalido } from "./parametros.http";

const FILTROS = [
  { name: "codigo", description: "Só as versões deste código",
    schema: { type: "string", maxLength: 60, pattern: CODIGO_COMPOSICAO.source, nullable: true } },
  { name: "limite", schema: { type: "integer", default: 100, minimum: 1, maximum: 500 } },
];

@ApiTags("Acervo")
@ApiBearerAuth("HTTPBearer")
@UseFilters(ErroAcessoFilter)
@UseGuards(FirebaseGuard)
@Controller("composicoes")
export class ComposicoesController {
  constructor(private readonly composicoes: ComposicoesService) {}

  @Get()
  @ApiLeitura({
    operationId: "listar_composicoes_composicoes_get", summary: "Listar Composicoes", permissao: "insumo:ver",
    detalhe: "Versões das composições da empresa ativa (sem as comuns), por código e da versão mais nova para a mais antiga.",
    consulta: FILTROS, resposta: [ComposicaoResposta],
  })
  listar(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined,
    @Query("codigo") codigo?: string | string[], @Query("limite") limite?: string | string[]) {
    const lido = coletar({
      codigo: () => {
        const valor = escalar(codigo);
        if (valor === undefined) return undefined;
        const texto = lerTexto(valor, { maxLength: 60, pattern: CODIGO_COMPOSICAO });
        return texto.ok ? valor : invalido(texto.type, "query", "codigo", valor, texto.msg, texto.ctx);
      },
      limite: () => Number(inteiro(escalar(limite) ?? "100", "query", "limite", 500n, { ge: 1n })),
    });
    return this.composicoes.listar(ator, empresa, lido.codigo, lido.limite);
  }

  @Post()
  @ApiLeitura({
    operationId: "criar_composicao_composicoes_post", summary: "Criar Versao De Composicao", permissao: "insumo:gerenciar",
    detalhe: "Grava a versão seguinte da composição da empresa (a primeira, se o código é novo). Versões não são alteradas.\n"
      + "A vigência só avança; filha precisa estar vigente na data (da empresa ou comum); ciclo de filhas dá 422.",
    status: 201, resposta: ComposicaoResposta,
  })
  @ApiBody({ type: NovaComposicaoDto })
  async criar(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Body() corpo: unknown) {
    const resultado = await this.composicoes.criar(ator, empresa, () => lerNovaComposicao(corpo));
    if ("invalido" in resultado) throw new UnprocessableEntityException({ detail: resultado.invalido });
    return resultado.ok;
  }
}
