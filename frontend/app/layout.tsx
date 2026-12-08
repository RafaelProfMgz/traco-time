import type { Metadata, Viewport } from "next";
import { Archivo, Inter, JetBrains_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { RegistrarServiceWorker } from "@/components/app/RegistrarServiceWorker";
import { SCRIPT_TEMA } from "@/lib/tema";
import "./globals.css";

// Inter: fonte corporativa moderna, feita para tela, com números tabulares (alinham em coluna).
// JetBrains Mono só para códigos e nomes de arquivo. O next/font serve os arquivos junto com o app.
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

// Archivo com eixo de largura: títulos da área logada (font-stretch no CSS).
const archivo = Archivo({
  variable: "--font-archivo",
  subsets: ["latin"],
  axes: ["wdth"],
  display: "swap",
});

const mono = JetBrains_Mono({
  variable: "--font-codigo",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "TRAÇO",
  description: "O histórico da obra a serviço do próximo orçamento.",
  applicationName: "TRAÇO",
  appleWebApp: { capable: true, title: "TRAÇO", statusBarStyle: "default" },
  icons: {
    icon: [{ url: "/icons/icone-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#252525" },
    { media: "(prefers-color-scheme: dark)", color: "#111214" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="pt-BR"
      suppressHydrationWarning
      className={`${inter.variable} ${archivo.variable} ${mono.variable} h-full antialiased`}
    >
      <head>
        {/* Aplica o tema escolhido antes da primeira pintura (sem piscar o tema errado). */}
        <script dangerouslySetInnerHTML={{ __html: SCRIPT_TEMA }} />
      </head>
      <body className="flex min-h-full flex-col font-sans text-sm">
        {children}
        <RegistrarServiceWorker />
        <Analytics />
      </body>
    </html>
  );
}
