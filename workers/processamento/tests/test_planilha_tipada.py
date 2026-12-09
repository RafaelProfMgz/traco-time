"""`/v1/planilha`: células tipadas de `.xls` e `.xlsb` com aba e linha de origem."""

from datetime import datetime

import pytest

from processamento import planilha_tipada
from tests.conftest import xls, xlsb, xlsx

ABAS = {
    "Pedido": [["Área", 4800], [None, None], ["Capacidade", "60 mil t", 1.5]],
    "Vazia": [[None, None]],
    "Itens": [["Concreto", 1.5, "m³"], [None], [None], ["Aço", 3, "kg", None]],
}
ESPERADO = [
    {
        "nome": "Pedido",
        "linhas": [
            {"linha": 1, "celulas": ["Área", {"tipo": "int", "texto": "4800"}]},
            {"linha": 3, "celulas": ["Capacidade", "60 mil t", {"tipo": "float", "valor": 1.5}]},
        ],
    },
    {"nome": "Vazia", "linhas": []},
    {
        "nome": "Itens",
        "linhas": [
            {"linha": 1, "celulas": ["Concreto", {"tipo": "float", "valor": 1.5}, "m³"]},
            {"linha": 4, "celulas": ["Aço", {"tipo": "int", "texto": "3"}, "kg"]},
        ],
    },
]


def enviar(client, nome, conteudo):
    return client.post("/v1/planilha", files={"arquivo": (nome, conteudo)})


@pytest.mark.parametrize(("extensao", "gerar"), [("xls", xls), ("xlsb", xlsb)])
def test_celulas_tipadas_com_linha_original(client, extensao, gerar):
    corpo = enviar(client, f"p.{extensao}", gerar(ABAS)).json()
    assert corpo == {"metodo": extensao, "abas": ESPERADO, "truncado": False}


def test_data_do_xls_vira_iso(client):
    abas = {"A": [["Emissão", datetime(2024, 3, 5, 14, 30)]]}
    corpo = enviar(client, "d.xls", xls(abas)).json()
    assert corpo["abas"][0]["linhas"][0]["celulas"][1] == {
        "tipo": "data",
        "iso": "2024-03-05T14:30:00",
    }


def test_booleano_e_vazio():
    assert planilha_tipada.celula(True) is True
    assert planilha_tipada.celula("") is None
    assert planilha_tipada.celula(None) is None


def test_acima_do_limite_de_celulas_marca_truncado(client, monkeypatch):
    monkeypatch.setattr(planilha_tipada, "CELULAS_MAX", 3)
    corpo = enviar(client, "p.xls", xls(ABAS)).json()
    assert corpo["truncado"] is True


def test_outro_formato_e_recusado(client):
    resposta = enviar(client, "p.xlsx", xlsx(ABAS))
    assert resposta.status_code == 422
