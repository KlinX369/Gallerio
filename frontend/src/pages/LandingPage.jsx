import AnimatedLandingHero from "../components/ui/AnimatedLandingHero";

export default function LandingPage({ onLogin, onRegister }) {
  return <AnimatedLandingHero onLogin={onLogin} onRegister={onRegister} />;
}
