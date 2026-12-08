const VALORES = new Set(["preco_unitario", "custo", "custo_direto_conhecido"]);

/** Os mesmos campos monetários são omitidos no cálculo corrente e na cópia emitida de cada serviço. */
export function mascararPrecosDeServico<T>(dados: T): T {
  if (Array.isArray(dados)) return dados.map(mascararPrecosDeServico) as T;
  if (typeof dados !== "object" || dados === null) return dados;
  return Object.fromEntries(Object.entries(dados).map(([campo, valor]) => [
    campo, VALORES.has(campo) ? null : mascararPrecosDeServico(valor),
  ])) as T;
}
