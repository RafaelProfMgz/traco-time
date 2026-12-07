import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from "@nestjs/swagger";
import { registrarSchemasPadrao } from "../../../../infra/http/openapi";
import { EmpresaService } from "../../../empresa/application/empresa.service";
import { PedidosPublico } from "../../../pedidos/pedidos.module";
import { PlanejamentoService } from "../../application/planejamento.service";
import { PodePlanejar, ReceberAnexos } from "./anexos.http";
import { PlanejamentoController } from "./planejamento.controller";

type Esquema = Record<string, unknown>;
type Operacao = {
  requestBody?: { required?: boolean; content: Record<string, { schema: Esquema }> };
  responses: Record<string, { description?: string; content?: Record<string, { schema: Esquema }> }>;
  [chave: string]: unknown;
};

const ROTA = "/planejamento/assistente";

@Module({
  controllers: [PlanejamentoController],
  providers: [
    { provide: EmpresaService, useValue: {} },
    { provide: PlanejamentoService, useValue: {} },
    { provide: PedidosPublico, useValue: {} },
    PodePlanejar,
    ReceberAnexos,
  ],
})
class PlanejamentoOpenApiModule {}

async function gerar() {
  const app = await NestFactory.create(PlanejamentoOpenApiModule, { logger: false, abortOnError: false });
  const documento = registrarSchemasPadrao(SwaggerModule.createDocument(app, new DocumentBuilder().addBearerAuth(
    { type: "http", scheme: "bearer" }, "HTTPBearer").build()));
  await app.close();
  return JSON.parse(JSON.stringify(documento)) as OpenAPIObject;
}

const legado = () => JSON.parse(readFileSync("../docs/api/openapi.json", "utf8")) as OpenAPIObject;

function resolver(documento: OpenAPIObject, esquema: Esquema): Esquema {
  const ref = esquema.$ref;
  if (typeof ref !== "string") return esquema;
  return documento.components?.schemas?.[ref.split("/").pop() as string] as Esquema;
}

const operacao = (documento: OpenAPIObject) => (documento.paths[ROTA] as unknown as { post: Operacao }).post;

test("OpenAPI do assistente aceita JSON e multipart e confere com o contrato", async () => {
  const gerado = await gerar();
  const contrato = legado();
  const novo = operacao(gerado);
  const antigo = operacao(contrato);

  assert.deepEqual(Object.keys(novo.requestBody?.content ?? {}).sort(), ["application/json", "multipart/form-data"]);
  assert.deepEqual(Object.keys(antigo.requestBody?.content ?? {}).sort(), ["application/json", "multipart/form-data"]);
  assert.equal(novo.requestBody?.required, antigo.requestBody?.required);
  assert.deepEqual(novo.requestBody?.content["application/json"].schema, antigo.requestBody?.content["application/json"].schema);
  assert.deepEqual(
    resolver(gerado, novo.requestBody?.content["multipart/form-data"].schema as Esquema),
    resolver(contrato, antigo.requestBody?.content["multipart/form-data"].schema as Esquema),
  );
  for (const campo of ["operationId", "summary", "description", "x-permissao", "tags", "security"]) {
    assert.deepEqual(novo[campo], antigo[campo], campo);
  }
  assert.deepEqual(Object.keys(novo.responses).sort(), Object.keys(antigo.responses).sort());
  assert.deepEqual(novo.responses["200"], antigo.responses["200"]);
});

test("OpenAPI do assistente: o corpo JSON ganha só a base opcional e os anexos são no máximo 3", async () => {
  const contrato = legado();
  const json = resolver(contrato, operacao(contrato).requestBody?.content["application/json"].schema as Esquema);
  assert.deepEqual(Object.keys(json.properties as object), ["pergunta", "base"]);
  const multipart = resolver(contrato, operacao(contrato).requestBody?.content["multipart/form-data"].schema as Esquema);
  const { anexos, pergunta, base } = multipart.properties as Record<string, Esquema>;
  assert.deepEqual([base.enum, base.default], [["minhas", "comum", "ambas"], "minhas"]);
  assert.equal(anexos.maxItems, 3);
  assert.deepEqual([pergunta.minLength, pergunta.maxLength], [3, 2000]);
  assert.deepEqual(multipart.required, ["pergunta"]);
});

test("OpenAPI do assistente não deixa a extensão interna no documento", async () => {
  assert.doesNotMatch(JSON.stringify(await gerar()), /x-corpo-multipart/);
});
