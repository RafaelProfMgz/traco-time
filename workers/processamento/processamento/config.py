from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Configuracao(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="PROCESSAMENTO_", extra="ignore")

    # Arquivo de até 10 MB, mais o envelope multipart.
    max_corpo_bytes: int = 11_534_336

    ocr_provedor: Literal["desligado", "textract"] = Field(
        "desligado", validation_alias="OCR_PROVEDOR"
    )
    ocr_max_paginas: int = Field(20, ge=0, validation_alias="OCR_MAX_PAGINAS")
    ocr_confianca_min: float = Field(0.8, ge=0, le=1, validation_alias="OCR_CONFIANCA_MIN")
    # Soma das chamadas ao provedor por documento; o NestJS espera 30 s pelo `/v1/texto`.
    ocr_tempo_limite_segundos: float = Field(25, gt=0, validation_alias="OCR_TEMPO_LIMITE_SEGUNDOS")
    aws_region: str | None = Field(None, validation_alias="AWS_REGION")

    audio_max_segundos: int = Field(300, gt=0, validation_alias="AUDIO_MAX_SEGUNDOS")


@lru_cache
def configuracao() -> Configuracao:
    return Configuracao()
