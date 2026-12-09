from collections.abc import Awaitable, Callable
from typing import Annotated, Any

from fastapi import FastAPI, File, Request, UploadFile
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from processamento import audio, documento, leitura, planilha_tipada
from processamento.config import configuracao
from processamento.ocr import Aviso, Pagina

Receive = Callable[[], Awaitable[dict[str, Any]]]
Send = Callable[[dict[str, Any]], Awaitable[None]]


class TextoDoPedido(BaseModel):
    texto: str
    paginas: list[Pagina] | None
    avisos: list[Aviso]


class RespostaSaude(BaseModel):
    status: str


class LimiteDeCorpo:
    """Recusa com 413 o corpo acima do limite, pelo Content-Length ou pelos bytes recebidos."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        limite = configuracao().max_corpo_bytes
        resposta = JSONResponse(
            {"detail": f"Corpo acima do limite de {limite} bytes."}, status_code=413
        )
        declarado = dict(scope["headers"]).get(b"content-length")
        if declarado is not None and declarado.isdigit() and int(declarado) > limite:
            await resposta(scope, receive, send)
            return

        recebido = 0
        excedeu = False
        iniciou = False

        async def receive_limitado() -> dict[str, Any]:
            nonlocal recebido, excedeu
            mensagem = await receive()
            if mensagem["type"] == "http.request":
                recebido += len(mensagem.get("body", b""))
                if recebido > limite:
                    excedeu = True
                    return {"type": "http.request", "body": b"", "more_body": False}
            return mensagem

        async def send_vigiado(mensagem: dict[str, Any]) -> None:
            nonlocal iniciou
            if excedeu and not iniciou:
                iniciou = True
                await resposta(scope, receive, send)
                return
            if excedeu:
                return
            iniciou = True
            await send(mensagem)

        await self.app(scope, receive_limitado, send_vigiado)


app = FastAPI(
    title="Traço: processamento de pedido (serviço privado temporário)",
    version="1.0.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)
app.add_middleware(LimiteDeCorpo)


@app.exception_handler(leitura.ArquivoInvalido)
async def arquivo_invalido(_: Request, erro: leitura.ArquivoInvalido) -> JSONResponse:
    return JSONResponse({"detail": erro.mensagem}, status_code=erro.status_code)


@app.exception_handler(audio.ConversorIndisponivel)
async def conversor_indisponivel(_: Request, erro: audio.ConversorIndisponivel) -> JSONResponse:
    return JSONResponse({"detail": f"Conversor de áudio indisponível: {erro}."}, status_code=503)


@app.exception_handler(RequestValidationError)
async def entrada_invalida(_: Request, erro: RequestValidationError) -> JSONResponse:
    detalhe = [
        {chave: valor for chave, valor in item.items() if chave != "input"}
        for item in erro.errors()
    ]
    return JSONResponse({"detail": jsonable_encoder(detalhe)}, status_code=422)


@app.get("/health", response_model=RespostaSaude)
def health() -> RespostaSaude:
    return RespostaSaude(status="ok")


@app.post("/v1/texto", response_model=TextoDoPedido)
def texto(arquivo: Annotated[UploadFile, File()]) -> TextoDoPedido:
    conteudo = arquivo.file.read(leitura.TAMANHO_MAXIMO + 1)
    texto_lido, paginas, avisos = leitura.ler_pedido(arquivo.filename or "", conteudo)
    return TextoDoPedido(texto=texto_lido, paginas=paginas, avisos=avisos)


@app.post("/v1/documento", response_model=documento.Documento)
def documento_com_origem(arquivo: Annotated[UploadFile, File()]) -> documento.Documento:
    conteudo = arquivo.file.read(leitura.TAMANHO_MAXIMO + 1)
    return documento.ler_documento(arquivo.filename or "", conteudo)


@app.post("/v1/planilha", response_model=planilha_tipada.Planilha)
def planilha(arquivo: Annotated[UploadFile, File()]) -> planilha_tipada.Planilha:
    conteudo = arquivo.file.read(leitura.TAMANHO_MAXIMO + 1)
    return planilha_tipada.ler_planilha(arquivo.filename or "", conteudo)


@app.post("/v1/audio/pcm", response_class=Response)
def audio_pcm(arquivo: Annotated[UploadFile, File()]) -> Response:
    pcm, segundos = audio.converter(arquivo.file.read(leitura.TAMANHO_MAXIMO + 1))
    return Response(
        content=pcm,
        media_type="application/octet-stream",
        headers={"X-Duracao-Segundos": str(segundos)},
    )
