import {
  Injectable, UnprocessableEntityException, type CanActivate, type ExecutionContext,
} from "@nestjs/common";
import type { Request } from "express";
import { EmpresaService, type Ator } from "../../../empresa/application/empresa.service";
import { AcessoPostgres } from "../../../empresa/infra/acesso-postgres";

const UUID = /^(?:urn:uuid:)?\{?([a-f0-9]{8})-?([a-f0-9]{4})-?([a-f0-9]{4})-?([a-f0-9]{4})-?([a-f0-9]{12})\}?$/i;

function empresaDoCabecalho(requisicao: Request) {
  const empresa = requisicao.get("X-Empresa-Id");
  if (empresa === undefined) return undefined;
  const uuid = UUID.exec(empresa);
  if (!uuid) {
    throw new UnprocessableEntityException({
      detail: [{ type: "uuid_parsing", loc: ["header", "x-empresa-id"], msg: "Input should be a valid UUID", input: empresa }],
    });
  }
  return uuid.slice(1).join("-").toLowerCase();
}

/**
 * Exige `orcamento:criar` na empresa ativa antes de o multipart ser recebido: quem não tem a
 * permissão não faz o servidor ler até 10 MB. Roda depois do `FirebaseGuard`.
 */
@Injectable()
export class PodeCriarOrcamento implements CanActivate {
  constructor(private readonly empresas: EmpresaService, private readonly acesso: AcessoPostgres) {}

  async canActivate(contexto: ExecutionContext) {
    const requisicao = contexto.switchToHttp().getRequest<Request & { ator: Ator }>();
    const empresa = empresaDoCabecalho(requisicao);
    const resultado = await this.acesso.transacaoComCliente((tx) =>
      this.empresas.autorizar(tx, requisicao.ator, empresa, "orcamento:criar"));
    if ("erro" in resultado) throw resultado.erro;
    return true;
  }
}
