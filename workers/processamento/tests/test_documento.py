"""`POST /v1/documento` contra a saída do legado (`extrair_textos` e `importar_obra`)."""

import io

import pytest
from openpyxl import load_workbook

from processamento import documento, leitura
from tests.conftest import pdf, xlsx
from tests.legado import extracao_legada as legado

TABELA = [
    ["Descrição", "Unid.", "Qtd"],
    ["Concreto fck 30", "m³", "120,50"],
    ["", "", ""],
    ["Aço CA-50", "kg", "1.234"],
]

PAGINAS = [
    ["Memorial descritivo", "Armazém graneleiro de 4.800 m²"],
    ["Planilha de itens", "Descrição, unidade e quantidade"],
    [],
    ["Última página", "Capacidade de 60.000 sacas"],
]
INFO = {"Title": "Memorial fictício", "Author": "Autor de teste", "Producer": "teste"}


def enviar(client, nome, conteudo):
    return client.post("/v1/documento", files={"arquivo": (nome, conteudo, "application/x-any")})


def pdf_de_teste() -> bytes:
    return pdf(PAGINAS, tabelas={1: TABELA}, info=INFO)


def normalizar_celulas(celulas):
    """Aplica ao texto cru da resposta a mesma conversão que o legado faz ao gravar."""
    return tuple(legado.celula_br(c) for c in celulas)


def test_pdf_igual_ao_legado(client, tmp_path):
    arquivo = tmp_path / "memorial.pdf"
    arquivo.write_bytes(pdf_de_teste())
    esperado = legado.ler_pdf(arquivo)

    resposta = enviar(client, "memorial.pdf", arquivo.read_bytes())

    assert resposta.status_code == 200
    corpo = resposta.json()
    assert corpo["metodo"] == esperado.metodo == "pdf"
    assert corpo["paginas"] == esperado.paginas == 4
    assert corpo["metadados"] == esperado.metadados
    assert corpo["metadados"]["title"] == "Memorial fictício"
    assert [(p["pagina"], p["texto"]) for p in corpo["partes"]] == esperado.partes
    assert [p["pagina"] for p in corpo["partes"]] == [1, 2, 4]
    assert [p["parte"] for p in corpo["partes"]] == [1, 2, 3]
    assert all(p["aba"] is None and p["linha"] is None for p in corpo["partes"])
    atuais = [
        (
            t["rotulo"],
            [(linha["linha"], normalizar_celulas(linha["celulas"])) for linha in t["linhas"]],
        )
        for t in corpo["tabelas"]
    ]
    assert atuais == [
        (rotulo, [(n, tuple(v)) for n, v in linhas]) for rotulo, linhas in esperado.tabelas
    ]
    assert [(t["pagina"], t["indice"]) for t in corpo["tabelas"]] == [(2, 1)]
    assert corpo["truncado"] is False


def test_pdf_tabela_guarda_numero_original_da_linha_e_celula_vazia_como_null(client):
    corpo = enviar(client, "m.pdf", pdf_de_teste()).json()
    linhas = corpo["tabelas"][0]["linhas"]
    assert [linha["linha"] for linha in linhas] == [1, 2, 4]
    assert linhas[1]["celulas"] == ["Concreto fck 30", "m³", "120,50"]
    assert linhas[2]["celulas"] == ["Aço CA-50", "kg", "1.234"]


def test_pdf_sem_cabecalho_de_itens_nao_tem_tabelas(client):
    corpo = enviar(client, "m.pdf", pdf([["Texto corrido"], ["Outra página"]])).json()
    assert corpo["tabelas"] == []
    assert [p["pagina"] for p in corpo["partes"]] == [1, 2]


def test_pdf_sem_texto_devolve_partes_vazias_com_as_paginas(client):
    corpo = enviar(client, "digitalizado.pdf", pdf([[], []])).json()
    assert corpo["partes"] == []
    assert corpo["paginas"] == 2
    assert corpo["truncado"] is False


def test_pdf_de_ate_500_paginas_e_lido_inteiro(client):
    corpo = enviar(client, "muitas.pdf", pdf([[f"p{i}"] for i in range(1, 61)])).json()
    assert corpo["paginas"] == 60
    assert [p["pagina"] for p in corpo["partes"]] == list(range(1, 61))
    assert corpo["truncado"] is False


def test_pdf_acima_do_limite_de_paginas_le_o_limite_e_marca_truncado(client, monkeypatch):
    monkeypatch.setattr(documento, "LIMITE_PAGINAS_PDF", 5)
    corpo = enviar(client, "muitas.pdf", pdf([[f"p{i}"] for i in range(1, 8)])).json()
    assert corpo["paginas"] == 7
    assert [p["pagina"] for p in corpo["partes"]] == [1, 2, 3, 4, 5]
    assert corpo["truncado"] is True


def test_pdf_acima_de_30_paginas_nao_busca_tabelas(client):
    paginas = [["Descrição unidade quantidade"]] + [[f"p{i}"] for i in range(2, 32)]
    corpo = enviar(client, "longo.pdf", pdf(paginas, tabelas={0: TABELA})).json()
    assert corpo["paginas"] == 31
    assert corpo["tabelas"] == []


def test_pdf_prancha_maior_que_a3_le_texto_sem_buscar_tabelas(client, monkeypatch):
    # A página de teste passa a contar como prancha.
    monkeypatch.setattr(documento, "AREA_TABELAS_MAX", 100 * 100)
    corpo = enviar(client, "prancha.pdf", pdf_de_teste()).json()
    assert corpo["tabelas"] == []
    assert corpo["partes"]


def test_texto_acima_de_20000_caracteres_nao_corta(client):
    paginas = [[chr(97 + i) * 90] * 40 for i in range(8)]
    corpo = enviar(client, "grande.pdf", pdf(paginas)).json()
    assert sum(len(p["texto"]) for p in corpo["partes"]) > leitura.LIMITE_CARACTERES
    assert corpo["truncado"] is False
    assert [p["pagina"] for p in corpo["partes"]] == [1, 2, 3, 4, 5, 6, 7, 8]


def test_texto_acima_do_limite_do_documento_corta_e_marca_truncado(client, monkeypatch):
    monkeypatch.setattr(documento, "LIMITE_CARACTERES", 20_000)
    paginas = [[chr(97 + i) * 90] * 40 for i in range(8)]
    corpo = enviar(client, "grande.pdf", pdf(paginas)).json()
    assert sum(len(p["texto"]) for p in corpo["partes"]) == 20_000
    assert corpo["truncado"] is True


@pytest.mark.parametrize("nome", ["notas.txt", "NOTAS.MD"])
def test_txt_e_md_em_blocos_sem_pagina_igual_ao_legado(client, tmp_path, nome):
    texto = "\n".join(f"linha {i} do memorial" for i in range(400))
    arquivo = tmp_path / nome
    arquivo.write_text(texto, encoding="utf-8")
    esperado = legado.ler_texto_simples(arquivo)

    corpo = enviar(client, nome, arquivo.read_bytes()).json()

    assert len(esperado.partes) > 1
    assert [p["texto"] for p in corpo["partes"]] == [t for _, t in esperado.partes]
    assert corpo["metodo"] == esperado.metodo == nome.rsplit(".", 1)[1].lower()
    assert all(
        p["pagina"] is None and p["aba"] is None and p["linha"] is None for p in corpo["partes"]
    )
    assert corpo["paginas"] is None and corpo["metadados"] == {} and corpo["tabelas"] == []


def test_csv_com_aba_e_linha_igual_ao_legado(client, tmp_path):
    arquivo = tmp_path / "itens.csv"
    arquivo.write_bytes("descricao;un;qtd\nConcreto;m³;120\n;;\nAço;kg;300\n".encode())
    esperado = legado.ler_texto_simples(arquivo)
    aba, linhas = esperado.tabelas[0]

    corpo = enviar(client, "itens.csv", arquivo.read_bytes()).json()

    assert corpo["metodo"] == "csv"
    assert [(p["aba"], p["linha"]) for p in corpo["partes"]] == [(aba, n) for n, _ in linhas]
    assert [p["linha"] for p in corpo["partes"]] == [1, 2, 4]
    assert [p["texto"] for p in corpo["partes"]] == [
        " | ".join("" if v is None else str(v) for v in valores).rstrip(" |")
        for _, valores in linhas
    ]
    assert [p["parte"] for p in corpo["partes"]] == [1, 2, 3]
    assert all(p["pagina"] is None for p in corpo["partes"])


def test_xlsx_com_aba_e_linha_igual_ao_legado(client, tmp_path):
    conteudo = xlsx(
        {
            "Pedido": [["Área", 4800], [None, None], ["Capacidade", "60 mil t"]],
            "Vazia": [[None, None]],
            "Itens": [["Concreto", 1.5, "m³"], [None], [None], ["Aço", 3, "kg"]],
        }
    )
    livro = load_workbook(io.BytesIO(conteudo), read_only=True, data_only=True)
    esperado = [
        (aba.title, n, [("" if v is None else str(v)) for v in valores])
        for aba in livro.worksheets
        for n, valores in legado._linhas_openpyxl(aba)
    ]
    livro.close()

    corpo = enviar(client, "pedido.xlsx", conteudo).json()

    assert corpo["metodo"] == "xlsx"
    assert [(p["aba"], p["linha"]) for p in corpo["partes"]] == [(a, n) for a, n, _ in esperado]
    assert [(p["aba"], p["linha"]) for p in corpo["partes"]] == [
        ("Pedido", 1),
        ("Pedido", 3),
        ("Itens", 1),
        ("Itens", 4),
    ]
    assert [p["texto"] for p in corpo["partes"]] == [
        " | ".join(valores).rstrip(" |") for _, _, valores in esperado
    ]
    assert corpo["partes"][0]["texto"] == "Área | 4800"
    assert all(p["pagina"] is None for p in corpo["partes"])
    assert corpo["tabelas"] == []


def test_planilhas_limitam_500_linhas_com_conteudo(client):
    csv_longo = "\n".join(f"item {i};un;{i}" for i in range(700)).encode()
    corpo = enviar(client, "longo.csv", csv_longo).json()
    assert [p["linha"] for p in corpo["partes"]] == list(range(1, 501))
    assert corpo["truncado"] is True

    abas = {"A": [[f"a{i}", i] for i in range(600)], "B": [["b", 1]]}
    corpo = enviar(client, "longo.xlsx", xlsx(abas)).json()
    assert [p["aba"] for p in corpo["partes"]].count("A") == 500
    assert corpo["partes"][-1]["aba"] == "B"
    assert corpo["truncado"] is True


def test_planilha_no_limite_exato_nao_marca_truncado(client):
    corpo = enviar(client, "limite.csv", "\n".join(f"a;{i}" for i in range(500)).encode()).json()
    assert len(corpo["partes"]) == 500
    assert corpo["truncado"] is False


def test_arquivo_vazio_devolve_partes_vazias(client):
    corpo = enviar(client, "vazio.txt", b"  \n ").json()
    assert corpo["partes"] == []


def test_contrato_do_json(client):
    corpo = enviar(client, "m.pdf", pdf_de_teste()).json()
    assert list(corpo) == [
        "metodo",
        "paginas",
        "metadados",
        "partes",
        "tabelas",
        "truncado",
        "paginas_lidas",
        "avisos",
    ]
    assert list(corpo["paginas_lidas"][0]) == ["numero", "texto", "fonte", "confianca"]
    assert list(corpo["partes"][0]) == ["parte", "pagina", "aba", "linha", "texto"]
    assert list(corpo["tabelas"][0]) == ["pagina", "indice", "rotulo", "linhas"]
    assert list(corpo["tabelas"][0]["linhas"][0]) == ["linha", "celulas"]
    assert corpo["tabelas"][0]["rotulo"] == "pág 2 · tabela 1"


RECUSADOS = [
    ("pedido.docx", b"x"),
    ("sem-extensao", b"x"),
    ("ruim.pdf", b"nao e pdf"),
    ("ruim.xlsx", b"nao e xlsx"),
    ("ilegivel.txt", b"abc\x81\x8d\xff"),
    ("grande.txt", b"x" * (leitura.TAMANHO_MAXIMO + 1)),
]


@pytest.mark.parametrize(("nome", "conteudo"), RECUSADOS, ids=lambda v: str(v)[:20])
def test_recusas_iguais_as_do_texto(client, nome, conteudo):
    esperado = client.post("/v1/texto", files={"arquivo": (nome, conteudo)})
    resposta = enviar(client, nome, conteudo)
    assert esperado.status_code == resposta.status_code == 422
    assert resposta.json() == esperado.json()


def test_campo_ausente_devolve_422_em_lista_sem_input(client):
    resposta = client.post("/v1/documento", files={"outro": ("a.txt", b"x")})
    assert resposta.status_code == 422
    assert resposta.json()["detail"][0]["loc"] == ["body", "arquivo"]
    assert "input" not in resposta.json()["detail"][0]


def test_texto_continua_com_o_mesmo_texto_e_ganha_paginas(client):
    resposta = client.post("/v1/texto", files={"arquivo": ("m.pdf", pdf_de_teste())})
    assert resposta.status_code == 200
    assert list(resposta.json()) == ["texto", "paginas", "avisos"]
    assert resposta.json()["texto"] == leitura.ler_arquivo("m.pdf", pdf_de_teste())


def test_documento_usa_os_limites_do_legado():
    assert leitura.LIMITE_CARACTERES == 20_000  # o `/v1/texto` não mudou
    assert documento.LIMITE_CARACTERES == 2_000_000  # `TEXTO_MAX` do legado
    assert documento.LIMITE_LINHAS_PLANILHA == leitura.LIMITE_LINHAS_PLANILHA == 500
    assert leitura.LIMITE_PAGINAS_PDF == 50  # o `/v1/texto` não mudou
    assert documento.LIMITE_PAGINAS_PDF == 500  # o legado lê até 500 páginas
