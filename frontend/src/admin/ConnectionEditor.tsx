import type { HttpTemplate } from "@flashbulb/engine";
import { useState } from "react";
import { confirm } from "../confirm.ts";
import type { AdminConnection, ConnectionCheck, ConnectionInput } from "../api.ts";
import { ErrorText } from "../components/ui.tsx";
import { useAction } from "../hooks.ts";
import { JsonField } from "./ProfileEditor.tsx";
import type { KindInfo } from "./ProfileEditor.tsx";

/** Edits one connection. Shared by the admin page and the testbed, which store it differently. */

export type FullKindInfo = KindInfo & { defaultBaseUrl: string; needsKey: boolean };

const EXAMPLE_IMAGE: HttpTemplate = {
  path: "", resultPath: "output.0",
  body: { input: { prompt: "{{prompt}}", input_image: "{{image_data_url}}" } },
};
const EXAMPLE_TEXT: HttpTemplate = { path: "", resultPath: "output", body: { system: "{{system}}", prompt: "{{prompt}}" } };

export function ConnectionEditor({ connection, kinds, onSave, onDelete, onTest }: {
  /** Null when adding. */
  connection: AdminConnection | null;
  kinds: FullKindInfo[];
  onSave: (name: string, input: ConnectionInput) => Promise<unknown>;
  onDelete?: () => Promise<unknown>;
  onTest?: (input: { target: "image" | "text"; model: string }) => Promise<ConnectionCheck>;
}) {
  const [name, setName] = useState(connection?.name ?? "");
  const [kind, setKind] = useState<string>(connection?.kind ?? "openai");
  const [baseUrl, setBaseUrl] = useState(connection?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [headers, setHeaders] = useState(connection?.headers ?? {});
  const [imageTemplate, setImageTemplate] = useState(connection?.imageTemplate);
  const [textTemplate, setTextTemplate] = useState(connection?.textTemplate);
  const { busy, error, run } = useAction();
  const info = kinds.find((k) => k.kind === kind)!;

  const save = () => run(async () => {
    await onSave(name.trim(), {
      kind, baseUrl: baseUrl.trim(), headers,
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(kind === "http" ? { imageTemplate, textTemplate } : {}),
    });
    setApiKey("");
  });

  return (
    <form className="connection" onSubmit={(e) => (e.preventDefault(), save())}>
      <div className="field-grid">
        <label>Name<input required disabled={!!connection} value={name} pattern="[a-z0-9][a-z0-9\-]*" placeholder="e.g. openai" spellCheck={false} autoCapitalize="none" onChange={(e) => setName(e.target.value)} />
          {!connection && <small>Lowercase letters, digits and hyphens. Profiles refer to this name, so use the same one in the testbed and on the server.</small>}
        </label>
        <label>Type<select value={kind} onChange={(e) => setKind(e.target.value)}>{kinds.filter((k) => k.kind !== "simulator").map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}</select>
          <small>{info.images && info.text ? "Photos and text" : info.images ? "Photos only" : "Text only"}</small>
        </label>
        <label>API key<input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
          placeholder={connection?.keyHint ? `Saved, ends in ${connection.keyHint}` : info.needsKey ? "Required" : "Optional for local servers"} />
          {connection?.keyHint && <small>Leave empty to keep the saved key.</small>}
        </label>
        <label>Base URL<input type="url" required={kind === "http"} value={baseUrl} placeholder={info.defaultBaseUrl || "https://"} onChange={(e) => setBaseUrl(e.target.value)} />
          {info.defaultBaseUrl && <small>Leave empty for the provider's own address.</small>}
        </label>
      </div>
      <details open={kind === "http"}>
        <summary>Headers{kind === "http" && " and request format"}</summary>
        <JsonField label="Extra headers" value={headers} hint={'Use {{api_key}} where the key belongs, e.g. {"Authorization": "Bearer {{api_key}}"}. Never type the key itself here.'} onChange={(h) => setHeaders(h as Record<string, string>)} />
        {kind === "http" && (
          <>
            <Template label="Photo requests" value={imageTemplate} example={EXAMPLE_IMAGE} onChange={setImageTemplate} hint="{{model}} {{prompt}} {{severity}} {{width}} {{height}} {{image_base64}} {{image_data_url}}. The result may be a link, a data URL or base64." />
            <Template label="Text requests" value={textTemplate} example={EXAMPLE_TEXT} onChange={setTextTemplate} hint="{{model}} {{system}} {{prompt}} {{text}} {{severity}}" />
          </>
        )}
      </details>
      <ErrorText>{error}</ErrorText>
      <div className="button-row">
        <button className="button primary" disabled={busy}>{connection ? "Save connection" : "Add connection"}</button>
        {connection && onDelete && <button type="button" className="button danger" disabled={busy} onClick={async () => (await confirm(`Delete the connection “${connection.name}”?`, "Delete")) && run(onDelete)}>Delete</button>}
      </div>
      {connection && onTest && <Tester info={info} onTest={onTest} />}
    </form>
  );
}

function Template({ label, value, example, hint, onChange }: { label: string; value?: HttpTemplate; example: HttpTemplate; hint: string; onChange: (t?: HttpTemplate) => void }) {
  if (!value) return <p><button type="button" className="text-button" onClick={() => onChange(example)}>Set up {label.toLowerCase()}</button></p>;
  return (
    <fieldset><legend>{label}</legend>
      <div className="field-grid">
        <label>Path after the base URL<input value={value.path ?? ""} spellCheck={false} onChange={(e) => onChange({ ...value, path: e.target.value })} /></label>
        <label>Where the result is<input required value={value.resultPath} spellCheck={false} onChange={(e) => onChange({ ...value, resultPath: e.target.value })} /><small>Dot path into the JSON reply, e.g. output.0</small></label>
      </div>
      <JsonField label="Request body" rows={7} value={value.body} hint={`Can use ${hint}`} onChange={(body) => onChange({ ...value, body })} />
      <button type="button" className="text-button danger" onClick={() => onChange(undefined)}>Remove</button>
    </fieldset>
  );
}

function Tester({ info, onTest }: { info: FullKindInfo; onTest: (i: { target: "image" | "text"; model: string }) => Promise<ConnectionCheck> }) {
  const [target, setTarget] = useState<"image" | "text">(info.images ? "image" : "text");
  const [model, setModel] = useState("");
  const [result, setResult] = useState<ConnectionCheck | null>(null);
  const { busy, error, run } = useAction();
  return (
    <fieldset className="tester"><legend>Try it</legend>
      <div className="button-row">
        <select aria-label="What to try" value={target} onChange={(e) => setTarget(e.target.value as typeof target)}>
          {info.images && <option value="image">Edit a drawing</option>}
          {info.text && <option value="text">Rewrite a sentence</option>}
        </select>
        <input aria-label="Model" placeholder={info.examples[target] ? `Model, e.g. ${info.examples[target]}` : "Model"} spellCheck={false} value={model} onChange={(e) => setModel(e.target.value)} />
        <button type="button" className="button" disabled={busy} onClick={() => run(async () => (setResult(null), setResult(await onTest({ target, model }))))}>{busy ? "Waiting for the model" : "Send"}</button>
      </div>
      <small className="muted">Makes one real request, which the provider may charge for. Uses a drawing, never a participant's photo. Save changes first.</small>
      <ErrorText>{error ?? (result && !result.ok ? result.error : null)}</ErrorText>
      {result?.ok && <div className="test-result" role="status"><p>Worked in {(result.ms / 1000).toFixed(1)} s.</p>{result.text && <blockquote>{result.text}</blockquote>}{result.image && <img src={result.image} alt="What the model returned" />}</div>}
    </fieldset>
  );
}
