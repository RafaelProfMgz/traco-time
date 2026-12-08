"use client";

import { Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import { botao, campo, card, NaoIdentificado } from "@/components/ui";
import { TabelaRolavel } from "@/components/TabelaRolavel";
import type { EdicaoDoItem, FichaDoOrcamento, ItemManualDoOrcamento } from "@/lib/acervo";
import type { TextoDaCobertura } from "@/lib/cobertura";
import { NOME_ESTATISTICA } from "@/lib/estatistica";
import { rotas } from "@/lib/rotas";
import { casasDaUnidade, formatarMoeda, formatarNumero, lerNumero } from "@/lib/formato";

export type Item = FichaDoOrcamento["itens"][number];
type Origem = Item["origens"][number];

const rotuloTabela = "px-3 py-2.5 text-xs font-semibold text-muted";
const campoTabela = `${campo} h-9 w-full min-w-0 text-sm`;

function nomeEstatistica(chave: string | null) {
  if (!chave) return null;
  if (chave === "manual") return "Manual";
  return NOME_ESTATISTICA[chave as keyof typeof NOME_ESTATISTICA] ?? chave;
}

/** Quantidade × custo, só quando os dois existem: nada é presumido. */
function subtotal(item: Item): number | null {
  if (item.custo_unitario === null) return null;
  return Number(item.quantidade) * Number(item.custo_unitario);
}

/** Valor para o campo de texto, no padrão brasileiro e sem separador de milhar. */
function paraCampo(valor: string | null, casas: number) {
  if (valor === null) return "";
  return formatarNumero(Number(valor), casas).replace(/\./g, "");
}

type Acoes = {
  ocupado: boolean;
  aoEditar: (itemId: string, dados: EdicaoDoItem) => Promise<boolean>;
  aoRemover: (item: Item) => Promise<void>;
  aoAdicionar: (dados: ItemManualDoOrcamento) => Promise<boolean>;
};

type Edicao = { id: string; custo: boolean };

export function TabelaItens({
  itens,
  precos,
  cobertura,
  idTitulo,
  selecionado,
  aoSelecionar,
  pedirEdicao,
  ...acoes
}: {
  itens: Item[];
  precos: boolean;
  cobertura: TextoDaCobertura;
  idTitulo: string;
  selecionado: string | null;
  aoSelecionar: (id: string) => void;
  /** Abre a edição do item pedindo o custo; um objeto novo a cada pedido. */
  pedirEdicao: { id: string } | null;
} & Acoes) {
  const [editando, setEditando] = useState<Edicao | null>(null);
  const [adicionando, setAdicionando] = useState(false);
  const [pedidoVisto, setPedidoVisto] = useState(pedirEdicao);
  if (pedirEdicao !== pedidoVisto) {
    setPedidoVisto(pedirEdicao);
    if (pedirEdicao) setEditando({ id: pedirEdicao.id, custo: true });
  }
  const colunas = precos ? 7 : 5;
  const tomCobertura = cobertura.estado === "completo" ? "text-muted" : "text-warning";

  return (
    <div className="flex flex-col gap-3">
      <ul aria-labelledby={idTitulo} className="flex flex-col gap-2 md:hidden print:hidden">
        {itens.map((item, i) =>
          editando?.id === item.id ? (
            <CartaoEmEdicao
              key={item.id}
              item={item}
              numero={i + 1}
              precos={precos}
              ocupado={acoes.ocupado}
              focarCusto={editando.custo}
              aoCancelar={() => setEditando(null)}
              aoSalvar={async (dados) => {
                if (await acoes.aoEditar(item.id, dados)) setEditando(null);
              }}
            />
          ) : (
            <Cartao
              key={item.id}
              item={item}
              numero={i + 1}
              precos={precos}
              ocupado={acoes.ocupado || editando !== null}
              aoEditar={() => setEditando({ id: item.id, custo: false })}
              aoInformarPreco={() => setEditando({ id: item.id, custo: true })}
              aoRemover={() => acoes.aoRemover(item)}
            />
          ),
        )}
        {!itens.length ? (
          <li className={`${card} p-4 text-center text-muted`}>Este orçamento ainda não tem itens. Adicione o primeiro abaixo.</li>
        ) : null}
        {precos ? (
          <li className={`${card} flex flex-col gap-1 bg-surface-muted/60 p-3`}>
            <p className="flex items-baseline justify-between gap-3">
              <span className="font-semibold">{cobertura.titulo}</span>
              <span className="text-base font-semibold whitespace-nowrap tabular-nums">
                {cobertura.valor ?? <NaoIdentificado />}
              </span>
            </p>
            <p className="text-xs text-muted">Soma dos itens com custo informado</p>
            <p className={`text-xs ${tomCobertura}`}>{cobertura.detalhe}</p>
          </li>
        ) : null}
      </ul>

      <TabelaRolavel idRotulo={idTitulo} className="hidden md:block print:block">
        <table className="w-full min-w-[640px] border-collapse text-left text-sm">
          <caption className="sr-only">
            Planilha orçamentária: item, descrição, unidade, quantidade{precos ? ", custo unitário e custo total em reais" : ""}, fonte de cada valor e ações
          </caption>
          <thead className="border-b border-border bg-surface-muted">
            <tr>
              <th scope="col" className={`${rotuloTabela} w-12 text-right`}>Item</th>
              <th scope="col" className={`${rotuloTabela} min-w-64`}>Descrição</th>
              <th scope="col" className={`${rotuloTabela} w-16`}>
                <abbr title="Unidade" className="no-underline">Unid.</abbr>
              </th>
              <th scope="col" className={`${rotuloTabela} text-right`}>
                <abbr title="Quantidade" className="no-underline">Quant.</abbr>
              </th>
              {precos ? (
                <>
                  <th scope="col" className={`${rotuloTabela} text-right`}>
                    <abbr title="Custo unitário, em reais" className="no-underline">Custo unit.</abbr>
                  </th>
                  <th scope="col" className={`${rotuloTabela} text-right`}>
                    <abbr title="Custo total, em reais (quantidade × custo unitário)" className="no-underline">Custo total</abbr>
                  </th>
                </>
              ) : null}
              <th scope="col" className={`${rotuloTabela} hidden print:table-cell`}>Fonte</th>
              <th scope="col" className={`${rotuloTabela} no-print sticky right-0 w-28 bg-surface-muted text-right`}>
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {itens.map((item, i) =>
              editando?.id === item.id ? (
                <LinhaEmEdicao
                  key={item.id}
                  item={item}
                  numero={i + 1}
                  precos={precos}
                  ocupado={acoes.ocupado}
                  focarCusto={editando.custo}
                  aoCancelar={() => setEditando(null)}
                  aoSalvar={async (dados) => {
                    if (await acoes.aoEditar(item.id, dados)) setEditando(null);
                  }}
                />
              ) : (
                <Linha
                  key={item.id}
                  item={item}
                  numero={i + 1}
                  precos={precos}
                  ocupado={acoes.ocupado || editando !== null}
                  selecionado={selecionado === item.id}
                  aoSelecionar={() => aoSelecionar(item.id)}
                  aoEditar={() => setEditando({ id: item.id, custo: false })}
                  aoInformarPreco={() => setEditando({ id: item.id, custo: true })}
                  aoRemover={() => acoes.aoRemover(item)}
                />
              ),
            )}
            {!itens.length ? (
              <tr>
                <td colSpan={colunas} className="px-3 py-6 text-center text-muted">
                  Este orçamento ainda não tem itens. Adicione o primeiro abaixo.
                </td>
              </tr>
            ) : null}
          </tbody>
          {precos ? (
            <tfoot className="border-t-2 border-primary/50 bg-primary-soft">
              <tr>
                <th scope="row" colSpan={5} className="px-3 py-3 text-right font-semibold">
                  <span className="text-base">{cobertura.titulo}</span>
                  <span className="mt-0.5 block text-xs font-normal text-muted">Soma dos itens com custo informado</span>
                  <span className={`mt-0.5 block text-xs font-normal ${tomCobertura}`}>{cobertura.detalhe}</span>
                </th>
                <td className="px-3 py-3 text-right font-titulo text-xl font-bold whitespace-nowrap tabular-nums [font-stretch:112%]">
                  {cobertura.valor ?? <NaoIdentificado />}
                </td>
                <td className="hidden print:table-cell" />
                <td className="no-print" />
              </tr>
            </tfoot>
          ) : null}
        </table>
      </TabelaRolavel>

      <div className="no-print">
        {adicionando ? (
          <FormItemManual
            precos={precos}
            ocupado={acoes.ocupado}
            aoCancelar={() => setAdicionando(false)}
            aoSalvar={async (dados) => {
              if (await acoes.aoAdicionar(dados)) setAdicionando(false);
            }}
          />
        ) : (
          <button
            type="button"
            onClick={() => setAdicionando(true)}
            disabled={acoes.ocupado || editando !== null}
            className={botao.secundario}
          >
            <span aria-hidden="true">+</span> Adicionar item
          </button>
        )}
      </div>
    </div>
  );
}

function Linha({
  item,
  numero,
  precos,
  ocupado,
  selecionado,
  aoSelecionar,
  aoEditar,
  aoInformarPreco,
  aoRemover,
}: {
  item: Item;
  numero: number;
  precos: boolean;
  ocupado: boolean;
  selecionado: boolean;
  aoSelecionar: () => void;
  aoEditar: () => void;
  aoInformarPreco: () => void;
  aoRemover: () => void;
}) {
  const valorSubtotal = subtotal(item);
  const semPreco = precos && item.custo_unitario === null;
  return (
    <tr
      className={`border-t border-border align-top hover:bg-surface-muted/60 ${selecionado ? "bg-primary-soft/60" : ""} ${semPreco ? "shadow-[inset_3px_0_0_var(--accent)]" : ""}`}
    >
      <td className="px-3 py-2.5 text-right text-xs text-muted tabular-nums">{numero}</td>
      <th scope="row" className="min-w-64 px-3 py-2.5 text-left font-normal">
        <button
          type="button"
          onClick={aoSelecionar}
          aria-pressed={selecionado}
          className="-mx-1 block min-h-6 rounded-sm px-1 text-left font-medium break-words hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {item.descricao}
        </button>
        <Calculo item={item} precos={precos} />
        {item.origens[0] ? (
          <p className="mt-0.5 text-xs text-muted print:hidden">
            {item.origens[0].obra_nome}, linha {item.origens[0].linha}
            {item.origens.length > 1 ? ` e mais ${item.origens.length - 1}` : ""}
          </p>
        ) : item.estatistica === "manual" ? (
          <p className="mt-0.5 text-xs text-muted print:hidden">Manual, sem obra de origem</p>
        ) : null}
      </th>
      <td className="px-3 py-2.5 text-muted">{item.unidade || <NaoIdentificado />}</td>
      <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
        {formatarNumero(Number(item.quantidade), casasDaUnidade(item.unidade))}
      </td>
      {precos ? (
        <>
          <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
            {item.custo_unitario === null ? (
              <>
                <span className="print:hidden">
                  <button
                    type="button"
                    onClick={aoInformarPreco}
                    disabled={ocupado}
                    className={`${botao.pequeno} min-h-8 border-accent text-sm`}
                    aria-label={`Informar o preço de ${item.descricao}`}
                  >
                    Informar preço
                  </button>
                </span>
                <span className="hidden print:inline"><NaoIdentificado /></span>
              </>
            ) : (
              formatarMoeda(Number(item.custo_unitario))
            )}
          </td>
          <td className="px-3 py-2.5 text-right font-medium whitespace-nowrap tabular-nums">
            {valorSubtotal === null ? <NaoIdentificado /> : formatarMoeda(valorSubtotal)}
          </td>
        </>
      ) : null}
      <td className="hidden px-3 py-2.5 print:table-cell">
        <Origens item={item} />
      </td>
      <td className="no-print sticky right-0 border-l border-border bg-surface px-2 py-1.5 whitespace-nowrap">
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={aoEditar}
            disabled={ocupado}
            className={`${botao.fantasma} size-10 p-0`}
            aria-label={`Editar item ${numero}: ${item.descricao}`}
            title="Editar"
          >
            <Pencil aria-hidden="true" className="size-4" />
          </button>
          <button
            type="button"
            onClick={aoRemover}
            disabled={ocupado}
            className={`${botao.fantasma} size-10 p-0 text-danger`}
            aria-label={`Remover item ${numero}: ${item.descricao}`}
            title="Remover"
          >
            <Trash2 aria-hidden="true" className="size-4" />
          </button>
        </div>
      </td>
    </tr>
  );
}

function Cartao({
  item,
  numero,
  precos,
  ocupado,
  aoEditar,
  aoInformarPreco,
  aoRemover,
}: {
  item: Item;
  numero: number;
  precos: boolean;
  ocupado: boolean;
  aoEditar: () => void;
  aoInformarPreco: () => void;
  aoRemover: () => void;
}) {
  const valorSubtotal = subtotal(item);
  const semPreco = precos && item.custo_unitario === null;
  return (
    <li className={`${card} flex flex-col gap-2 p-3 ${semPreco ? "border-l-4 border-l-accent" : ""}`}>
      <div className="flex items-start gap-2">
        <span className="mt-0.5 w-6 shrink-0 text-right text-xs text-muted tabular-nums">{numero}</span>
        <div className="min-w-0">
          <p className="font-medium wrap-anywhere">{item.descricao}</p>
          <Calculo item={item} precos={precos} />
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border pt-2">
        <div>
          <dt className="text-xs text-muted">Unidade</dt>
          <dd>{item.unidade || <NaoIdentificado />}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Quantidade</dt>
          <dd className="tabular-nums">{formatarNumero(Number(item.quantidade), casasDaUnidade(item.unidade))}</dd>
        </div>
        {precos ? (
          <>
            <div>
              <dt className="text-xs text-muted">Custo unit.</dt>
              <dd className="tabular-nums">
                {item.custo_unitario === null ? (
                  <button
                    type="button"
                    onClick={aoInformarPreco}
                    disabled={ocupado}
                    className={`${botao.pequeno} border-accent`}
                    aria-label={`Informar o preço de ${item.descricao}`}
                  >
                    Informar preço
                  </button>
                ) : (
                  formatarMoeda(Number(item.custo_unitario))
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Custo total</dt>
              <dd className="font-medium tabular-nums">
                {valorSubtotal === null ? <NaoIdentificado /> : formatarMoeda(valorSubtotal)}
              </dd>
            </div>
          </>
        ) : null}
      </dl>
      <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
        <div className="min-w-0 flex-1">
          <OrigensCompactas item={item} />
        </div>
        <div className="no-print flex shrink-0 gap-1">
          <button type="button" onClick={aoEditar} disabled={ocupado} className={botao.pequeno} aria-label={`Editar item ${numero}: ${item.descricao}`}>
            Editar
          </button>
          <button
            type="button"
            onClick={aoRemover}
            disabled={ocupado}
            className={`${botao.pequeno} text-danger`}
            aria-label={`Remover item ${numero}: ${item.descricao}`}
          >
            Remover
          </button>
        </div>
      </div>
    </li>
  );
}

type Erros = Partial<Record<"descricao" | "unidade" | "quantidade" | "custo", string>>;

function validar(valores: { descricao: string; unidade: string; quantidade: string; custo: string }) {
  const erros: Erros = {};
  if (!valores.descricao.trim()) erros.descricao = "Informe a descrição.";
  if (!valores.unidade.trim()) erros.unidade = "Informe a unidade.";
  if (lerNumero(valores.quantidade) === null) erros.quantidade = "Use um número, ex.: 12,5.";
  if (valores.custo.trim() && lerNumero(valores.custo) === null) erros.custo = "Use um número, ex.: 1250,00.";
  return erros;
}

function Erro({ id, texto }: { id: string; texto?: string }) {
  if (!texto) return null;
  return (
    <span id={id} className="mt-1 block text-xs text-danger">
      {texto}
    </span>
  );
}

function useEdicaoDoItem({
  item,
  precos,
  aoCancelar,
  aoSalvar,
}: {
  item: Item;
  precos: boolean;
  aoCancelar: () => void;
  aoSalvar: (dados: EdicaoDoItem) => Promise<void>;
}) {
  const casas = Math.max(casasDaUnidade(item.unidade), 2);
  const [valores, setValores] = useState({
    descricao: item.descricao,
    unidade: item.unidade,
    quantidade: paraCampo(item.quantidade, casas),
    custo: paraCampo(item.custo_unitario, 2),
  });
  const [erros, setErros] = useState<Erros>({});
  const mudar = (nome: keyof typeof valores) => (e: { target: { value: string } }) =>
    setValores((v) => ({ ...v, [nome]: e.target.value }));

  async function salvar() {
    const encontrados = validar(valores);
    setErros(encontrados);
    if (Object.keys(encontrados).length) return;
    const dados: EdicaoDoItem = {};
    if (valores.descricao.trim() !== item.descricao) dados.descricao = valores.descricao.trim();
    if (valores.unidade.trim() !== item.unidade) dados.unidade = valores.unidade.trim();
    const qtd = lerNumero(valores.quantidade) as number;
    if (qtd !== Number(item.quantidade)) dados.quantidade = String(qtd);
    if (precos) {
      const custo = lerNumero(valores.custo);
      const atual = item.custo_unitario === null ? null : Number(item.custo_unitario);
      if (custo !== atual) dados.custo_unitario = custo === null ? null : String(custo);
    }
    if (!Object.keys(dados).length) return aoCancelar();
    await aoSalvar(dados);
  }

  const teclas = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") aoCancelar();
    if (e.key === "Enter") {
      e.preventDefault();
      void salvar();
    }
  };

  return { valores, erros, mudar, salvar, teclas };
}

type PropsEdicao = {
  item: Item;
  numero: number;
  precos: boolean;
  ocupado: boolean;
  focarCusto: boolean;
  aoCancelar: () => void;
  aoSalvar: (dados: EdicaoDoItem) => Promise<void>;
};

function CartaoEmEdicao({ item, numero, precos, ocupado, focarCusto, aoCancelar, aoSalvar }: PropsEdicao) {
  const id = useId();
  const { valores, erros, mudar, salvar, teclas } = useEdicaoDoItem({ item, precos, aoCancelar, aoSalvar });
  const entrada = (
    nome: keyof typeof valores,
    rotulo: string,
    extra: { erro?: keyof Erros; decimal?: boolean; largura?: string; maxLength?: number; placeholder?: string; foco?: boolean },
  ) => {
    const erro = extra.erro ? erros[extra.erro] : undefined;
    return (
      <div className={`flex flex-col gap-1 ${extra.largura ?? ""}`}>
        <label htmlFor={`${id}-${nome}`} className="text-xs font-medium">{rotulo}</label>
        <input
          id={`${id}-${nome}`}
          value={valores[nome]}
          autoFocus={extra.foco}
          onChange={mudar(nome)}
          maxLength={extra.maxLength}
          placeholder={extra.placeholder}
          inputMode={extra.decimal ? "decimal" : undefined}
          aria-invalid={Boolean(erro)}
          aria-describedby={erro ? `${id}-${nome}-erro` : undefined}
          className={`${campo} h-11 w-full min-w-0 ${extra.decimal ? "text-right tabular-nums" : ""}`}
        />
        <Erro id={`${id}-${nome}-erro`} texto={erro} />
      </div>
    );
  };

  return (
    <li className={`${card} flex flex-col gap-3 border-primary p-3`} onKeyDown={teclas}>
      <p className="text-xs text-muted">Editando o item {numero}</p>
      {entrada("descricao", "Descrição", { erro: "descricao", maxLength: 255 })}
      <div className="grid grid-cols-2 gap-3">
        {entrada("unidade", "Unidade", { erro: "unidade", maxLength: 20 })}
        {entrada("quantidade", "Quantidade", { erro: "quantidade", decimal: true })}
        {precos ? entrada("custo", "Custo unit. em R$", { erro: "custo", decimal: true, placeholder: "não identificado", foco: focarCusto }) : null}
      </div>
      <Origens item={item} />
      <div className="flex gap-2">
        <button type="button" onClick={() => void salvar()} disabled={ocupado} className={botao.primario}>
          {ocupado ? "Salvando…" : "Salvar"}
        </button>
        <button type="button" onClick={aoCancelar} disabled={ocupado} className={botao.secundario}>
          Cancelar
        </button>
      </div>
    </li>
  );
}

function LinhaEmEdicao({ item, numero, precos, ocupado, focarCusto, aoCancelar, aoSalvar }: PropsEdicao) {
  const id = useId();
  const { valores, erros, mudar, salvar, teclas } = useEdicaoDoItem({ item, precos, aoCancelar, aoSalvar });

  return (
    <tr className="border-t border-border bg-primary-soft/40 align-top" onKeyDown={teclas}>
      <td className="px-3 py-2.5 text-right text-xs text-muted tabular-nums">{numero}</td>
      <th scope="row" className="px-2 py-2 text-left font-normal">
        <label htmlFor={`${id}-descricao`} className="sr-only">Descrição do item {numero}</label>
        <input
          id={`${id}-descricao`}
          autoFocus={!focarCusto}
          value={valores.descricao}
          onChange={mudar("descricao")}
          maxLength={255}
          aria-invalid={Boolean(erros.descricao)}
          aria-describedby={erros.descricao ? `${id}-erro-descricao` : undefined}
          className={campoTabela}
        />
        <Erro id={`${id}-erro-descricao`} texto={erros.descricao} />
      </th>
      <td className="px-2 py-2">
        <label htmlFor={`${id}-unidade`} className="sr-only">Unidade</label>
        <input
          id={`${id}-unidade`}
          value={valores.unidade}
          onChange={mudar("unidade")}
          maxLength={20}
          aria-invalid={Boolean(erros.unidade)}
          aria-describedby={erros.unidade ? `${id}-erro-unidade` : undefined}
          className={`${campoTabela} w-16`}
        />
        <Erro id={`${id}-erro-unidade`} texto={erros.unidade} />
      </td>
      <td className="px-2 py-2">
        <label htmlFor={`${id}-quantidade`} className="sr-only">Quantidade</label>
        <input
          id={`${id}-quantidade`}
          inputMode="decimal"
          value={valores.quantidade}
          onChange={mudar("quantidade")}
          aria-invalid={Boolean(erros.quantidade)}
          aria-describedby={erros.quantidade ? `${id}-erro-quantidade` : undefined}
          className={`${campoTabela} w-28 text-right tabular-nums`}
        />
        <Erro id={`${id}-erro-quantidade`} texto={erros.quantidade} />
      </td>
      {precos ? (
        <>
          <td className="px-2 py-2">
            <label htmlFor={`${id}-custo`} className="sr-only">Custo unitário em reais (vazio = não identificado)</label>
            <input
              id={`${id}-custo`}
              autoFocus={focarCusto}
              inputMode="decimal"
              placeholder="não identificado"
              value={valores.custo}
              onChange={mudar("custo")}
              aria-invalid={Boolean(erros.custo)}
              aria-describedby={erros.custo ? `${id}-erro-custo` : undefined}
              className={`${campoTabela} w-32 text-right tabular-nums`}
            />
            <Erro id={`${id}-erro-custo`} texto={erros.custo} />
          </td>
          <td className="px-3 py-2.5 text-right text-xs text-muted">Calculado ao salvar</td>
        </>
      ) : null}
      <td className="hidden px-3 py-2.5 print:table-cell">
        <Origens item={item} />
      </td>
      <td className="no-print sticky right-0 border-l border-border bg-surface px-2 py-2 whitespace-nowrap">
        <div className="flex flex-col items-stretch gap-1">
          <button type="button" onClick={() => void salvar()} disabled={ocupado} className={botao.pequeno}>
            {ocupado ? "Salvando…" : "Salvar"}
          </button>
          <button type="button" onClick={aoCancelar} disabled={ocupado} className={botao.fantasma}>
            Cancelar
          </button>
        </div>
      </td>
    </tr>
  );
}

function FormItemManual({
  precos,
  ocupado,
  aoCancelar,
  aoSalvar,
}: {
  precos: boolean;
  ocupado: boolean;
  aoCancelar: () => void;
  aoSalvar: (dados: ItemManualDoOrcamento) => Promise<void>;
}) {
  const id = useId();
  const [valores, setValores] = useState({ descricao: "", unidade: "", quantidade: "", custo: "" });
  const [erros, setErros] = useState<Erros>({});
  const mudar = (nome: keyof typeof valores) => (e: { target: { value: string } }) =>
    setValores((v) => ({ ...v, [nome]: e.target.value }));

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const encontrados = validar(valores);
    setErros(encontrados);
    if (Object.keys(encontrados).length) return;
    const custo = lerNumero(valores.custo);
    await aoSalvar({
      descricao: valores.descricao.trim(),
      unidade: valores.unidade.trim(),
      quantidade: String(lerNumero(valores.quantidade)),
      ...(precos && custo !== null ? { custo_unitario: String(custo) } : {}),
    });
  }

  const campoForm = (
    nome: keyof typeof valores,
    rotulo: string,
    extra: { erro?: keyof Erros; decimal?: boolean; dica?: string; largura: string },
  ) => {
    const erro = extra.erro ? erros[extra.erro] : undefined;
    const descritores = [extra.dica ? `${id}-${nome}-dica` : "", erro ? `${id}-${nome}-erro` : ""].filter(Boolean).join(" ");
    return (
      <div className={`flex flex-col gap-1 ${extra.largura}`}>
        <label htmlFor={`${id}-${nome}`} className="text-xs font-medium">{rotulo}</label>
        <input
          id={`${id}-${nome}`}
          value={valores[nome]}
          onChange={mudar(nome)}
          inputMode={extra.decimal ? "decimal" : undefined}
          aria-invalid={Boolean(erro)}
          aria-describedby={descritores || undefined}
          className={`${campo} h-10 ${extra.decimal ? "text-right tabular-nums" : ""}`}
        />
        {extra.dica ? <span id={`${id}-${nome}-dica`} className="text-xs text-muted">{extra.dica}</span> : null}
        <Erro id={`${id}-${nome}-erro`} texto={erro} />
      </div>
    );
  };

  return (
    <form onSubmit={enviar} aria-labelledby={`${id}-titulo`} className={`${card} flex flex-col gap-4 p-4`} noValidate>
      <div>
        <h3 id={`${id}-titulo`} className="text-base font-semibold">Novo item manual</h3>
        <p className="text-xs text-muted">Itens manuais não têm obra de origem e ficam marcados como “Manual”.</p>
      </div>
      <div className="flex flex-wrap items-start gap-3">
        {campoForm("descricao", "Descrição", { erro: "descricao", largura: "min-w-56 flex-1" })}
        {campoForm("unidade", "Unidade", { erro: "unidade", dica: "Ex.: m³, kg, un", largura: "w-28" })}
        {campoForm("quantidade", "Quantidade", { erro: "quantidade", decimal: true, largura: "w-32" })}
        {precos
          ? campoForm("custo", "Custo unitário em R$ (opcional)", { erro: "custo", decimal: true, largura: "w-44" })
          : null}
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={ocupado} className={botao.primario}>
          {ocupado ? "Salvando…" : "Adicionar item"}
        </button>
        <button type="button" onClick={aoCancelar} disabled={ocupado} className={botao.secundario}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

/** Como o valor foi obtido: estatística, número de obras e se o orçamentista ajustou. */
export function Calculo({ item, precos }: { item: Item; precos: boolean }) {
  const partes: string[] = [];
  const qtd = nomeEstatistica(item.estatistica);
  if (item.estatistica === "manual") partes.push("Inserido manualmente");
  else if (qtd) partes.push(item.n_obras ? `${qtd} de ${item.n_obras} ${item.n_obras === 1 ? "obra" : "obras"}` : qtd);
  const custo = nomeEstatistica(item.estatistica_custo);
  if (precos && custo && custo !== qtd) partes.push(`custo: ${custo.toLowerCase()}`);

  if (!partes.length && !item.ajustado) return null;
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
      {partes.length ? <span>{partes.join(", ")}</span> : null}
      {item.ajustado ? (
        <span className="rounded-full bg-primary-soft px-2 py-0.5 font-medium text-foreground">Ajustado</span>
      ) : null}
    </span>
  );
}

export function LinhaOrigem({ origem }: { origem: Origem }) {
  return (
    <>
      <Link href={rotas.obras({ id: origem.obra_id })} className="block break-words font-medium text-primary hover:underline" title={origem.obra_nome}>
        {origem.obra_nome}
      </Link>
      <span className="block break-words text-muted" title={origem.nome_arquivo}>
        <span className="font-mono break-all">{origem.nome_arquivo}</span>
        {origem.revisao ? `, rev. ${origem.revisao}` : ""}, {origem.aba}, linha {origem.linha}
      </span>
    </>
  );
}

/** Cartão do celular: uma linha truncada com contador; o toque expande as origens completas. */
function OrigensCompactas({ item }: { item: Item }) {
  if (!item.origens.length) return <Origens item={item} />;
  const [primeira, ...demais] = item.origens;
  const completo = `${primeira.obra_nome}, ${primeira.nome_arquivo}`;
  return (
    <details className="group/origens text-xs">
      <summary
        aria-label={`Origem: ${completo}${demais.length ? `, e mais ${demais.length}` : ""}. Toque para ver os detalhes`}
        className="flex min-h-10 cursor-pointer items-center gap-2 rounded-sm text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span className="min-w-0 flex-1 truncate font-medium text-primary" title={completo}>{primeira.obra_nome}</span>
        {demais.length ? <span className="shrink-0 tabular-nums" aria-hidden="true">+{demais.length}</span> : null}
      </summary>
      <ul className="mt-1 mb-2 space-y-1.5 border-l-2 border-border pl-2">
        {item.origens.map((origem) => (
          <li key={origem.item_planilha_id}><LinhaOrigem origem={origem} /></li>
        ))}
      </ul>
    </details>
  );
}

/** Primeira origem sempre visível; as demais abrem sob demanda (no PDF, só a contagem). */
function Origens({ item }: { item: Item }) {
  if (!item.origens.length) {
    return item.estatistica === "manual" ? <span className="text-xs text-muted">Sem obra de origem</span> : <NaoIdentificado />;
  }
  const [primeira, ...demais] = item.origens;
  return (
    <div className="max-w-72 text-xs">
      <LinhaOrigem origem={primeira} />
      {demais.length ? (
        <>
          <details className="no-print mt-1">
            <summary className="cursor-pointer rounded-sm font-medium text-muted hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              +{demais.length} {demais.length === 1 ? "origem" : "origens"}
            </summary>
            <ul className="mt-1 space-y-1.5 border-l-2 border-border pl-2">
              {demais.map((origem) => (
                <li key={origem.item_planilha_id}><LinhaOrigem origem={origem} /></li>
              ))}
            </ul>
          </details>
          {/* No PDF a lista completa explodiria o documento: fica a contagem. */}
          <p className="mt-0.5 hidden text-muted print:block">
            e mais {demais.length} {demais.length === 1 ? "origem" : "origens"} registradas no TRAÇO
          </p>
        </>
      ) : null}
    </div>
  );
}
