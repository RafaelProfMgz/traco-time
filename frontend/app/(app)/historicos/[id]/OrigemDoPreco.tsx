import { NaoIdentificado } from "@/components/ui";
import type { TextoDaCobertura } from "@/lib/cobertura";
import { Calculo, LinhaOrigem, type Item } from "./TabelaItens";

/** Coluna lateral: de qual obra e de qual linha da planilha veio o valor do item escolhido. */
export function OrigemDoPreco({
  item,
  precos,
  cobertura,
}: {
  item: Item | null;
  precos: boolean;
  cobertura: TextoDaCobertura;
}) {
  return (
    <aside
      id="origem-do-preco"
      aria-labelledby="titulo-origem"
      className="no-print hidden border-l-[3px] border-accent py-0.5 pl-4 text-sm text-muted md:block lg:sticky lg:top-6"
    >
      <h2 id="titulo-origem" className="text-[0.9375rem] font-bold text-foreground">De onde vem cada preço</h2>
      <div aria-live="polite" className="mt-2 flex flex-col gap-3">
        {item ? (
          <>
            <div>
              <p className="font-medium text-foreground wrap-anywhere">{item.descricao}</p>
              <Calculo item={item} precos={precos} />
            </div>
            {precos && item.custo_unitario === null ? (
              <p className="text-warning">Este item ainda está sem preço. Use “Informar preço” na linha.</p>
            ) : null}
            {item.origens.length ? (
              <ul className="flex flex-col gap-2 text-xs">
                {item.origens.map((origem) => (
                  <li key={origem.item_planilha_id}>
                    <LinhaOrigem origem={origem} />
                  </li>
                ))}
              </ul>
            ) : item.estatistica === "manual" ? (
              <p>Item manual, sem obra de origem.</p>
            ) : (
              <p>
                Origem <NaoIdentificado />
              </p>
            )}
          </>
        ) : (
          <p>Escolha o nome de um item na tabela para ver de qual obra e de qual linha da planilha veio o valor.</p>
        )}
        {precos ? (
          <p className="text-xs">
            {cobertura.valor === null ? (
              cobertura.completo
            ) : (
              <>
                {cobertura.titulo}: <strong className="text-foreground">{cobertura.valor}</strong> · {cobertura.detalhe}
              </>
            )}
          </p>
        ) : null}
      </div>
    </aside>
  );
}
