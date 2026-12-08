import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Alerta, botao, campo, card, NaoIdentificado } from "@/components/ui";
import { FORMATOS_ACEITOS, mensagensDoErro, TAMANHO_MAXIMO, type Separador } from "@/lib/importacao";
import {
  confirmarImportacaoObra, enviarPlanilhaDaObra, MAX_ARQUIVOS_OBRA, preverImportacaoObra, SITUACOES_OBRA,
  type LeituraObra, type ObraImportada, type OpcoesDaObra, type PedidoImportacaoObra, type PreviaObra,
} from "@/lib/importacao-obras";
import { rotas } from "@/lib/rotas";

type Planilha = {
  id: number;
  arquivo: File;
  envio?: Pick<LeituraObra, "nome_arquivo" | "sha256" | "tamanho_bytes">;
  previa?: PreviaObra;
  opcoes: OpcoesDaObra;
  validada?: boolean;
  lendo?: boolean;
  ignorarErros?: boolean;
  disciplina?: string;
  revisao?: string;
  erros?: string[];
};

const rotulo = "flex flex-col gap-1 text-sm font-medium";
const controle = `${campo} min-h-10 w-full font-normal`;
const caixa = "flex items-center gap-2 text-sm";
const checkbox = "size-4 shrink-0 accent-primary";

export function ImportarObra({ empresa, aoImportar }: { empresa: string; aoImportar: () => void }) {
  const [planilhas, setPlanilhas] = useState<Planilha[]>([]);
  const [proximoId, setProximoId] = useState(0);
  const [nome, setNome] = useState("");
  const [tipologia, setTipologia] = useState("");
  const [status, setStatus] = useState<PedidoImportacaoObra["status"] | "">("");
  const [incluirAlertas, setIncluirAlertas] = useState(false);
  const [justificativa, setJustificativa] = useState("");
  const [erroArquivos, setErroArquivos] = useState("");
  const [erros, setErros] = useState<string[]>([]);
  const [confirmando, setConfirmando] = useState(false);
  const [resultado, setResultado] = useState<ObraImportada>();

  function alterar(id: number, edicao: Partial<Planilha>) {
    setPlanilhas((lote) => lote.map((planilha) => planilha.id === id ? { ...planilha, ...edicao } : planilha));
  }

  function adicionar(arquivos: FileList | null) {
    if (!arquivos?.length) return;
    const selecionados = Array.from(arquivos);
    if (planilhas.length + selecionados.length > MAX_ARQUIVOS_OBRA) {
      setErroArquivos(`Selecione até ${MAX_ARQUIVOS_OBRA} planilhas por obra.`);
      return;
    }
    const invalido = selecionados.find((arquivo) =>
      !/^[^/\\\u0000-\u001f]+\.(csv|xlsx|xlsm)$/i.test(arquivo.name) ||
      arquivo.name.length > 255 || arquivo.size === 0 || arquivo.size > TAMANHO_MAXIMO,
    );
    if (invalido) {
      setErroArquivos(`Confira o nome, o formato e o tamanho de ${invalido.name}. A planilha deve ter até 10 MiB e conter dados.`);
      return;
    }
    setErroArquivos("");
    setPlanilhas([...planilhas, ...selecionados.map((arquivo, indice) => ({ id: proximoId + indice, arquivo, opcoes: {} }))]);
    setProximoId(proximoId + selecionados.length);
  }

  async function conferir(planilha: Planilha) {
    alterar(planilha.id, { lendo: true, erros: [], validada: false, ignorarErros: false });
    try {
      const envio = planilha.envio ?? await enviarPlanilhaDaObra(empresa, planilha.arquivo);
      alterar(planilha.id, { envio });
      const previa = await preverImportacaoObra(empresa, { ...envio, ...planilha.opcoes });
      alterar(planilha.id, {
        previa, validada: true, opcoes: {
          ...planilha.opcoes, mapeamento: previa.mapeamento, aba: previa.aba ?? undefined,
          separador: previa.separador ?? undefined, linha_cabecalho: previa.linha_cabecalho,
        },
      });
    } catch (erro) {
      alterar(planilha.id, { erros: mensagensDoErro(erro) });
    } finally {
      alterar(planilha.id, { lendo: false });
    }
  }

  const isRevisada = (planilha: Planilha) =>
    planilha.validada && planilha.previa && !planilha.previa.erros_mapeamento.length;
  const prontas = planilhas.length > 0 && planilhas.every((p) =>
    isRevisada(p) && p.previa && p.previa.total_linhas > p.previa.total_com_erro &&
    (!p.previa.total_com_erro || p.ignorarErros),
  );
  const totais = planilhas.reduce((total, p) => {
    if (isRevisada(p) && p.previa) {
      total.aptas += p.previa.total_linhas - p.previa.total_com_erro - p.previa.total_com_alerta;
      total.alertas += p.previa.total_com_alerta;
    }
    return total;
  }, { aptas: 0, alertas: 0 });
  const aprovarAlertas = incluirAlertas && totais.alertas > 0;
  const podeConfirmar = prontas && (totais.aptas > 0 || aprovarAlertas) &&
    (!aprovarAlertas || justificativa.trim().length >= 5) && Boolean(nome.trim() && status);

  async function confirmar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!podeConfirmar || !status || confirmando) return;
    setConfirmando(true);
    setErros([]);
    try {
      const arquivos = planilhas.map((p) => {
        if (!p.envio) throw new Error("Confira a prévia de todas as planilhas.");
        return {
          ...p.envio, ...p.opcoes, disciplina: p.disciplina?.trim() || undefined,
          revisao: p.revisao?.trim() || undefined, ignorar_linhas_com_erro: Boolean(p.ignorarErros),
        };
      });
      const obra = await confirmarImportacaoObra(empresa, {
        nome: nome.trim(), tipologia: tipologia.trim() || undefined, status, arquivos,
        incluir_alertas: aprovarAlertas, justificativa: aprovarAlertas ? justificativa.trim() : undefined,
      });
      setResultado(obra);
      aoImportar();
    } catch (erro) {
      setErros(mensagensDoErro(erro));
    } finally {
      setConfirmando(false);
    }
  }

  if (resultado) return (
    <Alerta titulo={resultado.reaproveitada ? "Esta obra já foi importada" : "Obra importada"} tom="success">
      <div className="grid gap-3">
        <p role="status">
          {resultado.arquivos.reduce((n, arquivo) => n + arquivo.aprovadas, 0)} linhas aprovadas e{" "}
          {resultado.arquivos.reduce((n, arquivo) => n + arquivo.pendentes, 0)} pendentes.
        </p>
        <Link href={rotas.obras({ id: resultado.obra_id })} scroll={false} className={botao.secundario}>Abrir obra</Link>
      </div>
    </Alerta>
  );

  return (
    <form className="grid gap-5" onSubmit={confirmar} aria-label="Importação de obra">
      <fieldset disabled={confirmando} className="grid min-w-0 gap-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className={rotulo}>Nome da obra
            <input className={controle} required maxLength={200} value={nome} onChange={(e) => setNome(e.target.value)} />
          </label>
          <label className={rotulo}>Tipologia (opcional)
            <input className={controle} maxLength={80} value={tipologia} onChange={(e) => setTipologia(e.target.value)} />
          </label>
          <label className={rotulo}>Situação da obra
            <select className={controle} required value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="">Selecione a situação</option>
              {Object.entries(SITUACOES_OBRA).map(([valor, texto]) => <option key={valor} value={valor}>{texto}</option>)}
            </select>
          </label>
        </div>
        <label className={rotulo}>Planilhas da obra
          <input className={`${controle} py-2`} type="file" multiple accept={FORMATOS_ACEITOS} aria-describedby="limites-planilhas-obra"
            onChange={(e) => { adicionar(e.target.files); e.target.value = ""; }} />
          <span className="text-muted font-normal" id="limites-planilhas-obra">Até 5 arquivos CSV, XLSX ou XLSM, com até 10 MiB cada.</span>
        </label>
        {erroArquivos ? <Alerta tom="danger" titulo="Confira os arquivos">{erroArquivos}</Alerta> : null}

        {planilhas.map((planilha) => (
          <PlanilhaDaObra key={planilha.id} planilha={planilha} alterar={(edicao) => alterar(planilha.id, edicao)}
            conferir={() => conferir(planilha)} remover={() => setPlanilhas((lote) => lote.filter((p) => p.id !== planilha.id))} />
        ))}

        {prontas ? (
          <div className={`${card} grid gap-3 p-4`}>
            <p className="font-medium">Revisão da importação</p>
            <p className="text-sm text-muted">{totais.aptas} linhas aptas e {totais.alertas} com alerta. Só as linhas aprovadas entram na busca.</p>
            {totais.alertas > 0 ? (
              <>
                <label className={caixa}>
                  <input type="checkbox" className={checkbox} checked={incluirAlertas} onChange={(e) => setIncluirAlertas(e.target.checked)} />
                  Aprovar também as linhas com alerta
                </label>
                {aprovarAlertas ? (
                  <label className={rotulo}>Justificativa da aprovação
                    <textarea className={controle} value={justificativa} required minLength={5} maxLength={500}
                      onChange={(e) => setJustificativa(e.target.value)} />
                    <span className="font-normal text-muted">Mínimo de cinco caracteres. O texto fica no histórico de revisão.</span>
                  </label>
                ) : <p className="text-sm text-muted">As linhas com alerta ficarão na fila de revisão.</p>}
              </>
            ) : null}
          </div>
        ) : null}
        {erros.length ? <MensagensDeErro titulo="Importação pendente" erros={erros} /> : null}
        <button disabled={!podeConfirmar || confirmando} className={`${botao.primario} justify-self-start`} type="submit">
          {confirmando ? "Aprovando…" : "Aprovar e importar obra"}
        </button>
      </fieldset>
    </form>
  );
}

type PropsPlanilha = {
  planilha: Planilha;
  alterar: (edicao: Partial<Planilha>) => void;
  conferir: () => void;
  remover: () => void;
};

function PlanilhaDaObra({ planilha, alterar, conferir, remover }: PropsPlanilha) {
  const { id, arquivo, previa, opcoes, validada, lendo, erros } = planilha;
  const opcoesEstruturais = (edicao: OpcoesDaObra) =>
    alterar({ opcoes: { ...opcoes, ...edicao, mapeamento: undefined }, validada: false });
  const ehCsv = arquivo.name.toLowerCase().endsWith(".csv");

  return (
    <fieldset disabled={lendo} className={`${card} grid min-w-0 gap-4 p-4`}>
      <legend className="max-w-full truncate px-1 font-medium" title={arquivo.name}>{arquivo.name}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={rotulo}>Disciplina (opcional)
          <input className={controle} value={planilha.disciplina ?? ""} maxLength={80} onChange={(e) => alterar({ disciplina: e.target.value })} />
        </label>
        <label className={rotulo}>Revisão do arquivo (opcional)
          <input className={controle} value={planilha.revisao ?? ""} maxLength={20} onChange={(e) => alterar({ revisao: e.target.value })} />
        </label>
        {ehCsv ? (
          <label className={rotulo}>Separador do CSV
            <select className={controle} value={opcoes.separador ?? ""}
              onChange={(e) => opcoesEstruturais({ separador: (e.target.value || undefined) as Separador | undefined })}>
              <option value="">Detectar automaticamente</option>
              <option value=";">Ponto e vírgula</option>
              <option value=",">Vírgula</option>
            </select>
          </label>
        ) : previa?.abas.length ? (
          <label className={rotulo}>Aba
            <select className={controle} value={opcoes.aba ?? ""} onChange={(e) => opcoesEstruturais({ aba: e.target.value, linha_cabecalho: undefined })}>
              {previa.abas.map((aba) => <option key={aba} value={aba}>{aba}</option>)}
            </select>
          </label>
        ) : !ehCsv && erros?.length ? (
          <label className={rotulo}>Nome da aba (opcional)
            <input className={controle} value={opcoes.aba ?? ""} maxLength={31}
              onChange={(e) => opcoesEstruturais({ aba: e.target.value || undefined })} />
          </label>
        ) : null}
        <label className={rotulo}>Linha do cabeçalho (opcional)
          <input className={controle} type="number" min={1} max={1048576} value={opcoes.linha_cabecalho ?? ""}
            onChange={(e) => opcoesEstruturais({ linha_cabecalho: e.target.value ? e.target.valueAsNumber : undefined })} />
          <span className="font-normal text-muted">Em branco, usa a primeira linha preenchida.</span>
        </label>
        <label className={rotulo}>Separador decimal
          <select className={controle} value={opcoes.convencao_decimal ?? "virgula"}
            onChange={(e) => alterar({ opcoes: { ...opcoes, convencao_decimal: e.target.value as OpcoesDaObra["convencao_decimal"] }, validada: false })}>
            <option value="virgula">Vírgula (1,25)</option>
            <option value="ponto">Ponto (1.25)</option>
          </select>
        </label>
      </div>
      {previa && opcoes.mapeamento ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {previa.campos.map(({ campo: chave, rotulo: nome, obrigatorio }) => (
            <label key={chave} className={rotulo}>{nome}{obrigatorio ? "" : " (opcional)"}
              <select className={controle} value={opcoes.mapeamento?.[chave] ?? ""}
                onChange={(e) => alterar({ opcoes: { ...opcoes, mapeamento: {
                  ...opcoes.mapeamento, [chave]: e.target.value ? Number(e.target.value) : null,
                } }, validada: false })}>
                <option value="">{obrigatorio ? "Selecione a coluna" : "Não identificado"}</option>
                {previa.cabecalhos.map((coluna, i) => <option key={i} value={i}>{i + 1} · {coluna ?? "Sem cabeçalho"}</option>)}
              </select>
            </label>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button className={botao.secundario} type="button" onClick={conferir}>
          {lendo ? "Lendo planilha…" : previa ? "Atualizar prévia" : "Ler planilha"}
        </button>
        <button type="button" className={botao.fantasma} onClick={remover}>Remover planilha</button>
      </div>
      {lendo ? <p role="status" className="sr-only">Lendo {arquivo.name}</p> : null}
      {erros?.length ? <MensagensDeErro titulo="Confira a prévia" erros={erros} /> : null}
      {previa && validada ? <RevisarPlanilha id={id} previa={previa} ignorarErros={Boolean(planilha.ignorarErros)} alterar={alterar} /> : null}
    </fieldset>
  );
}

function RevisarPlanilha({ id, previa, ignorarErros, alterar }: Pick<PropsPlanilha, "alterar"> & {
  id: number; previa: PreviaObra; ignorarErros: boolean;
}) {
  return (
    <section className="grid min-w-0 gap-3 border-t border-border pt-4" aria-labelledby={`previa-obra-${id}`}>
      <h3 id={`previa-obra-${id}`} className="font-semibold">Prévia da planilha</h3>
      <div className="overflow-x-auto rounded-xl border border-border" tabIndex={0} role="region" aria-label="Amostra da planilha">
        <table className="tabela w-full text-left text-sm">
          <thead className="bg-surface-muted">
            <tr>
              <th scope="col" className="px-3 py-2">Linha</th>
              {previa.cabecalhos.map((coluna, i) => <th key={i} scope="col" className="px-3 py-2">{coluna ?? `Coluna ${i + 1}`}</th>)}
            </tr>
          </thead>
          <tbody>
            {previa.amostra.map(({ numero, celulas }) => (
              <tr key={numero} className="border-t border-border">
                <th scope="row" className="px-3 py-2 tabular-nums">{numero}</th>
                {previa.cabecalhos.map((_, i) => (
                  <td key={i} className="min-w-28 max-w-64 wrap-anywhere px-3 py-2">{celulas[i] || <NaoIdentificado />}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {previa.alertas.length > 0 ? (
        <Alerta tom="warning" titulo="Avisos do arquivo"><ul>{previa.alertas.map((aviso) => <li key={aviso}>{aviso}</li>)}</ul></Alerta>
      ) : null}
      {previa.erros_mapeamento.length ? (
        <MensagensDeErro titulo="Corrija o mapeamento e atualize a prévia" erros={previa.erros_mapeamento.map((e) => e.mensagem)} />
      ) : (
        <>
          <p className="text-sm text-muted" role="status">
            {previa.total_linhas} linhas de dados · {previa.total_com_erro} com erro · {previa.total_com_alerta} com alerta
          </p>
          {!previa.total_linhas || previa.total_linhas === previa.total_com_erro ? (
            <Alerta tom="danger" titulo="Nenhuma linha pode ser importada">Corrija a planilha ou confira a aba, o cabeçalho e o mapeamento.</Alerta>
          ) : null}
          <ProblemasDaPlanilha titulo="Linhas com erro" total={previa.total_com_erro} linhas={previa.linhas_com_erro} />
          <ProblemasDaPlanilha titulo="Linhas com alerta" total={previa.total_com_alerta} linhas={previa.linhas_com_alerta} />
          {previa.total_com_erro > 0 && previa.total_com_erro < previa.total_linhas ? (
            <label className={caixa}>
              <input className={checkbox} type="checkbox" checked={ignorarErros}
                onChange={(e) => alterar({ ignorarErros: e.target.checked })} />
              Continuar sem importar as linhas com erro desta planilha
            </label>
          ) : null}
        </>
      )}
    </section>
  );
}

function ProblemasDaPlanilha({ titulo, total, linhas }: { titulo: string; total: number; linhas: PreviaObra["linhas_com_erro"] }) {
  if (total === 0) return null;
  return (
    <details className="rounded-lg border border-border px-3 py-2 text-sm" open>
      <summary className="cursor-pointer font-medium">{titulo} ({total})</summary>
      <ul className="mt-1 space-y-1 text-muted">
        {linhas.map(({ numero, mensagens }) => <li key={numero}><strong>Linha {numero}</strong> · {mensagens.join(" ")}</li>)}
      </ul>
      {total > linhas.length ? <p className="mt-1 text-muted">Mostrando as primeiras {linhas.length} linhas desta lista.</p> : null}
    </details>
  );
}

function MensagensDeErro({ titulo, erros }: { titulo: string; erros: string[] }) {
  return <Alerta tom="danger" titulo={titulo}><ul>{erros.map((erro, i) => <li key={i}>{erro}</li>)}</ul></Alerta>;
}
