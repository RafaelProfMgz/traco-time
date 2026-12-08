import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { EmpresaService } from "../../../empresa/application/empresa.service";
import { RevisoesService } from "../../application/revisoes.service";
import { RevisoesController } from "./revisoes.controller";

type Operacao = { "x-permissao"?: string; responses: Record<string, { content?: Record<string, { schema: Record<string, unknown> }> }> };
type Documento = { paths: Record<string, Record<string, Operacao>>; components: { schemas: Record<string, Record<string, unknown>> } };

const COMPONENTES = [
  "NovaRevisaoOrcamento", "ServicoEmitido", "RevisaoOrcamento", "RevisaoOrcamentoResumo", "LinhaEmitida", "OrigemDaLinhaEmitida",
  "OrigemCalculadaDaLinha", "CoberturaDaRevisao", "PendenciaDaRevisao", "ResponsavelDaRevisao",
];

@Module({
  controllers: [RevisoesController],
  providers: [{ provide: EmpresaService, useValue: {} }, { provide: RevisoesService, useValue: {} }],
})
class RevisoesOpenApiModule {}

async function gerar() {
  const app = await NestFactory.create(RevisoesOpenApiModule, { logger: false, abortOnError: false });
  const documento = SwaggerModule.createDocument(app, new DocumentBuilder().addBearerAuth(
    { type: "http", scheme: "bearer" }, "HTTPBearer").build());
  await app.close();
  return JSON.parse(JSON.stringify(documento)) as Documento;
}

test("revisões do orçamento conferem com docs/api/openapi.json: permissões, 201/200 da emissão, 409 e 422 em lista", async () => {
  const gerado = await gerar();
  const contrato = JSON.parse(readFileSync("../docs/api/openapi.json", "utf8")) as Documento;
  assert.deepEqual(Object.keys(gerado.paths).sort(), ["/orcamentos/{orcamento_id}/revisoes", "/orcamentos/{orcamento_id}/revisoes/{numero}"]);
  for (const rota of Object.keys(gerado.paths)) assert.deepEqual(gerado.paths[rota], contrato.paths[rota], rota);
  const { post, get: listar } = gerado.paths["/orcamentos/{orcamento_id}/revisoes"];
  const detalhar = gerado.paths["/orcamentos/{orcamento_id}/revisoes/{numero}"].get;
  assert.deepEqual([post["x-permissao"], listar["x-permissao"], detalhar["x-permissao"]], ["orcamento:criar", "orcamento:ver", "orcamento:ver"]);
  assert.deepEqual(Object.keys(post.responses).sort(), ["200", "201", "400", "401", "403", "404", "409", "422", "503"]);
  assert.equal(post.responses["409"].content?.["application/json"].schema.$ref, "#/components/schemas/Erro");
  for (const operacao of [post, listar, detalhar]) {
    assert.equal(operacao.responses["422"].content?.["application/json"].schema.$ref, "#/components/schemas/HTTPValidationError");
  }
  for (const nome of COMPONENTES) assert.deepEqual(gerado.components.schemas[nome], contrato.components.schemas[nome], nome);
  const detalhe = contrato.components.schemas.OrcamentoDetalhe as { required: string[] };
  assert.ok(detalhe.required.includes("rascunho_versao"));
});
