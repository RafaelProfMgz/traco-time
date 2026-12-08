import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { EmpresaService } from "../../../empresa/application/empresa.service";
import { PlanilhaRevisaoService } from "../../application/planilha-revisao.service";
import { RevisaoPlanilhaController } from "./revisao-planilha.controller";

type Documento = { paths: Record<string, Record<string, { "x-permissao"?: string; responses: Record<string, unknown> }>> };
const ROTA = "/orcamentos/{orcamento_id}/revisoes/{numero}/planilha";

@Module({
  controllers: [RevisaoPlanilhaController],
  providers: [{ provide: EmpresaService, useValue: {} }, { provide: PlanilhaRevisaoService, useValue: {} }],
})
class PlanilhaOpenApiModule {}

test("GET da planilha da revisão confere com docs/api/openapi.json, exige orcamento:exportar e devolve xlsx ou csv", async () => {
  const app = await NestFactory.create(PlanilhaOpenApiModule, { logger: false, abortOnError: false });
  const gerado = JSON.parse(JSON.stringify(SwaggerModule.createDocument(app, new DocumentBuilder().addBearerAuth(
    { type: "http", scheme: "bearer" }, "HTTPBearer").build()))) as Documento;
  await app.close();
  const contrato = JSON.parse(readFileSync("../docs/api/openapi.json", "utf8")) as Documento;
  assert.deepEqual(Object.keys(gerado.paths), [ROTA]);
  assert.deepEqual(gerado.paths[ROTA], contrato.paths[ROTA]);
  assert.equal(gerado.paths[ROTA].get["x-permissao"], "orcamento:exportar");
  assert.deepEqual(Object.keys(gerado.paths[ROTA].get.responses).sort(), ["200", "400", "401", "403", "404", "422", "503"]);
});
