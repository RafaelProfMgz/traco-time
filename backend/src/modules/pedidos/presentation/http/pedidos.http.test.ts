import "reflect-metadata";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { Module, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastApiExceptionFilter, legacyValidation } from "../../../../infra/http/http";
import { EmpresaService, type Ator } from "../../../empresa/application/empresa.service";
import { ErroAcesso } from "../../../empresa/domain/acesso";
import { AcessoPostgres } from "../../../empresa/infra/acesso-postgres";
import { montarWav, transcritorFalso } from "../../application/dobles";
import { PedidosService } from "../../application/pedidos.service";
import type { Transcritor } from "../../application/portas";
import { TAMANHO_MAXIMO, TAMANHO_MAXIMO_AUDIO, TranscricaoIndisponivel } from "../../domain/pedido";
import { ProcessamentoHttp } from "../../infra/processamento-http";
import { PedidosController } from "./pedidos.controller";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ATOR = { uid: "u", usuario: { id: "1", email: "a@x.com", nome: null }, origem: {} } as unknown as Ator;
const PERMISSOES: Record<string, string[]> = { [A]: ["orcamento:criar"], [B]: ["orcamento:ver"] };
const AUTH = { Authorization: "Bearer valido", "X-Empresa-Id": A };

type Recebida = { caminho: string; tipo: string; corpo: string };
type Resposta = { status: number; corpo: unknown } | { status: number; pcm: Buffer; duracao: string } | "derrubar" | "demorar";

async function subirServico(resposta: () => Resposta) {
  const recebidas: Recebida[] = [];
  const servidor = createServer((req: IncomingMessage, res: ServerResponse) => {
    const pedacos: Buffer[] = [];
    req.on("data", (pedaco: Buffer) => pedacos.push(pedaco));
    req.on("end", () => {
      recebidas.push({
        caminho: req.url ?? "", tipo: req.headers["content-type"] ?? "", corpo: Buffer.concat(pedacos).toString("latin1"),
      });
      const decisao = resposta();
      if (decisao === "derrubar") return void req.socket.destroy();
      if (decisao === "demorar") return;
      if ("pcm" in decisao) {
        return void res.writeHead(decisao.status, { "Content-Type": "application/octet-stream", "X-Duracao-Segundos": decisao.duracao }).end(decisao.pcm);
      }
      res.writeHead(decisao.status, { "Content-Type": "application/json" }).end(JSON.stringify(decisao.corpo));
    });
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  const { port } = servidor.address() as AddressInfo;
  return {
    recebidas, url: `http://127.0.0.1:${port}/`,
    fechar: () => { servidor.closeAllConnections(); servidor.close(); },
  };
}

async function subir(url: string | undefined, timeoutTextoMs = 2000, transcritor: Transcritor = transcritorFalso().transcritor) {
  const autorizacoes: Array<{ empresa?: string; permissao?: string }> = [];
  const empresas = {
    autenticar: async (token?: string) => {
      if (token !== "Bearer valido") throw new ErroAcesso(401, "Não autenticado");
      return ATOR;
    },
    autorizar: async (_tx: unknown, _ator: Ator, empresa?: string, permissao?: string) => {
      autorizacoes.push({ empresa, permissao });
      if (!empresa) throw new ErroAcesso(400, "Informe a empresa no header X-Empresa-Id");
      if (!PERMISSOES[empresa]) return { erro: new ErroAcesso(403, "Você não tem acesso a esta empresa") };
      if (!PERMISSOES[empresa].includes(permissao ?? "")) return { erro: new ErroAcesso(403, "Sem permissão") };
      return { empresa: { id: empresa } };
    },
  };
  const acesso = { transacaoComCliente: async <T>(executar: (tx: unknown) => Promise<T>) => executar({}) };
  const config = { url, timeoutTextoMs };

  @Module({
    controllers: [PedidosController],
    providers: [
      { provide: EmpresaService, useValue: empresas },
      { provide: AcessoPostgres, useValue: acesso },
      { provide: PedidosService, useValue: new PedidosService(new ProcessamentoHttp(config), transcritor) },
    ],
  })
  class Teste {}
  const app: INestApplication = await NestFactory.create(Teste, { logger: false, abortOnError: false });
  app.useGlobalFilters(new FastApiExceptionFilter());
  app.useGlobalPipes(legacyValidation());
  await app.listen(0, "127.0.0.1");
  const { port } = app.getHttpServer().address() as AddressInfo;

  const enviar = async (caminho: string, corpo: BodyInit | undefined, cabecalhos: Record<string, string> = AUTH) => {
    const resposta = await fetch(`http://127.0.0.1:${port}${caminho}`, { method: "POST", body: corpo, headers: cabecalhos });
    return { status: resposta.status, corpo: await resposta.json() as unknown, cabecalhos: resposta.headers };
  };
  const formulario = (campo: string, conteudo: Uint8Array | string, nome: string) => {
    const form = new FormData();
    form.append(campo, new Blob([typeof conteudo === "string" ? conteudo : new Uint8Array(conteudo)]), nome);
    return form;
  };
  return { app, autorizacoes, enviar, formulario };
}

test("arquivo: encaminha ao processamento e devolve só o texto, como o legado, mesmo com páginas e avisos", async (t) => {
  const servico = await subirServico(() => ({ status: 200, corpo: {
    texto: "Silo de 700 m2",
    paginas: [{ numero: 1, texto: "Silo de 700 m2", fonte: "nativo", confianca: null }],
    avisos: [{ tipo: "ocr_desligado", pagina: null, mensagem: "OCR desligado." }],
  } }));
  const { app, enviar, formulario } = await subir(servico.url);
  t.after(async () => { await app.close(); servico.fechar(); });

  const resposta = await enviar("/pedidos/arquivo", formulario("arquivo", "Silo de 700 m2", "pedido.TXT"));
  assert.equal(resposta.status, 200);
  assert.deepEqual(resposta.corpo, { texto: "Silo de 700 m2" });
  assert.equal(servico.recebidas.length, 1);
  const [recebida] = servico.recebidas;
  assert.equal(recebida.caminho, "/v1/texto");
  assert.match(recebida.tipo, /^multipart\/form-data; boundary=/);
  assert.match(recebida.corpo, /name="arquivo"; filename="arquivo\.txt"/);
  assert.match(recebida.corpo, /Silo de 700 m2/);
  assert.doesNotMatch(recebida.corpo, /pedido\.TXT/);
});

test("transcricao: manda só o PCM do WAV ao transcritor e devolve o texto", async (t) => {
  const { chamadas, transcritor } = transcritorFalso("Silo metálico");
  const servico = await subirServico(() => ({ status: 200, corpo: { texto: "x" } }));
  const { app, enviar, formulario } = await subir(servico.url, 2000, transcritor);
  t.after(async () => { await app.close(); servico.fechar(); });

  const pcm = Buffer.from([1, 0, 2, 0, 3, 0]);
  const resposta = await enviar("/pedidos/transcricao", formulario("audio", montarWav(pcm), "pedido.wav"));
  assert.deepEqual([resposta.status, resposta.corpo], [200, { texto: "Silo metálico", duracao_segundos: 0, trechos_incertos: [] }]);
  assert.deepEqual(chamadas, [pcm]);
  assert.equal(servico.recebidas.length, 0);
});

const MP3 = Buffer.concat([Buffer.from("ID3\x04\x00", "latin1"), Buffer.alloc(32, 9)]);
const M4A = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypM4A \x00\x00\x00\x00", "latin1"), Buffer.alloc(16, 9)]);
const OGG = Buffer.concat([Buffer.from("OggS\x00\x02", "latin1"), Buffer.alloc(32, 9), Buffer.from("OpusHead", "latin1")]);

test("transcricao: MP3, M4A e OGG/Opus passam pelo conversor do serviço e o PCM vai ao transcritor", async (t) => {
  const pcm = Buffer.alloc(32_000 * 3, 5);
  const trechos = [{ texto: "quinze", inicio_s: 0.5, fim_s: 1, motivo: "numero_ambiguo" as const }];
  const { chamadas, transcritor } = transcritorFalso("Laje de quinze centímetros", trechos);
  const servico = await subirServico(() => ({ status: 200, pcm, duracao: "3.0" }));
  const { app, enviar, formulario } = await subir(servico.url, 2000, transcritor);
  t.after(async () => { await app.close(); servico.fechar(); });

  for (const [audio, nome, extensao] of [[MP3, "voz.mp3", "mp3"], [M4A, "voz.m4a", "m4a"], [OGG, "voz.opus", "ogg"]] as const) {
    const resposta = await enviar("/pedidos/transcricao", formulario("audio", audio, nome));
    assert.deepEqual([resposta.status, resposta.corpo], [200, {
      texto: "Laje de quinze centímetros", duracao_segundos: 3, trechos_incertos: trechos,
    }], nome);
    const recebida = servico.recebidas.at(-1);
    assert.equal(recebida?.caminho, "/v1/audio/pcm");
    assert.match(recebida?.corpo ?? "", new RegExp(`name="arquivo"; filename="audio\\.${extensao}"`));
    assert.doesNotMatch(recebida?.corpo ?? "", /voz\./);
  }
  assert.deepEqual(chamadas, [pcm, pcm, pcm]);
});

test("transcricao: recusa do conversor é 422 com a mensagem dele; conversor fora do ar é 503", async (t) => {
  const { chamadas, transcritor } = transcritorFalso();
  const recusa = await subirServico(() => ({ status: 422, corpo: { detail: "Áudio corrompido ou maior que 5 minutos." } }));
  const a = await subir(recusa.url, 2000, transcritor);
  const derrubado = await subirServico(() => "derrubar");
  const b = await subir(derrubado.url, 2000, transcritor);
  const c = await subir(undefined, 2000, transcritor);
  t.after(async () => {
    for (const { app } of [a, b, c]) await app.close();
    recusa.fechar();
    derrubado.fechar();
  });

  const recusado = await a.enviar("/pedidos/transcricao", a.formulario("audio", MP3, "voz.mp3"));
  assert.deepEqual([recusado.status, recusado.corpo], [422, { detail: "Áudio corrompido ou maior que 5 minutos." }]);
  for (const { enviar, formulario } of [b, c]) {
    const fora = await enviar("/pedidos/transcricao", formulario("audio", OGG, "voz.ogg"));
    assert.deepEqual([fora.status, fora.corpo], [503, { detail: "Serviço temporariamente indisponível" }]);
  }
  assert.deepEqual(chamadas, []);
});

test("transcricao: Transcribe fora do ar depois da conversão é 503 da transcrição", async (t) => {
  const servico = await subirServico(() => ({ status: 200, pcm: Buffer.alloc(3200, 1), duracao: "0.1" }));
  const { app, enviar, formulario } = await subir(servico.url, 2000, transcritorFalso(new TranscricaoIndisponivel()).transcritor);
  t.after(async () => { await app.close(); servico.fechar(); });

  const resposta = await enviar("/pedidos/transcricao", formulario("audio", M4A, "voz.m4a"));
  assert.deepEqual([resposta.status, resposta.corpo], [503, { detail: "Transcrição temporariamente indisponível. Digite o pedido." }]);
});

test("acesso: sem token 401, sem permissão 403 e empresa ambígua 400, sempre antes de ler o arquivo", async (t) => {
  const servico = await subirServico(() => ({ status: 200, corpo: { texto: "x" } }));
  const { app, autorizacoes, enviar, formulario } = await subir(servico.url);
  t.after(async () => { await app.close(); servico.fechar(); });
  const invalido = () => formulario("arquivo", "x", "pedido.exe");

  const semToken = await enviar("/pedidos/arquivo", invalido(), { "X-Empresa-Id": A });
  assert.equal(semToken.status, 401);
  assert.equal(semToken.cabecalhos.get("www-authenticate"), "Bearer");
  assert.deepEqual(semToken.corpo, { detail: "Não autenticado" });

  const semPermissao = await enviar("/pedidos/arquivo", invalido(), { ...AUTH, "X-Empresa-Id": B });
  assert.equal(semPermissao.status, 403);
  assert.deepEqual(semPermissao.corpo, { detail: "Sem permissão" });
  assert.deepEqual(autorizacoes.at(-1), { empresa: B, permissao: "orcamento:criar" });

  const semEmpresa = await enviar("/pedidos/transcricao", formulario("audio", montarWav(4), "f.wav"), { Authorization: "Bearer valido" });
  assert.equal(semEmpresa.status, 400);

  const empresaInvalida = await enviar("/pedidos/arquivo", invalido(), { ...AUTH, "X-Empresa-Id": "abc" });
  assert.equal(empresaInvalida.status, 422);
  assert.deepEqual(empresaInvalida.corpo, {
    detail: [{ type: "uuid_parsing", loc: ["header", "x-empresa-id"], msg: "Input should be a valid UUID", input: "abc" }],
  });
  assert.equal(servico.recebidas.length, 0);
});

test("arquivo: formato, tamanho e campo ausente são 422 do legado e não chegam ao processamento", async (t) => {
  const servico = await subirServico(() => ({ status: 200, corpo: { texto: "x" } }));
  const { app, enviar, formulario } = await subir(servico.url);
  t.after(async () => { await app.close(); servico.fechar(); });

  const formato = await enviar("/pedidos/arquivo", formulario("arquivo", "x", "pedido.docx"));
  assert.equal(formato.status, 422);
  assert.deepEqual(formato.corpo, { detail: "Formato .docx não aceito. Envie PDF, XLSX, XLS, XLSB, CSV, TXT, MD." });

  const semExtensao = await enviar("/pedidos/arquivo", formulario("arquivo", "x", "sem-extensao"));
  assert.deepEqual(semExtensao.corpo, { detail: "Formato desconhecido não aceito. Envie PDF, XLSX, XLS, XLSB, CSV, TXT, MD." });

  const grande = "Arquivo maior que 10 MB. Envie um arquivo menor ou cole o texto.";
  const umByteAcima = await enviar("/pedidos/arquivo", formulario("arquivo", new Uint8Array(TAMANHO_MAXIMO + 1), "g.txt"));
  assert.deepEqual([umByteAcima.status, umByteAcima.corpo], [422, { detail: grande }]);
  const muitoAcima = await enviar("/pedidos/arquivo", formulario("arquivo", new Uint8Array(TAMANHO_MAXIMO + 1024 * 1024), "g.txt"));
  assert.deepEqual([muitoAcima.status, muitoAcima.corpo], [422, { detail: grande }]);

  const ausente = { detail: [{ type: "missing", loc: ["body", "arquivo"], msg: "Field required", input: null }] };
  const outroCampo = await enviar("/pedidos/arquivo", formulario("outro", "x", "pedido.txt"));
  assert.deepEqual([outroCampo.status, outroCampo.corpo], [422, ausente]);
  const json = await enviar("/pedidos/arquivo", JSON.stringify({}), { ...AUTH, "Content-Type": "application/json" });
  assert.deepEqual([json.status, json.corpo], [422, ausente]);
  const vazio = await enviar("/pedidos/arquivo", undefined);
  assert.deepEqual([vazio.status, vazio.corpo], [422, ausente]);

  assert.equal(servico.recebidas.length, 0);
});

test("arquivo: 10 MB exatos seguem para o processamento", async (t) => {
  const servico = await subirServico(() => ({ status: 200, corpo: { texto: "ok" } }));
  const { app, enviar, formulario } = await subir(servico.url);
  t.after(async () => { await app.close(); servico.fechar(); });

  const resposta = await enviar("/pedidos/arquivo", formulario("arquivo", new Uint8Array(TAMANHO_MAXIMO), "g.txt"));
  assert.deepEqual([resposta.status, resposta.corpo], [200, { texto: "ok" }]);
  assert.equal(servico.recebidas.length, 1);
});

test("transcricao: vazio, acima de 10 MB, fora do formato, acima de 5 minutos e campo ausente não chegam ao transcritor", async (t) => {
  const { chamadas, transcritor } = transcritorFalso();
  const { app, enviar, formulario } = await subir(undefined, 2000, transcritor);
  t.after(async () => { await app.close(); });

  const vazio = await enviar("/pedidos/transcricao", formulario("audio", new Uint8Array(0), "f.wav"));
  assert.deepEqual([vazio.status, vazio.corpo], [422, { detail: "Nenhum áudio recebido." }]);
  const grande = await enviar("/pedidos/transcricao", formulario("audio", new Uint8Array(TAMANHO_MAXIMO_AUDIO + 1), "f.wav"));
  assert.deepEqual([grande.status, grande.corpo], [422, { detail: "Áudio maior que 10 MB. Grave um trecho menor." }]);
  const webm = await enviar("/pedidos/transcricao", formulario("audio", "\x1aE\xdf\xa3 webm", "f.webm"));
  assert.deepEqual([webm.status, webm.corpo], [
    422, { detail: "Áudio em formato não aceito. Envie WAV PCM de 16 kHz, 16 bits e mono, MP3, M4A ou OGG/Opus." },
  ]);
  const estereo = await enviar("/pedidos/transcricao", formulario("audio", montarWav(64, { canais: 2 }), "f.wav"));
  assert.equal(estereo.status, 422);
  const longo = await enviar("/pedidos/transcricao", formulario("audio", montarWav(300 * 32_000 + 2), "f.wav"));
  assert.deepEqual([longo.status, longo.corpo], [422, { detail: "Áudio maior que 5 minutos. Grave um trecho menor." }]);
  const ausente = await enviar("/pedidos/transcricao", formulario("arquivo", "x", "f.wav"));
  assert.deepEqual([ausente.status, ausente.corpo], [
    422, { detail: [{ type: "missing", loc: ["body", "audio"], msg: "Field required", input: null }] },
  ]);
  assert.deepEqual(chamadas, []);
});

test("transcricao: 5 minutos exatos seguem para o transcritor", async (t) => {
  const { chamadas, transcritor } = transcritorFalso("ok");
  const { app, enviar, formulario } = await subir(undefined, 2000, transcritor);
  t.after(async () => { await app.close(); });

  const resposta = await enviar("/pedidos/transcricao", formulario("audio", montarWav(300 * 32_000), "f.wav"));
  assert.deepEqual([resposta.status, resposta.corpo], [200, { texto: "ok", duracao_segundos: 300, trechos_incertos: [] }]);
  assert.equal(chamadas.length, 1);
});

test("transcricao: sem fala é 422 com mensagem clara e nunca texto vazio", async (t) => {
  const { app, enviar, formulario } = await subir(undefined, 2000, transcritorFalso("  ").transcritor);
  t.after(async () => { await app.close(); });

  const resposta = await enviar("/pedidos/transcricao", formulario("audio", montarWav(64), "f.wav"));
  assert.deepEqual([resposta.status, resposta.corpo], [422, { detail: "Nenhuma fala foi reconhecida. Grave novamente." }]);
});

test("transcricao: provedor indisponível é 503 com detail, e a falta de permissão barra antes do transcritor", async (t) => {
  const falha = transcritorFalso(new TranscricaoIndisponivel());
  const { app, enviar, formulario } = await subir(undefined, 2000, falha.transcritor);
  t.after(async () => { await app.close(); });

  const resposta = await enviar("/pedidos/transcricao", formulario("audio", montarWav(64), "f.wav"));
  assert.deepEqual([resposta.status, resposta.corpo], [503, { detail: "Transcrição temporariamente indisponível. Digite o pedido." }]);
  assert.equal(falha.chamadas.length, 1);

  const semPermissao = await enviar("/pedidos/transcricao", formulario("audio", montarWav(64), "f.wav"), { ...AUTH, "X-Empresa-Id": B });
  assert.deepEqual([semPermissao.status, semPermissao.corpo], [403, { detail: "Sem permissão" }]);
  assert.equal(falha.chamadas.length, 1);
});

test("a mensagem de recusa do processamento chega igual ao cliente", async (t) => {
  const servico = await subirServico(() => ({
    status: 422, corpo: { detail: "O PDF não tem texto selecionável (parece digitalizado). Cole o texto do pedido." },
  }));
  const { app, enviar, formulario } = await subir(servico.url);
  t.after(async () => { await app.close(); servico.fechar(); });

  const resposta = await enviar("/pedidos/arquivo", formulario("arquivo", "%PDF", "scan.pdf"));
  assert.deepEqual([resposta.status, resposta.corpo], [
    422, { detail: "O PDF não tem texto selecionável (parece digitalizado). Cole o texto do pedido." },
  ]);
});

test("processamento fora do ar, com erro, lento ou sem URL: 503 com detail, nunca texto vazio", async (t) => {
  const indisponivel = { detail: "Serviço temporariamente indisponível" };

  const com500 = await subirServico(() => ({ status: 500, corpo: { detail: "boom" } }));
  const a = await subir(com500.url);
  const derrubado = await subirServico(() => "derrubar");
  const b = await subir(derrubado.url);
  const lento = await subirServico(() => "demorar");
  const c = await subir(lento.url, 100);
  const semUrl = await subir(undefined);
  const parado = await subirServico(() => ({ status: 200, corpo: { texto: "x" } }));
  const fechada = parado.url;
  parado.fechar();
  const d = await subir(fechada);
  t.after(async () => {
    for (const { app } of [a, b, c, semUrl, d]) await app.close();
    for (const servico of [com500, derrubado, lento]) servico.fechar();
  });

  for (const { enviar, formulario } of [a, b, c, semUrl, d]) {
    const arquivo = await enviar("/pedidos/arquivo", formulario("arquivo", "x", "p.txt"));
    assert.deepEqual([arquivo.status, arquivo.corpo], [503, indisponivel]);
  }
});
