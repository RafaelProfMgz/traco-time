import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ator } from "../../empresa/application/empresa.service";
import type { PoliticaDaEmpresa } from "../domain/politica-preco";
import { PoliticaPrecoService, type PoliticaPrecoRepositorio, type PoliticaPrecoTransacao } from "./politica-preco.service";

const ator = { uid: "u", usuario: { id: "usuario-1", email: "a@example.test", nome: null }, origem: {} } as Ator;
const EMPRESA = "00000000-0000-4000-8000-000000000001";
const FORNECEDOR = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const salva: PoliticaDaEmpresa = {
  fontes: ["fornecedor", "sinapi"], fornecedor_preferido: { id: FORNECEDOR, razao_social: "Aço Ltda", ativo: true },
  padrao: false, atualizada_em: "2026-12-01T12:00:00Z",
};

function montar(permissoes: string[]) {
  const tx: PoliticaPrecoTransacao = { ler: async () => salva, fornecedorExiste: async () => true, gravar: async () => {} };
  const repositorio: PoliticaPrecoRepositorio = {
    transacao: async (_ator, _empresa, _permissao, executar) => executar(tx, { usuarioId: "usuario-1", permissoes }),
  };
  return new PoliticaPrecoService(repositorio);
}

test("obter e gravar mostram a razão social do preferido só a quem tem fornecedor:ver", async () => {
  const com = montar(["orcamento:ver", "empresa:editar", "fornecedor:ver"]);
  const sem = montar(["orcamento:ver", "empresa:editar"]);
  const nova = { fontes: ["fornecedor", "sinapi"], fornecedor_preferido_id: FORNECEDOR };
  assert.equal((await com.obter(ator, EMPRESA)).fornecedor_preferido?.razao_social, "Aço Ltda");
  assert.deepEqual((await sem.obter(ator, EMPRESA)).fornecedor_preferido, { id: FORNECEDOR, razao_social: null, ativo: true });
  const gravadaCom = await com.gravar(ator, EMPRESA, nova);
  const gravadaSem = await sem.gravar(ator, EMPRESA, nova);
  assert.ok("politica" in gravadaCom && "politica" in gravadaSem);
  assert.equal(gravadaCom.politica.fornecedor_preferido?.razao_social, "Aço Ltda");
  assert.equal(gravadaSem.politica.fornecedor_preferido?.razao_social, null);
});
