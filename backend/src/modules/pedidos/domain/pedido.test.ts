import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ArquivoInvalido, TAMANHO_MAXIMO, TAMANHO_MAXIMO_AUDIO, extensao, validarArquivo, validarAudio, validarFormato,
} from "./pedido";

test("extensao segue PurePath(nome).suffix.lower() do Python", () => {
  const esperado: Array<[string, string]> = [
    ["pedido.TXT", ".txt"], ["a.tar.gz", ".gz"], [".txt", ""], ["arquivo.", ""], ["a/b/c.md", ".md"],
    ["a/b/", ""], ["/", ""], ["", ""], ["..", ""], [".", ""], ["x.pdf/", ".pdf"], ["sem-extensao", ""],
    ["dir.d/arquivo", ""], ["a.B.CSV", ".csv"], ["..txt", ".txt"], ["a/.", ""], ["a.txt/.", ".txt"],
    ["dir/.md", ""], ["relatório.XLSX", ".xlsx"],
  ];
  for (const [nome, sufixo] of esperado) assert.equal(extensao(nome), sufixo, nome);
});

test("formato fora da lista é recusado com a mensagem do legado", () => {
  assert.throws(() => validarFormato("pedido.docx"), (erro) =>
    erro instanceof ArquivoInvalido && erro.message === "Formato .docx não aceito. Envie PDF, XLSX, XLS, XLSB, CSV, TXT, MD.");
  assert.throws(() => validarFormato("sem-extensao"), { message: "Formato desconhecido não aceito. Envie PDF, XLSX, XLS, XLSB, CSV, TXT, MD." });
  for (const nome of ["a.pdf", "a.XLSX", "a.xls", "a.XLSB", "a.csv", "a.txt", "a.md"]) assert.doesNotThrow(() => validarFormato(nome));
});

test("o formato é conferido antes do tamanho, e 10 MB exatos passam", () => {
  assert.throws(() => validarArquivo("a.exe", TAMANHO_MAXIMO + 1), { message: /^Formato \.exe/ });
  assert.throws(() => validarArquivo("a.txt", TAMANHO_MAXIMO + 1), {
    message: "Arquivo maior que 10 MB. Envie um arquivo menor ou cole o texto.",
  });
  assert.equal(validarArquivo("a.txt", TAMANHO_MAXIMO), ".txt");
});

test("áudio vazio ou acima de 10 MB é recusado", () => {
  assert.throws(() => validarAudio(0), { message: "Nenhum áudio recebido." });
  assert.throws(() => validarAudio(TAMANHO_MAXIMO_AUDIO + 1), { message: "Áudio maior que 10 MB. Grave um trecho menor." });
  assert.doesNotThrow(() => validarAudio(TAMANHO_MAXIMO_AUDIO));
});
