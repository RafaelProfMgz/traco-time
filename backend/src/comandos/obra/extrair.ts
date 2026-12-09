import { statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { semValores } from "../erro-banco";
import { buscarObra, inserirItens, inserirLinhasBrutas, type Cliente, type IdentidadeObra, type LinhaBruta, type Transacoes } from "./banco";
import { EXT_PLANILHA } from "./arquivos";
import { camposTecnicos, type Campo } from "./campos-tecnicos";
import { ErroDeUso, ProcessamentoIndisponivel, descreverErro } from "./erros";
import { COM_CAMPOS, LIDOS, ABA_MAX, ler, type Leitores, type Leitura } from "./leitores";
import { extrairItens, jsonDaLinha, linhaBruta, LOTE, type Item } from "./planilha";
import { cortar } from "./texto";

export interface OpcoesExtracao extends IdentidadeObra {
  pasta: string;
  empresa: string;
  nomeObra: string;
  refazer: boolean;
}

export interface ResumoExtracao {
  documentos: number;
  lidos: number;
  pulados: number;
  semTexto: number;
  partes: number;
  itens: number;
  campos: number;
  erros: string[];
  porMetodo: Record<string, number>;
  processamentoIndisponivel: boolean;
}

export interface DependenciasExtracao {
  transacoes: Transacoes;
  empresas: { buscar(nome: string): Promise<string | null> };
  leitores: Leitores;
  log?: (mensagem: string) => void;
  agora?: () => Date;
}

interface DocumentoDaObra {
  id: number;
  extensao: string | null;
  caminhoRelativo: string | null;
  lido: boolean;
}

interface Gravado {
  partes: number;
  itens: number;
  campos: number;
}

const TRECHO_MAX = 2000;
const STATUS_PENDENTE = "pendente";

async function documentosDaObra(c: Cliente, obraId: number): Promise<DocumentoDaObra[]> {
  const r = await c.query(
    `SELECT id, extensao, caminho_relativo,
            (metadados -> 'leitura') IS NOT NULL AND (metadados -> 'leitura') NOT IN ('null'::jsonb, '{}'::jsonb) AS lido
     FROM documento WHERE obra_id = $1 ORDER BY id`,
    [obraId],
  );
  return r.rows.map((l) => ({
    id: l.id as number, extensao: l.extensao as string | null, caminhoRelativo: l.caminho_relativo as string | null, lido: l.lido as boolean,
  }));
}

async function gravarCampos(c: Cliente, ids: { empresaId: string; obraId: number; documentoId: number }, campos: Campo[]): Promise<number> {
  const revisados = new Set(
    (await c.query("SELECT campo FROM campo_extraido WHERE documento_id = $1 AND status <> $2", [ids.documentoId, STATUS_PENDENTE]))
      .rows.map((l) => l.campo as string),
  );
  await c.query("DELETE FROM campo_extraido WHERE documento_id = $1 AND status = $2", [ids.documentoId, STATUS_PENDENTE]);
  const novos = campos.filter((campo) => !revisados.has(campo.campo));
  if (novos.length) {
    await c.query(
      `INSERT INTO campo_extraido (empresa_id, obra_id, documento_id, campo, valor, unidade, pagina, trecho, status)
       SELECT $1::uuid, $2::int, $3::int, t.campo, t.valor, t.unidade, t.pagina, t.trecho, 'pendente'
       FROM unnest($4::text[], $5::text[], $6::text[], $7::int[], $8::text[]) AS t(campo, valor, unidade, pagina, trecho)`,
      [
        ids.empresaId, ids.obraId, ids.documentoId, novos.map((x) => x.campo), novos.map((x) => x.valor),
        novos.map((x) => x.unidade), novos.map((x) => x.pagina), novos.map((x) => cortar(x.trecho, TRECHO_MAX)),
      ],
    );
  }
  return novos.length;
}

async function inserirPartes(c: Cliente, o: { empresaId: string; obraId: number; documentoId: number }, leitura: Leitura): Promise<number> {
  await c.query("DELETE FROM documento_texto WHERE documento_id = $1", [o.documentoId]);
  for (let i = 0; i < leitura.partes.length; i += LOTE) {
    const lote = leitura.partes.slice(i, i + LOTE);
    try {
      await c.query(
        `INSERT INTO documento_texto (empresa_id, obra_id, documento_id, parte, pagina, metodo, texto)
         SELECT $1::uuid, $2::int, $3::int, t.parte, t.pagina, $4::text, t.texto
         FROM unnest($5::int[], $6::int[], $7::text[]) AS t(parte, pagina, texto)`,
        [o.empresaId, o.obraId, o.documentoId, leitura.metodo, lote.map((_, k) => i + k + 1), lote.map(([p]) => p), lote.map(([, t]) => t)],
      );
    } catch (erro) {
      throw semValores(erro, "documento_texto", `partes ${i + 1}-${i + lote.length}`);
    }
  }
  return leitura.partes.length;
}

export async function gravarLeitura(
  c: Cliente, o: { empresaId: string; obraId: number; documentoId: number }, leitura: Leitura, comCampos: boolean, agora: Date,
): Promise<Gravado> {
  const partes = await inserirPartes(c, o, leitura);

  const itens: { aba: string; item: Item }[] = [];
  for (const [aba, linhas] of leitura.tabelas) for (const item of extrairItens(linhas)) itens.push({ aba: cortar(aba, ABA_MAX), item });
  await inserirItens(c, o, itens);
  if (leitura.tabelasBrutas) {
    const comItens = new Set(itens.map((i) => i.aba));
    const brutas: LinhaBruta[] = [];
    for (const [nome, linhas] of leitura.tabelas) {
      const aba = cortar(nome, ABA_MAX);
      if (comItens.has(aba)) continue;
      for (const [n, valores] of linhas) {
        const bruta = linhaBruta(valores);
        if (bruta) brutas.push({ aba, linha: n, valores: jsonDaLinha(bruta) });
      }
    }
    await inserirLinhasBrutas(c, o, brutas);
  }

  const campos = comCampos && COM_CAMPOS.has(leitura.metodo) && leitura.partes.length
    ? await gravarCampos(c, o, camposTecnicos(leitura.partes))
    : 0;

  const metadados = {
    ...leitura.metadados,
    leitura: { metodo: leitura.metodo, partes, itens: itens.length, em: agora.toISOString().replace(/\.\d{3}Z$/, "+00:00") },
  };
  await c.query(
    "UPDATE documento SET paginas = $2, metadados = coalesce(metadados, '{}'::jsonb) || $3::jsonb, atualizado_em = now() WHERE id = $1",
    [o.documentoId, leitura.paginas, JSON.stringify(metadados)],
  );
  return { partes, itens: itens.length, campos };
}

/** Lê o conteúdo dos documentos já catalogados da obra e grava no banco, com a origem. Reprocessar não duplica. */
export async function extrair(opcoes: OpcoesExtracao, deps: DependenciasExtracao): Promise<ResumoExtracao> {
  const { transacoes } = deps;
  const log = deps.log ?? (() => undefined);
  const empresaId = await deps.empresas.buscar(opcoes.empresa);
  if (!empresaId) throw new ErroDeUso(`Empresa '${opcoes.empresa}' não encontrada.`);
  const obraId = await transacoes.transacao(empresaId, (c) => buscarObra(c, empresaId, opcoes.nomeObra, opcoes));
  if (obraId === null) throw new ErroDeUso(`Obra '${opcoes.nomeObra}' não encontrada. Rode o importar-obra antes.`);

  // Propostas (PTC) têm os campos gravados pelo leitor de propostas: não sobrescrever.
  const comProposta = await transacoes.transacao(empresaId, async (c) =>
    new Set((await c.query("SELECT documento_id FROM proposta_obra WHERE obra_id = $1", [obraId])).rows.map((l) => l.documento_id as number)));
  const docs = await transacoes.transacao(empresaId, (c) => documentosDaObra(c, obraId));

  const resumo: ResumoExtracao = {
    documentos: 0, lidos: 0, pulados: 0, semTexto: 0, partes: 0, itens: 0, campos: 0, erros: [], porMetodo: {}, processamentoIndisponivel: false,
  };
  const raiz = resolve(opcoes.pasta);
  for (const [indice, doc] of docs.entries()) {
    const ext = doc.extensao ? `.${doc.extensao}` : "";
    if (!LIDOS.has(ext) || EXT_PLANILHA.has(ext) || !doc.caminhoRelativo) continue;
    resumo.documentos++;
    if (!opcoes.refazer && doc.lido) {
      resumo.pulados++;
      continue;
    }
    const caminho = resolve(raiz, doc.caminhoRelativo);
    const dentro = relative(raiz, caminho);
    if (dentro === ".." || dentro.startsWith(`..${sep}`) || !statSync(caminho, { throwIfNoEntry: false })?.isFile()) {
      resumo.erros.push(`${doc.caminhoRelativo}: arquivo não está na pasta`);
      continue;
    }
    let leitura: Leitura;
    let gravado: Gravado;
    try {
      leitura = await ler(caminho, deps.leitores);
      const origem = { empresaId, obraId, documentoId: doc.id };
      const comCampos = !comProposta.has(doc.id);
      const agora = (deps.agora ?? (() => new Date()))();
      gravado = await transacoes.transacao(empresaId, (c) => gravarLeitura(c, origem, leitura, comCampos, agora));
    } catch (erro) {
      if (erro instanceof ProcessamentoIndisponivel) resumo.processamentoIndisponivel = true;
      resumo.erros.push(`${doc.caminhoRelativo}: ${descreverErro(erro)}`);
      continue;
    }
    resumo.lidos++;
    resumo.partes += gravado.partes;
    resumo.itens += gravado.itens;
    resumo.campos += gravado.campos;
    if (!gravado.partes && !["dwg", "xls"].includes(leitura.metodo)) resumo.semTexto++;
    resumo.porMetodo[leitura.metodo] = (resumo.porMetodo[leitura.metodo] ?? 0) + 1;
    if ((indice + 1) % 50 === 0) log(`[${indice + 1}/${docs.length}] documentos lidos`);
  }
  return resumo;
}

/** 2 se o serviço de processamento falhou, 1 se algum arquivo deu erro, 0 caso contrário. */
export function codigoDeSaida(r: Pick<ResumoExtracao, "erros" | "processamentoIndisponivel">): number {
  if (r.processamentoIndisponivel) return 2;
  return r.erros.length ? 1 : 0;
}

export function resumoExtracao(r: ResumoExtracao): string {
  const metodos = Object.entries(r.porMetodo).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}: ${v}`).join(", ");
  return [
    `leitura: ${r.lidos} lidos (${metodos}) | já lidos: ${r.pulados} | sem texto (OCR): ${r.semTexto}`,
    `partes de texto: ${r.partes} | itens de tabelas: ${r.itens} | campos técnicos: ${r.campos} | erros: ${r.erros.length}`,
    ...r.erros.slice(0, 20).map((e) => `  erro: ${e}`),
  ].join("\n");
}
