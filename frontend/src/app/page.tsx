import Link from "next/link";
import { SceneLayer } from "@/components/landing/SceneLayer";
import { LiveFigures } from "@/components/landing/LiveFigures";

const steps = [
  ["01", "Join", "Stake Sepolia ETH and take a seat."],
  ["02", "Hide", "Pick a box. It is encrypted before it leaves your browser."],
  ["03", "Seek", "Guess a box. Only the seeker can read the answer."],
  ["04", "Reveal", "Zama’s key service decrypts. The contract checks the proof."],
];
const sheet: [string, string][] = [
  ["Hider position", "Ciphertext, readable only by that hider"],
  ["Search result", "Ciphertext, readable only by the seeker"],
  ["Found flags", "Encrypted until the round reveal"],
  ["Reveal", "Decrypted by Zama’s KMS, verified on-chain"],
  ["Stake and score", "Public"],
];
const modes: [string, string][] = [
  ["Targeted", "Name a hider and a box. Get a private hit or miss."],
  ["Open box", "Count the hiders in a box, not who they are."],
  ["Hybrid", "Counts first, then targeted guesses."],
  ["Proximity", "Distance to the nearest unfound hider."],
  ["X-ray", "Count hiders in a two by two area."],
  ["Smoke", "A hider skips the next proximity hint."],
  ["Move windows", "Hiders may slip to a new box."],
];

export default function Landing() {
  return (
    <>
      <SceneLayer />
      <div className="landing">
        <section className="hero container" aria-labelledby="hero-h">
          <h1 id="hero-h">Hide where no one can look.</h1>
          <p className="hero__lede">Your hiding spot stays encrypted until the round ends.</p>
          <div className="hero__actions">
            <Link className="btn btn--primary" href="/play">Play on Sepolia</Link>
            <Link className="btn" href="/create">Create a room</Link>
          </div>
        </section>

        <section className="band container" id="how" aria-labelledby="how-h">
          <h2 id="how-h">A round, start to finish</h2>
          <ol className="strip">
            {steps.map(([n, t, d]) => (
              <li key={n} className="strip__cell">
                <span className="figure strip__n" aria-hidden="true">{n}</span>
                <h3>{t}</h3>
                <p className="muted">{d}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="band container" aria-labelledby="sees-h">
          <h2 id="sees-h">What the chain can see</h2>
          <dl className="sheet">
            {sheet.map(([k, v]) => (
              <div key={k} className="sheet__row">
                <dt className="muted">{k}</dt>
                <dd><h4>{v}</h4></dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="band container" aria-labelledby="modes-h">
          <h2 id="modes-h">Ways to search</h2>
          <dl className="sheet">
            {modes.map(([k, v]) => (
              <div key={k} className="sheet__row">
                <dt><h4>{k}</h4></dt>
                <dd className="muted">{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="band well grained" aria-labelledby="live-h">
          <div className="container">
            <h2 id="live-h">Live on Sepolia</h2>
            <LiveFigures />
          </div>
        </section>

        <section className="band container cta" aria-labelledby="cta-h">
          <h2 id="cta-h">Your turn to hide.</h2>
          <div className="hero__actions">
            <Link className="btn btn--primary" href="/play">Find a room</Link>
            <Link className="btn" href="/create">Create a room</Link>
          </div>
        </section>
      </div>
    </>
  );
}
