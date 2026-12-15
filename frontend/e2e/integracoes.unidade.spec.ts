import { expect, test } from "@playwright/test";
import {
  agruparPorCategoria, filtrarIntegracoes, houveMudanca, situacaoNaTela, validarFormulario,
  type Integracao,
} from "../lib/integracoes";

const oneDrive: Integracao = {
  id: "onedrive", nome: "Microsoft OneDrive", fornecedor: "Microsoft", categoria: "arquivos",
  situacao: "disponivel", resumo: "Escolha arquivos do OneDrive.", descricao: "Acesse o seletor de arquivos.",
  dadosQueSaem: "O navegador acessa o seletor da Microsoft.", campos: [], ativa: true, configuracao: {},
  padrao: { ativa: true, configuracao: {} },
  atualizado_em: null, atualizado_por_nome: null,
};
const agenda: Integracao = {
  ...oneDrive, id: "google-agenda", nome: "Google Agenda", fornecedor: "Google", categoria: "agenda",
  situacao: "em_desenvolvimento", ativa: false, resumo: "Veja compromissos.", dadosQueSaem: "",
};
const google: Integracao = {
  ...oneDrive, id: "login-google", nome: "Login com Google", fornecedor: "Google", categoria: "acesso",
  ativa: false, resumo: "Entre pela sua conta Google.",
};
const sinapi: Integracao = {
  ...oneDrive, id: "sinapi", nome: "SINAPI (Caixa)", fornecedor: "Caixa", categoria: "precos",
  resumo: "Use preços de referência.", configuracao: { uf_padrao: null, regime_padrao: "nao_desonerado" },
  campos: [
    { chave: "uf_padrao", rotulo: "UF padrão", tipo: "selecao", obrigatorio: false, opcoes: [{ valor: "GO", rotulo: "GO" }] },
    {
      chave: "regime_padrao", rotulo: "Regime padrão", tipo: "selecao", obrigatorio: true,
      opcoes: [
        { valor: "nao_desonerado", rotulo: "Não desonerado" },
        { valor: "desonerado", rotulo: "Desonerado" },
      ],
    },
  ],
};
const lista = [sinapi, agenda, oneDrive, google];

test("a busca ignora acentos, caixa e espaços no nome da integração", () => {
  for (const busca of ["one drive", "ONEDRIVE"]) {
    expect(filtrarIntegracoes(lista, { busca, categoria: "", situacao: "" })).toEqual([oneDrive]);
  }
  expect(filtrarIntegracoes(lista, { busca: "agênda", categoria: "", situacao: "" })).toEqual([agenda]);
});

test("categoria e situação filtram os resultados em conjunto", () => {
  expect(filtrarIntegracoes(lista, { busca: "", categoria: "acesso", situacao: "desligada" })).toEqual([google]);
  expect(filtrarIntegracoes(lista, { busca: "", categoria: "acesso", situacao: "ativa" })).toEqual([]);
  expect(filtrarIntegracoes(lista, { busca: "", categoria: "", situacao: "em_desenvolvimento" })).toEqual([agenda]);
  expect(filtrarIntegracoes(lista, { busca: "", categoria: "arquivos", situacao: "" })).toEqual([oneDrive]);
});

test("agrupa em ordem fixa e omite categorias vazias", () => {
  expect(agruparPorCategoria(lista)).toEqual([
    { categoria: "acesso", itens: [google] },
    { categoria: "arquivos", itens: [oneDrive] },
    { categoria: "agenda", itens: [agenda] },
    { categoria: "precos", itens: [sinapi] },
  ]);
  expect(agruparPorCategoria([])).toEqual([]);
});

test("apresenta as três situações da tela", () => {
  expect(situacaoNaTela(oneDrive)).toBe("ativa");
  expect(situacaoNaTela(google)).toBe("desligada");
  expect(situacaoNaTela({ ...agenda, ativa: true })).toBe("em_desenvolvimento");
});

test("valida UF opcional, regime e chaves desconhecidas do SINAPI", () => {
  expect(validarFormulario(sinapi.campos, { ...sinapi.configuracao, uf_padrao: "XX" })).toHaveProperty("uf_padrao");
  expect(validarFormulario(sinapi.campos, { ...sinapi.configuracao, regime_padrao: "outro" })).toHaveProperty("regime_padrao");
  expect(validarFormulario(sinapi.campos, { ...sinapi.configuracao, regime_padrao: null })).toHaveProperty("regime_padrao");
  expect(validarFormulario(sinapi.campos, { ...sinapi.configuracao, outro: true })).toHaveProperty("outro");
  expect(validarFormulario(sinapi.campos, { uf_padrao: null, regime_padrao: "desonerado" })).toEqual({});
});

test("detecta mudanças de configuração e ativação", () => {
  expect(houveMudanca(sinapi, { ...sinapi.configuracao }, true)).toBe(false);
  expect(houveMudanca(sinapi, { ...sinapi.configuracao, regime_padrao: "desonerado" }, true)).toBe(true);
  expect(houveMudanca(sinapi, sinapi.configuracao, false)).toBe(true);
});
