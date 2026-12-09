import { expect, test } from "@playwright/test";
import { calcular, elementoPorId, buscarElementos, ELEMENTOS, PARAMETROS } from "../lib/prancha/biblioteca";
import { criarPadrao, interpretar } from "../lib/prancha/comandos";
import {
  aplicar, avancar, executar, quantidades, semelhantes, voltar, type Documento, type Historico, type Medicao, type NovoObjeto, type ObjetoPrancha,
} from "../lib/prancha/documento";
import { calibrar, denominadorDeclarado, divergencia, lerComprimento, METROS_POR_PONTO_NO_PAPEL } from "../lib/prancha/escala";
import { extrairTextos, extrairVetores, type CodigosPdf } from "../lib/prancha/extracao";
import { cota, nuvem } from "../lib/prancha/formas";
import { area, areaComRecortes, comprimento, simplificarColineares, travarAngulo } from "../lib/prancha/geometria";
import { indexar } from "../lib/prancha/indice";
import { medicoesParaCsv, paraSvg } from "../lib/prancha/exportacao";
import { ALTURA_A3, naTela, PT_POR_METRO, pranchaFicticia } from "../lib/prancha/exemplo";

const quadrado = [0, 0, 10, 0, 10, 10, 0, 10];

test.describe("geometria", () => {
  test("comprimento, área e recortes", () => {
    expect(comprimento([0, 0, 3, 4])).toBe(5);
    expect(comprimento(quadrado, true)).toBe(40);
    expect(area(quadrado)).toBe(100);
    expect(area([...quadrado].reverse())).toBe(100);
    expect(areaComRecortes(quadrado, [[2, 2, 4, 2, 4, 4, 2, 4]])).toBe(96);
    expect(areaComRecortes([0, 0, 1, 0, 1, 1], [quadrado])).toBe(0);
  });

  test("simplifica trechos colineares, mas não a volta para trás", () => {
    expect(simplificarColineares([0, 0, 5, 0, 10, 0, 10, 5])).toEqual([0, 0, 10, 0, 10, 5]);
    expect(simplificarColineares([0, 0, 10, 0, 5, 0])).toEqual([0, 0, 10, 0, 5, 0]);
  });

  test("Shift trava o ângulo em múltiplos de 45°", () => {
    const p = travarAngulo({ x: 0, y: 0 }, { x: 10, y: 1 });
    expect(p.y).toBeCloseTo(0);
    expect(p.x).toBeCloseTo(Math.hypot(10, 1));
  });
});

test.describe("escala", () => {
  test("calibra pela cota e recusa entrada inválida", () => {
    const e = calibrar({ x: 0, y: 0 }, { x: 100, y: 0 }, 5)!;
    expect(e.metrosPorUnidade).toBe(0.05);
    expect(calibrar({ x: 1, y: 1 }, { x: 1, y: 1 }, 5)).toBeNull();
    expect(calibrar({ x: 0, y: 0 }, { x: 1, y: 0 }, 0)).toBeNull();
  });

  test("lê o valor da cota com vírgula e unidade", () => {
    expect(lerComprimento("12,5")).toBe(12.5);
    expect(lerComprimento("1250 cm")).toBeCloseTo(12.5);
    expect(lerComprimento("12500mm")).toBeCloseTo(12.5);
    expect(lerComprimento("abc")).toBeNull();
    expect(lerComprimento("0")).toBeNull();
  });

  test("escala declarada só confere a calibração", () => {
    expect(denominadorDeclarado("ESCALA 1:100")).toBe(100);
    expect(denominadorDeclarado("esc. 1/50")).toBe(50);
    expect(denominadorDeclarado("PRANCHA 11")).toBeNull();
    const certa = calibrar({ x: 0, y: 0 }, { x: PT_POR_METRO * 20, y: 0 }, 20)!;
    expect(divergencia(certa, 100)).toBeLessThan(0.001);
    expect(METROS_POR_PONTO_NO_PAPEL * 100).toBeCloseTo(1 / PT_POR_METRO);
    const reduzida = calibrar({ x: 0, y: 0 }, { x: PT_POR_METRO * 20 * 0.7, y: 0 }, 20)!;
    expect(divergencia(reduzida, 100)).toBeGreaterThan(0.4);
  });
});

test.describe("biblioteca de construção", () => {
  test("ids únicos, parâmetros conhecidos e cor definida", () => {
    expect(new Set(ELEMENTOS.map((e) => e.id)).size).toBe(ELEMENTOS.length);
    for (const e of ELEMENTOS) for (const d of e.derivados) for (const p of d.parametros) expect(PARAMETROS[p], `${e.id}.${d.id}.${p}`).toBeTruthy();
  });

  test("sem parâmetro não há valor: nada é presumido", () => {
    const laje = elementoPorId("laje")!;
    const volume = laje.derivados.find((d) => d.id === "volume")!;
    const sem = calcular(volume, 100, {});
    expect(sem.valor).toBeNull();
    expect(sem.faltando.map((f) => f.id)).toEqual(["espessura"]);
    expect(calcular(volume, 100, { espessura: -1 }).valor).toBeNull();
    expect(calcular(volume, 100, { espessura: 0.12 }).valor).toBeCloseTo(12);
  });

  test("parede, telhado inclinado e estacas", () => {
    const parede = elementoPorId("parede")!.derivados[0];
    expect(calcular(parede, 10, { altura: 3, descontos: 4 }).valor).toBeCloseTo(26);
    expect(calcular(parede, 10, { altura: 3 }).valor).toBeNull();
    const telhado = elementoPorId("telhado")!.derivados[0];
    expect(calcular(telhado, 100, { inclinacao: 10 }).valor).toBeCloseTo(100 * Math.sqrt(1.01));
    const estacas = elementoPorId("estaca")!.derivados.find((d) => d.id === "metragem")!;
    expect(calcular(estacas, 12, { profundidade: 8 }).valor).toBe(96);
  });

  test("busca por termo sem acento e por tipo de medição", () => {
    expect(buscarElementos("telha")[0].id).toBe("telhado");
    expect(buscarElementos("alvenaria", "comprimento")[0].id).toBe("parede");
    expect(buscarElementos("alvenaria", "area")).toEqual([]);
  });
});

function docDe(objetos: NovoObjeto[]): Documento {
  return {
    arquivo: { nome: "ficticio.pdf", paginas: 1, impressao: "x" }, pagina: 1, largura: 1000, altura: 1000,
    objetos: objetos.map((o, id) => ({ ...o, id }) as ObjetoPrancha), medicoes: [], escala: null, escalaDeclarada: null,
  };
}
const estilo = { cor: 0xff0000, espessura: 0.5 };
const linhaDe = (pontos: number[], fechado = false) => ({ tipo: "traco" as const, pontos, fechado, preenchido: false, estilo, autoria: "pdf" as const });

test.describe("documento e histórico", () => {
  test("mover, apagar e criar com desfazer e refazer", () => {
    let h: Historico = { doc: docDe([linhaDe([0, 0, 10, 0]), linhaDe([0, 5, 10, 5])]), passado: [], futuro: [] };
    const [original, intocado] = h.doc.objetos;
    h = executar(h, { tipo: "mover", ids: [0], dx: 5, dy: 1 });
    expect(Array.from((h.doc.objetos[0] as { pontos: ArrayLike<number> }).pontos)).toEqual([5, 1, 15, 1]);
    expect(h.doc.objetos[1]).toBe(intocado);
    h = executar(h, { tipo: "apagar", ids: [1] });
    expect(h.doc.objetos[1].apagado).toBe(true);
    h = executar(h, { tipo: "criar", objetos: [linhaDe([1, 1, 2, 2])] });
    expect(h.doc.objetos).toHaveLength(3);
    expect(h.doc.objetos[2].id).toBe(2);
    h = voltar(voltar(voltar(h)));
    expect(h.doc.objetos).toHaveLength(2);
    expect(h.doc.objetos[0]).toBe(original);
    expect(h.doc.objetos[1].apagado).toBeFalsy();
    h = avancar(h);
    expect((h.doc.objetos[0] as { pontos: ArrayLike<number> }).pontos[0]).toBe(5);
    expect(executar(h, { tipo: "mover", ids: [0], dx: 0, dy: 0 })).toBe(h);
  });

  test("o PDF original nunca é alterado: objetos novos a cada edição", () => {
    const doc = docDe([linhaDe([0, 0, 10, 0])]);
    const pontos = (doc.objetos[0] as unknown as { pontos: number[] }).pontos;
    aplicar(doc, { tipo: "mover", ids: [0], dx: 3, dy: 3 });
    expect(pontos).toEqual([0, 0, 10, 0]);
  });

  test("medição sem escala fica sem valor; contagem não depende de escala", () => {
    const m: Medicao = {
      id: "m", tipo: "comprimento", pontos: [0, 0, 100, 0], elemento: "parede", parametros: { altura: 3, descontos: 0 },
      status: "pendente", criadaEm: "", autoria: "usuario",
    };
    expect(quantidades(m, null).base.valor).toBeNull();
    const q = quantidades(m, calibrar({ x: 0, y: 0 }, { x: 10, y: 0 }, 1));
    expect(q.base.valor).toBeCloseTo(10);
    expect(q.derivados[0].valor).toBeCloseTo(30);
    expect(quantidades({ ...m, tipo: "contagem", pontos: [1, 1, 2, 2, 3, 3] }, null).base.valor).toBe(3);
  });

  test("selecionar semelhantes compara cor e espessura", () => {
    const doc = docDe([linhaDe([0, 0, 1, 1]), linhaDe([2, 2, 3, 3]), { ...linhaDe([4, 4, 5, 5]), estilo: { cor: 0, espessura: 0.5 } }]);
    expect(semelhantes(doc, 0)).toEqual([0, 1]);
  });
});

test.describe("índice espacial", () => {
  test("clique acha o traço mais próximo e a janela só o que está dentro", () => {
    const doc = docDe([linhaDe([0, 0, 100, 0]), linhaDe([0, 50, 100, 50]), linhaDe(quadrado.map((v) => v + 200), true)]);
    const indice = indexar(1000, 1000, doc.objetos);
    expect(indice.maisProximo(doc.objetos, { x: 50, y: 2 }, 5)).toBe(0);
    expect(indice.maisProximo(doc.objetos, { x: 50, y: 25 }, 5)).toBeNull();
    expect(indice.naJanela(doc.objetos, { x0: -1, y0: -1, x1: 101, y1: 10 })).toEqual([0]);
    expect(indice.naJanela(doc.objetos, { x0: 50, y0: -1, x1: 60, y1: 60 }, true)).toEqual([0, 1]);
    expect(indice.verticeProximo(doc.objetos, { x: 99, y: 1 }, 5)).toEqual({ x: 100, y: 0 });
    const depois = aplicar(doc, { tipo: "mover", ids: [0], dx: 0, dy: 500 }).doc;
    indice.atualizar(doc.objetos, depois.objetos);
    expect(indice.maisProximo(depois.objetos, { x: 50, y: 2 }, 5)).toBeNull();
    expect(indice.maisProximo(depois.objetos, { x: 50, y: 501 }, 5)).toBe(0);
  });
});

test.describe("formas e comandos", () => {
  test("cota sem escala não inventa número", () => {
    const semEscala = cota({ x: 0, y: 0 }, { x: 100, y: 0 }, null);
    expect(semEscala.find((o) => o.tipo === "texto")).toMatchObject({ texto: "sem escala" });
    const comEscala = cota({ x: 0, y: 0 }, { x: 100, y: 0 }, calibrar({ x: 0, y: 0 }, { x: 10, y: 0 }, 1));
    expect(comEscala.find((o) => o.tipo === "texto")).toMatchObject({ texto: "10,00 m" });
  });

  test("nuvem de revisão fica fechada em volta da caixa", () => {
    const [n] = nuvem({ x0: 0, y0: 0, x1: 100, y1: 50 });
    expect(n.tipo === "traco" && n.fechado).toBe(true);
  });

  test("padrão com curinga", () => {
    expect(criarPadrao("P#")!.test("P12")).toBe(true);
    expect(criarPadrao("P#")!.test("PA")).toBe(false);
    expect(criarPadrao("V*")!.test("V1a")).toBe(true);
    expect(criarPadrao("(.*)+")!.test("(x)+")).toBe(false);
  });

  test("IA conta pilares pelos rótulos e mede a seleção como pendente", () => {
    const doc = docDe([
      linhaDe(quadrado, true), linhaDe([0, 20, 50, 20]),
      { tipo: "texto", x: 1, y: 1, tamanho: 5, angulo: 0, texto: "P1", estilo, autoria: "pdf" },
      { tipo: "texto", x: 9, y: 9, tamanho: 5, angulo: 0, texto: "P2", estilo, autoria: "pdf" },
      { tipo: "texto", x: 9, y: 9, tamanho: 5, angulo: 0, texto: "PORTA", estilo, autoria: "pdf" },
    ]);
    const contagem = interpretar(doc, { acao: "contar_textos", padrao: "P#", elemento: "pilares" }, []);
    expect(contagem.acoes).toHaveLength(1);
    const m = contagem.acoes[0].tipo === "medir" ? contagem.acoes[0].medicao : null;
    expect(m).toMatchObject({ tipo: "contagem", elemento: "pilar", status: "pendente", autoria: "ia" });
    expect(m!.pontos).toHaveLength(4);

    const medir = interpretar(doc, { acao: "medir_selecao", elemento: "laje" }, [0, 1]);
    expect(medir.acoes.map((a) => (a.tipo === "medir" ? [a.medicao.tipo, a.medicao.elemento] : null))).toEqual([["area", "laje"]]);
    const livre = interpretar(doc, { acao: "medir_selecao" }, [0, 1]);
    expect(livre.acoes).toHaveLength(2);
    expect(interpretar(doc, { acao: "medir_selecao", elemento: "xpto" }, [0]).erro).toContain("não existe");
    expect(interpretar(doc, { acao: "calcular", elemento: "laje", derivado: "volume", base: 50, parametros: {} }, []).resumo).toContain("espessura");
  });
});

test.describe("exportação", () => {
  test("SVG sem apagados e CSV com origem e não identificado", () => {
    let doc = docDe([linhaDe([0, 0, 10, 0]), linhaDe([5, 5, 6, 6]), { tipo: "texto", x: 1, y: 1, tamanho: 5, angulo: 0, texto: "A&B", estilo, autoria: "pdf" }]);
    doc = aplicar(doc, { tipo: "apagar", ids: [1] }).doc;
    const svg = paraSvg(doc);
    expect(svg.match(/<polyline/g)).toHaveLength(1);
    expect(svg).toContain("A&amp;B");
    doc = aplicar(doc, {
      tipo: "medir", medicao: { id: "m1", tipo: "area", pontos: quadrado, elemento: "laje", parametros: {}, status: "pendente", criadaEm: "2026-12-09", autoria: "usuario" },
    }).doc;
    const csv = medicoesParaCsv(doc);
    expect(csv.split("\n")[1]).toContain("não identificado");
    doc = aplicar(doc, { tipo: "escala", escala: calibrar({ x: 0, y: 0 }, { x: 10, y: 0 }, 1) }).doc;
    const linhas = medicoesParaCsv(doc).trim().split("\n");
    expect(linhas).toHaveLength(3);
    expect(linhas[1]).toContain(";1;m²;");
    expect(linhas[2]).toContain("não identificado");
    expect(linhas[2]).toContain("espessura=?");
    expect(linhas[1]).toContain("ficticio.pdf");
  });
});

test.describe("extração do PDF fictício com o pdf.js", () => {
  test("vetores, textos, matriz, curva e máscara branca", async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await pdfjs.getDocument({ data: pranchaFicticia(), verbosity: 0 }).promise;
    const pagina = await pdf.getPage(1);
    const viewport = pagina.getViewport({ scale: 1 });
    const { objetos, truncada, origens } = extrairVetores(await pagina.getOperatorList(), pdfjs.OPS as unknown as CodigosPdf, viewport.transform);
    expect(truncada).toBe(false);
    // contorno + parede + 6 pilares + batente + arco = 10 (a máscara branca fica de fora)
    expect(objetos).toHaveLength(10);
    const contorno = objetos[0];
    expect(contorno.tipo === "traco" && contorno.fechado).toBe(true);
    if (contorno.tipo !== "traco") throw new Error();
    expect(area(contorno.pontos) / PT_POR_METRO ** 2).toBeCloseTo(200, 1);
    const canto = naTela(0, 0);
    expect(contorno.pontos[0]).toBeCloseTo(canto.x, 1);
    expect(contorno.pontos[1]).toBeCloseTo(canto.y, 1);
    const parede = objetos[1];
    if (parede.tipo !== "traco") throw new Error();
    expect(parede.pontos).toHaveLength(4);
    expect(parede.estilo.cor).toBe(0xcc0000);
    const pilar = objetos[2];
    if (pilar.tipo !== "traco") throw new Error();
    expect(pilar.preenchido).toBe(true);
    expect(area(pilar.pontos) / PT_POR_METRO ** 2).toBeCloseTo(0.09, 3);
    expect(pilar.pontos[0]).toBeCloseTo(naTela(-0.15, 0).x, 1);
    const arco = objetos[9];
    if (arco.tipo !== "traco") throw new Error();
    expect(arco.pontos.length).toBeGreaterThan(8);

    const sala = naTela(2, 5);
    expect(origens.invisiveis).toEqual([expect.closeTo(sala.x), expect.closeTo(sala.y)]);
    const textos = extrairTextos((await pagina.getTextContent()).items as { str: string; transform: number[] }[], viewport.transform, origens);
    expect(textos.map((t) => t.tipo === "texto" && t.texto)).toEqual([
      "P1", "P2", "P3", "P4", "P5", "P6", "GALPAO FICTICIO - PLANTA BAIXA", "ESCALA 1:100", "SALA TECNICA",
    ]);
    expect(textos.map((t) => t.tipo === "texto" && Boolean(t.oculto))).toEqual([false, false, false, false, false, false, false, false, true]);
    const svg = paraSvg(docDe(textos.map((texto, id) => ({ ...texto, id }))));
    expect(svg).toContain("GALPAO FICTICIO");
    expect(svg).not.toContain("SALA TECNICA");
    const p1 = textos[0];
    if (p1.tipo !== "texto") throw new Error();
    expect(p1.y).toBeCloseTo(ALTURA_A3 - 256, 0);
    expect(p1.tamanho).toBeCloseTo(9);
    await pdf.loadingTask.destroy();
  });

  test("limite de segmentos corta a extração e avisa", async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await pdfjs.getDocument({ data: pranchaFicticia({ hachuras: 500 }), verbosity: 0 }).promise;
    const pagina = await pdf.getPage(1);
    const r = extrairVetores(await pagina.getOperatorList(), pdfjs.OPS as unknown as CodigosPdf, pagina.getViewport({ scale: 1 }).transform, 100);
    expect(r.truncada).toBe(true);
    expect(r.segmentos).toBeLessThanOrEqual(101 + 4);
    await pdf.loadingTask.destroy();
  });
});

test.describe("preenchimento com furo", () => {
  test("par-ímpar: o miolo do O vira furo e a ilha dentro do furo vira contorno", async () => {
    const { comFuros } = await import("../lib/prancha/extracao");
    const grande = [0, 0, 100, 0, 100, 100, 0, 100];
    const furo = [20, 20, 80, 20, 80, 80, 20, 80];
    const ilha = [40, 40, 60, 40, 60, 60, 40, 60];
    const fora = [200, 0, 210, 0, 210, 10, 200, 10];
    const r = comFuros([ilha, furo, fora, grande]);
    expect(r).toHaveLength(3);
    expect(r[0]).toEqual({ contorno: grande, furos: [furo] });
    expect(r.find((x) => x.contorno === ilha)?.furos).toEqual([]);
    const doc = docDe([{ ...linhaDe(grande, true), preenchido: true, furos: [furo] }]);
    const movido = aplicar(doc, { tipo: "mover", ids: [0], dx: 1, dy: 0 }).doc.objetos[0];
    expect(movido.tipo === "traco" && Array.from(movido.furos![0]).slice(0, 2)).toEqual([21, 20]);
    expect(paraSvg(doc)).toContain('fill-rule="evenodd"');
  });
});
