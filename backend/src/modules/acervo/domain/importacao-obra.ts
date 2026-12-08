import { normalizar, type Item } from "../../../comandos/obra/planilha";
import { escaladoParaTexto, lerDecimalExato, quantizar } from "./decimal-exato";
import { FAIXAS, UNIDADES_CONHECIDAS } from "./revisao-lote";
import type { CampoImportavel, Mapeamento } from "./importacao/mapeamento";
import type { CelulaLida, OpcoesLeitura, Tabela } from "./importacao/planilha";

export const MAX_ARQUIVOS_OBRA = 5;
export const SITUACOES_OBRA = ["planejada", "em_andamento", "concluida"] as const;
export const CONVENCOES_OBRA = ["virgula", "ponto"] as const;
export const CAMPOS_OBRA: CampoImportavel[] = [
  { campo: "descricao", rotulo: "Descrição", obrigatorio: true, sinonimos: ["descricao do servico", "servico", "insumo", "material", "discriminacao"] },
  { campo: "unidade", rotulo: "Unidade", obrigatorio: false, sinonimos: ["un", "und", "unid"] },
  { campo: "quantidade", rotulo: "Quantidade", obrigatorio: false, sinonimos: ["qtde", "qtd", "quant"] },
  { campo: "coeficiente", rotulo: "Coeficiente", obrigatorio: false, sinonimos: ["coef", "consumo"] },
  { campo: "codigo", rotulo: "Código", obrigatorio: false, sinonimos: ["cod", "item", "codigo do item"] },
];

export interface ArquivoObra {
  nome_arquivo: string;
  sha256: string;
  tamanho_bytes: number;
}

export interface LeituraObra extends ArquivoObra, OpcoesLeitura {
  mapeamento?: Mapeamento;
  convencao_decimal?: typeof CONVENCOES_OBRA[number];
}

export interface ArquivoParaObra extends LeituraObra {
  disciplina?: string;
  revisao?: string;
  ignorar_linhas_com_erro?: boolean;
}

export interface PedidoImportacaoObra {
  nome: string;
  tipologia?: string;
  status: typeof SITUACOES_OBRA[number];
  arquivos: ArquivoParaObra[];
  incluir_alertas?: boolean;
  justificativa?: string;
}

export function lerItensDaObra(tabela: Tabela, mapeamento: Mapeamento, convencao: LeituraObra["convencao_decimal"]) {
  return tabela.linhas.map(({ numero, celulas }) => {
    const erros: string[] = [];
    const alertas: string[] = [];
    const celula = (campo: string) => {
      const indice = mapeamento[campo];
      return indice === null || indice === undefined ? null : celulas[indice] ?? null;
    };
    const texto = (campo: string, rotulo: string, limite: number) => {
      const origem = celula(campo);
      if (origem && ["erro", "formula_sem_valor", "booleano", "data"].includes(origem.tipo)) {
        erros.push(`${rotulo} não tem um valor de texto ou número aproveitável.`);
        return null;
      }
      const valor = origem?.texto.trim() || null;
      if (valor && ([...valor].length > limite || valor.includes("\0"))) {
        erros.push(`${rotulo} contém texto inválido ou ultrapassa ${limite} caracteres.`);
      }
      return valor;
    };
    const descricao = texto("descricao", "A descrição", 2000);
    if (!descricao) erros.push("A descrição é obrigatória.");
    const unidade = texto("unidade", "A unidade", 20);
    const quantidade = numeroDaCelula(celula("quantidade"), convencao, 4, "Quantidade", erros);
    const coeficiente = numeroDaCelula(celula("coeficiente"), convencao, 6, "Coeficiente", erros);
    const codigo = texto("codigo", "O código", 40);

    if ((unidade && !UNIDADES_CONHECIDAS.includes(unidade.toLowerCase())) || (!unidade && quantidade !== null)) {
      alertas.push("A unidade está ausente ou não é reconhecida na revisão.");
    }
    if (quantidade !== null && Number(quantidade) > FAIXAS.quantidadeMaxima) {
      alertas.push("A quantidade ultrapassa a faixa usada na revisão.");
    }

    const item: Item | null = erros.length || !descricao ? null : {
      linha: numero, descricao, descricaoNormalizada: normalizar(descricao), unidade, codigo, quantidade, coeficiente,
      custoUnitario: null, custoTotal: null,
    };
    return { numero, item, erros, alertas };
  });
}

function numeroDaCelula(
  celula: CelulaLida | null, convencao: LeituraObra["convencao_decimal"], escala: number, rotulo: string, erros: string[],
) {
  if (!celula) return null;
  const padrao = convencao === "ponto" ? /^\d+(?:\.\d+)?$/ : /^\d+(?:,\d+)?$/;
  const texto = celula.texto.trim();
  const valido = celula.tipo === "numero" || (celula.tipo === "texto" && padrao.test(texto));
  const decimal = valido && texto.length <= 40 ? lerDecimalExato(texto.replace(",", ".")) : null;
  if (!decimal || decimal.coeficiente < 0n || Math.abs(decimal.expoente) > 50) {
    erros.push(`${rotulo}: use um número positivo ou zero, sem separador de milhar.`);
    return null;
  }
  const escalado = quantizar(decimal, escala);
  if (escalado >= 10n ** 16n) {
    erros.push(`${rotulo}: o valor excede o limite da coluna.`);
    return null;
  }
  if (decimal.expoente < -escala && decimal.coeficiente !== escalado * (10n ** BigInt(-escala - decimal.expoente))) {
    erros.push(`${rotulo}: o limite é de ${escala} casas decimais.`);
    return null;
  }
  return escaladoParaTexto(escalado, escala);
}
