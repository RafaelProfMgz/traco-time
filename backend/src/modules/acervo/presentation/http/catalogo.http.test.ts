import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { EmpresaService, type Ator } from "../../../empresa/application/empresa.service";
import { ErroAcesso } from "../../../empresa/domain/acesso";
import { FastApiExceptionFilter, legacyJsonBody, legacyValidation } from "../../../../infra/http/http";
import { CatalogoService } from "../../application/catalogo.service";
import { CatalogoController } from "./catalogo.controller";

const ATOR = { uid: "u", usuario: { id: "usuario-1", email: "a@example.test", nome: null }, origem: {} } as Ator;

async function subir(servico: Partial<Record<"listar" | "detalhar", (...argumentos: unknown[]) => unknown>> = {}) {
  const chamadas: { metodo: string; argumentos: unknown[] }[] = [];
  const espiao = Object.fromEntries((["listar", "detalhar"] as const).map((metodo) => [metodo, async (...argumentos: unknown[]) => {
    chamadas.push({ metodo, argumentos: argumentos.slice(2) });
    return servico[metodo]?.(...argumentos) ?? [];
  }]));

  @Module({
    controllers: [CatalogoController],
    providers: [
      { provide: EmpresaService, useValue: { autenticar: async () => ATOR } },
      { provide: CatalogoService, useValue: espiao },
    ],
  })
  class ModuloDeTeste {}

  const app = await NestFactory.create<NestExpressApplication>(ModuloDeTeste, { logger: false, abortOnError: false, bodyParser: false });
  legacyJsonBody(app);
  app.useGlobalFilters(new FastApiExceptionFilter());
  app.useGlobalPipes(legacyValidation());
  await app.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const chamar = async (caminho: string) => {
    const resposta = await fetch(`${base}${caminho}`);
    return { status: resposta.status, corpo: JSON.parse(await resposta.text()) as { detail: { loc: string[]; type: string }[] } };
  };
  return { app, chamadas, chamar };
}

test("GET /catalogo/modelos repassa os filtros validados e o limite padrão", async (t) => {
  const { app, chamadas, chamar } = await subir();
  t.after(() => app.close());
  assert.equal((await chamar("/catalogo/modelos")).status, 200);
  assert.equal((await chamar("/catalogo/modelos?tipologia=Galp%C3%A3o&uf=MT&area_m2=1000.5&limite=20")).status, 200);
  assert.deepEqual(chamadas.map((c) => c.argumentos), [
    [{ tipologia: undefined, uf: undefined, area_m2: undefined }, 100],
    [{ tipologia: "Galpão", uf: "MT", area_m2: "1000.5" }, 20],
  ]);
});

test("GET /catalogo/modelos recusa filtro inválido com 422 na query, sem chegar ao serviço", async (t) => {
  const { app, chamadas, chamar } = await subir();
  t.after(() => app.close());
  for (const [consulta, campo, tipo] of [
    ["uf=XX", "uf", "literal_error"], ["uf=mt", "uf", "literal_error"], ["area_m2=-1", "area_m2", "greater_than_equal"],
    ["area_m2=abc", "area_m2", "decimal_parsing"], ["area_m2=1.00001", "area_m2", "decimal_max_places"],
    [`tipologia=${"a".repeat(81)}`, "tipologia", "string_too_long"], ["limite=0", "limite", "greater_than_equal"],
    ["limite=501", "limite", "less_than_equal"],
  ]) {
    const resposta = await chamar(`/catalogo/modelos?${consulta}`);
    assert.equal(resposta.status, 422, consulta);
    assert.deepEqual([resposta.corpo.detail[0].loc, resposta.corpo.detail[0].type], [["query", campo], tipo], consulta);
  }
  assert.equal(chamadas.length, 0);
});

test("GET /catalogo/modelos/{id} valida o id e devolve o 404 do serviço em {detail}", async (t) => {
  const { app, chamadas, chamar } = await subir({ detalhar: () => { throw new ErroAcesso(404, "Obra-modelo não encontrada no catálogo"); } });
  t.after(() => app.close());
  for (const id of ["0", "abc", "9223372036854775808"]) {
    const resposta = await chamar(`/catalogo/modelos/${id}`);
    assert.equal(resposta.status, 422, id);
    assert.deepEqual(resposta.corpo.detail[0].loc, ["path", "modelo_versao_id"], id);
  }
  const ausente = await chamar("/catalogo/modelos/9223372036854775807");
  assert.deepEqual([ausente.status, ausente.corpo], [404, { detail: "Obra-modelo não encontrada no catálogo" }]);
  assert.deepEqual(chamadas.map((c) => c.argumentos), [["9223372036854775807"]]);
});
