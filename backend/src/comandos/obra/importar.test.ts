import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Cliente, Transacoes } from "./banco";
import { criarXlsx } from "./fabrica-teste";
import { FormatoNaoSuportado, codigoDeSaida, importar, lerPlanilha, resumoImportacao } from "./importar";
import { LeituraTruncada, type LeitorDePlanilha } from "./processamento";

const raiz = mkdtempSync(join(tmpdir(), "importar-obra-"));
after(() => rmSync(raiz, { recursive: true, force: true }));

const EMPRESA = "11111111-1111-4111-8111-111111111111";

function pastaDaObra(): string {
  const pasta = join(raiz, `obra-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(pasta, "Orcamento", "Rev"), { recursive: true });
  const itens = criarXlsx({
    "Itens": [
      ["Planilha fictícia"],
      null,
      ["Item", "Descrição", "Un", "Qtd", "R$ Unit", "Total"],
      ["1.1", "Cimento CP-II", "sc", 10, 32.5, 325],
      ["1.2", "Areia média", "m3", "x", null, { data: 45000 }],
      ["", "#REF!", null, null, null, null],
    ],
    "Cronograma": [["Fase", "Início"], ["Fundação", { data: 45000.5 }], [null], ["Estrutura", true]],
  });
  writeFileSync(join(pasta, "Orcamento", "Rev", "Orcamento_R03.xlsx"), itens);
  writeFileSync(join(pasta, "Orcamento", "copia.xlsx"), itens);
  writeFileSync(join(pasta, "Orcamento", "memorial.txt"), "texto fictício");
  writeFileSync(join(pasta, "Orcamento", "~$temp.xlsx"), "lixo");
  writeFileSync(join(pasta, "Orcamento", "trava.dwl"), "lixo");
  writeFileSync(join(pasta, "Orcamento", "antiga.xlsb"), "não é xlsb de verdade");
  return pasta;
}

test("lerPlanilha reconhece itens e guarda as linhas das demais abas, com origem de aba e linha", async () => {
  const pasta = pastaDaObra();
  const { itens, brutas } = await lerPlanilha(join(pasta, "Orcamento", "Rev", "Orcamento_R03.xlsx"));
  assert.deepEqual(
    itens.map(({ aba, item }) => [aba, item.linha, item.codigo, item.descricao, item.unidade, item.quantidade, item.custoUnitario, item.custoTotal]),
    [
      ["Itens", 4, "1.1", "Cimento CP-II", "sc", "10.0000", "32.5000", "325.00"],
      ["Itens", 5, "1.2", "Areia média", "m3", null, null, null],
    ],
  );
  assert.deepEqual(brutas, [
    { aba: "Cronograma", linha: 1, valores: '["Fase","Início"]' },
    { aba: "Cronograma", linha: 2, valores: '["Fundação","2023-03-15T12:00:00"]' },
    { aba: "Cronograma", linha: 4, valores: '["Estrutura",true]' },
  ]);
});

test(".xls e .xlsb vêm do serviço de processamento com as células tipadas e seguem o mesmo reconhecimento do .xlsx", async () => {
  const pasta = pastaDaObra();
  const pedidos: string[] = [];
  const servico: LeitorDePlanilha = {
    async planilha(extensao) {
      pedidos.push(extensao);
      return {
        metodo: extensao.slice(1),
        truncado: false,
        abas: [
          { nome: "Itens", linhas: [
            [3, ["Item", "Descrição", "Unid", "Quant", "Preço Unit", "Total"]],
            [4, ["1.1", "Cimento CP-II", "sc", { tipo: "int", texto: "10" }, { tipo: "float", valor: 32.5 }, { tipo: "int", texto: "325" }]],
          ] },
          { nome: "Notas", linhas: [[2, ["Emissão", { tipo: "data", iso: "2024-03-05T00:00:00" }]]] },
        ],
      };
    },
  };
  const { itens, brutas } = await lerPlanilha(join(pasta, "Orcamento", "antiga.xlsb"), servico);
  assert.deepEqual(pedidos, [".xlsb"]);
  assert.deepEqual(itens.map(({ aba, item }) => [aba, item.linha, item.codigo, item.descricao, item.unidade, item.quantidade]), [
    ["Itens", 4, "1.1", "Cimento CP-II", "sc", "10.0000"],
  ]);
  assert.deepEqual(brutas, [{ aba: "Notas", linha: 2, valores: '["Emissão","2024-03-05T00:00:00"]' }]);

  const cortada: LeitorDePlanilha = { planilha: async () => ({ metodo: "xls", truncado: true, abas: [] }) };
  await assert.rejects(lerPlanilha(join(pasta, "Orcamento", "antiga.xlsb"), cortada), LeituraTruncada);
  await assert.rejects(lerPlanilha(join(pasta, "Orcamento", "antiga.xlsb")), FormatoNaoSuportado);
});

interface Fake {
  transacoes: Transacoes;
  consultas: { sql: string; valores: unknown[] }[];
  contextos: string[];
}

function bancoFalso(): Fake {
  const documentos = new Map<string, number>();
  const consultas: Fake["consultas"] = [];
  const contextos: string[] = [];
  let proximo = 100;
  const cliente: Cliente = {
    async query(sql, valores = []) {
      consultas.push({ sql, valores });
      if (sql.startsWith("SELECT 1 FROM empresa")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
      if (sql.startsWith("SELECT id FROM obra")) return { rows: [], rowCount: 0 };
      if (sql.startsWith("INSERT INTO obra")) return { rows: [{ id: 7 }], rowCount: 1 };
      if (sql.startsWith("SELECT id FROM documento")) {
        const id = documentos.get(valores[1] as string);
        return { rows: id ? [{ id }] : [], rowCount: id ? 1 : 0 };
      }
      if (sql.startsWith("INSERT INTO documento (")) {
        documentos.set(valores[9] as string, ++proximo);
        return { rows: [{ id: proximo }], rowCount: 1 };
      }
      if (sql.includes("count(*)")) return { rows: [{ n: 2 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  };
  return {
    consultas,
    contextos,
    transacoes: {
      async transacao(empresaId, executar) {
        contextos.push(empresaId);
        return executar(cliente);
      },
    },
  };
}

test("dry-run lê tudo sem tocar no banco", async () => {
  const resumo = await importar({ pasta: pastaDaObra(), nomeObra: "Obra", dryRun: true });
  assert.equal(resumo.arquivos, 4);
  assert.equal(resumo.documentosNovos, 0);
  assert.deepEqual(resumo.duplicados.map(([a]) => a), ["Orcamento/copia.xlsx"]);
  assert.equal(resumo.planilhasLidas, 2);
  assert.equal(resumo.itens, 2);
  assert.equal(resumo.linhasBrutas, 3);
  assert.equal(resumo.erros.length, 1);
  assert.equal(codigoDeSaida(resumo), 1, ".xlsb sem o serviço de processamento é erro do arquivo");
  assert.equal(codigoDeSaida({ erros: [] }), 0);
  assert.match(resumoImportacao(resumo, true), /^\nDRY-RUN: arquivos: 4 \| documentos novos: 0 \| duplicados por conteúdo: 1\n/);
});

test("importação grava com a empresa do contexto, deduplica por conteúdo e marca planilha ilegível como erro", async () => {
  const banco = bancoFalso();
  const resumo = await importar(
    { pasta: pastaDaObra(), empresaId: EMPRESA, nomeObra: "Obra fictícia", dryRun: false },
    { transacoes: banco.transacoes },
  );
  assert.equal(resumo.documentosNovos, 3);
  assert.equal(resumo.duplicados.length, 1);
  assert.equal(resumo.itens, 2);
  assert.ok(banco.contextos.every((c) => c === EMPRESA));
  const documentos = banco.consultas.filter((c) => c.sql.startsWith("INSERT INTO documento ("));
  const porCaminho = Object.fromEntries(documentos.map((d) => [d.valores[3], d.valores]));
  const orcamento = porCaminho["Orcamento/Rev/Orcamento_R03.xlsx"] as unknown[];
  assert.equal(orcamento[6], "Rev");
  assert.equal(orcamento[7], "R03");
  assert.match(orcamento[8] as string, new RegExp(`^local/${EMPRESA}/obra-7/Orcamento/Rev/Orcamento_R03\\.xlsx$`));
  assert.ok(!("Orcamento/copia.xlsx" in porCaminho));
  const itens = banco.consultas.find((c) => c.sql.includes("INSERT INTO item_planilha"));
  assert.match(itens?.sql ?? "", /ON CONFLICT \(documento_id, aba, linha\) DO NOTHING/);
  assert.match(itens?.sql ?? "", /'pendente'/);
  assert.ok(banco.consultas.some((c) => c.sql.includes("INSERT INTO planilha_linha")));
  const status = banco.consultas.filter((c) => c.sql.startsWith("UPDATE documento")).map((c) => c.valores[1]);
  assert.deepEqual(status, ["concluido", "erro"]);
  assert.ok(resumo.erros[0]?.startsWith("Orcamento/antiga.xlsb: "));
});

test("reimportar a mesma pasta não cria documentos novos", async () => {
  const banco = bancoFalso();
  const opcoes = { pasta: pastaDaObra(), empresaId: EMPRESA, nomeObra: "Obra", dryRun: false };
  await importar(opcoes, { transacoes: banco.transacoes });
  const antes = banco.consultas.filter((c) => c.sql.startsWith("INSERT INTO documento (")).length;
  const segunda = await importar(opcoes, { transacoes: banco.transacoes });
  assert.equal(segunda.documentosNovos, 0);
  assert.equal(banco.consultas.filter((c) => c.sql.startsWith("INSERT INTO documento (")).length, antes);
});

test("exige empresa fora do dry-run e rejeita identificador inválido", async () => {
  await assert.rejects(importar({ pasta: raiz, nomeObra: "x", dryRun: false }), /Informe --empresa-id ou --criar-empresa/);
  await assert.rejects(importar({ pasta: raiz, empresaId: "abc", nomeObra: "x", dryRun: false }, { transacoes: bancoFalso().transacoes }), /não existe/);
  await assert.rejects(
    importar({ pasta: raiz, criarEmpresa: "BDR", nomeObra: "x", dryRun: false }, { transacoes: bancoFalso().transacoes }),
    /DB_USER e DB_PASSWORD/,
  );
});

test("falha do banco na planilha vira erro do arquivo só com código, tabela e origem; o documento fica em erro", async () => {
  const banco = bancoFalso();
  const segredo = "valor-da-celula-fictício";
  const transacoes: Transacoes = {
    transacao: (empresa, f) => banco.transacoes.transacao(empresa, (c) => f({
      query: async (sql, valores) => {
        if (sql.includes("INSERT INTO item_planilha")) {
          throw Object.assign(new Error(`invalid input syntax for type numeric: "${segredo}"`), { code: "22P02", severity: "ERROR" });
        }
        return c.query(sql, valores);
      },
    })),
  };
  const resumo = await importar({ pasta: pastaDaObra(), empresaId: EMPRESA, nomeObra: "Obra", dryRun: false }, { transacoes });
  const erro = resumo.erros.find((e) => e.startsWith("Orcamento/Rev/Orcamento_R03.xlsx:"));
  assert.match(erro ?? "", /^Orcamento\/Rev\/Orcamento_R03\.xlsx: erro do banco \(código 22P02, tabela item_planilha, origem lote da aba Itens, linhas \d+-\d+\)$/);
  assert.ok(resumo.erros.every((e) => !e.includes(segredo)));
  assert.equal(codigoDeSaida(resumo), 1);
});
