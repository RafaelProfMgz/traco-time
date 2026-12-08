import assert from "node:assert/strict";
import { test } from "node:test";
import { enxuto } from "./decimal";
import { createHash } from "node:crypto";
import { RevisaoInvalida, idDaRevisao, lerMedida, lerNumero, lerRevisao, marcadorDePagina, pedidoDasFontes, revisar } from "./pedido";

const SEGREDO = "segredo-dos-testes-de-unidade-da-revisao";
const EMPRESA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OUTRA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const numero = (texto: string) => {
  const lido = lerNumero(texto);
  return lido && enxuto(lido, 10).texto;
};

test("pedido: números em pt-BR viram decimal no servidor", () => {
  assert.deepEqual(
    ["1.000", "1000", "0,10", "0.10", "1.000,5", "1,000.5", "12.5", "1.500", "0.100", "1.234.567", "abc", "1,2,3", "-1"].map(numero),
    ["1000", "1000", "0.1", "0.1", "1000.5", "1000.5", "12.5", "1500", "0.1", "1234567", null, null, null],
  );
});

test("pedido: medidas convertidas para a unidade do campo, com o original guardado", () => {
  assert.deepEqual(lerMedida("area", "1.000 m²", undefined),
    { valor_original: "1.000", unidade_original: "m²", valor: "1000", unidade: "m²" });
  assert.deepEqual(lerMedida("espessura", "10", "cm"), { valor_original: "10", unidade_original: "cm", valor: "0.1", unidade: "m" });
  assert.deepEqual(lerMedida("espessura", 0.1, undefined), { valor_original: "0.1", unidade_original: null, valor: "0.1", unidade: "m" });
  assert.deepEqual(lerMedida("area", "2 ha", undefined)?.valor, "20000");
  assert.deepEqual(lerMedida("capacidade", "500", "kg")?.valor, "0.5");
  assert.equal(lerMedida("area", "10", "m"), null);
  assert.equal(lerMedida("altura", -1, undefined), null);
  assert.equal(lerMedida("altura", "2000000", "m"), null);
  assert.equal(lerMedida("altura", "10 cm", "m"), null);
});

const fonte = (texto: string, dados: Record<string, unknown>) => ({ origem: { fonte: "pedido" as const }, texto, dados });

test("pedido: valor que não aparece no texto da fonte é inferido; campo sem fonte é lacuna", () => {
  const pedido = pedidoDasFontes([fonte("Galpão em MT", { tipologia: "Galpão", uf: "MT", area: 500 })], EMPRESA, SEGREDO);
  assert.equal(pedido.campos.tipologia?.natureza, "declarado");
  assert.deepEqual(pedido.campos.tipologia?.origem, { fonte: "pedido", trecho: "Galpão em MT" });
  assert.deepEqual(pedido.campos.area, {
    valor_original: "500", unidade_original: null, valor: "500", unidade: "m²", natureza: "inferido", origem: { fonte: "pedido" },
  });
  assert.deepEqual(pedido.lacunas, ["cidade", "comprimento", "largura", "altura", "espessura", "capacidade", "fundacao"]);
  assert.match(pedido.revisao_id, /^[0-9a-f]{64}$/);
  assert.equal(pedido.revisao_anterior, null);
});

test("pedido: a revisão de uma empresa não confere em outra", () => {
  const pedido = pedidoDasFontes([fonte("Galpão em MT", { tipologia: "Galpão", uf: "MT" })], EMPRESA, SEGREDO);
  assert.deepEqual(lerRevisao(structuredClone(pedido), EMPRESA, SEGREDO), pedido);
  assert.throws(() => revisar(pedido, { uf: { valor: "GO" } }, undefined, OUTRA, SEGREDO),
    (erro) => erro instanceof RevisaoInvalida && erro.loc.join(".") === "body.revisao.revisao_id");
});

test("pedido: revisao_id é HMAC do servidor; hash sem o segredo ou com outro segredo é recusado", () => {
  const pedido = pedidoDasFontes([fonte("Galpão em MT", { tipologia: "Galpão", uf: "MT" })], EMPRESA, SEGREDO);
  assert.equal(idDaRevisao(pedido, EMPRESA, SEGREDO), pedido.revisao_id);
  assert.notEqual(idDaRevisao(pedido, EMPRESA, `${SEGREDO}-outro`), pedido.revisao_id);
  const recusa = (erro: unknown) => erro instanceof RevisaoInvalida && erro.loc.join(".") === "body.revisao.revisao_id";
  const comId = (revisao_id: string) => ({ ...structuredClone(pedido), revisao_id });
  const semSegredo = createHash("sha256").update(JSON.stringify(pedido.campos)).digest("hex");
  assert.throws(() => lerRevisao(comId(semSegredo), EMPRESA, SEGREDO), recusa);
  assert.throws(() => lerRevisao(comId(idDaRevisao(pedido, EMPRESA, "segredo-de-quem-forjou-a-revisao-000")), EMPRESA, SEGREDO), recusa);
  assert.throws(() => lerRevisao(structuredClone(pedido), EMPRESA, `${SEGREDO}-trocado`), recusa);
});

test("pedido: correção inválida ou campo desconhecido é recusado com o local do erro", () => {
  const pedido = pedidoDasFontes([fonte("Galpão em MT", { tipologia: "Galpão", uf: "MT" })], EMPRESA, SEGREDO);
  const local = (correcoes: unknown) => {
    try {
      revisar(pedido, correcoes, undefined, EMPRESA, SEGREDO);
    } catch (erro) {
      return erro instanceof RevisaoInvalida ? erro.loc.join(".") : "outro";
    }
    return "aceito";
  };
  assert.equal(local({ area: { valor: "dez" } }), "body.correcoes.area.valor");
  assert.equal(local({ uf: { valor: "Mato Grosso" } }), "body.correcoes.uf.valor");
  assert.equal(local({ preco: { valor: 1 } }), "body.correcoes.preco");
  assert.equal(local({ area: { valor: "1.200", unidade: "m²" } }), "aceito");
});

test("pedido: apagar um campo devolve a lacuna e invalida os dependentes", () => {
  const pedido = pedidoDasFontes([fonte("Galpão de 1.000 m² em MT", { tipologia: "Galpão", uf: "MT", area: 1000 })], EMPRESA, SEGREDO);
  const { pedido: novo, invalidados } = revisar(pedido, { area: null }, undefined, EMPRESA, SEGREDO);
  assert.equal(novo.campos.area, null);
  assert.ok(novo.lacunas.includes("area"));
  assert.deepEqual(invalidados, ["semelhantes", "volume", "itens_por_m2"]);
});

const doAnexo = (nome: string, texto: string, dados: Record<string, unknown>) => ({
  origem: { fonte: "anexo" as const, anexo: 1, nome }, texto, dados,
});

test("pedido: com o marcador de página do leitor, a medida extraída guarda a página na origem", () => {
  const texto = `${marcadorDePagina(1)}\nGalpão em MT\n${marcadorDePagina(4)}\nPé-direito de 8 m\nLaje de 15 cm`;
  const pedido = pedidoDasFontes([doAnexo("memorial.pdf", texto, { tipologia: "Galpão", altura: 8, espessura: 0.15 })], EMPRESA, SEGREDO);
  assert.deepEqual(pedido.campos.tipologia?.origem, { fonte: "anexo", anexo: 1, nome: "memorial.pdf", pagina: 1, trecho: "Galpão em MT" });
  assert.deepEqual(pedido.campos.altura?.origem, { fonte: "anexo", anexo: 1, nome: "memorial.pdf", pagina: 4, trecho: "Pé-direito de 8 m" });
  assert.equal(pedido.campos.espessura?.origem.fonte === "anexo" && pedido.campos.espessura.origem.pagina, 4);
  assert.equal(pedido.campos.espessura?.natureza, "extraido");
  assert.deepEqual(lerRevisao(structuredClone(pedido), EMPRESA, SEGREDO), pedido);
});

test("pedido: marcador escapado pelo leitor (texto da própria página) não muda a página", () => {
  const texto = `${marcadorDePagina(2)}\n ## Página 9\nÁrea de 500 m²`;
  const pedido = pedidoDasFontes([doAnexo("memorial.pdf", texto, { area: 500 })], EMPRESA, SEGREDO);
  assert.deepEqual(pedido.campos.area?.origem, { fonte: "anexo", anexo: 1, nome: "memorial.pdf", pagina: 2, trecho: "Área de 500 m²" });
});

test("pedido: sem marcador nem quebra de página (leitor antigo), a origem fica sem página", () => {
  const pedido = pedidoDasFontes([doAnexo("memorial.pdf", "Galpão\nÁrea de 500 m²", { area: 500 })], EMPRESA, SEGREDO);
  assert.deepEqual(pedido.campos.area?.origem, { fonte: "anexo", anexo: 1, nome: "memorial.pdf", trecho: "Área de 500 m²" });
});
