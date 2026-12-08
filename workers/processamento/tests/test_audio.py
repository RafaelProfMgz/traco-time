"""`POST /v1/audio/pcm` com amostras geradas pelo ffmpeg no próprio teste."""

import shutil
import subprocess

import pytest

from processamento.config import configuracao
from tests.conftest import pdf

pytestmark = pytest.mark.skipif(
    shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None,
    reason="ffmpeg/ffprobe não instalados nesta máquina (a imagem do worker traz o ffmpeg)",
)

CODIFICADORES = {"mp3": ["-c:a", "libmp3lame"], "m4a": ["-c:a", "aac"], "ogg": ["-c:a", "libopus"]}


def amostra(tmp_path, extensao: str, segundos: float = 1, fonte: str = "sine=frequency=440"):
    saida = tmp_path / f"amostra.{extensao}"
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi",
            "-i", f"{fonte}:duration={segundos}", *CODIFICADORES[extensao], "-y", str(saida),
        ],
        check=True,
    )  # fmt: skip
    return saida.read_bytes()


def enviar(client, nome, conteudo):
    return client.post("/v1/audio/pcm", files={"arquivo": (nome, conteudo, "audio/mpeg")})


@pytest.mark.parametrize("extensao", ["mp3", "m4a", "ogg"])
def test_converte_para_pcm_16khz_mono(client, tmp_path, extensao):
    resposta = enviar(client, f"voz.{extensao}", amostra(tmp_path, extensao))

    assert resposta.status_code == 200
    assert resposta.headers["content-type"] == "application/octet-stream"
    segundos = float(resposta.headers["x-duracao-segundos"])
    assert 0.9 <= segundos <= 1.2
    assert len(resposta.content) == pytest.approx(16_000 * 2 * segundos, abs=32)
    assert len(resposta.content) % 2 == 0


def test_extensao_nao_importa_so_o_conteudo(client, tmp_path):
    resposta = enviar(client, "voz.bin", amostra(tmp_path, "ogg"))
    assert resposta.status_code == 200


@pytest.mark.parametrize(
    "conteudo", [b"isto nao e audio", pdf([["Memorial"]])], ids=["texto", "pdf"]
)
def test_nao_audio_com_extensao_mp3_e_recusado(client, conteudo):
    resposta = enviar(client, "voz.mp3", conteudo)
    assert resposta.status_code == 422
    assert resposta.json() == {"detail": "Formato de áudio não aceito. Envie MP3, M4A ou OGG/Opus."}


def test_audio_longo_e_recusado(client, tmp_path, monkeypatch):
    monkeypatch.setenv("AUDIO_MAX_SEGUNDOS", "2")
    configuracao.cache_clear()
    resposta = enviar(client, "longo.mp3", amostra(tmp_path, "mp3", segundos=4))
    assert resposta.status_code == 422
    assert resposta.json() == {"detail": "Áudio acima de 2 segundos. Envie um trecho menor."}


def test_silencio_e_recusado(client, tmp_path):
    conteudo = amostra(tmp_path, "m4a", fonte="anullsrc=r=16000:cl=mono")
    resposta = enviar(client, "mudo.m4a", conteudo)
    assert resposta.status_code == 422
    assert resposta.json() == {"detail": "Não há som no áudio enviado."}
