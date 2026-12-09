#!/usr/bin/env python3
"""Monta a pasta de trabalho de um lote: só os arquivos selecionados, com o caminho relativo à raiz da obra.

Uso: python3 -I scripts/acervo/montar-lote.py CONFIG 'OBRA|SUBPASTA|FORMATO' [--limite N] [--incluir-avaliar] [--refazer]

Usa hardlink (mesmo inode, sem copiar bytes; visível dentro do contêiner). Se a pasta de trabalho estiver em outro
sistema de arquivos, copia. Grava `manifesto.csv` com o caminho relativo e o SHA-256 esperado de cada arquivo.
"""
from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from comum import carregar_config, gravar_csv, ler_csv, nome_pasta_lote  # noqa: E402


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for bloco in iter(lambda: f.read(1 << 20), b""):
            h.update(bloco)
    return h.hexdigest()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("config")
    ap.add_argument("lote")
    ap.add_argument("--limite", type=int, help="só os N primeiros (ensaio)")
    ap.add_argument("--incluir-avaliar", action="store_true")
    ap.add_argument("--refazer", action="store_true", help="apaga a pasta do lote antes")
    a = ap.parse_args()
    cfg = carregar_config(a.config)

    decisoes = {"catalogar"} | ({"avaliar"} if a.incluir_avaliar else set())
    linhas = [l for l in ler_csv(cfg.triagem) if l["Lote"] == a.lote and l["Decisão"] in decisoes]
    if not linhas:
        sys.exit(f"lote vazio ou inexistente: {a.lote}")
    linhas.sort(key=lambda l: l["Caminho no acervo"])
    if a.limite:
        linhas = linhas[: a.limite]
    obra = cfg.obras[linhas[0]["Obra"]]

    pasta = cfg.trabalho / nome_pasta_lote(a.lote)
    if a.refazer and pasta.exists():
        shutil.rmtree(pasta)
    arquivos = pasta / "arquivos"
    arquivos.mkdir(parents=True, exist_ok=True)
    os.chmod(cfg.trabalho, 0o700)

    manifesto = []
    for l in linhas:
        origem = cfg.acervo / l["Caminho no acervo"]
        relativo = obra.relativo(l["Caminho no acervo"])
        destino = arquivos / relativo
        destino.parent.mkdir(parents=True, exist_ok=True)
        if not destino.exists():
            try:
                os.link(origem, destino)
            except OSError:
                shutil.copy2(origem, destino)
        if sha256(destino) != l["SHA-256"]:
            sys.exit(f"SHA-256 divergente do inventário (arquivo mudou?): {relativo}")
        manifesto.append({"Obra": l["Obra"], "Obra ID": obra.obra_id, "Caminho relativo": relativo, "SHA-256": l["SHA-256"],
                          "Extensão": l["Extensão"], "Bytes": l["Bytes"], "Decisão": l["Decisão"], "Revisão anterior": l["Revisão anterior"]})

    gravar_csv(pasta / "manifesto.csv", manifesto)
    (pasta / "lote.txt").write_text(a.lote + "\n", encoding="utf-8")
    print(f"{len(manifesto)} arquivo(s) em {arquivos}")
    print(f"obra {obra.codigo} (id {obra.obra_id}); raiz da extração: {obra.raiz}")


if __name__ == "__main__":
    main()
