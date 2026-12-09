"use client";

import {
  Cloud, Crosshair, Download, FileUp, Hand, Hash, Image as ImagenIcone, Maximize, MousePointer2, MoveUpRight, PencilRuler, Pentagon,
  Redo2, Ruler, RulerDimensionLine, Save, Square, Spline, Type, Undo2, type LucideIcon,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Alerta, botao, campo } from "@/components/ui";
import { buscarElementos, SEM_ELEMENTO, type TipoMedicao } from "@/lib/prancha/biblioteca";
import {
  avancar, executar, voltar, type Acao, type Historico, type Medicao,
} from "@/lib/prancha/documento";
import { calibrar, divergencia, lerComprimento, LIMITE_DIVERGENCIA } from "@/lib/prancha/escala";
import { pranchaFicticia } from "@/lib/prancha/exemplo";
import { medicoesParaCsv, paraSvg } from "@/lib/prancha/exportacao";
import { ESTILO_ANOTACAO, texto as novoTexto } from "@/lib/prancha/formas";
import type { Ponto } from "@/lib/prancha/geometria";
import { abrirPdf, impressaoDigital, lerPagina, renderizarFundo, type ResultadoLeitura } from "@/lib/prancha/pdf";
import { salvarVersao } from "@/lib/prancha/versoes";
import { CanvasPrancha, enquadrarPrancha, type Ferramenta } from "./CanvasPrancha";
import { PainelPrancha } from "./PainelPrancha";

const FERRAMENTAS: { id: Ferramenta; nome: string; tecla: string; icone: LucideIcon; grupo: "editar" | "desenhar" | "medir" }[] = [
  { id: "selecionar", nome: "Selecionar e mover", tecla: "V", icone: MousePointer2, grupo: "editar" },
  { id: "mao", nome: "Arrastar a vista", tecla: "H", icone: Hand, grupo: "editar" },
  { id: "linha", nome: "Linha", tecla: "L", icone: Spline, grupo: "desenhar" },
  { id: "retangulo", nome: "Retângulo", tecla: "R", icone: Square, grupo: "desenhar" },
  { id: "nuvem", nome: "Nuvem de revisão", tecla: "N", icone: Cloud, grupo: "desenhar" },
  { id: "cota", nome: "Cota", tecla: "D", icone: RulerDimensionLine, grupo: "desenhar" },
  { id: "seta", nome: "Seta", tecla: "S", icone: MoveUpRight, grupo: "desenhar" },
  { id: "texto", nome: "Texto", tecla: "T", icone: Type, grupo: "desenhar" },
  { id: "calibrar", nome: "Calibrar escala", tecla: "K", icone: Crosshair, grupo: "medir" },
  { id: "comprimento", nome: "Medir comprimento", tecla: "M", icone: Ruler, grupo: "medir" },
  { id: "area", nome: "Medir área", tecla: "A", icone: Pentagon, grupo: "medir" },
  { id: "contagem", nome: "Contar", tecla: "C", icone: Hash, grupo: "medir" },
];

const AJUDA: Partial<Record<Ferramenta, string>> = {
  selecionar: "Clique para selecionar, arraste para mover. Arraste no vazio: da esquerda para a direita pega o que está dentro; da direita para a esquerda, o que encosta.",
  mao: "Arraste para mover a vista. Roda do mouse: zoom.",
  calibrar: "Clique nas duas pontas de uma cota conhecida e informe o valor real.",
  comprimento: "Clique os pontos; duplo clique ou Enter conclui. Shift trava 0°/45°/90°. O cursor gruda nos cantos.",
  area: "Clique os cantos; clique no primeiro ponto, duplo clique ou Enter fecha a área.",
  contagem: "Clique em cada item; Enter conclui a contagem.",
  texto: "Clique onde o texto vai ficar.",
};

type Pergunta =
  | { tipo: "calibrar"; a: Ponto; b: Ponto }
  | { tipo: "texto"; p: Ponto }
  | { tipo: "editar-texto"; id: number; atual: string };

type Aberto = { pdf: PDFDocumentProxy | null; bytes: ArrayBuffer; nome: string; impressao: string; paginas: number };

const novoId = () => crypto.randomUUID();

function baixar(nome: string, conteudo: string, tipo: string) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = Object.assign(document.createElement("a"), { href: url, download: nome });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function EditorPrancha() {
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [historico, setHistorico] = useState<Historico | null>(null);
  const [leitura, setLeitura] = useState<Omit<ResultadoLeitura, "doc"> | null>(null);
  const [fundo, setFundo] = useState<HTMLCanvasElement | null>(null);
  const [mostrarFundo, setMostrarFundo] = useState(false);
  const [mostrarVetores, setMostrarVetores] = useState(true);
  const [ocultas, setOcultas] = useState<Set<number>>(() => new Set());
  const [ferramenta, setFerramenta] = useState<Ferramenta>("selecionar");
  const [selecao, setSelecao] = useState<number[]>([]);
  const [elementoAtivo, setElementoAtivo] = useState<Record<TipoMedicao, string>>({ comprimento: SEM_ELEMENTO, area: SEM_ELEMENTO, contagem: SEM_ELEMENTO });
  const [pergunta, setPergunta] = useState<Pergunta | null>(null);
  const [resposta, setResposta] = useState("");
  const [erroPergunta, setErroPergunta] = useState<string | null>(null);
  const [carregando, setCarregando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [destacada, setDestacada] = useState<string | null>(null);
  const [cursor, setCursor] = useState<Ponto | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const doc = historico?.doc ?? null;

  const agir = useCallback((acao: Acao) => {
    setHistorico((h) => (h ? executar(h, acao) : h));
    if (acao.tipo === "apagar") setSelecao([]);
  }, []);

  async function abrirBytes(bytes: ArrayBuffer, nome: string) {
    setErro(null);
    setAviso(null);
    if (!new TextDecoder().decode(bytes.slice(0, 5)).startsWith("%PDF")) {
      setErro("O arquivo não é um PDF. Nesta etapa só PDF é aceito (DWG e IFC dependem do conversor da issue #195).");
      return;
    }
    setCarregando("Lendo o PDF…");
    try {
      const [pdf, impressao] = await Promise.all([abrirPdf(bytes), impressaoDigital(bytes)]);
      const novo = { pdf, bytes, nome, impressao, paginas: pdf.numPages };
      setAberto(novo);
      await carregarPagina(novo, 1);
    } catch (e) {
      setErro(`Não foi possível abrir o PDF (${e instanceof Error ? e.message : "erro desconhecido"}).`);
      setCarregando(null);
    }
  }

  async function carregarPagina(a: Aberto, pagina: number) {
    if (!a.pdf) return;
    setCarregando(`Extraindo os vetores da página ${pagina}…`);
    setSelecao([]);
    try {
      const { doc: lido, ...info } = await lerPagina(a.pdf, pagina, { nome: a.nome, paginas: a.paginas, impressao: a.impressao });
      setLeitura(info);
      setHistorico({ doc: lido, passado: [], futuro: [] });
      setOcultas(new Set());
      setMostrarFundo(info.semVetores);
      setFerramenta(info.semVetores ? "mao" : "selecionar");
      // Fundo em resolução limitada (4096 px no lado maior) para não estourar a memória do WebGL.
      const escala = Math.min(3, 4096 / Math.max(lido.largura, lido.altura));
      renderizarFundo(a.pdf, pagina, escala).then(setFundo).catch(() => setFundo(null));
    } catch (e) {
      setErro(`Não foi possível ler a página ${pagina} (${e instanceof Error ? e.message : "erro desconhecido"}).`);
    } finally {
      setCarregando(null);
    }
  }

  // Atalhos de teclado.
  useEffect(() => {
    if (!doc) return;
    function tecla(e: KeyboardEvent) {
      const alvo = e.target as HTMLElement | null;
      if (alvo?.closest("input, textarea, select, [contenteditable=true], dialog[open]")) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === "z") {
        e.preventDefault();
        setHistorico((h) => (h ? (e.shiftKey ? avancar(h) : voltar(h)) : h));
      } else if (ctrl && e.key.toLowerCase() === "y") {
        e.preventDefault();
        setHistorico((h) => (h ? avancar(h) : h));
      } else if (ctrl && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelecao(doc!.objetos.filter((o) => !o.apagado && !ocultas.has(o.estilo.cor)).map((o) => o.id));
      } else if ((e.key === "Delete" || e.key === "Backspace") && selecao.length && ferramenta === "selecionar") {
        e.preventDefault();
        agir({ tipo: "apagar", ids: selecao });
      } else if (e.key === "Escape" && ferramenta === "selecionar") {
        setSelecao([]);
      } else if (!ctrl && !e.altKey && e.key.length === 1) {
        const f = FERRAMENTAS.find((x) => x.tecla === e.key.toUpperCase());
        if (f) setFerramenta(f.id);
      }
    }
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [doc, selecao, ferramenta, ocultas, agir]);

  function responder(e: FormEvent) {
    e.preventDefault();
    if (!pergunta || !doc) return;
    if (pergunta.tipo === "calibrar") {
      const metros = lerComprimento(resposta);
      const escala = metros ? calibrar(pergunta.a, pergunta.b, metros) : null;
      if (!escala) {
        setErroPergunta("Informe um comprimento maior que zero, como 5, 5,00 m ou 500 cm.");
        return;
      }
      agir({ tipo: "escala", escala });
      setFerramenta("comprimento");
    } else if (pergunta.tipo === "texto") {
      const t = resposta.trim();
      if (t) agir({ tipo: "criar", objetos: [novoTexto(pergunta.p, t.slice(0, 200), 10, ESTILO_ANOTACAO)] });
    } else {
      agir({ tipo: "editar-texto", id: pergunta.id, texto: resposta.slice(0, 200) });
    }
    setPergunta(null);
  }

  function perguntar(p: Pergunta) {
    setResposta(p.tipo === "editar-texto" ? p.atual : "");
    setErroPergunta(null);
    setPergunta(p);
  }

  function medir(tipo: Medicao["tipo"], pontos: number[]) {
    agir({
      tipo: "medir",
      medicao: { id: novoId(), tipo, pontos, elemento: elementoAtivo[tipo], parametros: {}, status: "pendente", criadaEm: new Date().toISOString(), autoria: "usuario" },
    });
  }

  async function salvar() {
    if (!doc) return;
    try {
      await salvarVersao(doc, `Versão de ${new Date().toLocaleString("pt-BR")}`);
      setAviso("Versão salva neste navegador. O PDF original continua intacto.");
    } catch {
      setErro("Não foi possível salvar a versão neste navegador.");
    }
  }

  const alertaEscala = useMemo(() => {
    if (!doc?.escala || !doc.escalaDeclarada) return null;
    const d = divergencia(doc.escala, doc.escalaDeclarada);
    return d > LIMITE_DIVERGENCIA ? d : null;
  }, [doc?.escala, doc?.escalaDeclarada]);

  const tipoAtivo: TipoMedicao | null = ferramenta === "comprimento" || ferramenta === "area" || ferramenta === "contagem" ? ferramenta : null;

  if (!doc || !aberto) {
    return (
      <Inicio
        carregando={carregando}
        erro={erro}
        aoArquivo={async (f) => abrirBytes(await f.arrayBuffer(), f.name)}
        aoExemplo={() => abrirBytes(pranchaFicticia().buffer as ArrayBuffer, "galpao-ficticio.pdf")}
      />
    );
  }

  return (
    <div className="flex min-h-[30rem] flex-col gap-2 max-[759px]:-mb-4 max-[759px]:h-[calc(100dvh-9.75rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-[760px]:-mb-12 min-[760px]:h-[calc(100dvh-4.5rem)]">
      {/* Cabeçalho compacto */}
      <div className="flex items-center gap-2">
        <PencilRuler aria-hidden="true" className="size-5 shrink-0 text-primary" />
        <h1 className="min-w-0 flex-1 truncate text-lg! font-semibold leading-tight!" title={aberto.nome}>
          {aberto.nome}
        </h1>
        {aberto.paginas > 1 ? (
          <label className="flex items-center gap-1 text-sm">
            Página
            <select
              className={`${campo} h-9`}
              value={doc.pagina}
              onChange={(e) => carregarPagina(aberto, Number(e.target.value))}
            >
              {Array.from({ length: aberto.paginas }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select>
          </label>
        ) : null}
        <label className={`${botao.pequeno} cursor-pointer`}>
          <FileUp aria-hidden="true" className="size-4" />
          <span className="max-sm:sr-only">Abrir outro PDF</span>
          <input type="file" accept="application/pdf,.pdf" className="sr-only" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) await abrirBytes(await f.arrayBuffer(), f.name);
            e.target.value = "";
          }} />
        </label>
        <button type="button" className={botao.pequeno} onClick={salvar}>
          <Save aria-hidden="true" className="size-4" />
          <span className="max-sm:sr-only">Salvar versão</span>
        </button>
        <details className="relative">
          <summary className={`${botao.pequeno} list-none`}>
            <Download aria-hidden="true" className="size-4" />
            <span className="max-sm:sr-only">Exportar</span>
          </summary>
          <div className="absolute right-0 z-30 mt-1 grid w-56 gap-1 rounded-lg border border-border bg-surface p-1 shadow-lg">
            <button type="button" className={`${botao.fantasma} justify-start`} onClick={() => baixar(`${aberto.nome.replace(/\.pdf$/i, "")}-p${doc.pagina}.svg`, paraSvg(doc), "image/svg+xml")}>
              Prancha editada (SVG)
            </button>
            <button type="button" className={`${botao.fantasma} justify-start`} onClick={() => baixar(`${aberto.nome.replace(/\.pdf$/i, "")}-medicoes.csv`, medicoesParaCsv(doc), "text/csv;charset=utf-8")}>
              Medições com origem (CSV)
            </button>
          </div>
        </details>
      </div>

      {/* Barra de ferramentas */}
      <div role="toolbar" aria-label="Ferramentas da prancha" className="flex items-center gap-1 overflow-x-auto rounded-lg border border-border bg-surface p-1">
        {(["editar", "desenhar", "medir"] as const).map((grupo, gi) => (
          <div key={grupo} className={`flex shrink-0 items-center gap-0.5 ${gi ? "border-l border-border pl-1" : ""}`}>
            {FERRAMENTAS.filter((f) => f.grupo === grupo).map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={ferramenta === f.id}
                title={`${f.nome} (${f.tecla})`}
                onClick={() => setFerramenta(f.id)}
                className={`grid size-9 place-items-center rounded-md ${ferramenta === f.id ? "bg-primary text-primary-foreground" : "hover:bg-surface-muted"}`}
              >
                <f.icone aria-hidden="true" className="size-4" />
                <span className="sr-only">{f.nome}</span>
              </button>
            ))}
          </div>
        ))}
        <div className="flex shrink-0 items-center gap-0.5 border-l border-border pl-1">
          <button type="button" title="Desfazer (Ctrl+Z)" disabled={!historico?.passado.length} onClick={() => setHistorico((h) => h && voltar(h))} className="grid size-9 place-items-center rounded-md hover:bg-surface-muted disabled:opacity-40">
            <Undo2 aria-hidden="true" className="size-4" />
            <span className="sr-only">Desfazer</span>
          </button>
          <button type="button" title="Refazer (Ctrl+Shift+Z)" disabled={!historico?.futuro.length} onClick={() => setHistorico((h) => h && avancar(h))} className="grid size-9 place-items-center rounded-md hover:bg-surface-muted disabled:opacity-40">
            <Redo2 aria-hidden="true" className="size-4" />
            <span className="sr-only">Refazer</span>
          </button>
          <button type="button" title="Enquadrar a página (F)" onClick={() => enquadrarPrancha(area.current)} className="grid size-9 place-items-center rounded-md hover:bg-surface-muted">
            <Maximize aria-hidden="true" className="size-4" />
            <span className="sr-only">Enquadrar a página</span>
          </button>
          <button
            type="button"
            aria-pressed={mostrarFundo}
            title="Mostrar o PDF original ao fundo"
            onClick={() => setMostrarFundo((v) => !v)}
            disabled={!fundo}
            className={`grid size-9 place-items-center rounded-md disabled:opacity-40 ${mostrarFundo ? "bg-surface-muted text-primary" : "hover:bg-surface-muted"}`}
          >
            <ImagenIcone aria-hidden="true" className="size-4" />
            <span className="sr-only">PDF original ao fundo</span>
          </button>
        </div>
        {tipoAtivo ? (
          <label className="ml-1 flex shrink-0 items-center gap-1 border-l border-border pl-2 text-sm">
            Medir como
            <select
              className={`${campo} h-9 max-w-44`}
              value={elementoAtivo[tipoAtivo]}
              onChange={(e) => setElementoAtivo((a) => ({ ...a, [tipoAtivo]: e.target.value }))}
            >
              <option value={SEM_ELEMENTO}>Medição livre</option>
              {buscarElementos("", tipoAtivo).map((el) => <option key={el.id} value={el.id}>{el.nome}</option>)}
            </select>
          </label>
        ) : null}
      </div>

      {erro ? <Alerta tom="danger" titulo="Algo deu errado">{erro}</Alerta> : null}
      {leitura?.truncada ? (
        <Alerta tom="warning" titulo="Prancha muito pesada">
          A extração parou em {leitura.segmentos.toLocaleString("pt-BR")} segmentos. O restante aparece só no PDF de fundo.
        </Alerta>
      ) : null}
      {leitura?.semVetores ? (
        <Alerta tom="warning" titulo="PDF sem vetores (provavelmente escaneado)">
          A página é uma imagem: dá para calibrar, medir e anotar por cima, mas os traços não viram objetos editáveis.
        </Alerta>
      ) : null}
      {alertaEscala !== null ? (
        <Alerta tom="warning" titulo="A calibração não bate com a escala escrita na prancha">
          A prancha diz 1:{doc.escalaDeclarada}, e a cota calibrada difere {Math.round(alertaEscala * 100)}%. Isso costuma
          acontecer quando o PDF foi reduzido ao exportar. Confira a cota usada; o TRAÇO não corrige sozinho.
        </Alerta>
      ) : null}

      <div className="flex min-h-0 flex-1 gap-3 max-lg:flex-col">
        <div ref={area} className="relative min-h-64 flex-1 overflow-hidden rounded-xl border border-border">
          <CanvasPrancha
            doc={doc}
            fundo={fundo}
            mostrarFundo={mostrarFundo}
            mostrarVetores={mostrarVetores}
            ocultas={ocultas}
            ferramenta={ferramenta}
            selecao={selecao}
            medicaoDestacada={destacada}
            aoSelecionar={setSelecao}
            aoAcao={agir}
            aoCalibrar={(a, b) => perguntar({ tipo: "calibrar", a, b })}
            aoTexto={(p) => perguntar({ tipo: "texto", p })}
            aoEditarTexto={(id) => {
              const o = doc.objetos[id];
              if (o?.tipo === "texto") perguntar({ tipo: "editar-texto", id, atual: o.texto });
            }}
            aoMedir={medir}
            aoCursor={setCursor}
          />
          {AJUDA[ferramenta] ? (
            <p className="pointer-events-none absolute top-2 left-2 max-w-[min(32rem,calc(100%-1rem))] rounded-md bg-surface/90 px-2 py-1 text-xs text-muted shadow-sm max-sm:hidden">
              {AJUDA[ferramenta]}
            </p>
          ) : null}
          {pergunta ? (
            <form
              role="dialog"
              aria-label={pergunta.tipo === "calibrar" ? "Calibrar escala" : "Texto"}
              onSubmit={responder}
              onKeyDown={(e) => e.key === "Escape" && setPergunta(null)}
              className="absolute top-12 left-1/2 z-20 grid w-[min(22rem,calc(100%-1rem))] -translate-x-1/2 gap-2 rounded-xl border border-border bg-surface p-3 shadow-lg"
            >
              <label className="grid gap-1 text-sm font-medium">
                {pergunta.tipo === "calibrar" ? "Quanto mede essa cota na obra?" : pergunta.tipo === "texto" ? "Texto da anotação" : "Editar texto"}
                <input
                  autoFocus
                  className={`${campo} h-10 font-normal`}
                  value={resposta}
                  inputMode={pergunta.tipo === "calibrar" ? "decimal" : "text"}
                  placeholder={pergunta.tipo === "calibrar" ? "Ex.: 20 m, 20,00 ou 2000 cm" : ""}
                  onChange={(e) => setResposta(e.target.value)}
                  aria-invalid={erroPergunta ? true : undefined}
                />
              </label>
              {erroPergunta ? <p className="text-sm text-danger">{erroPergunta}</p> : null}
              {pergunta.tipo === "calibrar" ? (
                <p className="text-xs text-muted">Use a maior cota que conseguir achar: o erro do clique pesa menos.</p>
              ) : null}
              <div className="flex justify-end gap-2">
                <button type="button" className={botao.secundario} onClick={() => setPergunta(null)}>Cancelar</button>
                <button type="submit" className={botao.primario}>Confirmar</button>
              </div>
            </form>
          ) : null}
          {carregando ? (
            <p role="status" className="absolute inset-x-0 top-1/2 mx-auto w-fit rounded-lg bg-surface px-3 py-2 shadow">{carregando}</p>
          ) : null}
        </div>
        <PainelPrancha
          doc={doc}
          selecao={selecao}
          ocultas={ocultas}
          mostrarVetores={mostrarVetores}
          aoMostrarVetores={setMostrarVetores}
          aoOcultas={setOcultas}
          aoSelecionar={setSelecao}
          aoAcao={agir}
          aoDestacar={setDestacada}
          aoRestaurar={(restaurado) => {
            setHistorico({ doc: restaurado, passado: [], futuro: [] });
            setSelecao([]);
            setAviso("Versão aberta. Desfazer começa do zero a partir dela.");
          }}
          aviso={aviso}
        />
      </div>

      {/* Barra de status */}
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted" aria-live="polite">
        <span>
          Escala:{" "}
          {doc.escala ? (
            <strong className="text-foreground">calibrada ({doc.escala.referencia.metros.toLocaleString("pt-BR")} m na cota)</strong>
          ) : (
            <span className="text-warning">sem escala: calibre (K) para medir comprimento e área</span>
          )}
          {doc.escalaDeclarada ? ` · prancha diz 1:${doc.escalaDeclarada}` : ""}
        </span>
        <span>{doc.objetos.filter((o) => !o.apagado).length.toLocaleString("pt-BR")} objetos</span>
        {leitura ? <span>{leitura.segmentos.toLocaleString("pt-BR")} segmentos lidos em {leitura.milissegundos.toLocaleString("pt-BR")} ms</span> : null}
        {leitura?.textosOcultos ? (
          <span title="O CAD exportou esses textos como traços e repetiu o texto invisível por cima. Eles valem para busca e contagem.">
            {leitura.textosOcultos === 1
              ? "1 texto já desenhado como traço"
              : `${leitura.textosOcultos.toLocaleString("pt-BR")} textos já desenhados como traço`}
          </span>
        ) : null}
        {cursor ? (
          <span className="tabular-nums">
            {doc.escala
              ? `x ${(cursor.x * doc.escala.metrosPorUnidade).toFixed(2)} m · y ${(cursor.y * doc.escala.metrosPorUnidade).toFixed(2)} m`
              : `x ${cursor.x.toFixed(0)} · y ${cursor.y.toFixed(0)} pt`}
          </span>
        ) : null}
        <span className="ml-auto">O arquivo é lido neste navegador e não é enviado ao servidor.</span>
      </p>
    </div>
  );
}

function Inicio({
  carregando, erro, aoArquivo, aoExemplo,
}: { carregando: string | null; erro: string | null; aoArquivo: (f: File) => void; aoExemplo: () => void }) {
  const [sobre, setSobre] = useState(false);
  return (
    <div className="mx-auto grid max-w-3xl gap-6 py-4">
      <header className="grid gap-2">
        <h1>Prancha editável</h1>
        <p className="text-muted">
          Abra um projeto em PDF: as linhas e os textos viram objetos que você seleciona, move, apaga e anota. Calibre a
          escala por uma cota e meça comprimentos, áreas e quantidades, que entram como pendentes até a revisão.
        </p>
      </header>
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setSobre(true);
        }}
        onDragLeave={() => setSobre(false)}
        onDrop={(e) => {
          e.preventDefault();
          setSobre(false);
          const f = e.dataTransfer.files[0];
          if (f) aoArquivo(f);
        }}
        className={`grid cursor-pointer place-items-center gap-3 rounded-xl border-2 border-dashed p-10 text-center ${sobre ? "border-primary bg-surface-muted" : "border-border-input bg-surface"}`}
      >
        <FileUp aria-hidden="true" className="size-8 text-primary" />
        <span className="font-semibold">Arraste o PDF da prancha ou clique para escolher</span>
        <span className="text-sm text-muted">PDF exportado do CAD vira objetos editáveis. PDF escaneado fica como imagem para medir por cima.</span>
        <input type="file" accept="application/pdf,.pdf" className="sr-only" onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) aoArquivo(f);
        }} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={botao.secundario} onClick={aoExemplo}>Abrir prancha fictícia de exemplo</button>
        <span className="text-sm text-muted">Galpão de 20 × 10 m na escala 1:100, sem dados de obra real.</span>
      </div>
      {carregando ? <p role="status">{carregando}</p> : null}
      {erro ? <Alerta tom="danger" titulo="Não foi possível abrir">{erro}</Alerta> : null}
      <p className="text-sm text-muted">
        O arquivo é lido neste navegador e não é enviado ao servidor. As versões ficam salvas só neste navegador, enquanto a
        tela é um protótipo.
      </p>
    </div>
  );
}
