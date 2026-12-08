"""Toda chamada ao ffmpeg/ffprobe só abre arquivo local (`-protocol_whitelist file`)."""

import json
from array import array

from processamento import audio


def test_ffprobe_e_ffmpeg_so_aceitam_arquivo_local(monkeypatch):
    comandos: list[list[str]] = []

    def executar(comando):
        comandos.append(comando)
        if comando[0] == "ffprobe":
            return json.dumps(
                {"streams": [{"codec_name": "mp3"}], "format": {"duration": "1.0"}}
            ).encode()
        return array("h", [1000] * audio.TAXA).tobytes()

    monkeypatch.setattr(audio, "_executar", executar)

    audio.converter(b"ID3" + bytes(64))

    assert [c[0] for c in comandos] == ["ffprobe", "ffmpeg"]
    for comando in comandos:
        posicao = comando.index("-protocol_whitelist")
        assert comando[posicao + 1] == "file"
    ffmpeg = comandos[1]
    assert ffmpeg.index("-protocol_whitelist") < ffmpeg.index("-i")
