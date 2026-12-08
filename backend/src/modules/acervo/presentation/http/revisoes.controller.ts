import {
  Body, Controller, Get, InternalServerErrorException, Param, Post, Res, UnprocessableEntityException, UseFilters, UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import type { Ator } from "../../../empresa/application/empresa.service";
import { AtorAtual, EmpresaAtiva, ErroAcessoFilter, FirebaseGuard } from "../../../empresa/presentation/http/acesso.http";
import type { Leitura } from "../../application/orcamentos.service";
import { RevisoesService } from "../../application/revisoes.service";
import { ApiLeitura, Erro } from "./acervo.openapi";
import { coletar, inteiro, uuid } from "./parametros.http";
import { NovaRevisaoDto } from "./revisoes.dto";
import { RevisaoOrcamentoResposta, RevisaoOrcamentoResumoResposta } from "./revisoes.response";
import { lerPedidoDeRevisao } from "./revisoes.schema";

export const ORCAMENTO = { name: "orcamento_id", schema: { type: "string", format: "uuid" } };
export const NUMERO = { name: "numero", schema: { type: "integer", minimum: 1, maximum: 2147483647 } };

/** Caminho (e corpo, se houver) validados juntos: os 422 voltam numa lista só, como o FastAPI. */
export function lerCaminho<T>(
  caminho: { orcamento_id: string; numero?: string }, lerCorpo?: () => Leitura<T>,
): () => Leitura<{ id: string; numero: number; dados: T }> {
  return () => {
    const falhas: object[] = [];
    let lidos = { id: "", numero: 0 };
    try {
      lidos = coletar({
        id: () => uuid(caminho.orcamento_id, "orcamento_id"),
        numero: () => (caminho.numero === undefined ? 0 : Number(inteiro(caminho.numero, "path", "numero", 2147483647n))),
      });
    } catch (erro) {
      if (!(erro instanceof UnprocessableEntityException)) throw erro;
      falhas.push(...(erro.getResponse() as { detail: object[] }).detail);
    }
    const corpo = lerCorpo?.() ?? { ok: true as const, valor: undefined as T };
    if (!corpo.ok) falhas.push(...corpo.detail);
    return falhas.length || !corpo.ok ? { ok: false, detail: falhas } : { ok: true, valor: { ...lidos, dados: corpo.valor } };
  };
}

export function respostaDe<T>(resultado: { ok: T } | { invalido: object[] }): T {
  if ("invalido" in resultado) throw new UnprocessableEntityException({ detail: resultado.invalido });
  return resultado.ok;
}

@ApiTags("Acervo")
@ApiBearerAuth("HTTPBearer")
@UseFilters(ErroAcessoFilter)
@UseGuards(FirebaseGuard)
@Controller("orcamentos")
export class RevisoesController {
  constructor(private readonly revisoes: RevisoesService) {}

  @Post(":orcamento_id/revisoes")
  @ApiLeitura({
    operationId: "emitir_revisao_orcamentos__orcamento_id__revisoes_post", summary: "Emitir Revisao", permissao: "orcamento:criar",
    detalhe: "Grava uma revisão imutável do rascunho atual (linhas, quantidades, preços, origens) e dos serviços do cálculo vinculado,\n"
      + "com cobertura, totais e pendências. 201 na primeira vez; a mesma `chave_idempotencia` devolve a revisão já gravada\n"
      + "com 200, sem duplicar. Com `rascunho_versao` diferente da versão atual do rascunho, 409.",
    naoEncontrado: true, caminho: [ORCAMENTO], status: 201, resposta: RevisaoOrcamentoResposta,
  })
  @ApiResponse({ status: 200, description: "Revisão já emitida com esta chave", type: RevisaoOrcamentoResposta })
  @ApiResponse({ status: 409, description: "O rascunho mudou desde a última leitura", type: Erro })
  @ApiBody({ type: NovaRevisaoDto })
  async emitir(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Param("orcamento_id") id: string,
    @Body() corpo: unknown, @Res({ passthrough: true }) http: Response) {
    const lido = lerCaminho({ orcamento_id: id }, () => lerPedidoDeRevisao(corpo));
    const resultado = await this.revisoes.emitir(ator, empresa, lido);
    if ("invalido" in resultado) throw new UnprocessableEntityException({ detail: resultado.invalido });
    if ("interno" in resultado) throw new InternalServerErrorException();
    if ("repetida" in resultado) {
      http.status(200);
      return resultado.repetida;
    }
    return resultado.criada;
  }

  @Get(":orcamento_id/revisoes")
  @ApiLeitura({
    operationId: "listar_revisoes_orcamentos__orcamento_id__revisoes_get", summary: "Listar Revisoes", permissao: "orcamento:ver",
    detalhe: "Revisões emitidas, da mais nova para a mais antiga. Orçamento sem revisão devolve lista vazia.",
    naoEncontrado: true, caminho: [ORCAMENTO], resposta: [RevisaoOrcamentoResumoResposta],
  })
  async listar(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined, @Param("orcamento_id") id: string) {
    const lido = lerCaminho({ orcamento_id: id });
    return respostaDe(await this.revisoes.listar(ator, empresa, () => {
      const caminho = lido();
      return caminho.ok ? { ok: true, valor: caminho.valor.id } : caminho;
    }));
  }

  @Get(":orcamento_id/revisoes/:numero")
  @ApiLeitura({
    operationId: "detalhar_revisao_orcamentos__orcamento_id__revisoes__numero__get", summary: "Detalhar Revisao",
    permissao: "orcamento:ver",
    detalhe: "A revisão como foi gravada: mudanças posteriores no rascunho, na tabela de preços, no catálogo ou no SINAPI\n"
      + "não a alteram. Sem `preco:ver`, preços, custos e totais vêm nulos e as quantidades ficam.",
    naoEncontrado: true, caminho: [ORCAMENTO, NUMERO], resposta: RevisaoOrcamentoResposta,
  })
  async detalhar(@AtorAtual() ator: Ator, @EmpresaAtiva() empresa: string | undefined,
    @Param("orcamento_id") id: string, @Param("numero") numero: string) {
    return respostaDe(await this.revisoes.obter(ator, empresa, lerCaminho({ orcamento_id: id, numero })));
  }
}
