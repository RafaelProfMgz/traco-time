#!/usr/bin/env python3
"""Diagnóstico local por formato, antes de gravar: o que o CLI consegue ler e o que precisa de conversão ou OCR.

Uso: python3 -I scripts/acervo/diagnosticar.py CONFIG [--lote 'OBRA|SUBPASTA|FORMATO'] [--formato pdf] [--obra 723] [-j 8]

Lê só os arquivos (nada vai à rede nem ao banco). Grava `<trabalho>/diagnostico.csv` acumulando execuções anteriores.
Classes: ok | ok-parcial | ocr | conversao | grande | sem-leitor | descartar | erro.
"""
from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from comum import COM_TEXTO, EXT_PLANILHA, LIDOS, LIMITE_PDF_BYTES, carregar_config, chave_lote, gravar_csv, ler_csv  # noqa: E402

CHARS_PAGINA_TEXTO = 40  # abaixo disso a página é tratada como sem camada de texto
PALAVRAS = re.compile(r"LISTA DE MATERIA|QUANTITATIV|QUADRO DE|MEMORIAL|RESUMO DE A[CÇ]O|PESO TOTAL|VOLUME DE CONCRETO|FORMA", re.I)


def rodar(cmd: list[str], timeout: int = 180) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, timeout=timeout)


def diag_pdf(p: Path) -> dict:
    info = rodar(["pdfinfo", str(p)])
    txt_info = info.stdout.decode("utf-8", "replace")
    paginas = int(m.group(1)) if (m := re.search(r"^Pages:\s+(\d+)", txt_info, re.M)) else 0
    if info.returncode or "Encrypted:      yes" in txt_info and "print:no" in txt_info:
        return {"Classe": "erro", "Detalhes": (info.stderr.decode("utf-8", "replace") or "criptografado")[:200]}
    t = rodar(["pdftotext", "-layout", "-enc", "UTF-8", str(p), "-"]).stdout.decode("utf-8", "replace")
    pags = t.split("\f")[:paginas] if paginas else [t]
    com_texto = sum(1 for x in pags if len(x.strip()) >= CHARS_PAGINA_TEXTO)
    chaves = sorted({m.group(0).upper() for m in PALAVRAS.finditer(t)})
    det = f"páginas com texto {com_texto}/{paginas}; chars {len(t.strip())}"
    if chaves:
        det += "; termos: " + ", ".join(chaves[:6])
    tamanho = p.stat().st_size
    if com_texto == 0:
        classe, acao = "ocr", "sem camada de texto: OCR local (tesseract) antes de extrair"
    elif com_texto < len(pags):
        classe, acao = "ok-parcial", f"{len(pags) - com_texto} página(s) sem texto: OCR local só nelas"
    else:
        classe, acao = "ok", "extrair-textos"
    if tamanho > LIMITE_PDF_BYTES:
        classe, acao = "grande", f"> 10 MB: o processamento recusa; dividir por página (pdfseparate/qpdf) ou ampliar o limite. {acao}"
    return {"Classe": classe, "Páginas": paginas, "Detalhes": det, "Ação": acao}


def diag_xlsx(p: Path) -> dict:
    try:
        z = zipfile.ZipFile(p)
    except zipfile.BadZipFile as e:
        return {"Classe": "erro", "Detalhes": f"zip inválido: {e}"}
    nomes = z.namelist()
    wb = z.read("xl/workbook.xml").decode("utf-8", "replace") if "xl/workbook.xml" in nomes else ""
    abas = re.findall(r'<sheet [^>]*name="([^"]+)"', wb)
    sem_valor = formulas = 0
    for n in nomes:
        if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"):
            x = z.read(n).decode("utf-8", "replace")
            for c in re.finditer(r"<c [^>]*>(.*?)</c>", x, re.S):
                if "<f" in c.group(1):
                    formulas += 1
                    if "<v>" not in c.group(1) and "<v/>" not in c.group(1):
                        sem_valor += 1
    macro = any(n.endswith("vbaProject.bin") for n in nomes)
    det = f"abas {len(abas)}: {', '.join(abas[:8])}{'…' if len(abas) > 8 else ''}; fórmulas {formulas}, sem valor salvo {sem_valor}"
    if macro:
        det += "; contém macro (não executar)"
    if sem_valor:
        return {"Classe": "ok-parcial", "Detalhes": det, "Ação": "fórmulas sem valor salvo ficam vazias: recalcular numa cópia (LibreOffice headless) só se a fonte confirmar"}
    return {"Classe": "ok", "Detalhes": det, "Ação": "importar-obra (planilha)"}


def diag_doc(p: Path) -> dict:
    if not shutil.which("catdoc"):
        return {"Classe": "erro", "Detalhes": "catdoc ausente no host"}
    t = rodar(["catdoc", "-w", "-d", "utf-8", str(p)]).stdout.decode("utf-8", "replace")
    ruins = t.count("�") + len(re.findall(r"Ã[\x80-\xbf§£©ª¡¢³µº]", t))
    det = f"chars {len(t.strip())}; caracteres suspeitos {ruins}"
    acao = "extrair-textos LOCAL (o contêiner api não tem catdoc)"
    return {"Classe": "ok" if t.strip() and not ruins else "ok-parcial", "Detalhes": det, "Ação": acao}


def diag_docx(p: Path) -> dict:
    try:
        x = zipfile.ZipFile(p).read("word/document.xml").decode("utf-8", "replace")
    except (zipfile.BadZipFile, KeyError) as e:
        return {"Classe": "erro", "Detalhes": str(e)}
    texto = "".join(re.findall(r"<w:t[^>]*>([^<]*)</w:t>", x))
    return {"Classe": "ok" if texto.strip() else "ocr", "Detalhes": f"chars {len(texto)}; tabelas {x.count('<w:tbl>')}", "Ação": "extrair-textos"}


VERSOES_DWG = {"AC1015": "2000", "AC1018": "2004", "AC1021": "2007", "AC1024": "2010", "AC1027": "2013", "AC1032": "2018"}


def diag_dwg(p: Path) -> dict:
    cab = p.open("rb").read(6).decode("ascii", "replace")
    ver = VERSOES_DWG.get(cab, cab)
    return {"Classe": "ok-parcial", "Detalhes": f"AutoCAD {ver}",
            "Ação": "catalogar (metadados). Texto/quadros exigem DWG→DXF (ODA File Converter ou libredwg, local)"}


def diag_dxf(p: Path) -> dict:
    t = p.read_bytes().decode("utf-8", "replace")
    textos = len(re.findall(r"\n\s*(?:TEXT|MTEXT|ATTRIB)\s*\n", t))
    un = re.search(r"\$INSUNITS\s*\n\s*70\s*\n\s*(\d+)", t)
    unidade = {"0": "sem unidade", "4": "mm", "5": "cm", "6": "m"}.get(un.group(1), un.group(1)) if un else "não declarada"
    return {"Classe": "ok" if textos else "ok-parcial", "Detalhes": f"entidades de texto {textos}; INSUNITS {unidade}", "Ação": "extrair-textos (texto); geometria não é medida"}


def diag_ifc(p: Path) -> dict:
    tipos: dict[str, int] = {}
    esquema = ""
    with p.open("r", encoding="latin-1") as f:
        for linha in f:
            if not esquema and "FILE_SCHEMA" in linha:
                esquema = linha.strip()[:80]
            m = re.match(r"#\d+\s*=\s*(IFC[A-Z]+)\(", linha)
            if m:
                tipos[m.group(1)] = tipos.get(m.group(1), 0) + 1
    principais = [f"{k[3:]}={tipos[k]}" for k in ("IFCBEAM", "IFCCOLUMN", "IFCSLAB", "IFCWALL", "IFCFOOTING", "IFCPLATE", "IFCMEMBER", "IFCQUANTITYLENGTH", "IFCQUANTITYVOLUME") if k in tipos]
    return {"Classe": "sem-leitor", "Detalhes": f"{esquema}; {', '.join(principais) or 'sem elementos estruturais'}",
            "Ação": "catalogar; leitor IFC (ifcopenshell, local) para quantitativos explícitos"}


def diag_compactado(p: Path) -> dict:
    r = rodar(["7z", "l", "-ba", str(p)])
    linhas = [l for l in r.stdout.decode("utf-8", "replace").splitlines() if l.strip()]
    return {"Classe": "conversao", "Detalhes": f"entradas {len(linhas)}", "Ação": "inventariar e extrair numa pasta à parte; deduplicar por SHA-256 contra o acervo"}


def diag_eml(p: Path) -> dict:
    t = p.read_bytes()[:200_000].decode("utf-8", "replace")
    assunto = m.group(1).strip()[:80] if (m := re.search(r"^Subject:(.*)$", t, re.M)) else ""
    anexos = len(re.findall(r'filename="?([^"\r\n;]+)', t))
    return {"Classe": "sem-leitor", "Detalhes": f"assunto: {assunto}; anexos {anexos}", "Ação": "extrair anexos; priorizar os que não estão no acervo"}


SEM_LEITOR = {
    ".mpp": ("sem-leitor", "cronograma: MPXJ (Java) local ou exportar XML no Project"),
    ".msg": ("sem-leitor", "Outlook: extract-msg (local) para corpo e anexos"),
    ".nwd": ("sem-leitor", "Navisworks: catalogar"), ".skp": ("sem-leitor", "SketchUp: catalogar"),
    ".step": ("sem-leitor", "STEP: catalogar"), ".stp": ("sem-leitor", "STEP: catalogar"), ".sat": ("sem-leitor", "ACIS: catalogar"),
    ".jpg": ("ocr", "imagem: catalogar; OCR local se for prancha ou digitalização"), ".jpeg": ("ocr", "idem"), ".png": ("ocr", "idem"),
    ".xls": ("ok", "importar-obra lê como texto/tabela; conferir acentos"),
    ".xlsb": ("ok-parcial", "XLSB: conferir leitura; se falhar, converter cópia para XLSX (LibreOffice headless)"),
    ".html": ("ok", "extrair-textos"), ".htm": ("ok", "extrair-textos"),
    ".bak": ("conversao", "BAK do AutoCAD: renomear cópia para .dwg só se não houver equivalente"),
    ".dwl": ("descartar", "trava do AutoCAD"), ".dwl2": ("descartar", "trava do AutoCAD"),
}

DIAG = {".pdf": diag_pdf, ".xlsx": diag_xlsx, ".xlsm": diag_xlsx, ".doc": diag_doc, ".docx": diag_docx,
        ".dwg": diag_dwg, ".dxf": diag_dxf, ".ifc": diag_ifc, ".zip": diag_compactado, ".rar": diag_compactado, ".eml": diag_eml}


def diagnosticar(acervo: Path, linha: dict) -> dict:
    p = acervo / linha["Caminho no acervo"]
    ext = linha["Extensão"].lower()
    base = {"Caminho no acervo": linha["Caminho no acervo"], "SHA-256": linha["SHA-256"], "Lote": linha["Lote"],
            "Extensão": ext, "Bytes": linha["Bytes"], "Leitor no CLI": "sim" if ext in LIDOS | EXT_PLANILHA else "não",
            "Classe": "", "Páginas": "", "Detalhes": "", "Ação": ""}
    try:
        if ext in DIAG:
            base.update(DIAG[ext](p))
        elif ext in SEM_LEITOR:
            base["Classe"], base["Ação"] = SEM_LEITOR[ext]
        else:
            base["Classe"], base["Ação"] = "sem-leitor", "catalogar"
    except Exception as e:  # noqa: BLE001 — um arquivo ruim não derruba o lote
        base["Classe"], base["Detalhes"] = "erro", f"{type(e).__name__}: {e}"[:200]
    if not base["Ação"]:
        base["Ação"] = "extrair-textos" if ext in COM_TEXTO else "catalogar"
    return base


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("config")
    ap.add_argument("--lote")
    ap.add_argument("--obra")
    ap.add_argument("--formato")
    ap.add_argument("--todas-decisoes", action="store_true", help="inclui duplicados e descartes")
    ap.add_argument("-j", type=int, default=8)
    a = ap.parse_args()
    cfg = carregar_config(a.config)
    linhas = [l for l in ler_csv(cfg.triagem)
              if (a.todas_decisoes or l["Lote"])
              and (not a.lote or l["Lote"] == a.lote)
              and (not a.obra or l["Obra"] == a.obra)
              and (not a.formato or l["Formato"] == a.formato)]
    if not linhas:
        sys.exit("nenhum arquivo selecionado")
    with ThreadPoolExecutor(a.j) as ex:
        res = list(ex.map(lambda l: diagnosticar(cfg.acervo, l), linhas))

    destino = cfg.trabalho / "diagnostico.csv"
    anteriores = {r["Caminho no acervo"]: r for r in ler_csv(destino)} if destino.exists() else {}
    anteriores.update({r["Caminho no acervo"]: r for r in res})
    gravar_csv(destino, sorted(anteriores.values(), key=lambda r: (r["Lote"], r["Caminho no acervo"])))

    from collections import Counter
    print(f"{len(res)} arquivo(s) diagnosticados -> {destino}")
    for (lote, classe), n in sorted(Counter((r["Lote"], r["Classe"]) for r in res).items()):
        print(f"  {n:5d}  {classe:11s} {lote}")


if __name__ == "__main__":
    main()
