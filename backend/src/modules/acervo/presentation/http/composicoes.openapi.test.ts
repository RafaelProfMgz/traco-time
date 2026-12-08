import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { EmpresaService } from "../../../empresa/application/empresa.service";
import { ComposicoesService } from "../../application/composicoes.service";
import { ComposicoesController } from "./composicoes.controller";

type Operacao = {
  "x-permissao"?: string;
  responses: Record<string, { content?: Record<string, { schema: Record<string, unknown> }> }>;
};
type Documento = { paths: Record<string, Record<string, Operacao>>; components: { schemas: Record<string, Record<string, unknown>> } };

const COMPONENTES = ["Composicao", "ItemComposicao", "NovaComposicao", "NovoItemComposicao"];

@Module({
  controllers: [ComposicoesController],
  providers: [{ provide: EmpresaService, useValue: {} }, { provide: ComposicoesService, useValue: {} }],
})
class ComposicoesOpenApiModule {}

async function gerarComposicoesOpenApi() {
  const app = await NestFactory.create(ComposicoesOpenApiModule, { logger: false, abortOnError: false });
  const documento = SwaggerModule.createDocument(app, new DocumentBuilder().addBearerAuth(
    { type: "http", scheme: "bearer" }, "HTTPBearer").build()) as unknown as Documento;
  await app.close();
  return JSON.parse(JSON.stringify(documento)) as Documento;
}

test("GET e POST /composicoes conferem com docs/api/openapi.json, com permissões e erros em {detail} e 422 em lista", async () => {
  const gerado = await gerarComposicoesOpenApi();
  const contrato = JSON.parse(readFileSync("../docs/api/openapi.json", "utf8")) as Documento;
  assert.deepEqual(Object.keys(gerado.paths), ["/composicoes"]);
  assert.deepEqual(Object.keys(gerado.paths["/composicoes"]).sort(), ["get", "post"]);
  assert.deepEqual(gerado.paths["/composicoes"], contrato.paths["/composicoes"]);
  const { get, post } = gerado.paths["/composicoes"];
  assert.equal(get["x-permissao"], "insumo:ver");
  assert.equal(post["x-permissao"], "insumo:gerenciar");
  for (const operacao of [get, post]) {
    assert.equal(operacao.responses["403"].content?.["application/json"].schema.$ref, "#/components/schemas/Erro");
    assert.equal(operacao.responses["422"].content?.["application/json"].schema.$ref, "#/components/schemas/HTTPValidationError");
  }
  assert.ok(post.responses["201"]);
  for (const nome of COMPONENTES) assert.deepEqual(gerado.components.schemas[nome], contrato.components.schemas[nome], nome);
});
