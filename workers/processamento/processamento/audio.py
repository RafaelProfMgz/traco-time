"""Conversão do áudio enviado (MP3, M4A/AAC, OGG/Opus) para PCM 16 kHz mono s16le.

`POST /v1/audio/pcm`. O formato é conferido pelo conteúdo (assinatura e `ffprobe`), nunca pela
extensão. O `ffmpeg` roda sem shell, com tempo limite, sobre um arquivo temporário apagado ao fim.
"""

import json
import shutil
import subprocess  # noqa: S404
import sys
import tempfile
from array import array
from pathlib import Path

from processamento.config import configuracao
from processamento.leitura import TAMANHO_MAXIMO, ArquivoInvalido

TAXA = 16_000
BYTES_POR_SEGUNDO = TAXA * 2  # mono, 16 bits
TEMPO_LIMITE_SEGUNDOS = 60
AMPLITUDE_MINIMA = 64  # de 32.767; abaixo disso o áudio é silêncio
CODECS = {"mp3": {"mp3"}, "mp4": {"aac"}, "ogg": {"opus", "vorbis"}}
FORMATO_INVALIDO = "Formato de áudio não aceito. Envie MP3, M4A ou OGG/Opus."
SO_ARQUIVO_LOCAL = ["-protocol_whitelist", "file"]


class ConversorIndisponivel(Exception):  # noqa: N818
    """`ffmpeg` ausente ou travado: falha do serviço (503), não do arquivo."""


def _container(conteudo: bytes) -> str | None:
    if conteudo[:4] == b"OggS":
        return "ogg"
    if conteudo[4:8] == b"ftyp":
        return "mp4"
    sincronia = len(conteudo) > 1 and conteudo[0] == 0xFF and conteudo[1] & 0xE0 == 0xE0
    if conteudo[:3] == b"ID3" or sincronia:
        return "mp3"
    return None


def _executar(comando: list[str]) -> bytes:
    if shutil.which(comando[0]) is None:
        raise ConversorIndisponivel(f"{comando[0]} não instalado")
    try:
        resultado = subprocess.run(  # noqa: S603
            comando, capture_output=True, timeout=TEMPO_LIMITE_SEGUNDOS, check=False
        )
    except subprocess.TimeoutExpired as exc:
        raise ConversorIndisponivel("tempo esgotado na conversão do áudio") from exc
    if resultado.returncode != 0:
        raise ArquivoInvalido(FORMATO_INVALIDO)
    return resultado.stdout


def _sondar(caminho: Path) -> tuple[str, float | None]:
    saida = _executar(
        [
            "ffprobe", "-v", "error", *SO_ARQUIVO_LOCAL, "-select_streams", "a:0",
            "-show_entries", "stream=codec_name:format=duration",
            "-of", "json", str(caminho),
        ]
    )  # fmt: skip
    try:
        dados = json.loads(saida)
        codec = dados["streams"][0]["codec_name"]
    except (ValueError, KeyError, IndexError) as exc:
        raise ArquivoInvalido(FORMATO_INVALIDO) from exc
    try:
        duracao = float(dados["format"]["duration"])
    except (KeyError, TypeError, ValueError):
        duracao = None
    return codec, duracao


def _tem_som(pcm: bytes) -> bool:
    amostras = array("h", pcm[: len(pcm) - len(pcm) % 2])
    if sys.byteorder == "big":
        amostras.byteswap()
    return any(abs(a) >= AMPLITUDE_MINIMA for a in amostras)


def converter(conteudo: bytes) -> tuple[bytes, float]:
    """PCM s16le 16 kHz mono e a duração em segundos."""
    if len(conteudo) > TAMANHO_MAXIMO:
        raise ArquivoInvalido("Áudio maior que 10 MB. Envie um arquivo menor.")
    container = _container(conteudo)
    if container is None:
        raise ArquivoInvalido(FORMATO_INVALIDO)
    maximo = configuracao().audio_max_segundos
    longo = f"Áudio acima de {maximo} segundos. Envie um trecho menor."
    with tempfile.TemporaryDirectory(prefix="audio-") as pasta:
        caminho = Path(pasta) / "entrada"
        caminho.write_bytes(conteudo)
        codec, duracao = _sondar(caminho)
        if codec not in CODECS[container]:
            raise ArquivoInvalido(FORMATO_INVALIDO)
        if duracao is not None and duracao > maximo:
            raise ArquivoInvalido(longo)
        pcm = _executar(
            [
                "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", *SO_ARQUIVO_LOCAL,
                "-i", str(caminho), "-t", str(maximo + 1), "-map", "0:a:0", "-vn",
                "-ac", "1", "-ar", str(TAXA), "-f", "s16le", "-acodec", "pcm_s16le", "pipe:1",
            ]
        )  # fmt: skip
    segundos = len(pcm) / BYTES_POR_SEGUNDO
    if segundos > maximo:
        raise ArquivoInvalido(longo)
    if not pcm or not _tem_som(pcm):
        raise ArquivoInvalido("Não há som no áudio enviado.")
    return pcm, round(segundos, 3)
