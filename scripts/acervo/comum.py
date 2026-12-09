"""Funções comuns dos scripts de acervo. Só biblioteca padrão.

A configuração fica FORA do repositório (caminhos e IDs reais são confidenciais). Exemplo em `config.exemplo.json`.
"""
from __future__ import annotations

import csv
import json
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

RAIZ_REPO = Path(__file__).resolve().parents[2]

# Leitores que o CLI do backend tem hoje (backend/src/comandos/obra/leitores.ts e arquivos.ts).
EXT_PLANILHA = {".xlsx", ".xlsm", ".xlsb"}
LIDOS = {".pdf", ".docx", ".doc", ".txt", ".md", ".csv", ".xls", ".dxf", ".dwg", ".html", ".htm"}
COM_TEXTO = {".pdf", ".docx", ".doc", ".txt", ".md", ".html", ".htm", ".dxf"}
LIMITE_PDF_BYTES = 10 * 1024 * 1024  # LIMITE_ARQUIVO_BYTES do cliente de processamento


@dataclass
class Obra:
    codigo: str
    obra_id: int
    raiz: Path
    prefixo: str  # prefixo do "Caminho no acervo" que não faz parte do caminho relativo da obra

    def relativo(self, caminho_acervo: str) -> str:
        if not caminho_acervo.startswith(self.prefixo):
            raise ValueError(f"caminho fora da obra {self.codigo}: {caminho_acervo}")
        return caminho_acervo[len(self.prefixo):]


@dataclass
class Config:
    empresa_id: str
    empresa_nome: str
    acervo: Path
    triagem: Path
    trabalho: Path
    obras: dict[str, Obra]


def carregar_config(caminho: str) -> Config:
    d = json.loads(Path(caminho).read_text(encoding="utf-8"))
    obras = {k: Obra(k, int(v["obra_id"]), Path(v["raiz"]), v.get("prefixo", "")) for k, v in d["obras"].items()}
    return Config(d["empresa_id"], d["empresa_nome"], Path(d["acervo"]), Path(d["triagem"]), Path(d["trabalho"]), obras)


def ler_csv(caminho: Path) -> list[dict[str, str]]:
    with open(caminho, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f, delimiter=";"))


def gravar_csv(caminho: Path, linhas: list[dict], campos: list[str] | None = None) -> None:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    campos = campos or (list(linhas[0].keys()) if linhas else [])
    with open(caminho, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, campos, delimiter=";", extrasaction="ignore")
        w.writeheader()
        w.writerows(linhas)
    caminho.chmod(0o600)


def chave_lote(obra: str, subpasta: str, formato: str) -> str:
    return f"{obra}|{subpasta}|{formato}"


def nome_pasta_lote(lote: str) -> str:
    import re
    return re.sub(r"[^0-9A-Za-z._-]+", "_", lote.replace("|", "__")).strip("_")


def psql_bruto(sql: str) -> str:
    """Saída crua do psql, com o papel dono e transação READ ONLY. O SQL vai pela entrada padrão (sem limite de argumento)."""
    r = subprocess.run(
        ["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "traco", "-d", "traco", "-v", "ON_ERROR_STOP=1", "-qAt", "-f", "-"],
        cwd=RAIZ_REPO, capture_output=True, text=True, input=f"SET default_transaction_read_only = on;\n{sql};\n",
    )
    if r.returncode:
        sys.exit(f"psql falhou: {r.stderr.strip()[:500]}")
    return r.stdout


def psql(sql: str) -> list[list[str]]:
    """Consulta de conferência: linhas separadas por tabulação."""
    return [l.split("\t") for l in psql_bruto(f"\\pset fieldsep '\\t'\n{sql}").splitlines() if l]


def psql_json(sql_linhas: str) -> list[dict]:
    """Executa um SELECT e devolve as linhas como dicionários (via json_agg, seguro para texto com quebra de linha)."""
    return json.loads(psql_bruto(f"SELECT coalesce(json_agg(t), '[]'::json)::text FROM ({sql_linhas}) t"))


def sql_texto(v: str) -> str:
    return "'" + v.replace("'", "''") + "'"
