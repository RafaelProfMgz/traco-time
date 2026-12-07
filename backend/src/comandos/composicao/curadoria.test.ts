import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ComposicaoInvalida } from "../../modules/acervo/domain/composicao";
import { ErroDeUso } from "../sinapi/erros";
import { executar, lerArgumentos, lerComposicao, problemas, publicar, type Cliente } from "./curadoria";

const FIXTURE = "../docs/api/fixtures/gabarito-piso/composicao-piso.json";
const gabarito = () => JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<string, unknown>;

class ClienteFalso implements Cliente {
  readonly consultas: { texto: string; valores: unknown[] }[] = [];
  constructor(private readonly respostas: (texto: string) => Record<string, unknown>[] = () => []) {}

  async query(texto: string, valores: unknown[] = []) {
    this.consultas.push({ texto, valores });
    const rows = this.respostas(texto);
    return { rows, rowCount: rows.length };
  }
}

test("a fixture do gabarito é uma composição comum publicável", () => {
  const nova = lerComposicao(gabarito());
  assert.equal(nova.codigo, "composicao-piso-teste");
  assert.equal(nova.itens.length, 2);
});

test("publicar grava versão comum com itens por parâmetro; mesmo conteúdo não grava", async () => {
  const db = new ClienteFalso((texto) => texto.includes("INSERT INTO composicao_comum_versao") ? [{ id: "id-1" }]
    : texto.includes("max(v.versao)") ? [{ versao: null, vigente_desde: null }] : []);
  const r = await publicar(db, lerComposicao(gabarito()));
  assert.deepEqual([r.nova, r.composicao.versao, r.composicao.origem, r.composicao.id], [true, 1, "comum", "id-1"]);
  const itens = db.consultas.find((c) => c.texto.includes("INSERT INTO composicao_comum_item"));
  assert.deepEqual(itens?.valores.slice(0, 7), ["id-1", [1, 2], ["material", "mao_de_obra"],
    ["insumo-concreto-teste", "insumo-mao-de-obra-teste"], ["Concreto de teste", "Mão de obra de teste"], ["m³", "h"],
    ["1.0000000000", "0.5000000000"]]);

  const igual = new ClienteFalso((texto) => texto.includes("conteudo_sha256 = $2") ? [{ id: "id-1", versao: 1, codigo: "composicao-piso-teste" }] : []);
  assert.equal((await publicar(igual, lerComposicao(gabarito()))).nova, false);
  assert.equal(igual.consultas.some((c) => c.texto.includes("INSERT")), false);
});

test("JSON inválido lista os problemas sem o prefixo body; argumentos aceitam só um arquivo", () => {
  const semFonte = gabarito();
  delete semFonte.fonte;
  assert.throws(() => lerComposicao({ ...semFonte, unidade: "" }), (erro) => erro instanceof ComposicaoInvalida
    && problemas(erro.detail).join("|") === "unidade: String should have at least 1 character|fonte: Field required");
  assert.deepEqual(lerArgumentos(["c.json", "--ensaio"]), { arquivo: "c.json", ensaio: true });
  for (const argv of [[], ["a", "b"], ["--x"]]) assert.throws(() => lerArgumentos(argv), ErroDeUso, argv.join(" "));
});

test("--ensaio valida a fixture sem tocar no banco", async () => {
  const saida: string[] = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((linha: string) => { saida.push(linha); return true; }) as typeof process.stdout.write;
  try {
    assert.equal(await executar([FIXTURE, "--ensaio"], {}), 0);
  } finally {
    process.stdout.write = original;
  }
  assert.match(saida.join(""), /ENSAIO \(nada gravado\): composicao-piso-teste válida, 2 item\(ns\), vigente desde 2026-01-01/);
});
