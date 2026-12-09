"""Partes do documento com a origem de cada trecho: página do PDF, aba e linha da planilha.

`POST /v1/documento`. Porte da extração do legado (`extrair_textos.py`, do backend Python removido):
texto por página com pypdfium2, tabelas de itens com pdfplumber, cortes de 4.000 caracteres nos
formatos sem página e aba/linha nas planilhas. Os limites são os de `leitura.py` (10 MB, 500
linhas por planilha), exceto as páginas do PDF (500) e os caracteres por documento (2.000.000),
como o legado.
"""

import csv
import io
import re
from collections.abc import Iterable
from pathlib import PurePath

from pydantic import BaseModel

from processamento.leitura import (
    LIMITE_LINHAS_PLANILHA,
    LINHAS_VAZIAS_MAX,
    ArquivoInvalido,
    _decodificar,
    _linha,
    validar_arquivo,
)
from processamento.ocr import Aviso, Pagina, completar_paginas, limitar_paginas

LIMITE_PAGINAS_PDF = 500  # o `/v1/texto` segue em 50 (`leitura.LIMITE_PAGINAS_PDF`)
LIMITE_CARACTERES = 2_000_000  # `TEXTO_MAX` do legado; o `/v1/texto` segue em 20.000
BLOCO = 4000  # caracteres por parte nos formatos sem página
ABA_MAX = 120
PAGINAS_TABELAS_MAX = 30  # tabelas só em PDFs curtos; plantas são longas e a detecção é lenta
# Tabelas só em páginas até A3 (com folga). Prancha A2–A0 é desenho: centenas de milhares de
# vetores que o pdfplumber leva minutos para abrir. O texto da prancha segue lido pelo pdfium.
AREA_TABELAS_MAX = 842 * 1191 * 1.05
LINHAS_TABELA_MAX = 20000
METADADO_MAX = 300

_CABECALHO_ITENS = re.compile(
    r"descri[cç][aã]o.{0,200}?\b(unid|un\.|und|qtd|qtde|quant)", re.IGNORECASE | re.DOTALL
)


class Parte(BaseModel):
    parte: int
    pagina: int | None
    aba: str | None
    linha: int | None
    texto: str


class LinhaDeTabela(BaseModel):
    linha: int
    celulas: list[str | None]


class Tabela(BaseModel):
    pagina: int
    indice: int
    rotulo: str
    linhas: list[LinhaDeTabela]


class Documento(BaseModel):
    metodo: str
    paginas: int | None
    metadados: dict[str, str]
    partes: list[Parte]
    tabelas: list[Tabela]
    truncado: bool
    # `paginas` já é o total de páginas (o importador de obras lê esse inteiro); a lista de
    # páginas com fonte e confiança do contrato de E6 vai aqui.
    paginas_lidas: list[Pagina] | None = None
    avisos: list[Aviso] = []


def _limpar(texto: str) -> str:
    texto = texto.replace("\x00", "").replace("\r", "\n")
    texto = re.sub(r"[ \t\f\v]+", " ", texto)
    return re.sub(r"\n\s*\n+", "\n\n", texto).strip()


def _blocos(texto: str) -> list[str]:
    """Corta o texto em partes de ~BLOCO caracteres, sem quebrar parágrafo quando dá."""
    partes, atual = [], ""
    for paragrafo in _limpar(texto).split("\n"):
        if atual and len(atual) + len(paragrafo) > BLOCO:
            partes.append(atual.strip())
            atual = ""
        atual += paragrafo + "\n"
    if atual.strip():
        partes.append(atual.strip())
    return partes


def _celula(valor: object) -> str | None:
    if valor is None:
        return None
    return str(valor).strip() or None


def _limitar(partes: Iterable[Parte]) -> tuple[list[Parte], bool]:
    """Aplica o limite de caracteres por documento; `True` se alguma parte ficou de fora."""
    mantidas: list[Parte] = []
    restante = LIMITE_CARACTERES
    for parte in partes:
        if restante <= 0:
            return mantidas, True
        if len(parte.texto) > restante:
            mantidas.append(parte.model_copy(update={"texto": parte.texto[:restante]}))
            return mantidas, True
        mantidas.append(parte)
        restante -= len(parte.texto)
    return mantidas, False


def _erro_pdf() -> ArquivoInvalido:
    return ArquivoInvalido("Não consegui abrir o PDF. Confira se o arquivo não está corrompido.")


def _tabelas_do_pdf(conteudo: bytes, paginas_com_itens: list[int]) -> list[Tabela]:
    import pdfplumber

    tabelas: list[Tabela] = []
    try:
        with pdfplumber.open(io.BytesIO(conteudo)) as pdf:
            for pagina in paginas_com_itens:
                for indice, bruta in enumerate(pdf.pages[pagina - 1].extract_tables() or [], 1):
                    linhas = [
                        LinhaDeTabela(linha=n, celulas=[_celula(c) for c in celulas])
                        for n, celulas in enumerate(bruta[:LINHAS_TABELA_MAX], start=1)
                        if any(c not in (None, "") for c in celulas)
                    ]
                    if linhas:
                        rotulo = f"pág {pagina} · tabela {indice}"
                        tabelas.append(
                            Tabela(pagina=pagina, indice=indice, rotulo=rotulo, linhas=linhas)
                        )
    except Exception as exc:  # pdfplumber levanta vários tipos para PDF corrompido
        raise _erro_pdf() from exc
    return tabelas


def _ler_pdf(conteudo: bytes) -> Documento:
    import pypdfium2 as pdfium

    nativos: list[str] = []
    grandes: set[int] = set()
    try:
        pdf = pdfium.PdfDocument(conteudo)
    except Exception as exc:  # pypdfium2 levanta PdfiumError e ValueError conforme o defeito
        raise _erro_pdf() from exc
    try:
        total = len(pdf)
        meta = {k: v for k, v in pdf.get_metadata_dict().items() if v}
        metadados = {k.lower(): str(v)[:METADADO_MAX] for k, v in meta.items()}
        for indice in range(min(total, LIMITE_PAGINAS_PDF)):
            pagina = pdf[indice]
            try:
                largura, altura = pagina.get_size()
                if largura * altura > AREA_TABELAS_MAX:
                    grandes.add(indice + 1)
                pagina_texto = pagina.get_textpage()
                try:
                    texto = _limpar(pagina_texto.get_text_range())
                finally:
                    pagina_texto.close()
            finally:
                pagina.close()
            nativos.append(texto)
    except Exception as exc:
        raise _erro_pdf() from exc
    finally:
        pdf.close()

    lidas, avisos = completar_paginas(conteudo, nativos)
    lidas = [p.model_copy(update={"texto": _limpar(p.texto)}) for p in lidas]
    textos = [(p.numero, p.texto) for p in lidas if p.texto]
    com_itens = [
        p.numero
        for p in lidas
        if p.fonte == "nativo" and p.numero not in grandes and _CABECALHO_ITENS.search(p.texto)
    ]
    tabelas = (
        _tabelas_do_pdf(conteudo, com_itens) if com_itens and total <= PAGINAS_TABELAS_MAX else []
    )
    partes, cortado = _limitar(
        Parte(parte=n, pagina=pagina, aba=None, linha=None, texto=texto)
        for n, (pagina, texto) in enumerate(textos, start=1)
    )
    return Documento(
        metodo="pdf",
        paginas=total,
        metadados=metadados,
        partes=partes,
        tabelas=tabelas,
        truncado=cortado or total > LIMITE_PAGINAS_PDF,
        paginas_lidas=limitar_paginas(lidas, LIMITE_CARACTERES),
        avisos=avisos,
    )


def _ler_texto(metodo: str, conteudo: bytes) -> Documento:
    partes, cortado = _limitar(
        Parte(parte=n, pagina=None, aba=None, linha=None, texto=texto)
        for n, texto in enumerate(_blocos(_decodificar(conteudo)), start=1)
    )
    return Documento(
        metodo=metodo, paginas=None, metadados={}, partes=partes, tabelas=[], truncado=cortado
    )


def _linhas_da_aba(linhas: Iterable[tuple]) -> tuple[list[tuple[int, str]], bool]:
    """Até 500 linhas com conteúdo, com o número da linha na aba; `True` se havia mais."""
    achadas: list[tuple[int, str]] = []
    vazias = 0
    for numero, celulas in enumerate(linhas, start=1):
        texto = _linha(celulas)
        if texto is None:
            vazias += 1
            if vazias >= LINHAS_VAZIAS_MAX:
                break
            continue
        vazias = 0
        if len(achadas) >= LIMITE_LINHAS_PLANILHA:
            return achadas, True
        achadas.append((numero, texto))
    return achadas, False


def _ler_xlsx(conteudo: bytes) -> Documento:
    from openpyxl import load_workbook

    try:
        livro = load_workbook(io.BytesIO(conteudo), read_only=True, data_only=True)
    except Exception as exc:
        raise ArquivoInvalido("Não consegui abrir a planilha XLSX.") from exc
    partes: list[Parte] = []
    cortado = False
    try:
        for aba in livro.worksheets:
            linhas, mais = _linhas_da_aba(aba.iter_rows(values_only=True))
            cortado = cortado or mais
            partes.extend(
                Parte(parte=0, pagina=None, aba=aba.title[:ABA_MAX], linha=n, texto=t)
                for n, t in linhas
            )
    finally:
        livro.close()
    return _montar_planilha("xlsx", partes, cortado)


def _ler_planilha_binaria(extensao: str, conteudo: bytes) -> Documento:
    from processamento.planilhas import abas

    partes: list[Parte] = []
    cortado = False
    with abas(extensao, conteudo) as lista:
        for titulo, linhas_da_aba in lista:
            linhas, mais = _linhas_da_aba(linhas_da_aba)
            cortado = cortado or mais
            partes.extend(
                Parte(parte=0, pagina=None, aba=titulo[:ABA_MAX], linha=n, texto=t)
                for n, t in linhas
            )
    return _montar_planilha(extensao.removeprefix("."), partes, cortado)


def _ler_csv(nome: str, conteudo: bytes) -> Documento:
    texto = _decodificar(conteudo)
    try:
        dialeto = csv.Sniffer().sniff(texto[:4096], delimiters=",;\t|")
    except csv.Error:
        dialeto = csv.excel
    linhas, mais = _linhas_da_aba(csv.reader(io.StringIO(texto), dialeto))
    aba = PurePath(nome).stem[:ABA_MAX]
    partes = [Parte(parte=0, pagina=None, aba=aba, linha=n, texto=t) for n, t in linhas]
    return _montar_planilha("csv", partes, mais)


def _montar_planilha(metodo: str, partes: list[Parte], cortado: bool) -> Documento:
    limitadas, excedeu = _limitar(partes)
    numeradas = [p.model_copy(update={"parte": n}) for n, p in enumerate(limitadas, start=1)]
    return Documento(
        metodo=metodo,
        paginas=None,
        metadados={},
        partes=numeradas,
        tabelas=[],
        truncado=cortado or excedeu,
    )


def ler_documento(nome: str, conteudo: bytes) -> Documento:
    """Devolve as partes do arquivo com a origem de cada uma. Nada é guardado."""
    extensao = validar_arquivo(nome, conteudo)
    if extensao == ".pdf":
        return _ler_pdf(conteudo)
    if extensao == ".xlsx":
        return _ler_xlsx(conteudo)
    if extensao in (".xls", ".xlsb"):
        return _ler_planilha_binaria(extensao, conteudo)
    if extensao == ".csv":
        return _ler_csv(nome, conteudo)
    return _ler_texto(extensao.removeprefix("."), conteudo)
