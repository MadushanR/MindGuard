import { useRef, useState, type CSSProperties } from "react";
import { Asset } from "expo-asset";
import { router } from "expo-router";
import { useAI } from "../features/ai/AIProvider";
import { useSecuritySession } from "../features/security/SecuritySessionProvider";
import { useTheme } from "../shared/theme";
import { Icon, ZenOrb } from "../shared/ui";
import "../features/wellness/garden.css";
import "../shared/homeHero.css";

const scenes = {
  Water: Asset.fromModule(require("../../assets/garden/water.jpg")).uri,
  Garden: Asset.fromModule(require("../../assets/garden/garden.jpg")).uri,
  Rain: Asset.fromModule(require("../../assets/garden/rain.jpg")).uri,
};
const prompt = "What’s one small thing that brought you a bit of ease or comfort today?";

export default function Home() {
  const { identity } = useSecuritySession();
  return <GardenHome key={identity?.owner} />;
}

function GardenHome() {
  const { colors } = useTheme();
  const { identity } = useSecuritySession();
  const { model } = useAI();
  const [scene, setScene] = useState<keyof typeof scenes>("Garden");
  const [draft, setDraft] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const noteKey = useRef("");
  function editNote() {
    const today = new Date().toLocaleDateString("en-CA");
    noteKey.current = JSON.stringify(["mindguard-reflection", identity?.owner, identity?.session, today]);
    try {
      setDraft(sessionStorage.getItem(noteKey.current) ?? "");
      setError("");
    } catch {
      setError("Browser storage is unavailable. You can still write here.");
    }
    dialog.current?.showModal();
  }
  function saveNote() {
    try {
      sessionStorage.setItem(noteKey.current, draft.trim());
      setSaved(true);
      dialog.current?.close();
    } catch {
      setError("Your browser could not save this note. Your text is still here.");
    }
  }
  const theme = { "--paper": colors.paper, "--panel": colors.card, "--ink": colors.ink, "--muted": colors.muted, "--line": colors.line, "--mint": colors.teal, "--on-mint": colors["on-primary"] } as CSSProperties;
  return <main className="zen-garden" style={theme} data-still={model.saved.preferences.reducedMotion}>
    <section className="zen-portal-hero" style={{ backgroundImage: `url("${scenes[scene]}")` }}>
      <div className="zen-portal-copy">
        <p>How are you feeling?</p><h1>Talk with Zen</h1>
        <p>A calm, supportive space to talk through your thoughts, feelings, and stress.</p>
        <div className="zen-actions">
          <button onClick={() => router.push("/voice")}><Icon name="mic" color="#183c30" />Start voice</button>
          <button onClick={() => router.push("/chat")}><Icon name="chat" color="#f1f7f3" />Open chat</button>
        </div>
      </div>
      <div className="zen-portal-stage" aria-hidden="true">
        <div className="zen-portal-ring"><ZenOrb fill /></div>
        <p className="zen-portal-caption">{scene} · change the scene below</p>
      </div>
    </section>
    <div className="zen-panels">
      <section><h2>Choose a quiet moment</h2><p>Choose the scene around Zen.</p>
        <div className="zen-scenes">{(Object.keys(scenes) as (keyof typeof scenes)[]).map(name =>
          <button key={name} aria-pressed={scene === name} onClick={() => setScene(name)} style={{ backgroundImage: `linear-gradient(0deg,#0b0d0fee,transparent 65%),url("${scenes[name]}")`, backgroundOrigin: "border-box", backgroundRepeat: "no-repeat" }}>{name}</button>)}</div>
      </section>
      <section><h2>Today’s reflection</h2><p>A short prompt to pause, notice, and write.</p>
        <blockquote>{prompt}</blockquote><button className="zen-note" onClick={editNote}>{saved ? "Edit note" : "Write a note"}</button>
        <span role="status">{saved ? " Saved in this tab." : ""}</span>
      </section>
    </div>
    <button className="zen-history" onClick={() => router.push("/history")}>Conversation history <span aria-hidden="true">→</span></button>
    <dialog ref={dialog} aria-labelledby="garden-note-title"><h2 id="garden-note-title">Today’s reflection</h2><label htmlFor="garden-note">{prompt}</label>
      <textarea id="garden-note" value={draft} onChange={e => setDraft(e.target.value)} rows={6}/>
      <p>This note is kept in this browser tab for the session.</p>{error && <p role="alert">{error}</p>}
      <div className="zen-actions"><button disabled={!draft.trim()} onClick={saveNote}>Save note</button><button onClick={() => dialog.current?.close()}>Close</button></div>
    </dialog>
  </main>;
}
