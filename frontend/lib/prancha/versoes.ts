"use client";

import type { Documento } from "./documento";

/**
 * Versões salvas da prancha, no IndexedDB deste navegador (protótipo). O PDF original não é guardado:
 * só os objetos editados e as medições, presos à impressão digital (SHA-256) do arquivo e à página.
 */

export type Versao = { id: string; chave: string; salvaEm: string; rotulo: string; doc: Documento };
export type ResumoVersao = Omit<Versao, "doc"> & { objetos: number; medicoes: number };

const BANCO = "traco-pranchas";
const LOJA = "versoes";

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, erro) => {
    const pedido = indexedDB.open(BANCO, 1);
    pedido.onupgradeneeded = () => {
      const loja = pedido.result.createObjectStore(LOJA, { keyPath: "id" });
      loja.createIndex("chave", "chave");
    };
    pedido.onsuccess = () => ok(pedido.result);
    pedido.onerror = () => erro(pedido.error);
  });
}

function transacao<T>(modo: IDBTransactionMode, fazer: (loja: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return abrir().then(
    (banco) =>
      new Promise<T>((ok, erro) => {
        const pedido = fazer(banco.transaction(LOJA, modo).objectStore(LOJA));
        pedido.onsuccess = () => ok(pedido.result);
        pedido.onerror = () => erro(pedido.error);
      }).finally(() => banco.close()),
  );
}

export const chaveDa = (doc: Pick<Documento, "arquivo" | "pagina">) => `${doc.arquivo.impressao}:${doc.pagina}`;

export async function salvarVersao(doc: Documento, rotulo: string): Promise<Versao> {
  const versao: Versao = { id: crypto.randomUUID(), chave: chaveDa(doc), salvaEm: new Date().toISOString(), rotulo, doc };
  await transacao("readwrite", (loja) => loja.put(versao));
  return versao;
}

export async function listarVersoes(chave: string): Promise<ResumoVersao[]> {
  const todas = await transacao<Versao[]>("readonly", (loja) => loja.index("chave").getAll(chave));
  return todas
    .map(({ doc, ...v }) => ({ ...v, objetos: doc.objetos.filter((o) => !o.apagado).length, medicoes: doc.medicoes.length }))
    .sort((a, b) => b.salvaEm.localeCompare(a.salvaEm));
}

export const lerVersao = (id: string) => transacao<Versao | undefined>("readonly", (loja) => loja.get(id));
export const apagarVersao = (id: string) => transacao("readwrite", (loja) => loja.delete(id));
