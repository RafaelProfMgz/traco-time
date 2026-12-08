import io
import struct
import zipfile
import zlib
from datetime import datetime

import pytest
import xlwt
from fastapi.testclient import TestClient
from openpyxl import Workbook

from processamento.config import configuracao
from processamento.main import app


@pytest.fixture(autouse=True)
def configuracao_limpa(monkeypatch):
    for variavel in (
        "PROCESSAMENTO_MAX_CORPO_BYTES",
        "OCR_PROVEDOR",
        "OCR_MAX_PAGINAS",
        "OCR_CONFIANCA_MIN",
        "OCR_TEMPO_LIMITE_SEGUNDOS",
        "AWS_REGION",
        "AUDIO_MAX_SEGUNDOS",
    ):
        monkeypatch.delenv(variavel, raising=False)
    configuracao.cache_clear()
    yield
    configuracao.cache_clear()


@pytest.fixture
def client():
    return TestClient(app)


def xlsx(abas: dict[str, list[list]]) -> bytes:
    livro = Workbook()
    livro.remove(livro.active)
    for titulo, linhas in abas.items():
        aba = livro.create_sheet(titulo)
        for linha in linhas:
            aba.append(linha)
    saida = io.BytesIO()
    livro.save(saida)
    return saida.getvalue()


def xls(abas: dict[str, list[list]]) -> bytes:
    """Planilha BIFF8 fictícia, escrita com xlwt (datas ganham formato de data)."""
    livro = xlwt.Workbook(encoding="utf-8")
    estilo_data = xlwt.easyxf(num_format_str="YYYY-MM-DD HH:MM:SS")
    for titulo, linhas in abas.items():
        aba = livro.add_sheet(titulo)
        for numero, linha in enumerate(linhas):
            for coluna, valor in enumerate(linha):
                if valor is None:
                    continue
                if isinstance(valor, datetime):
                    aba.write(numero, coluna, valor, estilo_data)
                else:
                    aba.write(numero, coluna, valor)
    saida = io.BytesIO()
    livro.save(saida)
    return saida.getvalue()


def _id_biff12(registro: int) -> bytes:
    return bytes([registro]) if registro < 0x80 else struct.pack("<H", registro)


def _comprimento_biff12(tamanho: int) -> bytes:
    saida = bytearray()
    while True:
        byte = tamanho & 0x7F
        tamanho >>= 7
        saida.append(byte | (0x80 if tamanho else 0))
        if not tamanho:
            return bytes(saida)


def _registro(registro: int, dados: bytes = b"") -> bytes:
    return _id_biff12(registro) + _comprimento_biff12(len(dados)) + dados


def _texto_biff12(texto: str) -> bytes:
    return struct.pack("<I", len(texto)) + texto.encode("utf-16-le")


def _celula_xlsb(coluna: int, valor, textos: list[str]) -> bytes:
    cabecalho = struct.pack("<II", coluna, 0)
    if isinstance(valor, bool):
        return _registro(0x04, cabecalho + bytes([valor]))
    if isinstance(valor, int):
        return _registro(0x02, cabecalho + struct.pack("<i", (valor << 2) | 2))
    if isinstance(valor, float):
        return _registro(0x05, cabecalho + struct.pack("<d", valor))
    if isinstance(valor, bytes):
        return _registro(0x03, cabecalho + valor)
    textos.append(valor)
    return _registro(0x07, cabecalho + struct.pack("<I", len(textos) - 1))


def _aba_xlsb(linhas: list[list], textos: list[str]) -> bytes:
    colunas = max((len(linha) for linha in linhas), default=1)
    corpo = _registro(0x0181) + _registro(
        0x0194, struct.pack("<IIII", 0, max(len(linhas) - 1, 0), 0, colunas - 1)
    )
    corpo += _registro(0x0191)
    for numero, linha in enumerate(linhas):
        celulas = [(c, v) for c, v in enumerate(linha) if v is not None]
        if not celulas:
            continue
        corpo += _registro(0x00, struct.pack("<I", numero) + bytes(20))
        corpo += b"".join(_celula_xlsb(c, v, textos) for c, v in celulas)
    return corpo + _registro(0x0192) + _registro(0x0182)


def xlsb(abas: dict[str, list[list]]) -> bytes:
    """Planilha BIFF12 mínima e fictícia, montada à mão (não há escritor de `.xlsb` em Python).

    Tem só os registros que o pyxlsb lê: lista de abas, tabela de textos, dimensão, linhas e
    células. Texto vira índice da tabela, `int` vira RK, `float` vira double, `bool` vira booleano
    e `bytes` de um byte vira o código de erro da célula.
    """
    textos: list[str] = []
    folhas = [_aba_xlsb(linhas, textos) for linhas in abas.values()]
    livro = _registro(0x0183) + _registro(0x018F)
    relacoes = ""
    for indice, titulo in enumerate(abas, start=1):
        livro += _registro(
            0x019C,
            struct.pack("<II", 0, indice) + _texto_biff12(f"rId{indice}") + _texto_biff12(titulo),
        )
        relacoes += f'<Relationship Id="rId{indice}" Target="worksheets/sheet{indice}.bin"/>'
    livro += _registro(0x0190) + _registro(0x0184)
    tabela = _registro(0x019F, struct.pack("<II", len(textos), len(textos)))
    tabela += b"".join(_registro(0x0013, b"\x00" + _texto_biff12(t)) for t in textos)
    tabela += _registro(0x01A0)
    saida = io.BytesIO()
    with zipfile.ZipFile(saida, "w") as zf:
        zf.writestr("xl/workbook.bin", livro)
        zf.writestr(
            "xl/_rels/workbook.bin.rels",
            f'<?xml version="1.0"?><Relationships>{relacoes}</Relationships>',
        )
        zf.writestr("xl/sharedStrings.bin", tabela)
        for indice, folha in enumerate(folhas, start=1):
            zf.writestr(f"xl/worksheets/sheet{indice}.bin", folha)
    return saida.getvalue()


def _escapar(texto: str) -> bytes:
    bruto = texto.encode("cp1252")
    return bruto.replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")


def _linhas_de_texto(linhas: list[str]) -> bytes:
    comandos = b"BT /F1 12 Tf 14 TL 50 740 Td "
    for linha in linhas:
        comandos += b"(" + _escapar(linha) + b") Tj T* "
    return comandos + b"ET"


def _tabela_desenhada(linhas: list[list[str]], topo: int = 600) -> bytes:
    """Grade com traços (o pdfplumber só acha tabela com linhas) e uma célula de texto por campo."""
    largura, altura, x0 = 120, 24, 50
    colunas = len(linhas[0])
    comandos = b"0.5 w "
    for r in range(len(linhas) + 1):
        y = topo - r * altura
        comandos += b"%d %d m %d %d l S " % (x0, y, x0 + colunas * largura, y)
    for c in range(colunas + 1):
        x = x0 + c * largura
        comandos += b"%d %d m %d %d l S " % (x, topo, x, topo - len(linhas) * altura)
    for r, linha in enumerate(linhas):
        for c, celula in enumerate(linha):
            if celula:
                comandos += (
                    b"BT /F1 10 Tf %d %d Td ("
                    % (
                        x0 + c * largura + 4,
                        topo - r * altura - 16,
                    )
                    + _escapar(celula)
                    + b") Tj ET "
                )
    return comandos


def pdf(
    paginas: list[list[str]],
    tabelas: dict[int, list[list[str]]] | None = None,
    info: dict[str, str] | None = None,
) -> bytes:
    """PDF fictício mínimo: uma linha de texto Helvetica por item de cada página.

    `tabelas` desenha uma grade na página de índice dado (0-based); `info` grava o dicionário
    de metadados do arquivo.
    """
    tabelas = tabelas or {}
    conteudos = [
        _linhas_de_texto(linhas) + b" " + (_tabela_desenhada(tabelas[i]) if i in tabelas else b"")
        for i, linhas in enumerate(paginas)
    ]
    objetos: dict[int, bytes] = {}
    ids_paginas = [4 + 2 * i for i in range(len(paginas))]
    objetos[1] = b"<< /Type /Catalog /Pages 2 0 R >>"
    kids = " ".join(f"{i} 0 R" for i in ids_paginas).encode()
    objetos[2] = b"<< /Type /Pages /Kids [" + kids + b"] /Count %d >>" % len(paginas)
    objetos[3] = (
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
    )
    for numero, comandos in zip(ids_paginas, conteudos, strict=True):
        fluxo = zlib.compress(comandos)
        objetos[numero] = (
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /Font << /F1 3 0 R >> >> /Contents %d 0 R >>" % (numero + 1)
        )
        objetos[numero + 1] = (
            b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(fluxo) + fluxo + b"\nendstream"
        )
    raiz_info = b""
    if info:
        numero_info = max(objetos) + 1
        campos = b" ".join(b"/%s (%s)" % (k.encode(), _escapar(v)) for k, v in info.items())
        objetos[numero_info] = b"<< " + campos + b" >>"
        raiz_info = b" /Info %d 0 R" % numero_info
    saida = bytearray(b"%PDF-1.4\n")
    posicoes: dict[int, int] = {}
    for numero in sorted(objetos):
        posicoes[numero] = len(saida)
        saida += b"%d 0 obj\n" % numero + objetos[numero] + b"\nendobj\n"
    inicio_xref = len(saida)
    total = max(objetos) + 1
    saida += b"xref\n0 %d\n0000000000 65535 f \n" % total
    for numero in range(1, total):
        saida += b"%010d 00000 n \n" % posicoes[numero]
    saida += b"trailer\n<< /Size %d /Root 1 0 R%s >>\nstartxref\n%d\n%%%%EOF\n" % (
        total,
        raiz_info,
        inicio_xref,
    )
    return bytes(saida)
