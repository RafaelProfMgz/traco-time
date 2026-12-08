"""Páginas do PDF com a fonte do texto e OCR opcional nas páginas sem texto nativo útil.

`OCR_PROVEDOR=desligado` (padrão) não chama nada pago: cada página sem texto vira aviso
`ocr_desligado`. `textract` manda a página renderizada em imagem ao Amazon Textract
(DetectDocumentText síncrono), com teto de páginas e de tempo por documento. Falha do provedor vira
aviso `ocr_indisponivel`, nunca texto vazio sem explicação.
"""

import io
import logging
import time
from typing import Any, Literal

from pydantic import BaseModel

from processamento.config import Configuracao, configuracao

logger = logging.getLogger(__name__)

MIN_CARACTERES_NATIVOS = 10  # letras e dígitos; abaixo disso a página é tratada como imagem
LADO_MAXIMO_PX = 4000  # Textract aceita até 10.000 px; plantas grandes descem para este lado
ESCALA = 200 / 72  # 200 dpi
LINHAS_DUPLICADAS_MIN = 3
FRACAO_DUPLICADA = 0.8

TipoAviso = Literal["pagina_ilegivel", "ocr_desligado", "ocr_indisponivel", "tabela_duplicada"]


class Pagina(BaseModel):
    numero: int
    texto: str
    fonte: Literal["nativo", "ocr"]
    confianca: float | None


class Aviso(BaseModel):
    tipo: TipoAviso
    pagina: int | None
    mensagem: str


def _util(texto: str) -> bool:
    return sum(c.isalnum() for c in texto) >= MIN_CARACTERES_NATIVOS


def _normalizar(linha: str) -> str:
    return " ".join(linha.lower().split())


def completar_paginas(conteudo: bytes, nativos: list[str]) -> tuple[list[Pagina], list[Aviso]]:
    """Uma `Pagina` por item de `nativos` (texto nativo de cada página, na ordem)."""
    paginas = [
        Pagina(numero=n, texto=texto, fonte="nativo", confianca=None)
        for n, texto in enumerate(nativos, start=1)
    ]
    faltam = [p.numero for p in paginas if not _util(p.texto)]
    if not faltam:
        return paginas, []
    cfg = configuracao()
    if cfg.ocr_provedor == "desligado":
        return paginas, [
            Aviso(
                tipo="ocr_desligado",
                pagina=n,
                mensagem="Página sem texto selecionável e OCR desligado: confira o original.",
            )
            for n in faltam
        ]
    return paginas, _ocr_textract(conteudo, paginas, faltam, cfg)


def _cliente_textract(cfg: Configuracao) -> Any:
    import boto3
    from botocore.config import Config

    if not cfg.aws_region:
        raise RuntimeError("AWS_REGION ausente")
    return boto3.client(
        "textract",
        region_name=cfg.aws_region,
        config=Config(
            connect_timeout=5,
            read_timeout=cfg.ocr_tempo_limite_segundos,
            retries={"max_attempts": 2, "mode": "standard"},
        ),
    )


def _imagem_da_pagina(pdf: Any, numero: int) -> bytes:
    pagina = pdf[numero - 1]
    try:
        largura, altura = pagina.get_size()
        escala = min(ESCALA, LADO_MAXIMO_PX / max(largura, altura, 1))
        imagem = pagina.render(scale=escala, grayscale=True).to_pil()
    finally:
        pagina.close()
    saida = io.BytesIO()
    imagem.save(saida, format="JPEG", quality=85)
    return saida.getvalue()


def _ler_resposta(resposta: dict[str, Any]) -> tuple[str, float | None]:
    blocos = resposta.get("Blocks") or []
    linhas = [b.get("Text", "") for b in blocos if b.get("BlockType") == "LINE"]
    confiancas = [float(b["Confidence"]) for b in blocos if b.get("BlockType") == "WORD"]
    texto = "\n".join(linha for linha in linhas if linha.strip())
    if not confiancas:
        return texto, None
    return texto, round(sum(confiancas) / len(confiancas) / 100, 4)


def _duplicada(texto: str, nativo: str) -> bool:
    """`True` se quase todas as linhas do OCR já aparecem no texto nativo de outras páginas."""
    linhas = [n for n in map(_normalizar, texto.splitlines()) if len(n) >= 4]
    if len(linhas) < LINHAS_DUPLICADAS_MIN or not nativo:
        return False
    repetidas = sum(linha in nativo for linha in linhas)
    return repetidas / len(linhas) >= FRACAO_DUPLICADA


def _ocr_textract(
    conteudo: bytes, paginas: list[Pagina], faltam: list[int], cfg: Configuracao
) -> list[Aviso]:
    import pypdfium2 as pdfium

    avisos: list[Aviso] = []

    def indisponivel(numero: int, mensagem: str) -> None:
        avisos.append(Aviso(tipo="ocr_indisponivel", pagina=numero, mensagem=mensagem))

    nativo = _normalizar(" ".join(p.texto for p in paginas if p.numero not in faltam))
    inicio = time.monotonic()
    falha: str | None = None
    cliente = None
    try:
        pdf = pdfium.PdfDocument(conteudo)
    except Exception:  # o leitor nativo já abriu o arquivo; aqui só falha o renderizador
        for numero in faltam:
            indisponivel(numero, "Não consegui renderizar a página para o OCR.")
        return avisos
    try:
        for posicao, numero in enumerate(faltam):
            if posicao >= cfg.ocr_max_paginas:
                indisponivel(numero, f"Acima do limite de {cfg.ocr_max_paginas} páginas com OCR.")
                continue
            if falha is None and time.monotonic() - inicio >= cfg.ocr_tempo_limite_segundos:
                falha = "Tempo limite do OCR esgotado: a página ficou sem texto."
            if falha is not None:
                indisponivel(numero, falha)
                continue
            try:
                imagem = _imagem_da_pagina(pdf, numero)
                cliente = cliente or _cliente_textract(cfg)
                resposta = cliente.detect_document_text(Document={"Bytes": imagem})
            except Exception as exc:  # botocore, credencial, rede ou renderização
                logger.warning("OCR indisponível na página %d: %s", numero, type(exc).__name__)
                falha = "OCR indisponível no momento: a página ficou sem texto."
                indisponivel(numero, falha)
                continue
            texto, confianca = _ler_resposta(resposta)
            vazia = Pagina(numero=numero, texto="", fonte="ocr", confianca=confianca)
            if confianca is None or confianca < cfg.ocr_confianca_min or not texto:
                paginas[numero - 1] = vazia
                lida = (
                    "sem texto reconhecido" if confianca is None else f"confiança {confianca:.0%}"
                )
                avisos.append(
                    Aviso(
                        tipo="pagina_ilegivel",
                        pagina=numero,
                        mensagem=f"Página ilegível ({lida}): confira o original.",
                    )
                )
                continue
            if _duplicada(texto, nativo):
                paginas[numero - 1] = vazia
                avisos.append(
                    Aviso(
                        tipo="tabela_duplicada",
                        pagina=numero,
                        mensagem="O conteúdo da imagem já aparece como texto em outra página.",
                    )
                )
                continue
            paginas[numero - 1] = Pagina(
                numero=numero, texto=texto, fonte="ocr", confianca=confianca
            )
    finally:
        pdf.close()
    return avisos


def limitar_paginas(paginas: list[Pagina], limite: int) -> list[Pagina]:
    """Corta o texto das páginas para a soma caber em `limite` caracteres."""
    restante = limite
    cortadas = []
    for pagina in paginas:
        texto = pagina.texto[: max(restante, 0)]
        restante -= len(texto)
        cortadas.append(
            pagina if texto == pagina.texto else pagina.model_copy(update={"texto": texto})
        )
    return cortadas
