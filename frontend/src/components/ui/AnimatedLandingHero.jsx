import { useEffect, useRef, useState } from "react";
import "./AnimatedLandingHero.css";

const logo = "/favicon-96x96.png";

export default function AnimatedLandingHero({ onLogin, onRegister }) {
  const [night, setNight] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [audioError, setAudioError] = useState("");
  const audio = useRef(null);

  useEffect(() => () => {
    if (audio.current) void audio.current.context.close();
  }, []);

  async function toggleSound() {
    try {
      if (!audio.current) {
        const AudioContextType = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextType) {
          setAudioError("This browser does not support the soundscape.");
          return;
        }

        const context = new AudioContextType();
        const master = context.createGain();
        master.gain.value = 0;
        master.connect(context.destination);

        const notes = [
          { frequency: 110, type: "sine", level: 0.12 },
          { frequency: 164.81, type: "triangle", level: 0.035 }
        ];
        const voices = notes.map(note => {
          const oscillator = context.createOscillator();
          const gain = context.createGain();
          oscillator.type = note.type;
          oscillator.frequency.value = note.frequency;
          gain.gain.value = note.level;
          oscillator.connect(gain);
          gain.connect(master);
          oscillator.start();
          return oscillator;
        });
        audio.current = { context, master, voices };
      }

      const { context, master } = audio.current;
      if (soundOn) {
        master.gain.setTargetAtTime(0, context.currentTime, 0.25);
        setSoundOn(false);
      } else {
        await context.resume();
        master.gain.setTargetAtTime(0.08, context.currentTime, 0.35);
        setSoundOn(true);
      }
      setAudioError("");
    } catch (error) {
      setAudioError("The soundscape could not be started.");
      console.error("Could not start the landing-page soundscape", error.name || "Error");
    }
  }

  return <div className="landing-page" data-scene={night ? "night" : "day"}>
    <div className="landing-atmosphere" aria-hidden="true">
      <div className="landing-orb" />
      <div className="landing-horizon landing-horizon-back" />
      <div className="landing-horizon landing-horizon-front" />
    </div>
    <header className="landing-header">
      <a className="landing-brand" href="#" aria-label="Gallerio home">
        <img src={logo} alt="" />
        <span>Gallerio</span>
      </a>
      <nav className="landing-nav" aria-label="Main navigation">
        <a href="#how">How it works</a>
        <a href="#privacy">Privacy</a>
      </nav>
      <button className="landing-signin" type="button" onClick={onLogin}>Sign in</button>
    </header>

    <main>
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="landing-copy">
          <span className="landing-eyebrow"><span /> A private home for your photographs</span>
          <h1 id="landing-title">Keep the moments.<br /><em>Choose who sees.</em></h1>
          <p>Your photographs stay yours. Gather them in one calm, private space, then share only what you choose with the people you trust.</p>
          <div className="landing-actions">
            <button type="button" className="landing-primary" onClick={onRegister}>Create your private vault <span aria-hidden="true">→</span></button>
            <a className="landing-secondary" href="#how">Explore Gallerio</a>
          </div>
          <div className="landing-assurance"><span className="material-symbols-outlined" aria-hidden="true">verified_user</span> Private by default · Shared on your terms</div>
        </div>

        <div className="landing-art" aria-hidden="true">
          <div className="landing-art-ring landing-art-ring-one" />
          <div className="landing-art-ring landing-art-ring-two" />
          <div className="landing-memory-card landing-memory-card-back">
            <span className="landing-card-mark" />
            <span className="landing-card-line" />
            <span className="landing-card-line short" />
          </div>
          <div className="landing-memory-card landing-memory-card-front">
            <img className="landing-memory-photo" src="/landing-portrait.png" alt="" width="287" height="437" decoding="async" fetchPriority="high" />
            <span className="landing-card-label">YOUR MEMORIES</span>
            <span className="landing-card-rule" />
            <span className="landing-card-note">Kept close.<br />Shared with care.</span>
          </div>
          <div className="landing-art-caption"><span className="landing-art-dot" /> Your space, your choice</div>
        </div>
      </section>

      <section className="landing-details" id="how">
        <div className="landing-section-heading">
          <span className="landing-eyebrow">A more thoughtful way to keep memories</span>
          <h2>Organized for you.<br /><em>Opened only by you.</em></h2>
        </div>
        <div className="landing-feature-grid">
          <article>
            <span className="material-symbols-outlined" aria-hidden="true">lock</span>
            <h3>Private from the start</h3>
            <p>Your library is visible only to you until you grant someone access.</p>
          </article>
          <article>
            <span className="material-symbols-outlined" aria-hidden="true">collections_bookmark</span>
            <h3>Albums with intention</h3>
            <p>Bring photographs together and choose who can view, comment, or download.</p>
          </article>
          <article id="privacy">
            <span className="material-symbols-outlined" aria-hidden="true">diversity_3</span>
            <h3>Share with people you trust</h3>
            <p>Build your own trusted circle. You can change or revoke access whenever you need.</p>
          </article>
        </div>
        <div className="landing-bottom-cta" id="get-started">
          <div><span className="landing-eyebrow">Start with what matters</span><h2>A little more space for your memories.</h2></div>
          <button type="button" className="landing-primary" onClick={onRegister}>Create an account <span aria-hidden="true">→</span></button>
        </div>
      </section>
    </main>

    <div className="landing-controls" aria-label="Experience controls">
      <button type="button" onClick={() => setNight(value => !value)} aria-label={night ? "Switch to daytime colors" : "Switch to evening colors"}>
        <span className="material-symbols-outlined" aria-hidden="true">{night ? "light_mode" : "dark_mode"}</span>
      </button>
      <button type="button" onClick={() => void toggleSound()} aria-pressed={soundOn} aria-label={soundOn ? "Pause ambient sound" : "Play ambient sound"}>
        <span className="material-symbols-outlined" aria-hidden="true">{soundOn ? "volume_up" : "volume_off"}</span>
      </button>
      <span>{soundOn ? "Sound on" : "A quieter kind of gallery"}</span>
      {audioError && <span className="landing-audio-error" role="status">{audioError}</span>}
    </div>
    <footer className="landing-footer"><span>© Gallerio</span><span>Keep moments. Choose who sees.</span><button type="button" onClick={onLogin}>Sign in</button></footer>
  </div>;
}
