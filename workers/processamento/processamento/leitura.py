"""Leitura do arquivo anexado ao pedido do cliente.

Porte de `pedido.py`, do backend Python (removido). Tudo roda neste serviço: arquivos da BDR
não vão para serviços externos.
"""

import csv
import io
import logging
import os
import zipfile
from pathlib import PurePath

from processamento.ocr import Aviso, Pagina, completar_paginas, limitar_paginas

logger = logging.getLogger(__name__)

FORMATOS_ACEITOS = (".pdf", ".xlsx", ".xls", ".xlsb", ".csv", ".txt", ".md")
# 10 MB. `PROCESSAMENTO_TAMANHO_MAXIMO_MB` sobe o limite só onde o serviço atende a importação
# local do acervo: a API confere os 10 MB dos envios dos usuários por conta própria.
TAMANHO_MAXIMO_MB = int(os.environ.get("PROCESSAMENTO_TAMANHO_MAXIMO_MB", "10"))
TAMANHO_MAXIMO = TAMANHO_MAXIMO_MB * 1024 * 1024
LIMITE_CARACTERES = 20_000  # mesmo limite de pedido_texto no orçamento
LIMITE_LINHAS_PLANILHA = 500
LINHAS_VAZIAS_MAX = 1000  # para de ler a aba após tantas linhas vazias seguidas
TAMANHO_DESCOMPRIMIDO_MAXIMO = 100 * 1024 * 1024  # soma dos itens do zip do .xlsx/.xlsb
LIMITE_PAGINAS_PDF = 50


class ArquivoInvalido(Exception):  # noqa: N818
    """Entrada recusada: a API responde 422 com `detail` igual ao do legado."""

    status_code = 422
    mensagem = "Arquivo inválido"

    def __init__(self, mensagem: str | None = None) -> None:
        self.mensagem = mensagem or self.mensagem
        super().__init__(self.mensagem)


def _decodificar(conteudo: bytes) -> str:
    for codificacao in ("utf-8-sig", "cp1252"):
        try:
            return conteudo.decode(codificacao)
        except UnicodeDecodeError:
            continue
    raise ArquivoInvalido("Não consegui ler o texto do arquivo. Salve em UTF-8 e envie de novo.")


def _ler_pdf(conteudo: bytes) -> tuple[str, list[Pagina], list[Aviso]]:
    import pdfplumber

    try:
        with pdfplumber.open(io.BytesIO(conteudo)) as pdf:
            nativos = [
                (pagina.extract_text() or "").strip() for pagina in pdf.pages[:LIMITE_PAGINAS_PDF]
            ]
    except Exception as exc:  # pdfplumber levanta vários tipos para PDF corrompido
        raise ArquivoInvalido(
            "Não consegui abrir o PDF. Confira se o arquivo não está corrompido."
        ) from exc
    paginas, avisos = completar_paginas(conteudo, nativos)
    texto = "\n\n".join(p.texto.strip() for p in paginas if p.texto.strip())
    if not texto:
        tipos = {a.tipo for a in avisos}
        if "ocr_indisponivel" in tipos:
            raise ArquivoInvalido(
                "O PDF não tem texto selecionável e o OCR está indisponível agora. "
                "Tente de novo ou cole o texto do pedido."
            )
        if "pagina_ilegivel" in tipos:
            raise ArquivoInvalido(
                "Não consegui ler o PDF digitalizado (páginas ilegíveis). Cole o texto do pedido."
            )
        raise ArquivoInvalido(
            "O PDF não tem texto selecionável (parece digitalizado). Cole o texto do pedido."
        )
    return texto, limitar_paginas(paginas, LIMITE_CARACTERES), avisos


def _linha(celulas) -> str | None:
    valores = ["" if c is None else str(c).strip() for c in celulas]
    while valores and not valores[-1]:
        valores.pop()
    return " | ".join(valores) if any(valores) else None


def _linhas_da_aba(linhas_da_aba) -> list[str]:
    linhas = []
    vazias = 0
    for celulas in linhas_da_aba:
        linha = _linha(celulas)
        if linha is None:
            vazias += 1
            if vazias >= LINHAS_VAZIAS_MAX:
                break
            continue
        vazias = 0
        linhas.append(linha)
        if len(linhas) >= LIMITE_LINHAS_PLANILHA:
            break
    return linhas


def _texto_das_abas(abas) -> str:
    partes = []
    for titulo, linhas_da_aba in abas:
        linhas = _linhas_da_aba(linhas_da_aba)
        if linhas:
            partes.append(f"## Aba {titulo}\n" + "\n".join(linhas))
    return "\n\n".join(partes)


def _ler_xlsx(conteudo: bytes) -> str:
    from openpyxl import load_workbook

    try:
        livro = load_workbook(io.BytesIO(conteudo), read_only=True, data_only=True)
    except Exception as exc:
        raise ArquivoInvalido("Não consegui abrir a planilha XLSX.") from exc
    try:
        abas = ((aba.title, aba.iter_rows(values_only=True)) for aba in livro.worksheets)
        return _texto_das_abas(abas)
    finally:
        livro.close()


def _ler_planilha_binaria(extensao: str, conteudo: bytes) -> str:
    from processamento.planilhas import abas

    with abas(extensao, conteudo) as lista:
        return _texto_das_abas(lista)


def _ler_csv(conteudo: bytes) -> str:
    texto = _decodificar(conteudo)
    try:
        dialeto = csv.Sniffer().sniff(texto[:4096], delimiters=",;\t|")
    except csv.Error:
        dialeto = csv.excel
    linhas = []
    for celulas in csv.reader(io.StringIO(texto), dialeto):
        linha = _linha(celulas)
        if linha:
            linhas.append(linha)
        if len(linhas) >= LIMITE_LINHAS_PLANILHA:
            break
    return "\n".join(linhas)


def validar_arquivo(nome: str, conteudo: bytes) -> str:
    """Confere formato e tamanho e devolve a extensão em minúsculas, com o ponto."""
    extensao = PurePath(nome or "").suffix.lower()
    if extensao not in FORMATOS_ACEITOS:
        aceitos = ", ".join(f.removeprefix(".").upper() for f in FORMATOS_ACEITOS)
        raise ArquivoInvalido(f"Formato {extensao or 'desconhecido'} não aceito. Envie {aceitos}.")
    if len(conteudo) > TAMANHO_MAXIMO:
        raise ArquivoInvalido(
            f"Arquivo maior que {TAMANHO_MAXIMO_MB} MB. Envie um arquivo menor ou cole o texto."
        )
    if extensao in (".xlsx", ".xlsb"):
        _conferir_zip(conteudo)
    return extensao


def _conferir_zip(conteudo: bytes) -> None:
    try:
        with zipfile.ZipFile(io.BytesIO(conteudo)) as pacote:
            tamanho = sum(item.file_size for item in pacote.infolist())
    except (zipfile.BadZipFile, ValueError):
        return
    if tamanho > TAMANHO_DESCOMPRIMIDO_MAXIMO:
        raise ArquivoInvalido(
            "Planilha grande demais depois de descompactada. "
            "Envie um arquivo menor ou cole o texto."
        )


def ler_arquivo(nome: str, conteudo: bytes) -> str:
    """Devolve o texto do arquivo do pedido. Nada é guardado: o texto volta para o front."""
    return ler_pedido(nome, conteudo)[0]


def ler_pedido(nome: str, conteudo: bytes) -> tuple[str, list[Pagina] | None, list[Aviso]]:
    """Texto do pedido, páginas do PDF (`None` nos demais formatos) e avisos da leitura."""
    extensao = validar_arquivo(nome, conteudo)
    paginas: list[Pagina] | None = None
    avisos: list[Aviso] = []
    if extensao == ".pdf":
        texto, paginas, avisos = _ler_pdf(conteudo)
    elif extensao == ".xlsx":
        texto = _ler_xlsx(conteudo)
    elif extensao in (".xls", ".xlsb"):
        texto = _ler_planilha_binaria(extensao, conteudo)
    elif extensao == ".csv":
        texto = _ler_csv(conteudo)
    else:
        texto = _decodificar(conteudo)
    texto = texto.strip()
    if not texto:
        raise ArquivoInvalido("O arquivo está vazio.")
    return texto[:LIMITE_CARACTERES], paginas, avisos
