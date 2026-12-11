"use client";
import { useEffect } from "react";
import { Theme } from "@astryxdesign/core/theme";
import { LayerProvider } from "@astryxdesign/core/Layer";
import { themes, defaultThemeSlug } from "@/astryx-themes";
import { restoreWallet } from "@/lib/wallet";

export function Providers({ children }: { children: React.ReactNode }) {
  useEffect(() => { restoreWallet(); }, []);
  return (
    <Theme theme={themes[defaultThemeSlug]} mode="dark">
      <LayerProvider><div className="hs-root">{children}</div></LayerProvider>
    </Theme>
  );
}
