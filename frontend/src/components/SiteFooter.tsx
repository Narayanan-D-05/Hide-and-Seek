import { FACTORY_ADDRESS } from "@/lib/generated/contracts";
import { explorer, short } from "@/lib/chain";

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container site-footer__row">
        <p className="muted small">Built on Zama fhEVM, running on Sepolia.</p>
        <p className="small">
          Factory <a className="mono" href={explorer("address", FACTORY_ADDRESS)} target="_blank" rel="noreferrer">{short(FACTORY_ADDRESS, 5)}</a>
        </p>
      </div>
      <p className="site-footer__mark" aria-hidden="true">Hide &amp; Seek</p>
    </footer>
  );
}
