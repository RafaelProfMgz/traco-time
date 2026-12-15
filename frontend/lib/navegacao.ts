import { Activity, Building2, ClipboardCheck, FileText, Home, MessageSquareText, Package, PencilRuler, Plug, Tags, type LucideIcon } from "lucide-react";

export type ItemNavegacao = { href: string; rotulo: string; curto: string; icone: LucideIcon };

export const INICIO: ItemNavegacao = { href: "/dashboard", rotulo: "Início", curto: "Início", icone: Home };
export const PLANEJAR: ItemNavegacao = { href: "/projetar", rotulo: "Planejar", curto: "Planejar", icone: MessageSquareText };
export const ORCAMENTOS: ItemNavegacao = { href: "/historicos", rotulo: "Orçamentos", curto: "Orçamentos", icone: FileText };
export const OBRAS: ItemNavegacao = { href: "/obras", rotulo: "Obras", curto: "Obras", icone: Building2 };
export const FORNECEDORES: ItemNavegacao = { href: "/fornecedores", rotulo: "Fornecedores", curto: "Fornecedores", icone: Package };
export const PRECOS: ItemNavegacao = { href: "/precos", rotulo: "Tabela de preços", curto: "Preços", icone: Tags };
export const REVISAO: ItemNavegacao = { href: "/revisao", rotulo: "Revisão em lote", curto: "Revisão", icone: ClipboardCheck };
export const PRANCHAS: ItemNavegacao = { href: "/pranchas", rotulo: "Prancha editável", curto: "Pranchas", icone: PencilRuler };
export const INTEGRACOES: ItemNavegacao = { href: "/integracoes", rotulo: "Integrações", curto: "Integrações", icone: Plug };
export const ADMIN: ItemNavegacao = { href: "/admin", rotulo: "Central administrativa", curto: "Admin", icone: Activity };
