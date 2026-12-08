import tomllib
from pathlib import Path

import pytest

from processamento import leitura, main, ocr
from tests.conftest import pdf, xlsx


def enviar_arquivo(client, nome, conteudo, campo="arquivo"):
    return client.post("/v1/texto", files={campo: (nome, conteudo, "application/octet-stream")})


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_texto_de_txt_csv_xlsx_e_pdf(client):
    sem_paginas = {"paginas": None, "avisos": []}
    assert enviar_arquivo(client, "p.txt", "Silo de 700 m²".encode()).json() == {
        "texto": "Silo de 700 m²",
        **sem_paginas,
    }
    assert enviar_arquivo(client, "i.csv", b"a;b\n1;2\n").json() == {
        "texto": "a | b\n1 | 2",
        **sem_paginas,
    }
    planilha = xlsx({"Pedido": [["Área", 4800], ["Capacidade", "60 mil t"]]})
    assert enviar_arquivo(client, "p.xlsx", planilha).json() == {
        "texto": "## Aba Pedido\nÁrea | 4800\nCapacidade | 60 mil t",
        **sem_paginas,
    }
    resposta = enviar_arquivo(client, "p.pdf", pdf([["Armazém graneleiro"]]))
    assert resposta.status_code == 200
    assert resposta.json() == {
        "texto": "Armazém graneleiro",
        "paginas": [
            {"numero": 1, "texto": "Armazém graneleiro", "fonte": "nativo", "confianca": None}
        ],
        "avisos": [],
    }


@pytest.mark.parametrize(
    ("nome", "conteudo", "mensagem"),
    [
        ("p.docx", b"x", "Formato .docx não aceito. Envie PDF, XLSX, XLS, XLSB, CSV, TXT, MD."),
        ("vazio.txt", b"  ", "O arquivo está vazio."),
        (
            "g.txt",
            b"x" * (leitura.TAMANHO_MAXIMO + 1),
            "Arquivo maior que 10 MB. Envie um arquivo menor ou cole o texto.",
        ),
        (
            "r.pdf",
            b"nao e pdf",
            "Não consegui abrir o PDF. Confira se o arquivo não está corrompido.",
        ),
    ],
)
def test_arquivo_recusado_devolve_422_com_detail_texto(client, nome, conteudo, mensagem):
    resposta = enviar_arquivo(client, nome, conteudo)
    assert resposta.status_code == 422
    assert resposta.json() == {"detail": mensagem}


def test_campo_ausente_devolve_422_em_lista_sem_input(client):
    resposta = enviar_arquivo(client, "p.txt", b"x", campo="outro")
    assert resposta.status_code == 422
    assert resposta.json() == {
        "detail": [{"type": "missing", "loc": ["body", "arquivo"], "msg": "Field required"}]
    }


def test_corpo_acima_do_limite_devolve_413(client, monkeypatch):
    monkeypatch.setenv("PROCESSAMENTO_MAX_CORPO_BYTES", "1000")
    resposta = enviar_arquivo(client, "p.txt", b"x" * 2000)
    assert resposta.status_code == 413


def test_servico_nao_tem_acesso_a_banco_firebase_ou_s3():
    projeto = tomllib.loads((Path(__file__).parents[1] / "pyproject.toml").read_text())
    dependencias = " ".join(projeto["project"]["dependencies"]).lower()
    for proibido in ("psycopg", "sqlalchemy", "asyncpg", "firebase", "google-cloud"):
        assert proibido not in dependencias
    codigo = Path(main.__file__).read_text() + Path(leitura.__file__).read_text()
    for proibido in ("boto3", "psycopg", "sqlalchemy", "firebase_admin"):
        assert proibido not in codigo
    # O boto3 só existe para o Textract (OCR opcional), num único ponto.
    codigo_ocr = Path(ocr.__file__).read_text()
    assert codigo_ocr.count("boto3.client(") == 1
    assert 'boto3.client(\n        "textract",' in codigo_ocr
    assert "s3" not in codigo_ocr.lower().replace("boto3", "")
