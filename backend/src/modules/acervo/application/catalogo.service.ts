import type { Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import type { FiltroCatalogo, ModeloDetalhado, ModeloDoCatalogo } from "../domain/catalogo";

/** Leitura do catálogo comum, autorizada pelo vínculo do ator com a empresa ativa (o catálogo é o mesmo para todas). */
export interface CatalogoLeitura {
  listar(ator: Ator, empresa: string | undefined, permissao: string, filtro: FiltroCatalogo, limite: number): Promise<ModeloDoCatalogo[]>;
  /** Versão por id, publicada ou retirada; `null` quando não existe. */
  detalhar(ator: Ator, empresa: string | undefined, permissao: string, id: string): Promise<ModeloDetalhado | null>;
}

const PERMISSAO = "obra:ver";

export class CatalogoService {
  constructor(private readonly leitura: CatalogoLeitura) {}

  /** Só versões publicadas; a retirada some daqui e continua aberta por id. */
  listar(ator: Ator, empresa: string | undefined, filtro: FiltroCatalogo, limite = 100) {
    return this.leitura.listar(ator, empresa, PERMISSAO, filtro, limite);
  }

  async detalhar(ator: Ator, empresa: string | undefined, id: string) {
    const modelo = await this.leitura.detalhar(ator, empresa, PERMISSAO, id);
    if (!modelo) throw new ErroAcesso(404, "Obra-modelo não encontrada no catálogo");
    return modelo;
  }
}
