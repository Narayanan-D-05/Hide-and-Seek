import Link from "next/link";
import Image from "next/image";
import { WalletButton } from "./WalletButton";

export function SiteHeader() {
  return (
    <header className="site-header">
      <div className="container site-header__row">
        <Link href="/" className="brand" aria-label="Hide and Seek, home">
          <Image src="/logo.svg" alt="" width={36} height={36} priority />
          <span className="brand__name">Hide &amp; Seek</span>
        </Link>
        <nav className="site-nav" aria-label="Primary">
          <Link href="/play">Rooms</Link>
          <Link href="/create">Create</Link>
          <Link href="/#how">How it works</Link>
        </nav>
        <WalletButton />
      </div>
    </header>
  );
}
