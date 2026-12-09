"""`POST /v1/planilha`: abas de `.xls` e `.xlsb` com as células tipadas, linha a linha.

Serve ao `importar-obra` do backend, que lê `.xlsx` sozinho e precisa dos mesmos valores para
reconhecer itens e guardar linhas brutas com aba e linha de origem. Cada célula vem como o `Valor`
do backend: `null`, booleano, texto ou `{"tipo": "int" | "float" | "data", ...}`. Nada é presumido:
célula vazia é `null`. Linhas sem valor ficam de fora; as demais mantêm a numeração original.
Passou do limite de células, `truncado` é `true` e o backend não grava nada.
"""

import math
from datetime import date, datetime, time
from typing import Any, Literal

from pydantic import BaseModel

from processamento.leitura import ArquivoInvalido, validar_arquivo
from processamento.planilhas import abas

CELULAS_MAX = 2_000_000  # células não vazias por arquivo: limita memória e tamanho da resposta


class CelulaInt(BaseModel):
    tipo: Literal["int"] = "int"
    texto: str


class CelulaFloat(BaseModel):
    tipo: Literal["float"] = "float"
    valor: float


class CelulaData(BaseModel):
    tipo: Literal["data"] = "data"
    iso: str


Celula = CelulaInt | CelulaFloat | CelulaData | bool | str | None


class LinhaDaAba(BaseModel):
    linha: int
    celulas: list[Celula]


class Aba(BaseModel):
    nome: str
    linhas: list[LinhaDaAba]


class Planilha(BaseModel):
    metodo: str
    abas: list[Aba]
    truncado: bool


def celula(valor: Any) -> Celula:
    """Valor do xlrd/pyxlsb no formato do backend. `bool` antes de `int`: em Python bool é int."""
    if valor is None or valor == "":
        return None
    if isinstance(valor, bool):
        return valor
    if isinstance(valor, int):
        return CelulaInt(texto=str(valor))
    if isinstance(valor, float):
        return CelulaFloat(valor=valor) if math.isfinite(valor) else str(valor)
    if isinstance(valor, datetime):
        return CelulaData(iso=valor.isoformat())
    if isinstance(valor, date | time):
        return CelulaData(iso=valor.isoformat())
    return str(valor)


def ler_planilha(nome: str, conteudo: bytes) -> Planilha:
    extensao = validar_arquivo(nome, conteudo)
    if extensao not in (".xls", ".xlsb"):
        raise ArquivoInvalido("Envie uma planilha XLS ou XLSB.")
    lidas: list[Aba] = []
    total = 0
    truncado = False
    with abas(extensao, conteudo) as lista:
        for titulo, linhas_da_aba in lista:
            linhas: list[LinhaDaAba] = []
            for numero, valores in enumerate(linhas_da_aba, start=1):
                celulas = [celula(v) for v in valores]
                while celulas and celulas[-1] is None:
                    celulas.pop()
                if not celulas:
                    continue
                total += sum(c is not None for c in celulas)
                if total > CELULAS_MAX:
                    truncado = True
                    break
                linhas.append(LinhaDaAba(linha=numero, celulas=celulas))
            lidas.append(Aba(nome=titulo, linhas=linhas))
            if truncado:
                break
    return Planilha(metodo=extensao.removeprefix("."), abas=lidas, truncado=truncado)
