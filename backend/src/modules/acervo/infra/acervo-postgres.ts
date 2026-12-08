import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { EmpresaService, type Ator } from "../../empresa/application/empresa.service";
import { ErroAcesso } from "../../empresa/domain/acesso";
import { AcessoPostgres } from "../../empresa/infra/acesso-postgres";
import type { AcervoLeitura, Consulta } from "../application/acervo.service";
import { camposMedidos, medidaPositiva } from "../domain/referencia";
import { documentosRevisados, itensRevisados } from "./itens-revisados.sql";
import { HistoricoPostgres } from "./historico-postgres";
import { OrcamentosPostgres } from "./orcamentos-postgres";

const colunasObra = "id, nome, tipologia, cidade, uf, ano, area_m2, status";


type Obra = { id: number; [campo: string]: unknown };

@Injectable()
export class AcervoPostgres implements AcervoLeitura {
  constructor(private readonly acesso: AcessoPostgres, private readonly empresas: EmpresaService) {}

  async consultar(ator: Ator, empresa: string | undefined, permissao: string, consulta: Consulta) {
    const resultado = await this.acesso.transacaoComCliente(async (tx, client) => {
      const autorizado = await this.empresas.autorizar(tx, ator, empresa, permissao);
      if ("erro" in autorizado) return autorizado;
      const vinculo = autorizado.empresa;
      const dados = new Consultas(client, vinculo.id,
        vinculo.permissoes.includes("projeto:ver"), vinculo.permissoes.includes("preco:ver"),
        vinculo.permissoes.includes("fornecedor:ver"));
      return { dados: await dados.executar(consulta) };
    });
    if ("erro" in resultado) throw resultado.erro;
    return resultado.dados;
  }
}

class Consultas {
  private readonly historico: HistoricoPostgres;
  private readonly orcamentos: OrcamentosPostgres;

  constructor(
    private readonly client: PoolClient,
    private readonly empresa: string,
    private readonly projetos: boolean,
    private readonly precos: boolean,
    fornecedores: boolean,
  ) {
    this.historico = new HistoricoPostgres(client, empresa, precos);
    this.orcamentos = new OrcamentosPostgres(client, empresa, projetos, precos, fornecedores);
  }

  async executar(consulta: Consulta) {
    switch (consulta.tipo) {
      case "obras":
        return (await this.client.query<Obra>(`
          SELECT ${colunasObra} FROM obra WHERE empresa_id = $1 ORDER BY criado_em DESC, id DESC LIMIT 6
        `, [this.empresa])).rows;
      case "obra":
        return this.obra(consulta.id, consulta.offset);
      case "referencias":
        return this.referencias();
      case "referencias-das-obras":
        return this.referencias(consulta.ids);
      case "referencia": {
        const [referencia] = await this.referencias([consulta.id]);
        if (!referencia) throw new ErroAcesso(404, "Obra não encontrada");
        return { ...referencia, itens: await this.itens(consulta.id), pode_ver_precos: this.precos };
      }
      case "armazens":
        return this.historico.armazens();
      case "armazem":
        return this.historico.armazem(consulta.id);
      case "historico":
        return this.historico.obra(consulta.id);
      case "quantitativos":
      case "planilha":
        return this.historico.pagina(consulta);
      case "propostas-da-obra":
        return this.historico.propostas(consulta.id);
      case "propostas":
        return this.orcamentos.propostas();
      case "orcamentos":
        return this.orcamentos.listar(consulta.limite);
      case "orcamento":
        return this.orcamentos.detalhar(consulta.id);
    }
  }

  private async obra(id: number, offset: number) {
    const result = await this.client.query<Obra>(`
      SELECT ${colunasObra} FROM obra WHERE empresa_id = $1 AND id = $2
    `, [this.empresa, id]);
    const obra = result.rows[0];
    if (!obra) throw new ErroAcesso(404, "Obra não encontrada");
    const documentos = this.projetos ? (await this.client.query(`
      SELECT id, nome_arquivo, disciplina, revisao, status FROM documento
      WHERE empresa_id = $1 AND obra_id = $2 ORDER BY id DESC LIMIT 20
    `, [this.empresa, id])).rows : [];
    const itens = await this.itens(id, offset);
    return { ...obra, documentos, itens: itens.slice(0, 50),
      proximo_offset: itens.length > 50 ? offset + 50 : null, pode_ver_precos: this.precos };
  }

  private async itens(id: number, offset?: number) {
    if (!this.projetos) return [];
    return (await this.client.query(`
      SELECT i.id::text AS id, i.descricao, i.unidade, i.quantidade,
             CASE WHEN $3 THEN i.custo_unitario END AS custo_unitario,
             d.nome_arquivo, d.revisao, i.aba, i.linha
      ${documentosRevisados}
      WHERE i.empresa_id = $1 AND i.obra_id = $2 AND ${itensRevisados}
      ORDER BY ${offset === undefined ? "d.id, i.aba, i.linha" : "i.id"}
      LIMIT $4 OFFSET $5
    `, [this.empresa, id, this.precos, offset === undefined ? 5000 : 51, offset ?? 0])).rows;
  }

  private async referencias(filtro?: number[]) {
    const obras = (await this.client.query<Obra>(`
      SELECT ${colunasObra} FROM obra WHERE empresa_id = $1 AND ($2::integer[] IS NULL OR id = ANY($2::integer[]))
      ORDER BY ano DESC NULLS LAST, id
    `, [this.empresa, filtro ?? null])).rows;
    if (!obras.length) return [];

    const ids = obras.map((obra) => obra.id);
    const campos = (await this.client.query<{ obra_id: number; campo: string; valor: string | null }>(`
      SELECT DISTINCT ON (obra_id, campo) obra_id, campo, valor
      FROM campo_extraido
      WHERE empresa_id = $1 AND obra_id = ANY($2::integer[]) AND campo = ANY($3::text[])
        AND status IN ('aprovado', 'corrigido')
      ORDER BY obra_id, campo, id DESC
    `, [this.empresa, ids, [...camposMedidos, "fundacao"]])).rows;
    const arquivos = (await this.client.query<{ obra_id: number; nome_arquivo: string }>(`
      SELECT DISTINCT ON (i.obra_id) i.obra_id, d.nome_arquivo
      ${documentosRevisados}
      WHERE i.empresa_id = $1 AND i.obra_id = ANY($2::integer[]) AND ${itensRevisados}
      GROUP BY i.obra_id, d.id, d.nome_arquivo
      ORDER BY i.obra_id, count(*) DESC, d.id
    `, [this.empresa, ids])).rows;
    const valores = new Map(campos.map((campo) => [`${campo.obra_id}:${campo.campo}`, campo.valor]));
    const nomes = new Map(arquivos.map((arquivo) => [arquivo.obra_id, arquivo.nome_arquivo]));
    return obras.map((obra) => ({
      ...obra,
      ...Object.fromEntries(camposMedidos.map((campo) => [campo, medidaPositiva(valores.get(`${obra.id}:${campo}`))])),
      fundacao: valores.get(`${obra.id}:fundacao`)?.trim() || null,
      arquivo: nomes.get(obra.id) ?? null,
    }));
  }
}
