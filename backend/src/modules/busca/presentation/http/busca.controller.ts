import { Catch, Controller, Get, Query, UseFilters, UseGuards, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { inteiroJson } from "../../../acervo/infra/inteiro-json";
import type { Ator } from "../../../empresa/application/empresa.service";
import { AtorAtual, EmpresaAtiva, ErroAcessoFilter, FirebaseGuard } from "../../../empresa/presentation/http/acesso.http";
import { BuscaService } from "../../application/busca.service";
import { BuscaIndisponivel, DETALHE_INDISPONIVEL } from "../../domain/busca";
import { ApiBusca, ApiBuscaGlobal, consulta, filtrosDeItens, incluirPendentes, limite, obraId, offset, tipoHistorico } from "./busca.openapi";
import {
  OrcamentoResumo, ResultadoBuscaGlobal, ResultadoBuscaHistorico, ResultadoBuscaItens, ResultadoBuscaTextos,
} from "./busca.response";
import { parametrosGlobal, parametrosHistorico, parametrosItens, parametrosOrcamentos, parametrosTextos } from "./parametros.http";

@Catch(BuscaIndisponivel)
export class BuscaIndisponivelFilter implements ExceptionFilter<BuscaIndisponivel> {
  catch(_: BuscaIndisponivel, host: ArgumentsHost) {
    host.switchToHttp().getResponse<Response>().status(503).json({ detail: DETALHE_INDISPONIVEL });
  }
}

type Query = Record<string, unknown>;

@ApiTags("Busca")
@ApiBearerAuth("HTTPBearer")
@UseFilters(ErroAcessoFilter, BuscaIndisponivelFilter)
@UseGuards(FirebaseGuard)
@Controller("busca")
export class BuscaController {
  constructor(private readonly busca: BuscaService) {}

  @Get("global")
  @ApiBuscaGlobal(ResultadoBuscaGlobal)
  async global(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Query() query: Query) {
    const acesso = await this.busca.acessar(ator, empresa, "");
    const { q, limite } = parametrosGlobal(query);
    return this.busca.global(ator, acesso, q, limite);
  }

  @Get("itens")
  @ApiBusca({
    operationId: "buscar_itens_busca_itens_get", summary: "Buscar Itens", permissao: "projeto:ver",
    parametros: [consulta("Texto para buscar nos itens revisados"), ...filtrosDeItens, limite(20, 100), offset],
    resposta: ResultadoBuscaItens,
  })
  async itens(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Query() query: Query) {
    const acesso = await this.busca.acessar(ator, empresa, "projeto:ver");
    return this.busca.itens(ator, acesso, parametrosItens(query));
  }

  @Get("textos")
  @ApiBusca({
    operationId: "buscar_textos_busca_textos_get", summary: "Buscar Textos", permissao: "projeto:ver",
    detalhe: "Trechos dos documentos (PDF, DOCX, CSV, TXT...) com a origem: arquivo e página.\n\n"
      + "É texto bruto lido do arquivo, sem revisão humana (`revisado: false`): serve para achar e\n"
      + "conferir o documento, não como valor de referência.",
    parametros: [consulta("Texto para buscar no conteúdo dos documentos"), obraId, limite(10, 50), offset],
    resposta: ResultadoBuscaTextos,
  })
  async textos(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Query() query: Query) {
    const acesso = await this.busca.acessar(ator, empresa, "projeto:ver");
    return this.busca.textos(ator, acesso, parametrosTextos(query));
  }

  @Get("orcamentos")
  @ApiBusca({
    operationId: "buscar_orcamentos_busca_orcamentos_get", summary: "Buscar Orcamentos", permissao: "orcamento:ver",
    detalhe: "Orçamentos salvos que casam com a busca, do mais relevante ao menos.\n\n"
      + "Um orçamento recém-salvo entra no índice em poucos segundos (indexador em segundo plano).",
    parametros: [consulta("Código, título, pedido, item ou obra"), limite(10, 50)],
    resposta: OrcamentoResumo, lista: true,
  })
  async orcamentos(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Query() query: Query) {
    const acesso = await this.busca.acessar(ator, empresa, "orcamento:ver");
    const { q, limite } = parametrosOrcamentos(query);
    return this.busca.orcamentos(ator, acesso, q, limite);
  }

  @Get("historico")
  @ApiBusca({
    operationId: "buscar_historico_busca_historico_get", summary: "Buscar Historico", permissao: "projeto:ver",
    detalhe: "Busca rápida (Meilisearch) em todas as planilhas de gestão importadas: propostas, custos\n"
      + "por centro de custo, quantitativos, orçamentos, preços, indicadores, armazéns e linhas brutas.\n"
      + "Por padrão só devolve o que passou pela revisão humana.",
    parametros: [consulta("Texto para buscar no histórico das planilhas"), tipoHistorico, obraId, incluirPendentes, limite(20, 100), offset],
    resposta: ResultadoBuscaHistorico,
  })
  async historico(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Query() query: Query) {
    const acesso = await this.busca.acessar(ator, empresa, "projeto:ver");
    const { total_estimado, registros } = await this.busca.historico(ator, acesso, parametrosHistorico(query));
    return {
      total_estimado,
      registros: registros.map(({ tipo, registro_id, ...resto }) => ({ tipo, registro_id: inteiroJson(registro_id), ...resto })),
    };
  }
}
