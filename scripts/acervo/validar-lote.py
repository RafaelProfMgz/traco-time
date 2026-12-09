#!/usr/bin/env python3
"""Valida um lote gravado: banco x manifesto x arquivo de origem. Só leitura (transação READ ONLY).

Uso:
  python3 -I scripts/acervo/validar-lote.py CONFIG PASTA_DO_LOTE --foto NOME   # só tira a foto das contagens
  python3 -I scripts/acervo/validar-lote.py CONFIG PASTA_DO_LOTE [--amostra 20] # validação completa

Confere, por arquivo do manifesto:
  - documento existe na obra certa pelo SHA-256, com caminho, status e empresa;
  - formato com texto tem partes; planilha tem itens ou linhas brutas; PDF sem texto é cruzado com o diagnóstico (OCR);
  - nada foi aprovado automaticamente (itens e campos `pendente`);
  - campos têm valor e trecho; itens têm aba e linha;
  - evidência confere com a FONTE: trecho do campo e amostra do texto aparecem no pdftotext da página indicada;
    descrição do item aparece nas strings da planilha original (XLSX/XLSM);
  - idempotência: as fotos `1` e `2` (antes e depois da repetição) têm as mesmas contagens.
Grava validacao.csv e resumo.txt na pasta do lote. Sai com 1 se houver erro.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import zipfile
from collections import Counter
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from comum import COM_TEXTO, EXT_PLANILHA, carregar_config, gravar_csv, ler_csv, psql_json, sql_texto  # noqa: E402

PLANILHAS = EXT_PLANILHA | {".xls"}


TOKEN = re.compile(r"[^\W_]+", re.U)


def tokens(t: str) -> list[str]:
    return [x.lower() for x in TOKEN.findall(t or "")]


@lru_cache(maxsize=256)
def tokens_pagina_pdf(caminho: str, pagina: int) -> frozenset[str]:
    r = subprocess.run(["pdftotext", "-f", str(pagina), "-l", str(pagina), "-enc", "UTF-8", caminho, "-"], capture_output=True, timeout=120)
    return frozenset(tokens(r.stdout.decode("utf-8", "replace")))


@lru_cache(maxsize=64)
def tokens_xlsx(caminho: str) -> frozenset[str]:
    z = zipfile.ZipFile(caminho)
    partes = [z.read(n).decode("utf-8", "replace") for n in z.namelist()
              if n == "xl/sharedStrings.xml" or (n.startswith("xl/worksheets/") and n.endswith(".xml"))]
    x = re.sub(r"<[^>]+>", " ", " ".join(partes))
    x = x.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&apos;", "'")
    return frozenset(tokens(x))


def presente(fragmento: str, fonte: frozenset[str], minimo: float = 0.9) -> bool:
    """Palavras e números do fragmento aparecem na fonte (>= `minimo`), sem depender da ordem de leitura do PDF."""
    f = tokens(fragmento)
    if not f:
        return True
    return sum(1 for x in f if x in fonte) / len(f) >= minimo


# Anotação que o backend acrescenta ao trecho quando converte a unidade (ex.: sacas -> t); não existe na fonte.
CONVERTIDO = re.compile(r"\s*\(convertido:[^)]*\)\s*$")


def valor_no_trecho(valor: str, trecho: str) -> bool:
    """Para valor numérico: os dígitos aparecem no trecho (tolera 3.196,5 x 3196.5). Valor textual não é exigido literal."""
    if not re.fullmatch(r"-?\d+(?:[.,]\d+)?", (valor or "").strip()):
        return True
    digitos = re.sub(r"\D", "", valor).rstrip("0") or "0"
    return digitos in re.sub(r"\D", "", trecho)


def contagens(cfg, obra_id: int, manifesto: list[dict]) -> list[dict]:
    valores = ",".join(f"({sql_texto(m['SHA-256'])},{sql_texto(m['Caminho relativo'])})" for m in manifesto)
    return psql_json(f"""
      WITH lote(sha, rel) AS (VALUES {valores})
      SELECT l.sha, l.rel, d.id, d.caminho_relativo, d.status, d.s3_key, d.extensao, d.paginas, d.metadados->>'aviso' AS aviso, d.metadados->'leitura'->>'ocr' AS ocr,
             (SELECT count(*) FROM documento_texto x WHERE x.documento_id = d.id) AS partes,
             (SELECT coalesce(sum(length(x.texto)), 0) FROM documento_texto x WHERE x.documento_id = d.id) AS chars,
             (SELECT string_agg(DISTINCT x.metodo, ',') FROM documento_texto x WHERE x.documento_id = d.id) AS metodos,
             (SELECT count(*) FROM item_planilha i WHERE i.documento_id = d.id) AS itens,
             (SELECT count(*) FROM item_planilha i WHERE i.documento_id = d.id AND i.status <> 'pendente') AS itens_nao_pendentes,
             (SELECT count(*) FROM item_planilha i WHERE i.documento_id = d.id AND (i.aba IS NULL OR i.linha IS NULL OR coalesce(trim(i.descricao), '') = '')) AS itens_sem_origem,
             (SELECT count(*) FROM campo_extraido c WHERE c.documento_id = d.id) AS campos,
             (SELECT count(*) FROM campo_extraido c WHERE c.documento_id = d.id AND c.status <> 'pendente') AS campos_nao_pendentes,
             (SELECT count(*) FROM campo_extraido c WHERE c.documento_id = d.id AND (coalesce(trim(c.valor), '') = '' OR coalesce(trim(c.trecho), '') = '')) AS campos_sem_evidencia,
             (SELECT count(*) FROM planilha_linha p WHERE p.documento_id = d.id) AS linhas_brutas
        FROM lote l
        LEFT JOIN documento d ON d.sha256 = l.sha AND d.obra_id = {obra_id} AND d.empresa_id = {sql_texto(cfg.empresa_id)}
       ORDER BY l.rel""")


def amostras(cfg, ids: list[int], n: int) -> tuple[list[dict], list[dict], list[dict]]:
    if not ids:
        return [], [], []
    lista = ",".join(map(str, ids))
    campos = psql_json(f"""SELECT documento_id, campo, valor, pagina, trecho FROM (
        SELECT c.*, row_number() OVER (PARTITION BY documento_id ORDER BY id) r FROM campo_extraido c
         WHERE documento_id IN ({lista}) AND empresa_id = {sql_texto(cfg.empresa_id)}) t WHERE r <= {n}""")
    textos = psql_json(f"""SELECT documento_id, parte, pagina, left(texto, 3000) AS texto FROM (
        SELECT x.*, row_number() OVER (PARTITION BY documento_id ORDER BY random()) r FROM documento_texto x
         WHERE documento_id IN ({lista}) AND pagina IS NOT NULL AND length(texto) > 80) t WHERE r <= 3""")
    itens = psql_json(f"""SELECT documento_id, aba, linha, descricao, unidade, quantidade FROM (
        SELECT i.*, row_number() OVER (PARTITION BY documento_id ORDER BY random()) r FROM item_planilha i
         WHERE documento_id IN ({lista})) t WHERE r <= {n}""")
    return campos, textos, itens


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("config")
    ap.add_argument("pasta")
    ap.add_argument("--foto")
    ap.add_argument("--amostra", type=int, default=20)
    a = ap.parse_args()
    cfg = carregar_config(a.config)
    pasta = Path(a.pasta)
    manifesto = ler_csv(pasta / "manifesto.csv")
    obra = cfg.obras[manifesto[0]["Obra"]]
    linhas = contagens(cfg, obra.obra_id, manifesto)

    if a.foto:
        (pasta / f"foto-{a.foto}.json").write_text(json.dumps(linhas, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"foto {a.foto}: {sum(1 for l in linhas if l['id'])}/{len(linhas)} documentos no banco")
        return

    diag_csv = cfg.trabalho / "diagnostico.csv"
    diag = {}
    if diag_csv.exists():
        prefixo = obra.prefixo
        diag = {r["Caminho no acervo"][len(prefixo):]: r for r in ler_csv(diag_csv) if r["Caminho no acervo"].startswith(prefixo)}

    problemas: dict[str, list[tuple[str, str]]] = {l["rel"]: [] for l in linhas}
    por_id = {l["id"]: l for l in linhas if l["id"]}

    for l in linhas:
        p = problemas[l["rel"]]
        ext = "." + (l["extensao"] or Path(l["rel"]).suffix.lower().lstrip("."))
        if not l["id"]:
            p.append(("erro", "não está no banco (SHA-256 + obra)"))
            continue
        if l["caminho_relativo"] != l["rel"]:
            p.append(("alerta", f"mesmo conteúdo registrado em outro caminho: {l['caminho_relativo']}"))
        if l["status"] == "na_fila" and (l["s3_key"] or "").startswith("local/"):
            p.append(("alerta", "original ainda não está no MinIO (s3_key local/)"))
        elif l["status"] != "concluido":
            p.append(("alerta", f"status do documento: {l['status']}"))
        if l["itens_nao_pendentes"] or l["campos_nao_pendentes"]:
            p.append(("erro", "itens/campos fora de 'pendente' sem revisão humana"))
        if l["itens_sem_origem"]:
            p.append(("erro", f"{l['itens_sem_origem']} item(ns) sem aba, linha ou descrição"))
        if l["campos_sem_evidencia"]:
            p.append(("erro", f"{l['campos_sem_evidencia']} campo(s) sem valor ou trecho"))
        if ext in COM_TEXTO and not l["partes"]:
            classe = diag.get(l["rel"], {}).get("Classe", "")
            if classe == "ocr":
                p.append(("alerta", "sem texto: PDF/imagem sem camada de texto, precisa OCR local"))
            elif classe == "ok-parcial" and ext == ".pdf":
                # Só texto residual (ex.: carimbo de assinatura digital sobre página escaneada): o processamento não gerou partes.
                p.append(("alerta", "sem texto útil: PDF com páginas escaneadas, precisa OCR local"))
            elif classe == "grande":
                p.append(("alerta", "sem texto: PDF acima de 10 MB recusado pelo processamento"))
            elif l["aviso"]:
                p.append(("erro", f"sem texto: {l['aviso']}"))
            else:
                p.append(("erro", "sem texto (rodou o extrair-textos?)"))
        if ext in PLANILHAS and not (l["itens"] or l["linhas_brutas"]):
            p.append(("erro", "planilha sem itens nem linhas brutas"))

    campos, textos, itens = amostras(cfg, list(por_id), a.amostra)
    conferidos = Counter()
    raiz = pasta / "arquivos"
    raiz_ocr = cfg.trabalho / "ocr" / manifesto[0]["Obra"]
    # Texto lido de cópia com OCR local (ocr-local.sh) é conferido contra essa cópia: o original escaneado não tem texto.
    fonte_pdf = lambda d: str((raiz_ocr if d.get("ocr") else raiz) / d["rel"])
    for c in campos:
        d = por_id[c["documento_id"]]
        if not d["rel"].lower().endswith(".pdf") or not c["pagina"]:
            continue
        conferidos["campos"] += 1
        trecho = CONVERTIDO.sub("", c["trecho"] or "")
        convertido = trecho != (c["trecho"] or "")
        if not presente(trecho, tokens_pagina_pdf(fonte_pdf(d), c["pagina"])):
            problemas[d["rel"]].append(("erro", f"campo {c['campo']}={c['valor']}: trecho não encontrado na página {c['pagina']} da fonte"))
        elif not convertido and not valor_no_trecho(c["valor"], trecho):
            problemas[d["rel"]].append(("erro", f"campo {c['campo']}={c['valor']}: valor numérico não aparece no trecho"))
    for t in textos:
        d = por_id[t["documento_id"]]
        if not d["rel"].lower().endswith(".pdf"):
            continue
        conferidos["textos"] += 1
        fonte = tokens_pagina_pdf(fonte_pdf(d), t["pagina"])
        if not presente(t["texto"], fonte):
            # O worker usa pdfium e a conferência usa poppler: em desenho de CAD o poppler omite textos de camadas ocultas.
            nivel = "alerta" if presente(t["texto"], fonte, 0.6) else "erro"
            msg = "texto difere do poppler (provável camada oculta do CAD)" if nivel == "alerta" else "texto não confere"
            if nivel == "erro" and d.get("ocr"):
                # OCR de desenho com texto girado: o poppler embaralha as letras da camada de OCR que o pdfium lê em ordem.
                nivel, msg = "alerta", "texto de OCR difere do poppler (desenho com texto girado; conferir na revisão)"
            problemas[d["rel"]].append((nivel, f"parte {t['parte']}: {msg} na página {t['pagina']} da fonte"))
    for i in itens:
        d = por_id[i["documento_id"]]
        if Path(d["rel"]).suffix.lower() not in {".xlsx", ".xlsm"}:
            continue
        conferidos["itens"] += 1
        if not presente(i["descricao"], tokens_xlsx(str(raiz / d["rel"])), 1.0):
            problemas[d["rel"]].append(("erro", f"item aba {i['aba']} linha {i['linha']}: descrição não encontrada na planilha original"))

    f1, f2 = pasta / "foto-1.json", pasta / "foto-2.json"
    idem = "não verificada (faltam foto-1/foto-2)"
    if f1.exists() and f2.exists():
        chaves = ("id", "partes", "chars", "itens", "campos", "linhas_brutas")
        antes = {x["rel"]: tuple(x[k] for k in chaves) for x in json.loads(f1.read_text())}
        depois = {x["rel"]: tuple(x[k] for k in chaves) for x in json.loads(f2.read_text())}
        difs = [r for r in antes if antes[r] != depois.get(r)]
        for r in difs:
            problemas.setdefault(r, []).append(("erro", f"repetição mudou contagens: {antes[r]} -> {depois.get(r)}"))
        idem = "ok" if not difs else f"{len(difs)} arquivo(s) mudaram"

    saida = []
    for l in linhas:
        probs = problemas[l["rel"]]
        resultado = "erro" if any(s == "erro" for s, _ in probs) else "alerta" if probs else "ok"
        saida.append({"Caminho relativo": l["rel"], "Documento": l["id"] or "", "Resultado": resultado,
                      "Partes": l["partes"] or 0, "Itens": l["itens"] or 0, "Linhas brutas": l["linhas_brutas"] or 0,
                      "Campos": l["campos"] or 0, "Método": l["metodos"] or "", "Classe diagnóstico": diag.get(l["rel"], {}).get("Classe", ""),
                      "Problemas": " | ".join(m for _, m in probs)})
    gravar_csv(pasta / "validacao.csv", saida)

    cont = Counter(s["Resultado"] for s in saida)
    no_banco = sum(1 for s in saida if s["Documento"])
    resumo = [
        f"Lote: {(pasta / 'lote.txt').read_text().strip() if (pasta / 'lote.txt').exists() else pasta.name}",
        f"Arquivos no manifesto: {len(manifesto)} | no banco: {no_banco} | ausentes: {len(manifesto) - no_banco}",
        f"Resultado: ok {cont['ok']} | alerta {cont['alerta']} | erro {cont['erro']}",
        f"Totais: partes {sum(s['Partes'] for s in saida)} | itens {sum(s['Itens'] for s in saida)} | linhas brutas {sum(s['Linhas brutas'] for s in saida)} | campos {sum(s['Campos'] for s in saida)}",
        f"Conferido contra a fonte: {conferidos['textos']} parte(s) de texto, {conferidos['campos']} campo(s), {conferidos['itens']} item(ns)",
        f"Idempotência: {idem}",
    ]
    top = Counter(re.sub(r"\d+", "N", m) for s in saida for m in s["Problemas"].split(" | ") if m)
    if top:
        resumo.append("Problemas mais comuns:")
        resumo += [f"  {n:5d}  {m}" for m, n in top.most_common(10)]
    (pasta / "resumo.txt").write_text("\n".join(resumo) + "\n", encoding="utf-8")
    print("\n".join(resumo))
    print(f"Detalhe: {pasta / 'validacao.csv'}")
    sys.exit(1 if cont["erro"] else 0)


if __name__ == "__main__":
    main()
