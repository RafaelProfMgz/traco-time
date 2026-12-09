#!/usr/bin/env python3
"""Painel do acervo: situação de cada lote (triagem x diagnóstico x validação) e o que falta.

Uso: python3 -I scripts/acervo/progresso.py CONFIG [--formato pdf] [--obra 723]
Grava `<trabalho>/progresso.csv` e `<trabalho>/situacao-arquivos.csv` (uma linha por arquivo do acervo).
"""
from __future__ import annotations

import argparse
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from comum import carregar_config, gravar_csv, ler_csv, nome_pasta_lote  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("config")
    ap.add_argument("--obra")
    ap.add_argument("--formato")
    a = ap.parse_args()
    cfg = carregar_config(a.config)
    triagem = ler_csv(cfg.triagem)
    diag_csv = cfg.trabalho / "diagnostico.csv"
    diag = {r["Caminho no acervo"]: r for r in ler_csv(diag_csv)} if diag_csv.exists() else {}

    validacao: dict[str, dict] = {}
    for lote in {l["Lote"] for l in triagem if l["Lote"]}:
        arq = cfg.trabalho / nome_pasta_lote(lote) / "validacao.csv"
        if arq.exists():
            obra = cfg.obras[lote.split("|")[0]]
            for v in ler_csv(arq):
                validacao[obra.prefixo + v["Caminho relativo"]] = v

    situacao, por_lote = [], defaultdict(Counter)
    for l in triagem:
        if a.obra and l["Obra"] != a.obra or a.formato and l["Formato"] != a.formato:
            continue
        cam = l["Caminho no acervo"]
        v, d = validacao.get(cam), diag.get(cam, {})
        if not l["Lote"]:
            estado = l["Decisão"]
        elif v:
            estado = {"ok": "validado", "alerta": "validado com alerta", "erro": "erro na validação"}[v["Resultado"]]
        else:
            estado = "pendente"
        situacao.append({"Caminho no acervo": cam, "Lote": l["Lote"], "Decisão": l["Decisão"], "Classe diagnóstico": d.get("Classe", ""),
                         "Estado": estado, "Problemas": v["Problemas"] if v else "", "Ação": d.get("Ação", "")})
        if l["Lote"]:
            por_lote[l["Lote"]][estado] += 1
            por_lote[l["Lote"]]["classe:" + (d.get("Classe") or "sem diagnóstico")] += 1

    gravar_csv(cfg.trabalho / "situacao-arquivos.csv", situacao)
    linhas = []
    for lote, c in sorted(por_lote.items()):
        total = sum(n for k, n in c.items() if not k.startswith("classe:"))
        linhas.append({"Lote": lote, "Arquivos": total, "Validados": c["validado"] + c["validado com alerta"], "Com erro": c["erro na validação"],
                       "Pendentes": c["pendente"], "Diagnóstico": ", ".join(f"{k[7:]} {n}" for k, n in sorted(c.items()) if k.startswith("classe:"))})
    gravar_csv(cfg.trabalho / "progresso.csv", linhas)

    geral = Counter(s["Estado"] for s in situacao)
    print("Arquivos:", len(situacao), "|", " | ".join(f"{k} {n}" for k, n in geral.most_common()))
    print(f"{'Lote':58s} {'arq':>5s} {'ok':>5s} {'erro':>5s} {'pend':>5s}  diagnóstico")
    for r in linhas:
        print(f"{r['Lote'][:58]:58s} {r['Arquivos']:5d} {r['Validados']:5d} {r['Com erro']:5d} {r['Pendentes']:5d}  {r['Diagnóstico']}")


if __name__ == "__main__":
    main()
