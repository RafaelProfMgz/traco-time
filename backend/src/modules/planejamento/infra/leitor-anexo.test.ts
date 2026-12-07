import assert from "node:assert/strict";
import { test } from "node:test";
import { ArquivoInvalido, ProcessamentoIndisponivel, type PedidosPublico } from "../../pedidos/pedidos.module";
import { AnexoIndisponivel, ErroFerramenta } from "../domain/ferramentas";
import { LeitorDeAnexoDePedidos } from "./leitor-anexo";

const leitor = (ler: () => Promise<string>) => new LeitorDeAnexoDePedidos({ lerArquivo: ler } as unknown as PedidosPublico);

test("devolve o texto lido pelo módulo de pedidos", async () => {
  assert.equal(await leitor(async () => "texto").ler("a.pdf", Buffer.from("x")), "texto");
});

test("arquivo inválido e processamento fora do ar viram erro para o modelo; o resto passa como está", async () => {
  await assert.rejects(leitor(async () => { throw new ArquivoInvalido("Formato .exe não aceito."); }).ler("a.exe", Buffer.alloc(0)),
    (erro) => erro instanceof ErroFerramenta && erro.message === "Formato .exe não aceito.");
  await assert.rejects(leitor(async () => { throw new ProcessamentoIndisponivel("fora do ar"); }).ler("a.pdf", Buffer.alloc(0)),
    (erro) => erro instanceof AnexoIndisponivel && erro.message === "a leitura de anexos está indisponível no momento");
  await assert.rejects(leitor(async () => { throw new ArquivoInvalido("PDF sem texto."); }).ler("a.pdf", Buffer.alloc(0)),
    (erro) => erro instanceof ErroFerramenta && !(erro instanceof AnexoIndisponivel));
  const outro = new Error("bug");
  await assert.rejects(leitor(async () => { throw outro; }).ler("a.pdf", Buffer.alloc(0)), (erro) => erro === outro);
});
