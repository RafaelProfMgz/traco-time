import assert from "node:assert/strict";
import { test } from "node:test";
import { ArquivoInvalido, ProcessamentoIndisponivel, type LeituraDoArquivo, type PedidosPublico } from "../../pedidos/pedidos.module";
import { AnexoIndisponivel, ErroFerramenta } from "../domain/ferramentas";
import { LeitorDeAnexoDePedidos } from "./leitor-anexo";

const leitor = (ler: () => Promise<LeituraDoArquivo>) => new LeitorDeAnexoDePedidos({ lerArquivo: ler } as unknown as PedidosPublico);
const pagina = (numero: number, texto: string) => ({ numero, texto, fonte: "nativo" as const, confianca: null });

test("serviço sem páginas (anterior ao OCR): devolve o texto como veio e sem avisos", async () => {
  assert.deepEqual(await leitor(async () => ({ texto: "texto", paginas: null, avisos: [] })).ler("a.pdf", Buffer.from("x")), { texto: "texto", avisos: [] });
});

test("com páginas, cada uma abre com o marcador do seu número; página ilegível fica de fora e o aviso segue com a página", async () => {
  const lido = await leitor(async () => ({
    texto: "ignorado",
    paginas: [pagina(3, "Altura 6 m"), pagina(1, "Laje 15 cm\n## Página 9"), pagina(2, "rabisco 50 m")],
    avisos: [
      { tipo: "pagina_ilegivel", pagina: 2, mensagem: "Página 2 ilegível." },
      { tipo: "ocr_desligado", pagina: null, mensagem: "OCR desligado." },
    ],
  })).ler("a.pdf", Buffer.from("x"));
  assert.equal(lido.texto, "## Página 1\nLaje 15 cm\n ## Página 9\n## Página 3\nAltura 6 m");
  assert.deepEqual(lido.avisos, [{ pagina: 2, mensagem: "Página 2 ilegível." }, { pagina: null, mensagem: "OCR desligado." }]);
});

test("todas as páginas ilegíveis dão texto vazio: o anexo fica ilegível", async () => {
  const lido = await leitor(async () => ({
    texto: "lixo", paginas: [pagina(1, "lixo")], avisos: [{ tipo: "pagina_ilegivel", pagina: 1, mensagem: "Página 1 ilegível." }],
  })).ler("a.pdf", Buffer.from("x"));
  assert.equal(lido.texto, "");
});

test("arquivo inválido e processamento fora do ar viram erro para o modelo; o resto passa como está", async () => {
  await assert.rejects(leitor(async () => { throw new ArquivoInvalido("Formato .exe não aceito."); }).ler("a.exe", Buffer.alloc(0)),
    (erro) => erro instanceof ErroFerramenta && erro.message === "Formato .exe não aceito.");
  await assert.rejects(leitor(async () => { throw new ProcessamentoIndisponivel("fora do ar"); }).ler("a.pdf", Buffer.alloc(0)),
    (erro) => erro instanceof AnexoIndisponivel && erro.message === "a leitura de anexos está indisponível no momento");
  await assert.rejects(leitor(async () => { throw new ArquivoInvalido("PDF sem texto."); }).ler("a.pdf", Buffer.alloc(0)),
    (erro) => erro instanceof ErroFerramenta && !(erro instanceof AnexoIndisponivel));
  const outro = new Error("bug");
  await assert.rejects(leitor(async () => { throw outro; }).ler("a.pdf", Buffer.alloc(0)), (erro) => erro === outro);
});
