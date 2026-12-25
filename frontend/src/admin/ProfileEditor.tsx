import { formatAge, IMAGE_VARIABLES, TEXT_VARIABLES, timeline, unknownVariables } from "@flashbulb/engine";
import type { ConnectionKind, DecayProfile, Operation, Target } from "@flashbulb/engine";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { confirm } from "../confirm.ts";

/** Edits a decay profile. Shared by the admin page and the testbed. */

export interface ConnectionOption {
  name: string;
  kind: ConnectionKind;
}
export interface KindInfo {
  kind: ConnectionKind;
  label: string;
  images: boolean;
  text: boolean;
  examples: { image?: string; text?: string };
}

const TARGETS: { id: Target; label: string }[] = [
  { id: "image", label: "Photo" }, { id: "caption", label: "Caption" }, { id: "location", label: "Location" }, { id: "comment", label: "Comments" },
];

export function ProfileEditor({ value, onChange, connections, kinds }: {
  value: DecayProfile; onChange: (p: DecayProfile) => void; connections: ConnectionOption[]; kinds: KindInfo[];
}) {
  const set = (patch: Partial<DecayProfile>) => onChange({ ...value, ...patch });
  const { schedule, severity, image, text } = value;
  const setSchedule = (p: Partial<typeof schedule>) => set({ schedule: { ...schedule, ...p } });

  return (
    <div className="profile-editor">
      <section>
        <h3>Timing</h3>
        <div className="field-grid">
          <label>Profile name<input value={value.name} onChange={(e) => set({ name: e.target.value })} /></label>
          <Num label="First step after (hours)" value={schedule.firstStepHours} min={0.01} step="any" onChange={(firstStepHours) => setSchedule({ firstStepHours })} />
          <Num label="Growth of each wait" value={schedule.growth} min={0.1} step={0.1} onChange={(growth) => setSchedule({ growth })}
            hint="Above 1 slows down over time, 1 is steady, below 1 speeds up." />
          <Num label="Number of steps" value={schedule.maxSteps} min={1} step={1} onChange={(maxSteps) => setSchedule({ maxSteps: Math.round(maxSteps) })} />
          <Num label="Randomness of timing (%)" value={Math.round(schedule.jitter * 100)} min={0} max={90} onChange={(j) => setSchedule({ jitter: j / 100 })} />
          <Num label="Severity at first step (%)" value={Math.round(severity.start * 100)} min={0} max={100} onChange={(v) => set({ severity: { ...severity, start: v / 100 } })} />
          <Num label="Severity at last step (%)" value={Math.round(severity.end * 100)} min={0} max={100} onChange={(v) => set({ severity: { ...severity, end: v / 100 } })} />
          <Num label="Most comments changed per step" value={value.maxCommentsPerStep} min={0} step={1} onChange={(v) => set({ maxCommentsPerStep: Math.round(v) })} />
          <label>Each step changes
            <select value={value.source} onChange={(e) => set({ source: e.target.value as DecayProfile["source"] })}>
              <option value="previous">the last degraded version (errors compound)</option>
              <option value="original">the original (errors do not compound)</option>
            </select>
          </label>
        </div>
        <details>
          <summary>When each step happens</summary>
          <table className="table"><thead><tr><th>Step</th><th>Time since posting</th><th>Severity</th></tr></thead>
            <tbody>{schedule.maxSteps <= 100 && timeline(value).map((t) => <tr key={t.step}><td>{t.step}</td><td>{formatAge(t.hours)}</td><td>{Math.round(t.severity * 100)}%</td></tr>)}</tbody>
          </table>
        </details>
      </section>

      <section>
        <h3>Photo model</h3>
        <ModelFields value={image} use="images" connections={connections} kinds={kinds} onChange={(p) => set({ image: { ...image, ...p } })} />
        <PromptField label="Photo prompt" value={image.prompt} rows={13} variables={IMAGE_VARIABLES} onChange={(prompt) => set({ image: { ...image, prompt } })} />
      </section>

      <section>
        <h3>Text model</h3>
        <p className="muted">Used for captions, locations and comments.</p>
        <ModelFields value={text} use="text" connections={connections} kinds={kinds} onChange={(p) => set({ text: { ...text, ...p } })} />
        <PromptField label="System prompt" value={text.system} rows={9} variables={TEXT_VARIABLES} onChange={(system) => set({ text: { ...text, system } })} />
        <PromptField label="Text prompt" value={text.prompt} rows={9} variables={TEXT_VARIABLES} onChange={(prompt) => set({ text: { ...text, prompt } })} />
      </section>

      <Operations value={value.operations} onChange={(operations) => set({ operations })} />
    </div>
  );
}

function ModelFields({ value, use, connections, kinds, onChange }: {
  value: { connection: string; model: string; params: Record<string, unknown> }; use: "images" | "text";
  connections: ConnectionOption[]; kinds: KindInfo[]; onChange: (p: Partial<typeof value>) => void;
}) {
  const usable = connections.filter((c) => kinds.find((k) => k.kind === c.kind)?.[use]);
  const kind = kinds.find((k) => k.kind === connections.find((c) => c.name === value.connection)?.kind);
  const missing = !usable.some((c) => c.name === value.connection);
  const example = kind?.examples[use === "images" ? "image" : "text"];
  return (
    <div className="field-grid">
      <label>Connection
        <select value={value.connection} onChange={(e) => onChange({ connection: e.target.value })}>
          {missing && <option value={value.connection}>{value.connection} (not set up here)</option>}
          {usable.map((c) => <option key={c.name}>{c.name}</option>)}
        </select>
        {missing && <small className="error">Add a connection called “{value.connection}”, or choose another.</small>}
      </label>
      <label>Model<input value={value.model} spellCheck={false} disabled={kind?.kind === "simulator"} placeholder={example ? `e.g. ${example}` : ""} onChange={(e) => onChange({ model: e.target.value })} /></label>
      <JsonField label="Extra request settings" value={value.params} hint="Merged into the request body as the provider documents it." onChange={(params) => onChange({ params: params as Record<string, unknown> })} />
    </div>
  );
}

function Operations({ value, onChange }: { value: Operation[]; onChange: (ops: Operation[]) => void }) {
  const update = (index: number, patch: Partial<Operation>) => onChange(value.map((op, i) => (i === index ? { ...op, ...patch } : op)));
  const add = (target: Target) => {
    let n = value.length + 1;
    while (value.some((o) => o.id === `${target}_${n}`)) n++;
    onChange([...value, { id: `${target}_${n}`, label: "New operation", target, enabled: true, probability: 0.3, fromStep: 1, instruction: "Describe the change." }]);
  };
  return (
    <section>
      <h3>Operations</h3>
      <p className="muted">At each step every operation has its own chance of happening. The photo operations that happen are combined into one request.</p>
      {TARGETS.map((t) => (
        <div key={t.id} className="operation-group">
          <h4>{t.label}</h4>
          {value.map((op, i) => op.target === t.id && (
            <details key={i} className={op.enabled ? "operation" : "operation off"}>
              <summary>
                <input type="checkbox" checked={op.enabled} aria-label={`${op.label} enabled`} onClick={(e) => e.stopPropagation()} onChange={(e) => update(i, { enabled: e.target.checked })} />
                <span>{op.label}</span>
                <small className="muted">{Math.round(op.probability * 100)}%, from step {op.fromStep}</small>
              </summary>
              <div className="field-grid">
                <label>Label<input value={op.label} onChange={(e) => update(i, { label: e.target.value })} /></label>
                <label>Id<input value={op.id} spellCheck={false} onChange={(e) => update(i, { id: e.target.value })} /><small>Appears in the logs. Keep it stable once data is being collected.</small></label>
                <Num label="Chance per step (%)" value={Math.round(op.probability * 100)} min={0} max={100} onChange={(v) => update(i, { probability: v / 100 })} />
                <Num label="From step" value={op.fromStep} min={1} step={1} onChange={(v) => update(i, { fromStep: Math.round(v) })} />
              </div>
              <PromptField label="Instruction" value={op.instruction} rows={3} variables={IMAGE_VARIABLES.filter((v) => v !== "instructions")} onChange={(instruction) => update(i, { instruction })} />
              <button type="button" className="text-button danger" onClick={async () => (await confirm(`Remove “${op.label}”?`, "Remove")) && onChange(value.filter((_, x) => x !== i))}>Remove operation</button>
            </details>
          ))}
          <button type="button" className="text-button" onClick={() => add(t.id)}>Add operation</button>
        </div>
      ))}
    </section>
  );
}

/** Keeps what is typed, so "0." and "" are not rewritten mid-edit. */
function Num({ label, value, onChange, hint, ...rest }: { label: string; value: number; onChange: (n: number) => void; hint?: string; min?: number; max?: number; step?: number | "any" }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    if (Number(draft) !== value) setDraft(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <label>{label}
      <input type="number" value={draft} {...rest} onBlur={() => setDraft(String(value))}
        onChange={(e) => (setDraft(e.target.value), e.target.value !== "" && Number.isFinite(e.target.valueAsNumber) && onChange(e.target.valueAsNumber))} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

function PromptField({ label, value, rows, variables, onChange }: { label: string; value: string; rows: number; variables: string[]; onChange: (s: string) => void }) {
  const unknown = unknownVariables(value, variables);
  return (
    <label>{label}
      <textarea className="code" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />
      {unknown.length > 0 && <small className="error">Nothing fills in {unknown.map((u) => `{{${u}}}`).join(", ")}.</small>}
      <small>Can use {variables.map((v) => `{{${v}}}`).join(" ")}</small>
    </label>
  );
}

export function JsonField({ label, value, hint, rows = 3, onChange }: { label: ReactNode; value: unknown; hint?: string; rows?: number; onChange: (v: unknown) => void }) {
  const [draft, setDraft] = useState(() => JSON.stringify(value, null, 2));
  const [error, setError] = useState("");
  useEffect(() => {
    try {
      if (JSON.stringify(JSON.parse(draft)) === JSON.stringify(value)) return;
    } catch { /* keep an unfinished edit unless the value really changed */ }
    setDraft(JSON.stringify(value, null, 2));
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(value)]);
  return (
    <label>{label}
      <textarea className="code" rows={rows} value={draft} spellCheck={false} onChange={(e) => {
        setDraft(e.target.value);
        try {
          const parsed = JSON.parse(e.target.value || "{}");
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error();
          setError("");
          onChange(parsed);
        } catch {
          setError("Not valid JSON yet, so this change is not applied.");
        }
      }} />
      {error ? <small className="error">{error}</small> : hint && <small>{hint}</small>}
    </label>
  );
}
