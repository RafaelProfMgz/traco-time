import {
  BadRequestException, Catch, Injectable, PayloadTooLargeException, UnprocessableEntityException,
  type ArgumentsHost, type CallHandler, type CanActivate, type ExceptionFilter, type ExecutionContext, type NestInterceptor,
} from "@nestjs/common";
import { AnyFilesInterceptor } from "@nestjs/platform-express";
import type { Request, Response } from "express";
import type { Ator } from "../../../empresa/application/empresa.service";
import {
  ArquivoInvalido, MENSAGEM_ARQUIVO_GRANDE, PedidosPublico, TAMANHO_MAXIMO_ARQUIVO,
} from "../../../pedidos/pedidos.module";
import { PlanejamentoService } from "../../application/planejamento.service";
import { MAX_ANEXOS, MENSAGEM_MAXIMO_ANEXOS, type Anexo } from "../../domain/ferramentas";
import { BASES, BASE_PADRAO } from "../../domain/planejamento";
import { DESCRICAO_BASE } from "./planejamento.dto";

export const CAMPO_ANEXOS = "anexos";
export const MENSAGEM_CAMPO_DE_ARQUIVO = `Envie os arquivos no campo ${CAMPO_ANEXOS}.`;

export interface ArquivoEnviado {
  fieldname: string;
  originalname: string;
  buffer: Buffer;
}

export const SCHEMA_MULTIPART = {
  title: "Body_perguntar_ao_assistente_planejamento_assistente_post",
  type: "object",
  required: ["pergunta"],
  properties: {
    pergunta: { title: "Pergunta", description: "Pedido em texto livre", type: "string", minLength: 3, maxLength: 2000 },
    base: { title: "Base", description: DESCRICAO_BASE, type: "string", enum: [...BASES], default: BASE_PADRAO },
    [CAMPO_ANEXOS]: {
      title: "Anexos",
      description: "Até 3 arquivos (PDF, XLSX, XLS, XLSB, CSV, TXT ou MD, até 10 MB cada). O texto é lido antes da busca e o arquivo não é guardado.",
      type: "array",
      maxItems: MAX_ANEXOS,
      items: { type: "string", contentMediaType: "application/octet-stream" },
    },
  },
};

const UUID = /^(?:urn:uuid:)?\{?([a-f0-9]{8})-?([a-f0-9]{4})-?([a-f0-9]{4})-?([a-f0-9]{4})-?([a-f0-9]{12})\}?$/i;

/**
 * Exige a permissão do Planejar na empresa ativa antes de o multipart ser recebido: quem não a tem não faz o
 * servidor ler até 3 arquivos de 10 MB. Roda depois do `FirebaseGuard`.
 */
@Injectable()
export class PodePlanejar implements CanActivate {
  constructor(private readonly planejamento: PlanejamentoService) {}

  async canActivate(contexto: ExecutionContext) {
    const requisicao = contexto.switchToHttp().getRequest<Request & { ator: Ator }>();
    const cabecalho = requisicao.get("X-Empresa-Id");
    const uuid = cabecalho === undefined ? null : UUID.exec(cabecalho);
    if (cabecalho !== undefined && !uuid) {
      throw new UnprocessableEntityException({
        detail: [{ type: "uuid_parsing", loc: ["header", "x-empresa-id"], msg: "Input should be a valid UUID", input: cabecalho }],
      });
    }
    await this.planejamento.acessar(requisicao.ator, uuid ? uuid.slice(1).join("-").toLowerCase() : undefined);
    return true;
  }
}

/**
 * Recebe o multipart em memória, só no campo `anexos`. O corpo JSON passa direto. Arquivo em outro campo, formato e
 * tamanho recusados viram `ArquivoInvalido` antes de o arquivo ser lido.
 */
@Injectable()
export class ReceberAnexos implements NestInterceptor {
  private readonly multer: NestInterceptor;

  constructor(pedidos: PedidosPublico) {
    const Multer = AnyFilesInterceptor({
      defParamCharset: "utf8",
      limits: { fileSize: TAMANHO_MAXIMO_ARQUIVO + 1, files: MAX_ANEXOS + 1, fields: 20, parts: 30 },
      fileFilter: (_req, arquivo, aceitar) => {
        try {
          if (arquivo.fieldname !== CAMPO_ANEXOS) throw new ArquivoInvalido(MENSAGEM_CAMPO_DE_ARQUIVO);
          pedidos.validarNome(arquivo.originalname);
          aceitar(null, true);
        } catch (erro) {
          aceitar(erro as Error, false);
        }
      },
    });
    this.multer = new Multer();
  }

  async intercept(contexto: ExecutionContext, next: CallHandler) {
    try {
      return await this.multer.intercept(contexto, next);
    } catch (erro) {
      if (erro instanceof PayloadTooLargeException) throw new ArquivoInvalido(MENSAGEM_ARQUIVO_GRANDE);
      if (erro instanceof BadRequestException && /too many files/i.test(erro.message)) throw new ArquivoInvalido(MENSAGEM_MAXIMO_ANEXOS);
      throw erro;
    }
  }
}

/** Anexos do campo `anexos`, no máximo `MAX_ANEXOS` de até 10 MB. */
export function anexosDoEnvio(arquivos: ArquivoEnviado[] | undefined): Anexo[] {
  const anexos = (arquivos ?? []).filter((arquivo) => arquivo.fieldname === CAMPO_ANEXOS)
    .map((arquivo) => ({ nome: arquivo.originalname, conteudo: arquivo.buffer }));
  if (anexos.length > MAX_ANEXOS) throw new ArquivoInvalido(MENSAGEM_MAXIMO_ANEXOS);
  if (anexos.some((anexo) => anexo.conteudo.length > TAMANHO_MAXIMO_ARQUIVO)) throw new ArquivoInvalido(MENSAGEM_ARQUIVO_GRANDE);
  return anexos;
}

@Catch(ArquivoInvalido)
export class ArquivoInvalidoFilter implements ExceptionFilter<ArquivoInvalido> {
  catch(erro: ArquivoInvalido, host: ArgumentsHost) {
    host.switchToHttp().getResponse<Response>().status(422).json({ detail: erro.message });
  }
}
