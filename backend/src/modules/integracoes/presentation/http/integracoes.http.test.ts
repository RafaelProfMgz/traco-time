import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { FastApiExceptionFilter, legacyJsonBody, legacyValidation } from "../../../../infra/http/http";
import { EmpresaService, type Ator } from "../../../empresa/application/empresa.service";
import { ErroAcesso } from "../../../empresa/domain/acesso";
import { IntegracoesService, type EstadoIntegracao, type IntegracoesRepositorio } from "../../application/integracoes.service";
import { IntegracoesController } from "./integracoes.controller";

const EMPRESA_A = "00000000-0000-4000-8000-000000000001";
const EMPRESA_B = "00000000-0000-4000-8000-000000000002";
const ator = (uid: string): Ator => ({ uid, usuario: { id: uid, email: `${uid}@example.test`, nome: "Ana" }, origem: {} });

async function subir() {
  const salvas = new Map<string, Map<string, EstadoIntegracao>>();
  const repositorio: IntegracoesRepositorio = {
    transacao: async (ator, empresa, permissao, executar) => {
      const vinculada = ator.uid === "admin-b" ? EMPRESA_B : EMPRESA_A;
      if (empresa !== vinculada) throw new ErroAcesso(403, "Você não tem acesso a esta empresa");
      const permissoes = ator.uid.startsWith("admin") ? ["empresa:editar"] : [];
      if (permissao && !permissoes.includes(permissao)) throw new ErroAcesso(403, "Sem permissão");
      const estados = salvas.get(vinculada) ?? new Map<string, EstadoIntegracao>();
      salvas.set(vinculada, estados);
      return executar({
        listar: async () => [...estados].map(([integracao_id, valor]) => ({ integracao_id, ...valor })),
        gravar: async ({ id }, estado) => {
          const salva = { ...estado, atualizado_em: "2026-12-15T12:00:00.000Z", atualizado_por_nome: ator.usuario.nome };
          estados.set(id, salva);
          return salva;
        },
      }, permissoes);
    },
  };

  @Module({
    controllers: [IntegracoesController],
    providers: [
      { provide: EmpresaService, useValue: { autenticar: async (token: string) => ator(token.replace("Bearer ", "")) } },
      { provide: IntegracoesService, useValue: new IntegracoesService(repositorio) },
    ],
  })
  class ModuloTeste {}

  const app = await NestFactory.create<NestExpressApplication>(ModuloTeste, { logger: false, bodyParser: false });
  legacyJsonBody(app);
  app.useGlobalPipes(legacyValidation());
  app.useGlobalFilters(new FastApiExceptionFilter());
  await app.listen(0, "127.0.0.1");
  const base = `${await app.getUrl()}/integracoes`;
  function chamar(empresa: string, uid: string, id?: string, corpo?: unknown) {
    return fetch(id ? `${base}/${id}` : base, {
      method: id ? "PUT" : "GET",
      headers: { "Content-Type": "application/json", "X-Empresa-Id": empresa, Authorization: `Bearer ${uid}` },
      body: id ? JSON.stringify(corpo) : undefined,
    });
  }
  return { app, chamar };
}

test("lista padrões a membros sem permissão de edição", async (t) => {
  const { app, chamar } = await subir();
  t.after(() => app.close());
  const resposta = await chamar(EMPRESA_A, "membro-a");
  assert.equal(resposta.status, 200);
  const { integracoes, pode_gerenciar } = await resposta.json();
  assert.equal(pode_gerenciar, false);
  assert.equal(integracoes.length, 20);
  for (const item of integracoes) {
    assert.equal(item.ativa, item.padrao.ativa);
    assert.deepEqual(item.configuracao, item.padrao.configuracao);
    assert.equal(item.atualizado_em, null);
    assert.equal(item.atualizado_por_nome, null);
  }
});

test("rejeita edição sem permissão, integração ausente, em desenvolvimento e corpo inválido", async (t) => {
  const { app, chamar } = await subir();
  t.after(() => app.close());
  const dados = { ativa: true, configuracao: { uf_padrao: "GO", regime_padrao: "desonerado" } };
  assert.equal((await chamar(EMPRESA_A, "membro-a", "sinapi", dados)).status, 403);
  assert.equal((await chamar(EMPRESA_A, "admin-a", "ausente", dados)).status, 404);
  const futuro = await chamar(EMPRESA_A, "admin-a", "google-agenda", dados);
  assert.equal(futuro.status, 409);
  assert.deepEqual(await futuro.json(), { detail: "Esta integração ainda está em desenvolvimento." });

  const invalido = await chamar(EMPRESA_A, "admin-a", "sinapi", { ...dados, configuracao: { ...dados.configuracao, uf_padrao: "XX" } });
  assert.equal(invalido.status, 422);
  assert.deepEqual(await invalido.json(), { detail: { uf_padrao: "Escolha uma opção válida." } });
  const tipo = await chamar(EMPRESA_A, "admin-a", "sinapi", { ativa: "true", configuracao: [] });
  assert.equal(tipo.status, 422);
  assert.deepEqual(await tipo.json(), { detail: { ativa: "Informe um valor booleano.", configuracao: "Informe um objeto de configuração." } });
});

test("edição atualiza o item e a leitura da empresa autorizada", async (t) => {
  const { app, chamar } = await subir();
  t.after(() => app.close());
  const dados = { ativa: false, configuracao: { uf_padrao: "GO", regime_padrao: "desonerado" } };
  const resposta = await chamar(EMPRESA_A, "admin-a", "sinapi", dados);
  assert.equal(resposta.status, 200);
  const item = await resposta.json();
  assert.equal(item.ativa, false);
  assert.deepEqual(item.configuracao, dados.configuracao);
  assert.equal(item.atualizado_por_nome, "Ana");
  const empresaA = await (await chamar(EMPRESA_A, "admin-a")).json();
  assert.equal(empresaA.pode_gerenciar, true);
  assert.deepEqual(empresaA.integracoes.find(({ id }: { id: string }) => id === "sinapi"), item);
  assert.equal((await chamar(EMPRESA_B, "admin-a")).status, 403);
  assert.equal((await chamar(EMPRESA_B, "admin-a", "sinapi", dados)).status, 403);
  const empresaB = await (await chamar(EMPRESA_B, "admin-b")).json();
  assert.equal(empresaB.integracoes.find(({ id }: { id: string }) => id === "sinapi").ativa, true);
});
