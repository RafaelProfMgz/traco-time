import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { SinapiService } from "../application/sinapi.service";
import type { SinapiDados } from "../application/portas";
import { ReferenciaSinapiAusente } from "../domain/sinapi";
import { abrirComposicao, buscarItens, itensPorCodigos, lerReferencia, lerReferenciaAte } from "./sinapi-postgres";

// Integração real, com um PostgreSQL descartável (migrações aplicadas). O dono grava linhas FICTÍCIAS de 1999 na UF TO;
// a leitura usa o papel de runtime, que só tem SELECT nas tabelas SINAPI.
const host = process.env.TRACO_POSTGRES_HOST;
const opcoes = { skip: host ? false : "defina TRACO_POSTGRES_HOST para rodar contra um Postgres descartável" };
const base = {
  host,
  port: Number(process.env.TRACO_POSTGRES_PORT ?? "5432"),
  database: process.env.TRACO_POSTGRES_DB ?? "traco",
};
const dono = new Pool({ ...base, user: process.env.TRACO_POSTGRES_USER ?? "traco", password: process.env.TRACO_POSTGRES_PASSWORD ?? "traco_local" });
const app = new Pool({
  ...base,
  user: process.env.TRACO_POSTGRES_APP_USER ?? "traco_app",
  password: process.env.TRACO_POSTGRES_APP_PASSWORD ?? "traco_app_local",
});

const apagar = () => dono.query("DELETE FROM sinapi_referencia WHERE uf = 'TO' AND mes BETWEEN '1999-01-01' AND '1999-12-01'");

async function referencia(mes: string, precoAreia: string | null): Promise<void> {
  const { rows } = await dono.query<{ id: string }>(
    "INSERT INTO sinapi_referencia (uf, mes, regime, arquivo, sha256) VALUES ('TO', $1, 'desonerado', 'ficticio.xlsx', $2) RETURNING id",
    [mes, "f".repeat(64)],
  );
  const id = rows[0]?.id;
  await dono.query(`
    INSERT INTO sinapi_insumo (referencia_id, codigo, descricao, unidade, preco, linha) VALUES
      ($1, '1001', 'AREIA MÉDIA FICTÍCIA', 'M3', $2, 11),
      ($1, '1002', 'CIMENTO FICTÍCIO', 'KG', NULL, 12)
  `, [id, precoAreia]);
  await dono.query(`
    INSERT INTO sinapi_composicao (referencia_id, codigo, descricao, unidade, custo, percentual_as, linha) VALUES
      ($1, '5001', 'ARGAMASSA FICTÍCIA', 'M3', 480.3, 0, 11),
      ($1, '5002', 'CONTRAPISO FICTÍCIO COM ARGAMASSA', 'M2', 40.12, 0.5, 12)
  `, [id]);
  await dono.query(`
    INSERT INTO sinapi_composicao_item (referencia_id, composicao_codigo, ordem, insumo_codigo, composicao_filha_codigo, coeficiente, linha) VALUES
      ($1, '5001', 1, '1001', NULL, 1.05, 21),
      ($1, '5001', 2, '1002', NULL, 320.5, 22),
      ($1, '5002', 1, NULL, '5001', 0.0315, 24)
  `, [id]);
}

const dados: SinapiDados = {
  referencia: (uf, regime, mes) => lerReferencia(app, uf, regime, mes),
  referenciaAte: (uf, regime, ate) => lerReferenciaAte(app, uf, regime, ate),
  porCodigos: (chave, codigos) => itensPorCodigos(app, chave, codigos),
  buscar: (chave, tipo, criterio, limite) => buscarItens(app, chave, tipo, criterio, limite),
  composicao: (chave, codigo) => abrirComposicao(app, chave, codigo),
};

before(async () => {
  if (opcoes.skip) return;
  await apagar();
  await referencia("1999-01-01", "90");
  await referencia("1999-02-01", "95.5");
});

after(async () => {
  if (!opcoes.skip) await apagar();
  await Promise.all([dono.end(), app.end()]);
});

test("papel de runtime lê; mês padrão é o mais recente; busca por texto ignora acento e caixa", opcoes, async () => {
  const servico = new SinapiService(dados);
  const recente = await servico.buscar({ uf: "TO", regime: "desonerado", tipo: "insumo", texto: "areia media ficticia" });
  assert.equal(recente.referencia.mes, "1999-02");
  assert.deepEqual(recente.itens.map((i) => i.tipo === "insumo" && [i.codigo, i.preco]), [["1001", "95.5000"]]);

  const antigo = await servico.buscar({ uf: "TO", regime: "desonerado", mes: "1999-01", tipo: "insumo", codigo: "0001001" });
  assert.equal(antigo.itens[0]?.tipo === "insumo" && antigo.itens[0].preco, "90.0000");

  const cimento = await servico.buscar({ uf: "TO", regime: "desonerado", tipo: "insumo", texto: "Cimento" });
  assert.equal(cimento.itens[0]?.tipo === "insumo" && cimento.itens[0].preco, null);

  const composicoes = await servico.buscar({ uf: "TO", regime: "desonerado", tipo: "composicao", texto: "argamassa" });
  assert.deepEqual(composicoes.itens.map((c) => c.codigo), ["5001", "5002"]);

  const percentual = await servico.buscar({ uf: "TO", regime: "desonerado", tipo: "composicao", texto: "100%" });
  assert.deepEqual(percentual.itens, []);
});

test("abre composição com composição filha e o preço de cada item na mesma referência", opcoes, async () => {
  const servico = new SinapiService(dados);
  const aberta = await servico.abrirComposicao({ uf: "TO", regime: "desonerado", codigo: "5002" });
  assert.equal(aberta?.composicao.custo, "40.1200");
  assert.equal(aberta?.composicao.percentual_as, "0.500000");
  assert.deepEqual(aberta?.itens, [{
    ordem: 1, tipo: "composicao", codigo: "5001", descricao: "ARGAMASSA FICTÍCIA", unidade: "M3",
    coeficiente: "0.0315000000", preco_unitario: "480.3000",
  }]);
  const mae = await servico.abrirComposicao({ uf: "TO", regime: "desonerado", mes: "1999-01", codigo: "5001" });
  assert.deepEqual(mae?.itens.map((i) => [i.tipo, i.codigo, i.preco_unitario]), [["insumo", "1001", "90.0000"], ["insumo", "1002", null]]);
  assert.equal(await servico.abrirComposicao({ uf: "TO", regime: "desonerado", codigo: "9" }), null);
});

test("códigos na referência mais recente até o mês pedido, nunca numa posterior", opcoes, async () => {
  const servico = new SinapiService(dados);
  const exata = await servico.consultarCodigos({ uf: "TO", regime: "desonerado", ate: "1999-01", codigos: ["01001", "5001", "77"] });
  assert.equal(exata.referencia.mes, "1999-01");
  assert.deepEqual(exata.itens.map((i) => [i.tipo, i.codigo, i.tipo === "insumo" ? i.preco : i.custo]),
    [["insumo", "1001", "90.0000"], ["composicao", "5001", "480.3000"]]);
  const depois = await servico.consultarCodigos({ uf: "TO", regime: "desonerado", ate: "1999-06", codigos: ["1001"] });
  assert.equal(depois.referencia.mes, "1999-02");
  await assert.rejects(servico.consultarCodigos({ uf: "TO", regime: "desonerado", ate: "1998-12", codigos: ["1001"] }),
    ReferenciaSinapiAusente);
  await assert.rejects(servico.consultarCodigos({ uf: "TO", regime: "nao_desonerado", ate: "1999-02", codigos: ["1001"] }),
    ReferenciaSinapiAusente);
});

test("sem referência na UF ou no regime lança erro; o papel de runtime não grava", opcoes, async () => {
  const servico = new SinapiService(dados);
  await assert.rejects(servico.buscar({ uf: "TO", regime: "nao_desonerado", tipo: "insumo", texto: "areia" }), ReferenciaSinapiAusente);
  for (const comando of [
    "INSERT INTO sinapi_referencia (uf, mes, regime, arquivo, sha256) VALUES ('TO', '1999-03-01', 'desonerado', 'x', repeat('a', 64))",
    "UPDATE sinapi_insumo SET preco = 1",
    "DELETE FROM sinapi_composicao_item",
  ]) {
    await assert.rejects(app.query(comando), (erro: { code?: string }) => erro.code === "42501");
  }
});
