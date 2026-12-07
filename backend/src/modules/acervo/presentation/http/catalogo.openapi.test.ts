import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { EmpresaService } from "../../../empresa/application/empresa.service";
import { CatalogoService } from "../../application/catalogo.service";
import { CatalogoController } from "./catalogo.controller";

type Operacao = {
  operationId: string; tags: string[]; "x-permissao"?: string;
  parameters?: { in: string; name: string }[];
  responses: Record<string, { description?: string; content?: Record<string, { schema: Record<string, unknown> }> }>;
};
type Documento = { paths: Record<string, Record<string, Operacao>>; components: { schemas: Record<string, Record<string, unknown>> } };

const ROTAS = ["/catalogo/modelos", "/catalogo/modelos/{modelo_versao_id}"];
const COMPONENTES = ["ModeloDoCatalogo", "ModeloDoCatalogoDetalhe", "QuantitativoDoModelo", "FatorDoModelo"];

@Module({
  controllers: [CatalogoController],
  providers: [{ provide: EmpresaService, useValue: {} }, { provide: CatalogoService, useValue: {} }],
})
class CatalogoOpenApiModule {}

async function gerar() {
  const app = await NestFactory.create(CatalogoOpenApiModule, { logger: false, abortOnError: false });
  const documento = SwaggerModule.createDocument(app, new DocumentBuilder().addBearerAuth(
    { type: "http", scheme: "bearer" }, "HTTPBearer").build()) as unknown as Documento;
  await app.close();
  return JSON.parse(JSON.stringify(documento)) as Documento;
}

test("GET /catalogo/modelos e o detalhe conferem com docs/api/openapi.json, com obra:ver e erros em {detail}", async () => {
  const gerado = await gerar();
  const contrato = JSON.parse(readFileSync("../docs/api/openapi.json", "utf8")) as Documento;
  assert.deepEqual(Object.keys(gerado.paths), ROTAS);
  for (const rota of ROTAS) {
    assert.ok(contrato.paths[rota]?.get, `GET ${rota} ausente do contrato`);
    assert.deepEqual(gerado.paths[rota].get, contrato.paths[rota].get, rota);
    assert.equal(gerado.paths[rota].get["x-permissao"], "obra:ver");
    assert.equal(gerado.paths[rota].get.responses["403"].content?.["application/json"].schema.$ref, "#/components/schemas/Erro");
  }
  assert.ok(gerado.paths[ROTAS[1]].get.responses["404"], "detalhe sem 404");
  for (const nome of COMPONENTES) assert.deepEqual(gerado.components.schemas[nome], contrato.components.schemas[nome], nome);
});
