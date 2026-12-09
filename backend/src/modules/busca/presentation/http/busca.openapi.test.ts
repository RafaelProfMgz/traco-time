import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { registrarSchemasPadrao } from "../../../../infra/http/openapi";
import { EmpresaService } from "../../../empresa/application/empresa.service";
import { BuscaService } from "../../application/busca.service";
import { BuscaController } from "./busca.controller";

type Esquema = Record<string, unknown>;
type Parametro = { in: string; name: string; required?: boolean; description?: string; schema?: Esquema };
type Operacao = {
  operationId: string; tags: string[]; security?: unknown; "x-permissao"?: string; summary?: string; description?: string;
  parameters?: Parametro[]; responses: Record<string, { description?: string; content?: Record<string, { schema?: Esquema }> }>;
};
type Documento = { paths: Record<string, { get?: Operacao }>; components: { schemas: Record<string, Esquema> } };

const ROTAS = ["/busca/global", "/busca/historico", "/busca/itens", "/busca/orcamentos", "/busca/textos"];
const ESQUEMAS = [
  "ResultadoBuscaItens", "ItemEncontrado", "ResultadoBuscaTextos", "TextoEncontrado",
  "ResultadoBuscaHistorico", "RegistroHistorico", "OrcamentoResumo",
];

@Module({
  controllers: [BuscaController],
  providers: [{ provide: EmpresaService, useValue: {} }, { provide: BuscaService, useValue: {} }],
})
class BuscaOpenApiModule {}

async function gerar() {
  const app = await NestFactory.create(BuscaOpenApiModule, { logger: false, abortOnError: false });
  const documento = JSON.parse(JSON.stringify(registrarSchemasPadrao(SwaggerModule.createDocument(app, new DocumentBuilder()
    .addBearerAuth({ type: "http", scheme: "bearer" }, "HTTPBearer").build())))) as Documento;
  await app.close();
  return documento;
}

const legado = JSON.parse(readFileSync("../docs/api/openapi.json", "utf8")) as Documento;

function respostas(operacao: Operacao) {
  return Object.entries(operacao.responses).map(([status, { description }]) => [status, description]);
}

test("as 5 rotas de busca têm operação, permissão, parâmetros e respostas do contrato", async () => {
  const gerado = await gerar();
  assert.deepEqual(Object.keys(gerado.paths).sort(), ROTAS);
  for (const rota of ROTAS) {
    const esperado = legado.paths[rota].get!;
    const atual = gerado.paths[rota].get!;
    assert.deepEqual(
      {
        operationId: atual.operationId, tags: atual.tags, security: atual.security, permissao: atual["x-permissao"],
        summary: atual.summary, description: atual.description, respostas: respostas(atual),
      },
      {
        operationId: esperado.operationId, tags: esperado.tags, security: esperado.security, permissao: esperado["x-permissao"],
        summary: esperado.summary, description: esperado.description, respostas: respostas(esperado),
      },
      `GET ${rota}`,
    );
    const semEmpresa = ({ name }: Parametro) => name !== "x-empresa-id";
    assert.deepEqual(atual.parameters!.filter(semEmpresa), esperado.parameters!.filter(semEmpresa), `parâmetros de ${rota}`);
    const cabecalho = (operacao: Operacao) => operacao.parameters!.filter((p) => p.name === "x-empresa-id").map(({ in: onde, required }) => [onde, Boolean(required)]);
    assert.deepEqual(cabecalho(atual), cabecalho(esperado));
  }
});

test("paginação: offset só em itens, textos e histórico; orçamentos aceita só limite", async () => {
  const gerado = await gerar();
  const nomes = (rota: string) => gerado.paths[rota].get!.parameters!.map(({ name }) => name);
  for (const rota of ["/busca/itens", "/busca/textos", "/busca/historico"]) assert.ok(nomes(rota).includes("offset"), rota);
  assert.ok(!nomes("/busca/orcamentos").includes("offset"));
  assert.ok(nomes("/busca/orcamentos").includes("limite"));
});

test("os esquemas de resposta têm as mesmas propriedades, obrigatoriedade e tipos do legado", async () => {
  const gerado = await gerar();
  const tipoDe = (esquema: Esquema) => {
    const { anyOf, ...resto } = esquema as { anyOf?: Esquema[] } & Esquema;
    const base = anyOf ? anyOf.find((s) => s.type !== "null") ?? {} : resto;
    return { tipo: base.type ?? (base.$ref ? "ref" : undefined), itens: (base.items as Esquema | undefined)?.$ref ?? undefined };
  };
  for (const nome of ESQUEMAS) {
    const esperado = legado.components.schemas[nome] as { properties: Record<string, Esquema>; required?: string[] };
    const atual = gerado.components.schemas[nome] as { properties: Record<string, Esquema>; required?: string[] };
    assert.deepEqual(Object.keys(atual.properties).sort(), Object.keys(esperado.properties).sort(), nome);
    assert.deepEqual([...(atual.required ?? [])].sort(), [...(esperado.required ?? [])].sort(), nome);
    for (const [campo, esquema] of Object.entries(esperado.properties)) {
      assert.deepEqual(tipoDe(atual.properties[campo]), tipoDe(esquema), `${nome}.${campo}`);
    }
  }
  const lista = gerado.paths["/busca/orcamentos"].get!.responses["200"].content!["application/json"].schema!;
  assert.deepEqual(lista, { type: "array", items: { $ref: "#/components/schemas/OrcamentoResumo" } });
});
