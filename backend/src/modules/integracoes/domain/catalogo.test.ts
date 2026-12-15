import assert from "node:assert/strict";
import { test } from "node:test";
import { CATALOGO, definicao, validarConfiguracao, type DefinicaoIntegracao } from "./catalogo";

test("catálogo tem 20 integrações com ids únicos em kebab-case e padrões válidos", () => {
  assert.equal(CATALOGO.length, 20);
  assert.equal(new Set(CATALOGO.map(({ id }) => id)).size, 20);
  assert.equal(CATALOGO.filter(({ situacao }) => situacao === "disponivel").length, 4);
  for (const def of CATALOGO) {
    assert.match(def.id, /^[a-z]+(?:-[a-z]+)*$/);
    assert.equal(definicao(def.id), def);
    assert.deepEqual(validarConfiguracao(def, def.padrao.configuracao), {}, def.id);
    if (def.situacao === "em_desenvolvimento") {
      assert.deepEqual(def.campos, []);
      assert.equal(def.padrao.ativa, false);
      assert.ok(def.issue && def.issue > 0);
    } else {
      assert.ok(def.dadosQueSaem.trim());
      assert.equal(def.padrao.ativa, true);
    }
  }
});

test("valida UF, regime e chaves de configuração do SINAPI", () => {
  const def = definicao("sinapi")!;
  const valida = { uf_padrao: null, regime_padrao: "desonerado" };
  assert.deepEqual(validarConfiguracao(def, valida), {});
  assert.ok(validarConfiguracao(def, { ...valida, uf_padrao: "XX" }).uf_padrao);
  assert.ok(validarConfiguracao(def, { ...valida, regime_padrao: "outro" }).regime_padrao);
  assert.ok(validarConfiguracao(def, { ...valida, regime_padrao: " " }).regime_padrao);
  assert.ok(validarConfiguracao(def, { ...valida, uf_padrao: false }).uf_padrao);
  assert.ok(validarConfiguracao(def, { ...valida, outro: "valor" }).outro);
  assert.ok(Object.hasOwn(validarConfiguracao(def, { ...valida, ["__proto__"]: "valor" }), "__proto__"));
});

test("valida comprimento, tipo, URL HTTP(S) e e-mail dos campos do catálogo", () => {
  const def: DefinicaoIntegracao = {
    ...definicao("onedrive")!,
    campos: [
      { chave: "nome", rotulo: "Nome", tipo: "texto", max: 10, obrigatorio: true },
      { chave: "url", rotulo: "URL", tipo: "url", max: 80, obrigatorio: true },
      { chave: "email", rotulo: "E-mail", tipo: "email", max: 80, obrigatorio: false },
      { chave: "aviso", rotulo: "Aviso", tipo: "booleano" },
    ],
  };
  assert.deepEqual(validarConfiguracao(def, { nome: "Empresa A", url: "https://example.test", email: null, aviso: false }), {});
  const erros = validarConfiguracao(def, { nome: "Um nome longo", url: "ftp://example.test", email: "email@site", aviso: "false" });
  assert.deepEqual(Object.keys(erros).sort(), ["aviso", "email", "nome", "url"]);
});
