import { severityAt } from "@flashbulb/engine";
import type { DecayProfile, ImageBytes, Target } from "@flashbulb/engine";
import { ErrorText, Sheet } from "@flashbulb/frontend/components/ui.tsx";
import { useAction } from "@flashbulb/frontend/hooks.ts";
import { useEffect, useRef, useState } from "react";
import { runStep } from "./runner.ts";
import type { Call, Memory, Moment } from "./runner.ts";
import { exportRun } from "./export.ts";
import { drawing, prepare, release, urlOf } from "./image.ts";
import type { Shared } from "./Pages.tsx";
import { benchHost } from "./store.ts";

export interface Run {
  id: number;
  startedAt: Date;
  /** What it was started from, so that editing the memory starts a new run. */
  memory: Memory;
  /** The profile as it was at the most recent step. */
  profile: DecayProfile;
  /** The original, then one entry per completed step. */
  moments: Moment[];
  firstStep: number;
  /** The latest attempt, if it did not complete. Nothing from it was applied. */
  failure: { step: number; calls: Call[]; error: string } | null;
}

const GROUPS: { target: Target; label: string }[] = [
  { target: "image", label: "Photo" }, { target: "caption", label: "Caption" }, { target: "location", label: "Location" }, { target: "comment", label: "Comments" },
];
const nextStep = (run: Run) => (run.moments.length > 1 ? run.moments.at(-1)!.step + 1 : run.firstStep);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function Bench({ profile, problem, connections }: Shared) {
  const [image, setImage] = useState<ImageBytes | null>(null);
  const [words, setWords] = useState({ caption: "", location: "", comments: "" });
  const [memory, setMemory] = useState<Memory | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [firstStep, setFirstStep] = useState(1);
  const [progress, setProgress] = useState<string | null>(null);
  const [open, setOpen] = useState<{ run: Run; index: number } | null>(null);
  const stop = useRef<AbortController | null>(null);
  const counter = useRef(0);
  const { busy, error, run: act } = useAction();

  useEffect(() => {
    setMemory(image && {
      image, caption: words.caption.trim(), location: words.location.trim(),
      comments: words.comments.split("\n").map((s) => s.trim()).filter(Boolean).map((body, i) => ({ id: String(i + 1), body })),
    });
  }, [image, words]);

  const last = profile.schedule.maxSteps;
  const latest = runs[0]?.memory === memory ? runs[0] : undefined;
  const upcoming = latest ? nextStep(latest) : Math.min(firstStep, last);
  const finished = upcoming > last;
  const force = chosen ? profile.operations.filter((op) => chosen.has(op.id)).map((op) => op.id) : undefined;

  const go = (steps: number, fresh: boolean) => act(async () => {
    let run: Run = !fresh && latest ? latest : {
      id: ++counter.current, startedAt: new Date(), memory: memory!, profile, firstStep: Math.min(firstStep, last), failure: null,
      moments: [{ ...memory!, step: 0, calls: [] }],
    };
    const show = (next: Run) => {
      run = next;
      setRuns((all) => [run, ...all.filter((r) => r.id !== run.id)]);
    };
    show({ ...run, profile, failure: null });
    stop.current = new AbortController();
    const { signal } = stop.current;
    try {
      const host = await benchHost(connections, [profile.image.connection, profile.text.connection]);
      for (let i = 0; i < steps && nextStep(run) <= last; i++) {
        const step = nextStep(run);
        let calls = 0;
        setProgress(`Step ${step} of ${last}`);
        const outcome = await runStep(profile, run.memory, run.moments.at(-1)!, step, host, {
          force, signal, onCall: () => setProgress(`Step ${step} of ${last}, ${plural(++calls, "call")} done`),
        });
        if (!outcome.ok) return show({ ...run, failure: { step, calls: outcome.calls, error: outcome.error } });
        show({ ...run, moments: [...run.moments, outcome.moment] });
      }
    } finally {
      setProgress(null);
    }
  });

  const take = (file: File | undefined) => file && act(async () => setImage(await prepare(file)));
  const remove = (run: Run) => {
    for (const m of run.moments) if (m.image !== image) release(m.image);
    setRuns((all) => all.filter((r) => r.id !== run.id));
  };
  const word = (key: keyof typeof words) => ({ value: words[key], onChange: (e: { target: { value: string } }) => setWords({ ...words, [key]: e.target.value }) });
  const ready = !!memory && !problem && !busy && !(chosen && force!.length === 0);

  return (
    <div className="bench">
      <aside className="stack" aria-label="Set up">
        <h2>Memory</h2>
        <label className={image ? "drop filled" : "drop"} onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), take(e.dataTransfer.files[0]))}>
          {image ? <img src={urlOf(image)} alt="The original" /> : <span>Drop a photo here, or click to choose one</span>}
          <input type="file" accept="image/*" aria-label="Photo" onChange={(e) => (take(e.target.files?.[0]), (e.target.value = ""))} />
        </label>
        {!image && <button className="text-button" onClick={() => act(async () => (setImage(await drawing()), setWords({ caption: "The house by the red balloon, 14 June", location: "Moss Landing", comments: "that was the day the wind took your hat\nI still have sand in my left shoe" })))}>Use a drawing instead</button>}
        <label>Caption<textarea rows={2} {...word("caption")} /></label>
        <label>Location<input {...word("location")} /></label>
        <label>Comments, one per line<textarea rows={3} {...word("comments")} /></label>

        <h2>Changes</h2>
        <div className="segmented" role="group" aria-label="Which changes to make">
          <button aria-pressed={!chosen} onClick={() => setChosen(null)}>By chance</button>
          <button aria-pressed={!!chosen} onClick={() => setChosen(chosen ?? new Set(profile.operations.filter((o) => o.target === "image").slice(0, 1).map((o) => o.id)))}>Chosen</button>
        </div>
        {chosen ? GROUPS.map(({ target, label }) => (
          <fieldset key={target}><legend>{label}</legend>{profile.operations.filter((o) => o.target === target).map((op) => (
            <label key={op.id} className="check"><input type="checkbox" checked={chosen.has(op.id)} onChange={(e) => {
              const next = new Set(chosen);
              if (e.target.checked) next.add(op.id);
              else next.delete(op.id);
              setChosen(next);
            }} /> {op.label}</label>
          ))}</fieldset>
        )) : <small className="muted">Each operation has its own odds at every step, as on the server.</small>}
      </aside>

      <section className="stack" aria-label="Results">
        <div className="controls">
          {progress ? (
            <><span role="status">{progress}</span><button className="button" onClick={() => stop.current?.abort()}>Stop</button></>
          ) : (
            <>
              <button className="button primary" disabled={!ready || finished} onClick={() => go(1, false)}>{finished ? "Fully degraded" : `Run step ${upcoming}`}</button>
              <button className="button" disabled={!ready || finished} onClick={() => go(Infinity, false)}>Run to the end</button>
              {latest && <button className="button" disabled={!ready} onClick={() => go(1, true)}>New run</button>}
              <label className="inline">New runs start at step
                <input type="number" min={1} max={last} value={firstStep} onChange={(e) => setFirstStep(Math.min(last, Math.max(1, Math.round(e.target.valueAsNumber) || 1)))} /></label>
              <small className="muted">{Math.round(severityAt(profile, Math.min(upcoming, last)) * 100)}% severity</small>
            </>
          )}
        </div>
        <ErrorText>{problem ? `Fix the decay profile first.\n${problem}` : error}</ErrorText>
        {runs.length === 0 && <p className="muted">Results appear here. Each run stays on the page, so you can change a prompt, start a new run and compare them. Runs are lost when the window closes unless you export them.</p>}
        {runs.map((r) => <RunView key={r.id} run={r} onOpen={(index) => setOpen({ run: r, index })} onRemove={() => remove(r)} removable={!(busy && r === runs[0])} />)}
      </section>
      {open && <Details run={open.run} index={open.index} onMove={(index) => setOpen({ run: open.run, index })} onClose={() => setOpen(null)} />}
    </div>
  );
}

function RunView({ run, removable, onOpen, onRemove }: { run: Run; removable: boolean; onOpen: (index: number) => void; onRemove: () => void }) {
  const [saved, setSaved] = useState<string | null>(null);
  const { busy, error, run: act } = useAction();
  const calls = [...run.moments.flatMap((m) => m.calls), ...(run.failure?.calls ?? [])];
  const { image, text } = run.profile;
  return (
    <article className="card run">
      <div className="title-row">
        <div><h3>Run {run.id}</h3>
          <p className="muted">{run.profile.name}. Photo: {image.connection}{image.model && ` / ${image.model}`}. Words: {text.connection}{text.model && ` / ${text.model}`}. {plural(calls.length, "call")}, {(calls.reduce((t, c) => t + c.ms, 0) / 1000).toFixed(1)} s.</p></div>
        <div className="button-row">
          <button className="button" disabled={busy || run.moments.length < 2} onClick={() => act(async () => setSaved(await exportRun(run)))}>Export</button>
          <button className="button" disabled={!removable} onClick={onRemove}>Remove</button>
        </div>
      </div>
      {saved && <p role="status" className="muted">Saved to {saved}</p>}
      <ErrorText>{error}</ErrorText>
      <div className="film">{run.moments.map((m, i) => (
        <figure key={m.step}>
          <button className="frame" onClick={() => onOpen(i)}><img src={urlOf(m.image)} alt={m.step ? `Photo after step ${m.step}` : "Original photo"} /></button>
          <figcaption><strong>{m.step ? `Step ${m.step}` : "Original"}</strong><span className="muted">{summary(m)}</span></figcaption>
        </figure>
      ))}</div>
      {run.failure && <div><ErrorText>{`Step ${run.failure.step} did not finish, so nothing from it was kept. ${run.failure.error}`}</ErrorText><Calls calls={run.failure.calls} /></div>}
    </article>
  );
}

function summary(m: Moment): string {
  if (m.step === 0) return "";
  const refused = m.calls.filter((c) => c.status === "refused").length;
  return [[...new Set(m.calls.flatMap((c) => c.operations))].join(", ") || "nothing happened", refused && `${refused} refused`].filter(Boolean).join("; ");
}

function Details({ run, index, onMove, onClose }: { run: Run; index: number; onMove: (index: number) => void; onClose: () => void }) {
  const [split, setSplit] = useState(50);
  const original = run.moments[0]!;
  const now = run.moments[index]!;
  const ratio = now.image.width / now.image.height;
  const texts: [string, string, string][] = [
    ["Caption", original.caption, now.caption], ["Location", original.location, now.location],
    ...original.comments.map((c, i): [string, string, string] => [`Comment ${i + 1}`, c.body, now.comments[i]!.body]),
  ];
  return (
    <Sheet title={now.step ? `Run ${run.id}, step ${now.step}` : `Run ${run.id}, original`} onClose={onClose}>
      <div className="stack">
        <div className="compare" style={{ aspectRatio: ratio, width: `min(100%, ${62 * ratio}vh)` }}>
          <img src={urlOf(now.image)} alt="After this step" />
          {index > 0 && <img src={urlOf(original.image)} alt="Original" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />}
          {index > 0 && <span className="divider" style={{ left: `${split}%` }} />}
        </div>
        {index > 0 && <label className="slider">Original<input type="range" aria-label="How much of the original to show" min={0} max={100} value={split} onChange={(e) => setSplit(+e.target.value)} />Step {now.step}</label>}
        <div className="button-row">
          <button className="button" disabled={index === 0} onClick={() => onMove(index - 1)}>Earlier</button>
          <button className="button" disabled={index === run.moments.length - 1} onClick={() => onMove(index + 1)}>Later</button>
        </div>
        <table className="table"><tbody>{texts.filter(([, was]) => was).map(([label, was, is]) => (
          <tr key={label}><th scope="row">{label}</th><td>{was}</td><td>{is === was ? <span className="muted">Unchanged</span> : is}</td></tr>
        ))}</tbody></table>
        {index > 0 && <Calls calls={now.calls} />}
      </div>
    </Sheet>
  );
}

function Calls({ calls }: { calls: Call[] }) {
  return calls.map((c, i) => (
    <details key={i} className="card">
      <summary>{c.target}{c.commentId && ` ${c.commentId}`} <span className="muted">{c.connection}{c.model && ` / ${c.model}`}, {(c.ms / 1000).toFixed(1)} s, {c.operations.join(", ")}</span>{c.status !== "ok" && <span className="error"> {c.status}: {c.error}</span>}</summary>
      {c.system && <><h4>System prompt</h4><pre>{c.system}</pre></>}
      <h4>Prompt</h4><pre>{c.prompt}</pre>
      {Object.keys(c.params).length > 0 && <><h4>Settings</h4><pre>{JSON.stringify(c.params, null, 2)}</pre></>}
    </details>
  ));
}
