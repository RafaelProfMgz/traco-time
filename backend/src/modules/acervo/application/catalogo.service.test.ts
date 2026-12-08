import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { CatalogoService, type CatalogoLeitura } from "./catalogo.service";

const ator = { uid: "u", usuario: { id: "usuario-1", email: "a@example.test", nome: null }, origem: {} } as Ator;

function montar(detalhe: Awaited<ReturnType<CatalogoLeitura["detalhar"]>> = null) {
  const chamadas: unknown[][] = [];
  const leitura: CatalogoLeitura = {
    listar: async (...argumentos) => { chamadas.push(argumentos.slice(1)); return []; },
    detalhar: async (...argumentos) => { chamadas.push(argumentos.slice(1)); return detalhe; },
  };
  return { servico: new CatalogoService(leitura), chamadas };
}

test("listar e detalhar autorizam com obra:ver na empresa ativa", async () => {
  const { servico, chamadas } = montar({ id: 1 } as never);
  await servico.listar(ator, "empresa-1", { uf: "MT" });
  await servico.detalhar(ator, undefined, "1");
  assert.deepEqual(chamadas, [["empresa-1", "obra:ver", { uf: "MT" }, 100], [undefined, "obra:ver", "1"]]);
});

test("versão inexistente é 404", async () => {
  const { servico } = montar(null);
  await assert.rejects(() => servico.detalhar(ator, undefined, "9"), (erro) => erro instanceof ErroAcesso && erro.status === 404);
});
