import { Suspense } from "react";
import { AreaIntegracoes } from "./AreaIntegracoes";

export default function Integracoes() {
  return (
    <Suspense fallback={<p role="status" className="text-muted">Carregando…</p>}>
      <AreaIntegracoes />
    </Suspense>
  );
}
