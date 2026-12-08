import type { Ator } from "../../empresa/application/empresa.service";
import {
  ComposicaoInvalida, falhaDeValor, procurarCiclo, validarPedido,
  type Composicao, type NovaComposicao, type OrigemComposicao, type PedidoDeComposicao, type PedidoDeComposicoes,
} from "../domain/composicao";

export type Leitura<T> = { ok: true; valor: T } | { ok: false; detail: object[] };

/** Gravação de uma versão numa origem (empresa sob o RLS, ou catálogo comum com o papel dono), na transação de quem chama. */
export interface ComposicoesGravacao {
  /** Serializa as versões do mesmo código até o fim da transação. */
  travar(codigo: string): Promise<void>;
  /** Maior versão e maior vigência já gravadas do código; null quando ele não existe nesta origem. */
  ultima(codigo: string): Promise<{ versao: number; vigente_desde: string } | null>;
  /** Entre os códigos, os que têm versão vigente em `data` numa origem que esta pode citar como filha. */
  existentes(codigos: string[], data: string): Promise<string[]>;
  /** Filhas diretas de cada código, de toda versão que ainda pode vigorar a partir de `desde`. */
  filhasDe(codigos: string[], desde: string): Promise<Map<string, string[]>>;
  inserir(nova: NovaComposicao, versao: number): Promise<Composicao>;
}

export interface ComposicoesEmpresaTx extends ComposicoesGravacao {
  obter(codigos: string[], dataBase: string, origens: OrigemComposicao[]): Promise<Map<string, Composicao>>;
  listar(codigo: string | undefined, limite: number): Promise<Composicao[]>;
}

export interface ComposicoesRepositorio {
  transacao<T>(ator: Ator, empresa: string | undefined, permissao: string, executar: (tx: ComposicoesEmpresaTx) => Promise<T>): Promise<T>;
}

const LER = "insumo:ver";
const GRAVAR = "insumo:gerenciar";

/**
 * Grava a versão seguinte do código. A vigência só avança; cada filha precisa estar vigente na data da versão (na mesma
 * origem ou na comum, conforme `existentes`) e nenhuma pode levar de volta a esta composição. Lança `ComposicaoInvalida`.
 */
export async function publicarVersao(tx: ComposicoesGravacao, nova: NovaComposicao, loc: (string | number)[] = ["body"]) {
  await tx.travar(nova.codigo);
  const falhas: object[] = [];
  const ultima = await tx.ultima(nova.codigo);
  if (ultima && nova.vigente_desde < ultima.vigente_desde) {
    falhas.push(falhaDeValor([...loc, "vigente_desde"], nova.vigente_desde,
      `anterior à vigência já publicada de ${nova.codigo} (${ultima.vigente_desde}, versão ${ultima.versao}); a vigência só avança`));
  }
  const filhas = [...new Set(nova.itens.flatMap((i) => i.composicao_filha_codigo ?? []))];
  const outras = filhas.filter((f) => f !== nova.codigo);
  const existentes = new Set(outras.length ? await tx.existentes(outras, nova.vigente_desde) : []);
  nova.itens.forEach((item, indice) => {
    const filha = item.composicao_filha_codigo;
    if (filha && filha !== nova.codigo && !existentes.has(filha)) {
      falhas.push(falhaDeValor([...loc, "itens", indice, "composicao_filha_codigo"], filha,
        `composição filha ${filha} não encontrada com vigência até ${nova.vigente_desde}`));
    }
  });
  if (!falhas.length && filhas.length) {
    const ciclo = await procurarCiclo(nova.codigo, filhas, (codigos) => tx.filhasDe(codigos, nova.vigente_desde));
    if (ciclo) {
      nova.itens.forEach((item, indice) => {
        if (item.composicao_filha_codigo === ciclo[1]) {
          falhas.push(falhaDeValor([...loc, "itens", indice, "composicao_filha_codigo"], ciclo[1],
            `ciclo de composições: ${ciclo.join(" -> ")}`));
        }
      });
    }
  }
  if (falhas.length) throw new ComposicaoInvalida(falhas);
  return tx.inserir(nova, (ultima?.versao ?? 0) + 1);
}

export class ComposicoesService {
  constructor(private readonly repositorio: ComposicoesRepositorio) {}

  /** Exige `insumo:gerenciar`. Corpo inválido devolve `{ invalido }` (422); regra de versão também. */
  criar(ator: Ator, empresa: string | undefined, ler: () => Leitura<NovaComposicao>): Promise<{ ok: Composicao } | { invalido: object[] }> {
    return this.repositorio.transacao(ator, empresa, GRAVAR, async (tx) => {
      const lido = ler();
      if (!lido.ok) return { invalido: lido.detail };
      try {
        return { ok: await publicarVersao(tx, lido.valor) };
      } catch (erro) {
        if (erro instanceof ComposicaoInvalida) return { invalido: erro.detail };
        throw erro;
      }
    });
  }

  /** Versões da empresa (sem as comuns), do código mais recente para o mais antigo. Exige `insumo:ver`. */
  listar(ator: Ator, empresa: string | undefined, codigo: string | undefined, limite = 100) {
    return this.repositorio.transacao(ator, empresa, LER, (tx) => tx.listar(codigo, limite));
  }

  /** Exige `insumo:ver`. Pedido malformado lança `RangeError`. */
  async obterVarias(ator: Ator, empresa: string | undefined, pedido: PedidoDeComposicoes): Promise<Map<string, Composicao>> {
    const { codigos, data_base, origens } = validarPedido(pedido);
    return this.repositorio.transacao(ator, empresa, LER, (tx) => codigos.length ? tx.obter(codigos, data_base, origens) : Promise.resolve(new Map()));
  }

  async obter(ator: Ator, empresa: string | undefined, pedido: PedidoDeComposicao): Promise<Composicao | null> {
    const { codigo, ...resto } = pedido;
    const achadas = await this.obterVarias(ator, empresa, { ...resto, codigos: [codigo] });
    return achadas.get(codigo) ?? null;
  }
}
