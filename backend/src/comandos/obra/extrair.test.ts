import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Cliente } from "./banco";
import { ProcessamentoIndisponivel } from "./erros";
import { codigoDeSaida, extrair, resumoExtracao } from "./extrair";
import { criarDocx } from "./fabrica-teste";
import { type DocumentoLido, type LeitorDeDocumento } from "./processamento";

const EMPRESA = "22222222-2222-4222-8222-222222222222";
const pasta = mkdtempSync(join(tmpdir(), "extrair-textos-"));
after(() => rmSync(pasta, { recursive: true, force: true }));

const TXT = "Memorial fictício\n\nCapacidade de 10.000 sacas.\nSilo com diâmetro 12,5 m e estacas hélice contínua.\n";
writeFileSync(join(pasta, "memorial.txt"), TXT);
writeFileSync(join(pasta, "itens.csv"), "Item;Descrição;Un;Qtd\n1;Tubo;m;1.234,5\n2;Cabo;m;3\n");
writeFileSync(join(pasta, "lista.csv"), "Fase;Início\nFundação;2024-01-01\n");
writeFileSync(join(pasta, "memorial.docx"), criarDocx(["Capacidade de 5.000 sacas."], [["Descrição", "Un", "Qtd"], ["Concreto", "m3", "10,5"]]));
writeFileSync(join(pasta, "pagina.html"), "<html><body><script>x=1</script><p>Olá &amp; mundo &eacute;</p><div>Segunda</div></body></html>");
writeFileSync(join(pasta, "desenho.dxf"), "0\nTEXT\n1\nSilo 1\n0\nMTEXT\n1\n\\pxqc;Casa{\\fArial;}\n0\nLINE\n1\nnão\n");
writeFileSync(join(pasta, "prancha.dwg"), Buffer.concat([Buffer.from("AC1032"), Buffer.alloc(40), Buffer.from('<ProductInformation name ="AutoCAD">')]));
writeFileSync(join(pasta, "proposta.pdf"), "%PDF-falso");
writeFileSync(join(pasta, "scan.pdf"), "%PDF-scan");
writeFileSync(join(pasta, "antiga.xls"), "xls");
writeFileSync(join(pasta, "ja-lido.txt"), "x");

const DOCUMENTOS = [
  ["memorial.txt", "txt"], ["itens.csv", "csv"], ["lista.csv", "csv"], ["memorial.docx", "docx"], ["pagina.html", "html"],
  ["desenho.dxf", "dxf"], ["prancha.dwg", "dwg"], ["proposta.pdf", "pdf"], ["scan.pdf", "pdf"], ["antiga.xls", "xls"],
  ["ja-lido.txt", "txt"], ["ausente.txt", "txt"], ["Orcamento.xlsx", "xlsx"],
] as const;

function bancoFalso(propostas: number[] = []) {
  const consultas: { sql: string; valores: unknown[] }[] = [];
  const cliente: Cliente = {
    async query(sql, valores = []) {
      consultas.push({ sql, valores });
      if (sql.startsWith("SELECT id FROM obra")) return { rows: [{ id: 5 }], rowCount: 1 };
      if (sql.startsWith("SELECT documento_id FROM proposta_obra")) return { rows: propostas.map((documento_id) => ({ documento_id })), rowCount: propostas.length };
      if (sql.includes("FROM documento WHERE obra_id")) {
        return {
          rows: DOCUMENTOS.map(([caminho, extensao], i) => ({ id: i + 1, extensao, caminho_relativo: caminho, lido: caminho === "ja-lido.txt" })),
          rowCount: DOCUMENTOS.length,
        };
      }
      if (sql.startsWith("SELECT campo FROM campo_extraido")) return { rows: [{ campo: "capacidade" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  };
  return { consultas, transacoes: { transacao: async <T>(_: string, f: (c: Cliente) => Promise<T>) => f(cliente) } };
}

const PDF_COM_TEXTO: DocumentoLido = {
  metodo: "pdf",
  paginas: 3,
  metadados: { title: "Proposta fictícia" },
  partes: [
    { parte: 1, pagina: 1, aba: null, linha: null, texto: "Proposta fictícia\n\nSecador de 40 t/h." },
    { parte: 2, pagina: 3, aba: null, linha: null, texto: "Descrição unidade quantidade" },
  ],
  tabelas: [
    {
      pagina: 3, indice: 1, rotulo: "pág 3 · tabela 1",
      linhas: [
        { linha: 1, celulas: ["Item", "Descrição", "Un", "Qtd"] },
        { linha: 3, celulas: ["1", "Concreto", "m3", "1.234,5"] },
      ],
    },
  ],
  truncado: false,
};
const PDF_DIGITALIZADO: DocumentoLido = { metodo: "pdf", paginas: 4, metadados: {}, partes: [], tabelas: [], truncado: false };

const processamento: LeitorDeDocumento = {
  async documento(_ext, conteudo) {
    return conteudo.toString().includes("scan") ? PDF_DIGITALIZADO : PDF_COM_TEXTO;
  },
};

const deps = (banco: ReturnType<typeof bancoFalso>, leitor: LeitorDeDocumento = processamento) => ({
  transacoes: banco.transacoes,
  empresas: { buscar: async () => EMPRESA },
  leitores: { processamento: leitor },
  agora: () => new Date("2026-11-30T19:55:00.123Z"),
});

test("lê cada formato, grava com a origem e deixa tudo pendente", async () => {
  const banco = bancoFalso();
  const resumo = await extrair({ pasta, empresa: "BDR", nomeObra: "Obra", refazer: false }, deps(banco));
  assert.equal(resumo.documentos, 11, ".xls é planilha: fica com o importar-obra");
  assert.equal(resumo.pulados, 1);
  assert.equal(resumo.lidos, 9);
  assert.deepEqual(resumo.porMetodo, { csv: 2, docx: 1, dwg: 1, dxf: 1, html: 1, pdf: 2, txt: 1 });
  assert.equal(resumo.semTexto, 1);
  assert.deepEqual(resumo.erros.map((e) => e.split(":")[0]), ["ausente.txt"]);
  assert.equal(resumo.processamentoIndisponivel, false);
  assert.ok(resumo.erros.every((e) => !e.includes("fictício")));

  const sql = banco.consultas.map((c) => c.sql).join("\n");
  assert.match(sql, /INSERT INTO documento_texto/);
  assert.match(sql, /INSERT INTO campo_extraido[\s\S]*'pendente'/);
  assert.match(sql, /INSERT INTO item_planilha[\s\S]*'pendente'[\s\S]*ON CONFLICT \(documento_id, aba, linha\) DO NOTHING/);
  assert.match(sql, /INSERT INTO planilha_linha[\s\S]*ON CONFLICT \(documento_id, aba, linha\) DO NOTHING/);
  assert.match(sql, /DELETE FROM campo_extraido WHERE documento_id = \$1 AND status = \$2/);

  const metadados = banco.consultas.filter((c) => c.sql.startsWith("UPDATE documento")).map((c) => JSON.parse(c.valores[2] as string) as { leitura: Record<string, unknown> });
  assert.equal(metadados[0]?.leitura.em, "2026-11-30T19:55:00+00:00");
  assert.equal(metadados[0]?.leitura.metodo, "txt");
  const dwg = metadados.find((m) => m.leitura.metodo === "dwg") as unknown as { versao_dwg: string; formato: string; aplicativo: string };
  assert.deepEqual([dwg.versao_dwg, dwg.formato, dwg.aplicativo], ["AC1032", "AutoCAD 2018", "AutoCAD"]);
  assert.match(resumoExtracao(resumo), /^leitura: 9 lidos \(csv: 2, docx: 1, dwg: 1, dxf: 1, html: 1, pdf: 2, txt: 1\) \| já lidos: 1 \| sem texto \(OCR\): 1\n/);
});

test("itens de tabela vêm só de cabeçalho reconhecido; CSV de lista vira linhas brutas com origem", async () => {
  const banco = bancoFalso();
  await extrair({ pasta, empresa: "BDR", nomeObra: "Obra", refazer: false }, deps(banco));
  const itens = banco.consultas.filter((c) => c.sql.includes("INSERT INTO item_planilha"));
  const abas = itens.map((c) => (c.valores[3] as string[])[0]);
  assert.deepEqual(abas.sort(), ["itens", "pág 3 · tabela 1", "tabela 1"]);
  const brutas = banco.consultas.filter((c) => c.sql.includes("INSERT INTO planilha_linha"));
  assert.equal(brutas.length, 1);
  assert.deepEqual(brutas[0]?.valores.slice(3), [["lista", "lista"], [1, 2], ['["Fase","Início"]', '["Fundação","2024-01-01"]']]);
});

test("campos técnicos não sobrescrevem os já revisados e propostas ficam de fora", async () => {
  const banco = bancoFalso([1]);
  await extrair({ pasta, empresa: "BDR", nomeObra: "Obra", refazer: true }, deps(banco));
  const campos = banco.consultas.filter((c) => c.sql.includes("INSERT INTO campo_extraido"));
  const nomes = campos.flatMap((c) => c.valores[3] as string[]);
  assert.ok(nomes.includes("capacidade_sacas"));
  assert.ok(!nomes.includes("capacidade"), "campo já revisado não é regravado");
  assert.ok(campos.length > 0);
  assert.ok(campos.every((c) => c.valores[2] !== 1), "documento com proposta não tem campos gravados");
  assert.ok(!banco.consultas.some((c) => c.sql.includes("campo_extraido") && c.valores[0] === 1));
});

test("falha do serviço vira erro e nunca texto vazio", async () => {
  const banco = bancoFalso();
  const fora: LeitorDeDocumento = { documento: async () => { throw new ProcessamentoIndisponivel("serviço inacessível"); } };
  const resumo = await extrair({ pasta, empresa: "BDR", nomeObra: "Obra", refazer: false }, deps(banco, fora));
  assert.equal(resumo.processamentoIndisponivel, true);
  assert.equal(resumo.porMetodo.pdf, undefined);
  assert.ok(resumo.erros.some((e) => e.startsWith("proposta.pdf: ProcessamentoIndisponivel")));
  assert.ok(resumo.erros.some((e) => e.startsWith("scan.pdf: ProcessamentoIndisponivel")));
});

test("empresa ou obra ausentes encerram com mensagem de uso", async () => {
  const banco = bancoFalso();
  await assert.rejects(
    extrair({ pasta, empresa: "Nenhuma", nomeObra: "Obra", refazer: false }, { ...deps(banco), empresas: { buscar: async () => null } }),
    /Empresa 'Nenhuma' não encontrada/,
  );
});

test("reprocessar com refazer troca o texto do documento sem acumular partes", async () => {
  const banco = bancoFalso();
  await extrair({ pasta, empresa: "BDR", nomeObra: "Obra", refazer: true }, deps(banco));
  const apagados = banco.consultas.filter((c) => c.sql.startsWith("DELETE FROM documento_texto")).length;
  const inseridos = banco.consultas.filter((c) => c.sql.includes("INSERT INTO documento_texto")).length;
  assert.equal(apagados, 10);
  assert.equal(inseridos, 8);
});

test("PDF grava a página de cada parte, as páginas e os metadados do arquivo e as tabelas com a página de origem", async () => {
  const banco = bancoFalso();
  await extrair({ pasta, empresa: "BDR", nomeObra: "Obra", refazer: false }, deps(banco));
  const idProposta = DOCUMENTOS.findIndex(([nome]) => nome === "proposta.pdf") + 1;
  const textos = banco.consultas.filter((c) => c.sql.includes("INSERT INTO documento_texto") && c.valores[2] === idProposta);
  assert.equal(textos.length, 1);
  assert.deepEqual(textos[0]?.valores.slice(3), ["pdf", [1, 2], [1, 3], ["Proposta fictícia\n\nSecador de 40 t/h.", "Descrição unidade quantidade"]]);
  const atualizacao = banco.consultas.find((c) => c.sql.startsWith("UPDATE documento") && c.valores[0] === idProposta);
  const metadados = JSON.parse(atualizacao?.valores[2] as string) as { title: string; leitura: { metodo: string; partes: number; itens: number } };
  assert.equal(atualizacao?.valores[1], 3);
  assert.equal(metadados.title, "Proposta fictícia");
  assert.deepEqual([metadados.leitura.metodo, metadados.leitura.partes, metadados.leitura.itens], ["pdf", 2, 1]);
  const itens = banco.consultas.find((c) => c.sql.includes("INSERT INTO item_planilha") && c.valores[2] === idProposta);
  assert.deepEqual([itens?.valores[3], itens?.valores[4]], [["pág 3 · tabela 1"], [3]]);
  const scan = banco.consultas.find((c) => c.sql.startsWith("UPDATE documento") && c.valores[0] === idProposta + 1);
  assert.equal(scan?.valores[1], 4);
});

test("PDF cortado por limite do serviço é erro do arquivo e nada dele é gravado", async () => {
  const banco = bancoFalso();
  const cortado: LeitorDeDocumento = { documento: async () => ({ ...PDF_COM_TEXTO, truncado: true }) };
  const resumo = await extrair({ pasta, empresa: "BDR", nomeObra: "Obra", refazer: false }, deps(banco, cortado));
  assert.equal(resumo.porMetodo.pdf, undefined);
  assert.ok(resumo.erros.some((e) => /^proposta\.pdf: LeituraTruncada: .*nada foi gravado/.test(e)));
  assert.ok(resumo.erros.some((e) => e.startsWith("scan.pdf: LeituraTruncada")));
  const ids = new Set(DOCUMENTOS.flatMap(([nome], i) => (nome.endsWith(".pdf") ? [i + 1] : [])));
  assert.ok(!banco.consultas.some((c) => ids.has(c.valores[0] as number) && c.sql.startsWith("UPDATE documento")));
  assert.ok(!banco.consultas.some((c) => c.sql.includes("INSERT INTO documento_texto") && ids.has(c.valores[2] as number)));
  assert.equal(codigoDeSaida(resumo), 1);
});

test("código de saída: 0 sem erro, 1 com erro de arquivo, 2 se o serviço falhou", async () => {
  const banco = bancoFalso();
  const resumo = await extrair({ pasta, empresa: "BDR", nomeObra: "Obra", refazer: false }, deps(banco));
  assert.ok(resumo.erros.some((e) => e.startsWith("ausente.txt: ")));
  assert.equal(codigoDeSaida(resumo), 1);
  assert.equal(codigoDeSaida({ erros: [], processamentoIndisponivel: false }), 0);
  assert.equal(codigoDeSaida({ erros: ["x"], processamentoIndisponivel: true }), 2);
});

test("falha do banco sai só com código, tabela e origem, sem o valor da célula", async () => {
  const banco = bancoFalso();
  const base = banco.transacoes;
  const valorSecreto = "valor-da-celula-123";
  const comFalha = {
    transacao: <T>(empresa: string, f: (c: Cliente) => Promise<T>) =>
      base.transacao(empresa, (c) => f({
        query: async (sql, valores) => {
          if (sql.includes("INSERT INTO documento_texto")) {
            throw Object.assign(new Error(`invalid input syntax for type integer: "${valorSecreto}"`), { code: "22P02", severity: "ERROR" });
          }
          return c.query(sql, valores);
        },
      })),
  };
  const resumo = await extrair({ pasta, empresa: "BDR", nomeObra: "Obra", refazer: false }, { ...deps(banco), transacoes: comFalha });
  const erro = resumo.erros.find((e) => e.startsWith("proposta.pdf:"));
  assert.equal(erro, "proposta.pdf: erro do banco (código 22P02, tabela documento_texto, origem partes 1-2)");
  assert.ok(resumo.erros.every((e) => !e.includes(valorSecreto)));
  assert.equal(codigoDeSaida(resumo), 1);
});
