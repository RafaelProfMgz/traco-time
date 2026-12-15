"use client";

import { Cloud } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { botao } from "@/components/ui";
import { useIntegracoes } from "@/lib/integracoes";
import { baixarItem, detalharItem, mensagemDeErroMicrosoft, oneDriveConfigurado, validarItem } from "@/lib/onedrive";

type Props = {
  multiplo: boolean;
  /** Mesmo formato do atributo `accept` (ex.: ".xlsx,.csv"); sem ele, qualquer arquivo. */
  aceitos?: string;
  desativado?: boolean;
  aoEscolher: (arquivos: File[]) => void;
  aoErrar: (mensagens: string[]) => void;
};

/**
 * Escolhe arquivos no OneDrive pelo seletor da Microsoft e os entrega como `File`, igual ao campo
 * de arquivo do computador. Sem `NEXT_PUBLIC_MICROSOFT_CLIENT_ID`, não aparece.
 */
export function BotaoOneDrive(props: Props) {
  if (!oneDriveConfigurado) return null;
  return <BotaoOneDriveDaEmpresa {...props} />;
}

function BotaoOneDriveDaEmpresa(props: Props) {
  const consulta = useIntegracoes();
  const ligada = consulta && "dados" in consulta && consulta.dados.integracoes.some((item) => item.id === "onedrive" && item.ativa);
  return ligada ? <BotaoOneDriveConfigurado {...props} /> : null;
}

function BotaoOneDriveConfigurado({ multiplo, aceitos, desativado = false, aoEscolher, aoErrar }: Props) {
  const nomeDoQuadro = `onedrive-${useId().replace(/:/g, "")}`;
  const quadro = useRef<HTMLIFrameElement>(null);
  const fecharSeletor = useRef<(() => void) | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    void import("@/lib/onedrive-seletor").then((m) => m.concluirRedirecionamentoMicrosoft()).catch(() => undefined);
  }, []);

  async function baixar(refs: { id: string; driveId: string }[], tokenGraph: string) {
    const arquivos: File[] = [];
    const erros: string[] = [];
    try {
      for (const ref of refs) {
        try {
          const item = await detalharItem(ref, tokenGraph);
          const recusa = validarItem(item, aceitos);
          if (recusa) {
            erros.push(recusa);
            continue;
          }
          setStatus(`Baixando do OneDrive… ${item.name}`);
          arquivos.push(await baixarItem(item, tokenGraph));
        } catch (erro) {
          erros.push(erro instanceof Error ? erro.message : "Não foi possível baixar do OneDrive.");
        }
      }
    } finally {
      setStatus(null);
    }
    if (erros.length) aoErrar(erros);
    if (arquivos.length) aoEscolher(arquivos);
  }

  // Com o modal aberto e o iframe montado, carrega o seletor e espera a escolha.
  useEffect(() => {
    if (!token || !quadro.current) return;
    const iframe = quadro.current;
    let ativo = true;
    void (async () => {
      const { abrirSeletor } = await import("@/lib/onedrive-seletor");
      const seletor = abrirSeletor(iframe, token, { multiplo, aceitos });
      fecharSeletor.current = seletor.fechar;
      try {
        const refs = await seletor.escolhidos;
        if (!ativo) return;
        setToken(null);
        await baixar(refs, token);
      } catch (erro) {
        if (!ativo) return;
        setToken(null);
        const mensagem = mensagemDeErroMicrosoft(erro);
        if (mensagem) aoErrar([mensagem]);
      }
    })();
    return () => {
      ativo = false;
      fecharSeletor.current?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- abre uma vez por token
  }, [token]);

  async function abrir() {
    aoErrar([]);
    try {
      const { tokenGraph } = await import("@/lib/onedrive-seletor");
      const obtido = await tokenGraph();
      if (obtido) setToken(obtido); // null: saiu para o login da Microsoft e volta a esta página
    } catch (erro) {
      const mensagem = mensagemDeErroMicrosoft(erro);
      if (mensagem) aoErrar([mensagem]);
    }
  }

  return (
    <>
      <button type="button" className={botao.secundario} disabled={desativado || Boolean(status)} onClick={() => void abrir()}>
        <Cloud aria-hidden="true" className="size-4" />
        Do OneDrive
      </button>
      {status ? (
        <p role="status" className="text-sm font-medium">
          {status}
        </p>
      ) : null}
      <Dialog open={Boolean(token)} onOpenChange={(aberto) => (aberto ? undefined : fecharSeletor.current?.())}>
        <DialogContent className="app-shell flex h-[min(42rem,calc(100dvh-2rem))] flex-col gap-3 bg-surface sm:max-w-4xl" aria-describedby={`${nomeDoQuadro}-descricao`}>
          <DialogHeader>
            <DialogTitle>Escolher do OneDrive</DialogTitle>
            <DialogDescription id={`${nomeDoQuadro}-descricao`}>
              {multiplo ? "Escolha um ou mais arquivos." : "Escolha um arquivo."} Só os escolhidos são copiados para o Traço.
            </DialogDescription>
          </DialogHeader>
          <iframe ref={quadro} name={nomeDoQuadro} title="Seletor de arquivos do OneDrive" className="min-h-0 w-full flex-1 rounded-lg border border-border" />
        </DialogContent>
      </Dialog>
    </>
  );
}
