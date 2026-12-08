import { expect, test } from "@playwright/test";
import {
  chavesDaRevisao,
  correcaoDoValor,
  correcoesInvalidas,
  correcoesPreenchidas,
  descreverEvidencia,
  descreverOrigemDaReferencia,
  descreverPendenciaDeLeitura,
  formatarValorDoPedido,
  medidasDoPedido,
  mensagemDaRevisaoInvalida,
  pendentesDeRecalculo,
  referenciasParaSalvar,
  textoDasCorrecoes,
} from "../lib/pedido";
import type { CampoDoPedido, ObraSemelhante, PedidoRevisavel, ValorDoPedido } from "../lib/tipos";

const CAMPOS: CampoDoPedido[] = ["tipologia", "cidade", "uf", "area", "comprimento", "largura", "altura", "espessura", "capacidade", "fundacao"];
const memorial = { fonte: "anexo" as const, anexo: 1, pagina: 2, linha: 14, trecho: "Área do piso: 1.000 m²" };

const valor = (v: Partial<ValorDoPedido> & Pick<ValorDoPedido, "valor">): ValorDoPedido => ({
  valor_original: v.valor,
  unidade_original: null,
  unidade: null,
  natureza: "declarado",
  origem: { fonte: "pedido" },
  ...v,
});

function revisao(campos: Partial<PedidoRevisavel["campos"]>, extra: Partial<PedidoRevisavel> = {}): PedidoRevisavel {
  return {
    revisao_id: "a".repeat(64),
    revisao_anterior: null,
    campos: { ...Object.fromEntries(CAMPOS.map((c) => [c, null])), ...campos } as PedidoRevisavel["campos"],
    especificacoes: [],
    conflitos: [],
    lacunas: [],
    ...extra,
  };
}

test("chaves da revisão convertem medidas em número e mantêm lacuna e conflito nulos", () => {
  const pedido = revisao({
    tipologia: valor({ valor: "Barracão industrial" }),
    area: valor({ valor: "1000.0000", unidade: "m²", valor_original: "1.000", unidade_original: "m²", natureza: "extraido", origem: memorial }),
    uf: valor({ valor: "MT" }),
  });
  expect(chavesDaRevisao(pedido)).toEqual({
    tipologia: "Barracão industrial", area: 1000, comprimento: null, largura: null, altura: null,
    capacidade: null, cidade: null, uf: "MT", fundacao: null,
  });
});

test("medidas seguem a ordem do pedido; campo em conflito não vira lacuna nem medida", () => {
  const pedido = revisao(
    { area: valor({ valor: "1000", unidade: "m²" }), tipologia: valor({ valor: "Silo metálico" }), altura: valor({ valor: "12", unidade: "m" }) },
    {
      conflitos: [{ campo: "altura", mensagem: "Alturas diferentes", valores: [valor({ valor: "12", unidade: "m" }), valor({ valor: "15", unidade: "m", origem: memorial })] }],
      lacunas: ["espessura", "altura", "uf"],
    },
  );
  const { medidas, conflitos, lacunas } = medidasDoPedido(pedido);
  expect(medidas.map((m) => m.campo)).toEqual(["tipologia", "area"]);
  expect(conflitos.map((c) => c.campo)).toEqual(["altura"]);
  expect(lacunas).toEqual(["uf", "espessura"]);
});

test("evidência cita o anexo pelo nome, a página e a linha; texto digitado e correção têm rótulo próprio", () => {
  expect(descreverEvidencia(memorial, ["memorial.pdf"])).toBe("memorial.pdf, página 2, linha 14");
  expect(descreverEvidencia({ fonte: "anexo", anexo: 2, aba: "Resumo", linha: 3 }, ["a.pdf", "quadro.xlsx"])).toBe("quadro.xlsx, aba Resumo, linha 3");
  expect(descreverEvidencia({ fonte: "anexo", anexo: 3 })).toBe("anexo 3");
  expect(descreverEvidencia({ fonte: "pedido" })).toBe("digitado no pedido");
  expect(descreverEvidencia({ fonte: "usuario" })).toBe("informado por você");
});

test("pendência de leitura com página diz qual página faltou e pede o valor ou um arquivo melhor", () => {
  const ilegivel = { tipo: "leitura" as const, mensagem: "A página não tem texto legível.", pagina: 3, origem: { fonte: "anexo" as const, anexo: 1 } };
  expect(descreverPendenciaDeLeitura(ilegivel, ["memorial.pdf"])).toEqual({
    titulo: "Não foi possível ler a página 3 de memorial.pdf",
    mensagem: "A página não tem texto legível. Informe o valor que está nessa página ou envie um arquivo mais legível.",
  });
  const naOrigem = { tipo: "leitura" as const, mensagem: "OCR indisponível.", origem: { fonte: "anexo" as const, anexo: 2, nome: "planta.pdf", pagina: 5 } };
  expect(descreverPendenciaDeLeitura(naOrigem).titulo).toBe("Não foi possível ler a página 5 de planta.pdf");
  const semPagina = { tipo: "leitura" as const, mensagem: "O anexo não tem texto legível." };
  expect(descreverPendenciaDeLeitura(semPagina)).toEqual({ titulo: null, mensagem: "O anexo não tem texto legível." });
  const cortada = { tipo: "leitura_cortada" as const, mensagem: "Só o início foi lido.", pagina: 2 };
  expect(descreverPendenciaDeLeitura(cortada).titulo).toBeNull();
});

test("valor normalizado é mostrado em pt-BR com a unidade", () => {
  expect(formatarValorDoPedido({ valor: "1000.0000", unidade: "m²" })).toBe("1.000 m²");
  expect(formatarValorDoPedido({ valor: "0.1", unidade: "m" })).toBe("0,1 m");
  expect(formatarValorDoPedido({ valor: "Sapata isolada", unidade: null })).toBe("Sapata isolada");
});

test("confirmar uma medida envia número na unidade normalizada; texto vai como texto", () => {
  expect(correcaoDoValor({ valor: "1000.0000", unidade: "m²" })).toEqual({ valor: 1000, unidade: "m²" });
  expect(correcaoDoValor({ valor: "MT", unidade: null })).toEqual({ valor: "MT" });
});

test("correções vazias saem; medida sem número ou texto longo é inválida", () => {
  const correcoes = { uf: { valor: "  " }, area: { valor: " 1.200 m² " }, altura: { valor: "alta" }, espessura: { valor: 0 }, cidade: { valor: "x".repeat(81) } };
  expect(correcoesPreenchidas(correcoes)).toEqual({ area: { valor: "1.200 m²" }, altura: { valor: "alta" }, espessura: { valor: 0 }, cidade: { valor: "x".repeat(81) } });
  expect(correcoesInvalidas(correcoes).sort()).toEqual(["altura", "cidade", "espessura"]);
  expect(correcoesInvalidas({ espessura: { valor: "10 cm" }, area: { valor: 1000, unidade: "m²" } })).toEqual([]);
});

test("texto das correções segue a ordem do pedido, uma por linha", () => {
  expect(textoDasCorrecoes({ espessura: { valor: "10 cm" }, area: { valor: 1000, unidade: "m²" }, uf: { valor: "MT" } }))
    .toBe("UF: MT\nÁrea construída: 1.000 m²\nEspessura: 10 cm");
});

test("recalcular acumula entre revisões e tira as obras parecidas, que a busca refaz", () => {
  expect(pendentesDeRecalculo(["precos"], ["semelhantes", "volume"])).toEqual(["volume", "precos"]);
  expect(pendentesDeRecalculo(undefined, ["semelhantes"])).toEqual([]);
});

test("422 da revisão vira mensagem pelo campo corrigido", () => {
  expect(mensagemDaRevisaoInvalida([{ loc: ["body", "correcoes", "espessura", "valor"] }])).toBe('Não entendi espessura. Informe só o valor, como "1.200" ou "12 m".');
  expect(mensagemDaRevisaoInvalida([{ loc: ["body", "revisao", "revisao_id"] }])).toBe("O pedido mudou desde a última leitura. Envie o pedido de novo.");
  expect(mensagemDaRevisaoInvalida("erro")).toBeNull();
});

const obra = (id: string) => ({
  id, nome: id, tipologia: "Silo metálico" as const, cidade: null, uf: null, ano: null, comprimento: null, largura: null,
  altura: null, area: null, capacidade: null, fundacao: null, arquivo: null, itens: [],
});
const privada: ObraSemelhante = { obra: obra("7"), similaridade: 90, comparados: [], ausentes: [], origem: "privada", modeloVersaoId: null };
const antiga: ObraSemelhante = { obra: obra("8"), similaridade: 70, comparados: [], ausentes: [] };
const comum: ObraSemelhante = { obra: obra("comum:3"), similaridade: 80, comparados: [], ausentes: [], origem: "comum", modeloVersaoId: 3, versao: 2 };

test("origem da referência: minha obra por padrão, modelo comum com a versão", () => {
  expect(descreverOrigemDaReferencia(antiga)).toBe("Minha obra");
  expect(descreverOrigemDaReferencia(comum)).toBe("Modelo comum, versão 2");
  expect(descreverOrigemDaReferencia({ ...comum, versao: undefined })).toBe("Modelo comum, versão do catálogo nº 3");
});

test("ao salvar, obras da empresa vão em referencias e modelos comuns pelo id da versão", () => {
  const selecionadas = new Set(["7", "8", "comum:3"]);
  expect(referenciasParaSalvar([privada, antiga, comum], selecionadas)).toEqual({
    privadas: [{ id: "7", similaridade: 90 }, { id: "8", similaridade: 70 }],
    comuns: [{ modeloVersaoId: 3, similaridade: 80 }],
  });
  expect(referenciasParaSalvar([privada, comum], new Set(["7"])).comuns).toEqual([]);
});
