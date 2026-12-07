import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { FastApiExceptionFilter, legacyJsonBody, legacyValidation } from "../../../../infra/http/http";
import { EmpresaService, type Ator } from "../../../empresa/application/empresa.service";
import { OrcamentosService, type Leitura } from "../../application/orcamentos.service";
import { decimalLegado } from "../../domain/decimal";
import { casos, type Caso } from "./orcamentos.casos";
import { OrcamentosController } from "./orcamentos.controller";
import { lerOrcamentoNovo } from "./orcamentos.schema";

const ATOR = { uid: "u", usuario: { id: "usuario-1", email: "a@example.test", nome: null }, origem: {} } as Ator;

const DIVERGENCIAS: Record<string, string> = {
  "item quantidade expoente número": "O JSON 1e3 chega ao Nest como o número 1000; o legado lê float e devolve 1000.0.",
};

const expandir = (texto: string) => texto.replace(/@rep:(.):(\d+)@/gu, (_, caractere: string, vezes: string) => caractere.repeat(Number(vezes)));

function comprimir(valor: unknown): unknown {
  if (typeof valor === "string") {
    const pontos = [...valor];
    return pontos.length > 200 && new Set(pontos).size === 1 ? `@rep:${pontos[0]}:${pontos.length}@` : valor;
  }
  if (Array.isArray(valor)) return valor.map(comprimir);
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([chave, item]) => [chave, comprimir(item)]));
  return valor;
}

function omitirGrandes(detail: unknown) {
  return (comprimir(detail) as { input?: unknown }[]).map((erro) =>
    JSON.stringify(erro.input ?? null).length > 2000 ? { ...erro, input: "@omitido@" } : erro);
}

const decimal = (texto: unknown) => (texto === null || texto === undefined ? texto : decimalLegado(texto as string));

type Registro = Record<string, unknown>;

function despejar(caso: Caso, entrada: unknown): unknown {
  const { id, item, dados } = entrada as { id?: string; item?: string; dados?: Registro };
  const converter = (valores: Registro, campos: string[]) => Object.fromEntries(Object.entries(valores)
    .map(([chave, valor]) => [chave, campos.includes(chave) ? decimal(valor) : valor]));
  if (caso.metodo === "POST" && caso.url === "/orcamentos") {
    const { referencias_comuns: comuns, ...novo } = entrada as Registro & { referencias: Registro[]; referencias_comuns: unknown[]; itens: Registro[] };
    assert.deepEqual(comuns, [], "os casos do legado não têm referência comum");
    return {
      ...novo,
      referencias: novo.referencias.map((r) => converter(r, ["similaridade"])),
      itens: novo.itens.map((i) => converter(i, ["quantidade", "custo_unitario"])),
    };
  }
  if (caso.metodo === "POST") return { id, dados: converter(dados as Registro, ["quantidade", "custo_unitario"]) };
  if (caso.url.includes("/itens/")) return { id, item, dados: converter(dados as Registro, ["quantidade", "custo_unitario"]) };
  return { id, dados };
}

function lerReceita(caso: Caso) {
  const lido = lerOrcamentoNovo(JSON.parse(corpoDe(caso) as string));
  return lido.ok ? { ok: true as const } : { ok: false as const, detail: omitirGrandes(lido.detail) };
}

async function subir() {
  const lidos: unknown[] = [];
  const servico = {
    criar: async (_a: Ator, _e: string | undefined, ler: () => Leitura<unknown>) => {
      const lido = ler();
      if (!lido.ok) return { invalido: lido.detail };
      lidos.push(lido.valor);
      return { ok: { id: "i", codigo: "c" } };
    },
    editar: async (_a: Ator, _e: string | undefined, ler: () => Leitura<unknown>) => registrar(ler),
    adicionarItem: async (_a: Ator, _e: string | undefined, ler: () => Leitura<unknown>) => registrar(ler),
    editarItem: async (_a: Ator, _e: string | undefined, ler: () => Leitura<unknown>) => registrar(ler),
    removerItem: async (_a: Ator, _e: string | undefined, ler: () => Leitura<unknown>) => {
      const lido = ler();
      return lido.ok ? { ok: undefined } : { invalido: lido.detail };
    },
  };
  function registrar(ler: () => Leitura<unknown>) {
    const lido = ler();
    if (!lido.ok) return { invalido: lido.detail };
    lidos.push(lido.valor);
    return { ok: {} };
  }

  @Module({
    controllers: [OrcamentosController],
    providers: [
      { provide: EmpresaService, useValue: { autenticar: async () => ATOR } },
      { provide: OrcamentosService, useValue: servico },
    ],
  })
  class ModuloDeTeste {}

  const app = await NestFactory.create<NestExpressApplication>(ModuloDeTeste, { logger: false, abortOnError: false, bodyParser: false });
  legacyJsonBody(app);
  app.useGlobalFilters(new FastApiExceptionFilter());
  app.useGlobalPipes(legacyValidation());
  await app.listen(0, "127.0.0.1");
  return { app, base: `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`, lidos };
}

function corpoDe(caso: Caso) {
  if (caso.receita) {
    const { base, campo, vezes, modelo } = caso.receita;
    return JSON.stringify({ ...base, [campo]: Array.from({ length: vezes }, () => modelo) });
  }
  return caso.corpo === undefined ? undefined : expandir(caso.corpo);
}

test("os 422 das escritas de orçamento são os do legado (type, loc, msg, input e ctx)", async (t) => {
  const { app, base, lidos } = await subir();
  t.after(() => app.close());

  async function conferir(caso: Caso) {
    if (caso.receita) {
      const lido = lerReceita(caso);
      assert.equal(lido.ok, caso.status !== 422);
      if (!lido.ok) assert.deepEqual(lido.detail, caso.detail);
      return;
    }
    const corpo = corpoDe(caso);
    const resposta = await fetch(`${base}${caso.url}`, {
      method: caso.metodo,
      headers: corpo === undefined ? {} : { "Content-Type": "application/json" },
      body: corpo,
    });
    const texto = await resposta.text();
    if (caso.status === 422) {
      assert.equal(resposta.status, 422, texto);
      assert.deepEqual(omitirGrandes((JSON.parse(texto) as { detail: unknown }).detail), caso.detail);
      return;
    }
    const esperado = caso.metodo === "POST" ? 201 : caso.status === 204 ? 204 : 200;
    assert.equal(resposta.status, esperado, texto);
    if (caso.status === 204) return;
    assert.deepEqual(comprimir(despejar(caso, lidos.at(-1))), caso.aceito);
  }

  const falhas: string[] = [];
  for (const caso of casos) {
    if (DIVERGENCIAS[caso.nome]) continue;
    try {
      await conferir(caso);
    } catch (erro) {
      falhas.push(`${caso.nome}: ${(erro as Error).message.slice(0, 600)}`);
    }
  }
  assert.deepEqual(falhas, []);
  assert.ok(casos.filter(({ status }) => status === 422).length > 200);
});

test("referencias_comuns: opcional, lida como as privadas e com 422 no campo", () => {
  const base = { titulo: "T", pedido_texto: "P", itens: [{ descricao: "D", unidade: "m³", quantidade: "1", estatistica_quantidade: "mediana", n_obras: 0 }] };
  const lido = lerOrcamentoNovo({ ...base, referencias_comuns: [{ modelo_versao_id: 7, similaridade: "90.5" }] });
  assert.deepEqual(lido.ok && lido.valor.referencias_comuns, [{ modelo_versao_id: 7, similaridade: "90.5" }]);
  assert.deepEqual(lerOrcamentoNovo(base).ok && (lerOrcamentoNovo(base) as { valor: { referencias_comuns: unknown } }).valor.referencias_comuns, []);
  const invalido = lerOrcamentoNovo({ ...base, referencias_comuns: [{ modelo_versao_id: 0, similaridade: "101" }, { similaridade: "1" }] });
  assert.equal(invalido.ok, false);
  assert.deepEqual((invalido as { detail: { loc: unknown[]; type: string }[] }).detail.map((d) => [d.loc, d.type]), [
    [["body", "referencias_comuns", 0, "modelo_versao_id"], "greater_than"],
    [["body", "referencias_comuns", 0, "similaridade"], "less_than_equal"],
    [["body", "referencias_comuns", 1, "modelo_versao_id"], "missing"],
  ]);
});
