import type { Metadata, Viewport } from "next";
import { Barlow, Sofia_Sans_Extra_Condensed } from "next/font/google";
import "./globals.css";
import "./landing.css";
import "./app.css";
import { Providers } from "@/components/Providers";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";

const sofia = Sofia_Sans_Extra_Condensed({ subsets: ["latin"], weight: ["200", "300", "400"], variable: "--font-sofia", display: "swap" });
const barlow = Barlow({ subsets: ["latin"], weight: ["300", "400", "500"], variable: "--font-barlow", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: "Hide & Seek, confidential",
  description: "A hide-and-seek game on Zama fhEVM. Every hiding spot is ciphertext on-chain until the round is over.",
  icons: { icon: "/icon.svg" },
  openGraph: { title: "Hide & Seek, confidential", description: "Hiding spots stay encrypted on-chain. The seeker gets a limited number of guesses.", images: ["/hero-poster.svg"] },
};
export const viewport: Viewport = { themeColor: "#141210", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sofia.variable} ${barlow.variable}`}>
      <body>
        <Providers>
          <SiteHeader />
          <main id="main" style={{ flex: 1 }}>{children}</main>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
