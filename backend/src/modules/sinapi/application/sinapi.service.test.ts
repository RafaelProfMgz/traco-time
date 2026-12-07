import assert from "node:assert/strict";
import { test } from "node:test";
import { ParametroSinapiInvalido, ReferenciaSinapiAusente } from "../domain/sinapi";
import { composicao, insumo, referencia, SinapiFalso } from "./dobles";
import { SinapiService } from "./sinapi.service";

const julho = referencia({ mes: "2026-07" });
const agosto = referencia({ mes: "2026-08" });
const desonerado = referencia({ mes: "2026-08", regime: "desonerado" });

const dados = () => new SinapiFalso([
  { referencia: julho, insumos: [insumo("100", "Areia média lavada", "90.0000")], composicoes: [] },
  {
    referencia: agosto,
    insumos: [insumo("100", "Areia média lavada", "95.5000"), insumo("200", "Cimento fictício", null)],
    composicoes: [composicao("9001", "Contrapiso fictício", "40.1200", [
      { ordem: 1, tipo: "insumo", codigo: "100", descricao: "Areia média lavada", unidade: "M3", coeficiente: "0.0500000000", preco_unitario: "95.5000" },
      { ordem: 2, tipo: "composicao", codigo: "9002", descricao: "Argamassa fictícia", unidade: "M3", coeficiente: "0.0200000000", preco_unitario: null },
    ])],
  },
  { referencia: desonerado, insumos: [insumo("100", "Areia média lavada", "93.0000")], composicoes: [] },
]);

test("sem mês, usa o mais recente importado da UF e do regime", async () => {
  const falso = dados();
  const resultado = await new SinapiService(falso).buscar({ uf: "mt", regime: "nao_desonerado", tipo: "insumo", codigo: "0100" });
  assert.deepEqual(resultado.referencia, agosto);
  assert.deepEqual(resultado.itens.map((i) => i.tipo === "insumo" && i.preco), ["95.5000"]);
  assert.deepEqual(falso.consultas[0]?.chave, { uf: "MT", regime: "nao_desonerado", mes: "2026-08" });
});

test("mês pedido e regime separam as referências", async () => {
  const servico = new SinapiService(dados());
  const antigo = await servico.buscar({ uf: "MT", regime: "nao_desonerado", mes: "2026-07", tipo: "insumo", texto: "areia" });
  assert.equal(antigo.itens[0]?.tipo === "insumo" && antigo.itens[0].preco, "90.0000");
  const des = await servico.buscar({ uf: "MT", regime: "desonerado", tipo: "insumo", texto: "AREIA media" });
  assert.equal(des.referencia.regime, "desonerado");
  assert.equal(des.itens[0]?.tipo === "insumo" && des.itens[0].preco, "93.0000");
});

test("preço ausente volta null, nunca zero", async () => {
  const resultado = await new SinapiService(dados()).buscar({ uf: "MT", regime: "nao_desonerado", tipo: "insumo", codigo: "200" });
  assert.equal(resultado.itens[0]?.tipo === "insumo" && resultado.itens[0].preco, null);
});

test("sem referência na UF lança erro e não troca de UF nem de mês", async () => {
  const servico = new SinapiService(dados());
  await assert.rejects(servico.buscar({ uf: "SP", regime: "nao_desonerado", tipo: "insumo", texto: "areia" }), (erro) => {
    assert.ok(erro instanceof ReferenciaSinapiAusente);
    assert.equal(erro.uf, "SP");
    return true;
  });
  await assert.rejects(
    servico.buscar({ uf: "MT", regime: "nao_desonerado", mes: "2026-01", tipo: "insumo", texto: "areia" }),
    ReferenciaSinapiAusente,
  );
});

test("parâmetro inválido não chega ao banco", async () => {
  const falso = dados();
  await assert.rejects(new SinapiService(falso).buscar({ uf: "MT", regime: "x", tipo: "insumo", texto: "a" }), ParametroSinapiInvalido);
  assert.equal(falso.consultas.length, 0);
});

test("abre a composição com insumo e composição filha; código inexistente volta null", async () => {
  const servico = new SinapiService(dados());
  const aberta = await servico.abrirComposicao({ uf: "MT", regime: "nao_desonerado", codigo: "9001" });
  assert.equal(aberta?.referencia.mes, "2026-08");
  assert.equal(aberta?.composicao.custo, "40.1200");
  assert.deepEqual(aberta?.itens.map((i) => [i.tipo, i.codigo, i.preco_unitario]), [["insumo", "100", "95.5000"], ["composicao", "9002", null]]);
  assert.equal(await servico.abrirComposicao({ uf: "MT", regime: "nao_desonerado", codigo: "1" }), null);
});

test("consultarCodigos usa a referência mais recente até o mês pedido e traz insumo e composição numa consulta", async () => {
  const falso = dados();
  const servico = new SinapiService(falso);
  const resultado = await servico.consultarCodigos({ uf: "mt", regime: "nao_desonerado", ate: "2026-12", codigos: ["0100", "9001", "100"] });
  assert.equal(resultado.referencia.mes, "2026-08");
  assert.deepEqual(resultado.itens.map((i) => [i.tipo, i.codigo]), [["insumo", "100"], ["composicao", "9001"]]);
  assert.deepEqual(falso.consultas.at(-1)?.codigos, ["100", "9001"]);
  assert.equal((await servico.consultarCodigos({ uf: "MT", regime: "nao_desonerado", ate: "2026-07", codigos: ["100"] })).referencia.mes,
    "2026-07");
  await assert.rejects(servico.consultarCodigos({ uf: "MT", regime: "nao_desonerado", ate: "2026-06", codigos: ["100"] }),
    ReferenciaSinapiAusente);
  await assert.rejects(servico.consultarCodigos({ uf: "MT", regime: "nao_desonerado", ate: "2026-8", codigos: [] }), ParametroSinapiInvalido);
  await assert.rejects(servico.consultarCodigos({ uf: "MT", regime: "nao_desonerado", ate: "2026-08", codigos: ["A1"] }),
    ParametroSinapiInvalido);
});
