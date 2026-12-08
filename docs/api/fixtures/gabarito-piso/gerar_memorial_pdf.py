"""Gera memorial.pdf a partir de memorial.txt: PDF textual de uma página, só com a biblioteca padrão.

A saída é determinística (sem data de criação nem ID aleatório), então rodar de novo não muda o arquivo.

    python3 docs/api/fixtures/gabarito-piso/gerar_memorial_pdf.py
"""

from __future__ import annotations

from pathlib import Path

PASTA = Path(__file__).resolve().parent
ORIGEM = PASTA / "memorial.txt"
DESTINO = PASTA / "memorial.pdf"


def escapar(linha: str) -> bytes:
    texto = linha.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    return texto.encode("cp1252")


def gerar(linhas: list[str]) -> bytes:
    corpo = b"BT /F1 12 Tf 72 770 Td 16 TL\n"
    corpo += b"".join(b"(" + escapar(linha) + b") Tj T*\n" for linha in linhas)
    corpo += b"ET\n"
    objetos = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
        b"<< /Length " + str(len(corpo)).encode() + b" >>\nstream\n" + corpo + b"endstream",
    ]
    saida = bytearray(b"%PDF-1.4\n")
    posicoes = []
    for numero, objeto in enumerate(objetos, start=1):
        posicoes.append(len(saida))
        saida += f"{numero} 0 obj\n".encode() + objeto + b"\nendobj\n"
    xref = len(saida)
    saida += f"xref\n0 {len(objetos) + 1}\n0000000000 65535 f \n".encode()
    saida += b"".join(f"{posicao:010d} 00000 n \n".encode() for posicao in posicoes)
    saida += f"trailer\n<< /Size {len(objetos) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(saida)


if __name__ == "__main__":
    linhas = [linha for linha in ORIGEM.read_text(encoding="utf-8").splitlines() if linha.strip()]
    DESTINO.write_bytes(gerar(linhas))
    print(f"{DESTINO.name}: {DESTINO.stat().st_size} bytes")
