import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ErroDeUso } from "../sinapi/erros";
import { lerArgumentos, publicar, retirar, type Cliente } from "./curadoria";
import { lerObraModelo } from "./modelo";

const modelo = () => lerObraModelo(JSON.parse(readFileSync("src/comandos/catalogo/modelo-ficticio.json", "utf8")));

class ClienteFalso implements Cliente {
  readonly consultas: { texto: string; valores: unknown[] }[] = [];
  constructor(private readonly respostas: (texto: string) => Record<string, unknown>[] = () => []) {}

  async query(texto: string, valores: unknown[] = []) {
    this.consultas.push({ texto, valores });
    const rows = this.respostas(texto);
    return { rows, rowCount: rows.length };
  }
}

test("publica versão nova com quantitativos e fatores em ordem, valores por parâmetro", async () => {
  const db = new ClienteFalso((texto) => texto.includes("coalesce(max(versao)") ? [{ versao: 3 }]
    : texto.includes("INSERT INTO modelo_obra_versao") ? [{ id: "7" }] : []);
  const r = await publicar(db, modelo());
  assert.deepEqual(r, { id: "7", codigo: "galpao-piso-teste", versao: 3, nova: true });
  assert.match(db.consultas[0].texto, /pg_advisory_xact_lock/);
  const versao = db.consultas.find((c) => c.texto.includes("INSERT INTO modelo_obra_versao"));
  assert.deepEqual(versao?.valores.slice(0, 9), ["galpao-piso-teste", 3, "Galpão-modelo de teste", "Galpão", "MT", "500.0000",
    "2000.0000", "1000.0000", "2026-01"]);
  const quantitativos = db.consultas.find((c) => c.texto.includes("INSERT INTO modelo_obra_quantitativo"));
  assert.deepEqual(quantitativos?.valores, ["7", [1, 2], ["Concreto de teste", "Mão de obra de teste"], ["m³", "h"], ["100.0000", "50.0000"]]);
  const fatores = db.consultas.find((c) => c.texto.includes("INSERT INTO modelo_obra_fator"));
  assert.deepEqual(fatores?.valores[6], ["0.1000000000", "0.0500000000"]);
});

test("republicar o mesmo conteúdo devolve a versão publicada sem gravar", async () => {
  const db = new ClienteFalso((texto) => texto.includes("conteudo_sha256 = $2") ? [{ id: "7", versao: 1, estado: "publicada" }] : []);
  assert.deepEqual(await publicar(db, modelo()), { id: "7", codigo: "galpao-piso-teste", versao: 1, nova: false });
  assert.equal(db.consultas.some((c) => c.texto.includes("INSERT")), false);
});

test("conteúdo idêntico a uma versão retirada é recusado", async () => {
  const db = new ClienteFalso((texto) => texto.includes("conteudo_sha256 = $2") ? [{ id: "7", versao: 1, estado: "retirada" }] : []);
  await assert.rejects(publicar(db, modelo()), (erro) => erro instanceof ErroDeUso && /retirada/.test(erro.message));
  assert.equal(db.consultas.some((c) => c.texto.includes("INSERT")), false);
});

test("retirar muda só o estado e é idempotente; versão inexistente é erro de uso", async () => {
  const publicada = new ClienteFalso((texto) => texto.includes("FOR UPDATE") ? [{ codigo: "c", versao: 2, estado: "publicada" }] : []);
  assert.deepEqual(await retirar(publicada, "9", "dado revisto"), { id: "9", codigo: "c", versao: 2, jaRetirada: false });
  assert.match(publicada.consultas[0].texto, /pg_advisory_xact_lock\(hashtextextended\('modelo-obra-versao:'/);
  assert.deepEqual(publicada.consultas[0].valores, ["9"]);
  assert.deepEqual(publicada.consultas[2].valores, ["9", "dado revisto"]);
  assert.match(publicada.consultas[2].texto, /^UPDATE modelo_obra_versao SET estado = 'retirada'/);

  const retirada = new ClienteFalso((texto) => texto.includes("FOR UPDATE") ? [{ codigo: "c", versao: 2, estado: "retirada" }] : []);
  assert.equal((await retirar(retirada, "9", "de novo")).jaRetirada, true);
  assert.equal(retirada.consultas.length, 2);
  await assert.rejects(retirar(new ClienteFalso(), "9", "x"), ErroDeUso);
});

test("argumentos: publicar e retirar, com motivo obrigatório e id válido", () => {
  assert.deepEqual(lerArgumentos(["publicar", "m.json", "--ensaio"]), { acao: "publicar", arquivo: "m.json", ensaio: true });
  assert.deepEqual(lerArgumentos(["retirar", "12", "--motivo", " revisão "]), { acao: "retirar", id: "12", motivo: "revisão" });
  for (const argv of [[], ["publicar"], ["apagar", "1"], ["retirar", "12"], ["retirar", "0", "--motivo", "x"],
    ["retirar", "9223372036854775808", "--motivo", "x"], ["publicar", "m.json", "--motivo", "x"], ["publicar", "a", "b"]]) {
    assert.throws(() => lerArgumentos(argv), ErroDeUso, argv.join(" "));
  }
});
