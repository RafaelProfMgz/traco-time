"""Páginas e OCR opcional. O Textract é sempre um dublê com resposta gravada."""

import pytest
from botocore.exceptions import EndpointConnectionError

from processamento import ocr
from processamento.config import configuracao
from tests.conftest import pdf

NATIVA = ["Memorial descritivo do armazém", "Área construída de 4.800 m²"]
MISTO = [NATIVA, []]  # a segunda página não tem texto: faz as vezes da digitalizada


def resposta_textract(linhas: list[str], confianca: float) -> dict:
    """Formato de `DetectDocumentText`: blocos PAGE, LINE e WORD com confiança de 0 a 100."""
    blocos: list[dict] = [{"BlockType": "PAGE"}]
    for linha in linhas:
        blocos.append({"BlockType": "LINE", "Text": linha, "Confidence": confianca})
        blocos.extend(
            {"BlockType": "WORD", "Text": palavra, "Confidence": confianca}
            for palavra in linha.split()
        )
    return {"DocumentMetadata": {"Pages": 1}, "Blocks": blocos}


class TextractFalso:
    def __init__(self, resposta: dict | None = None, erro: Exception | None = None):
        self.resposta = resposta
        self.erro = erro
        self.imagens: list[bytes] = []

    def detect_document_text(self, Document):  # noqa: N803
        self.imagens.append(Document["Bytes"])
        if self.erro:
            raise self.erro
        return self.resposta


@pytest.fixture
def textract(monkeypatch):
    def ligar(falso: TextractFalso, **variaveis: str) -> TextractFalso:
        monkeypatch.setenv("OCR_PROVEDOR", "textract")
        monkeypatch.setenv("AWS_REGION", "us-east-1")
        for nome, valor in variaveis.items():
            monkeypatch.setenv(nome, valor)
        configuracao.cache_clear()
        monkeypatch.setattr(ocr, "_cliente_textract", lambda cfg: falso)
        return falso

    return ligar


def enviar(client, rota, nome, conteudo):
    return client.post(rota, files={"arquivo": (nome, conteudo, "application/octet-stream")})


def test_pdf_misto_com_ocr_desligado_nao_chama_o_provedor(client, monkeypatch):
    def proibido(cfg):
        raise AssertionError("OCR desligado não pode chamar o provedor")

    monkeypatch.setattr(ocr, "_cliente_textract", proibido)
    corpo = enviar(client, "/v1/texto", "misto.pdf", pdf(MISTO)).json()

    assert corpo["texto"] == "\n".join(NATIVA)
    assert corpo["paginas"] == [
        {"numero": 1, "texto": "\n".join(NATIVA), "fonte": "nativo", "confianca": None},
        {"numero": 2, "texto": "", "fonte": "nativo", "confianca": None},
    ]
    assert [(a["tipo"], a["pagina"]) for a in corpo["avisos"]] == [("ocr_desligado", 2)]


def test_pdf_misto_com_textract_le_so_a_pagina_sem_texto(client, textract):
    falso = textract(TextractFalso(resposta_textract(["Silo de 60 mil t", "Fundação rasa"], 97.5)))
    corpo = enviar(client, "/v1/texto", "misto.pdf", pdf(MISTO)).json()

    assert len(falso.imagens) == 1
    assert falso.imagens[0][:2] == b"\xff\xd8"  # JPEG da página renderizada
    assert corpo["texto"] == "\n".join(NATIVA) + "\n\nSilo de 60 mil t\nFundação rasa"
    assert corpo["paginas"][0]["fonte"] == "nativo"
    assert corpo["paginas"][1] == {
        "numero": 2,
        "texto": "Silo de 60 mil t\nFundação rasa",
        "fonte": "ocr",
        "confianca": 0.975,
    }
    assert corpo["avisos"] == []


def test_documento_com_textract_inclui_a_pagina_lida_nas_partes(client, textract):
    textract(TextractFalso(resposta_textract(["Silo de 60 mil t"], 95)))
    corpo = enviar(client, "/v1/documento", "misto.pdf", pdf(MISTO)).json()

    assert corpo["paginas"] == 2
    assert [p["pagina"] for p in corpo["partes"]] == [1, 2]
    assert corpo["partes"][1]["texto"] == "Silo de 60 mil t"
    assert [p["fonte"] for p in corpo["paginas_lidas"]] == ["nativo", "ocr"]
    assert corpo["paginas_lidas"][1]["confianca"] == 0.95


def test_pagina_ilegivel_vira_aviso_e_nao_entra_no_texto(client, textract):
    textract(TextractFalso(resposta_textract(["S1l0 d3 6O m1l"], 41)))
    corpo = enviar(client, "/v1/texto", "misto.pdf", pdf(MISTO)).json()

    assert corpo["texto"] == "\n".join(NATIVA)
    assert corpo["paginas"][1] == {"numero": 2, "texto": "", "fonte": "ocr", "confianca": 0.41}
    assert [(a["tipo"], a["pagina"]) for a in corpo["avisos"]] == [("pagina_ilegivel", 2)]


def test_so_paginas_ilegiveis_recusa_com_mensagem(client, textract):
    textract(TextractFalso(resposta_textract(["???"], 30)))
    resposta = enviar(client, "/v1/texto", "digitalizado.pdf", pdf([[]]))
    assert resposta.status_code == 422
    assert "ilegíveis" in resposta.json()["detail"]


def test_textract_fora_do_ar_vira_aviso_e_para_de_chamar(client, textract):
    falso = textract(TextractFalso(erro=EndpointConnectionError(endpoint_url="https://x")))
    corpo = enviar(client, "/v1/documento", "d.pdf", pdf([NATIVA, [], []])).json()

    assert len(falso.imagens) == 1
    assert [(a["tipo"], a["pagina"]) for a in corpo["avisos"]] == [
        ("ocr_indisponivel", 2),
        ("ocr_indisponivel", 3),
    ]
    assert [p["pagina"] for p in corpo["partes"]] == [1]


def test_textract_fora_do_ar_em_pdf_so_digitalizado_recusa_no_texto(client, textract):
    textract(TextractFalso(erro=EndpointConnectionError(endpoint_url="https://x")))
    resposta = enviar(client, "/v1/texto", "d.pdf", pdf([[]]))
    assert resposta.status_code == 422
    assert "OCR está indisponível" in resposta.json()["detail"]


def test_tabela_que_ja_esta_no_texto_nao_duplica(client, textract):
    tabela = ["Descrição Unid. Qtd", "Concreto fck 30 m³ 120,50", "Aço CA-50 kg 1.234"]
    textract(TextractFalso(resposta_textract(tabela, 99)))
    corpo = enviar(client, "/v1/texto", "t.pdf", pdf([tabela, []])).json()

    assert corpo["texto"] == "\n".join(tabela)
    assert corpo["paginas"][1]["texto"] == ""
    assert [(a["tipo"], a["pagina"]) for a in corpo["avisos"]] == [("tabela_duplicada", 2)]


def test_limite_de_paginas_com_ocr(client, textract):
    falso = textract(TextractFalso(resposta_textract(["Pilar P1 20x40"], 99)), OCR_MAX_PAGINAS="1")
    corpo = enviar(client, "/v1/texto", "d.pdf", pdf([[], []])).json()

    assert len(falso.imagens) == 1
    assert corpo["texto"] == "Pilar P1 20x40"
    assert [(a["tipo"], a["pagina"]) for a in corpo["avisos"]] == [("ocr_indisponivel", 2)]


def test_csv_nao_tem_paginas(client):
    corpo = enviar(client, "/v1/texto", "i.csv", b"a;b\n1;2\n").json()
    assert corpo["paginas"] is None
    assert corpo["avisos"] == []
    documento = enviar(client, "/v1/documento", "i.csv", b"a;b\n1;2\n").json()
    assert documento["paginas_lidas"] is None
    assert documento["avisos"] == []


def test_padrao_e_ocr_desligado():
    cfg = configuracao()
    assert cfg.ocr_provedor == "desligado"
    assert cfg.ocr_max_paginas == 20
    assert cfg.ocr_confianca_min == 0.8
