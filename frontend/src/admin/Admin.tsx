import { CONNECTION_KINDS, describeIssues, parseProfile } from "@flashbulb/engine";
import type { DecayProfile } from "@flashbulb/engine";
import { useEffect, useState } from "react";
import { Link, NavLink, Route, Routes } from "react-router";
import { adminApi } from "../api.ts";
import type { AdminRun, Settings } from "../api.ts";
import { ErrorText, Loading } from "../components/ui.tsx";
import { ago, useAction, useLoad } from "../hooks.ts";
import { ConnectionEditor } from "./ConnectionEditor.tsx";
import { People } from "./People.tsx";
import { PostDetail, PostList } from "./Posts.tsx";
import { ProfileEditor } from "./ProfileEditor.tsx";
import "./admin.css";

const TABS = [["", "Overview"], ["profile", "Decay profile"], ["connections", "Connections"], ["posts", "Posts"], ["people", "People"], ["study", "Study"]] as const;

export default function Admin() {
  return (
    <div className="admin">
      <header>
        <Link to="/" className="wordmark">flashbulb</Link>
        <nav aria-label="Admin">{TABS.map(([path, label]) => <NavLink key={path} to={path ? `/admin/${path}` : "/admin"} end={path === ""}>{label}</NavLink>)}</nav>
      </header>
      <main>
        <Routes>
          <Route index element={<Overview />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="connections" element={<ConnectionsPage />} />
          <Route path="posts" element={<PostList />} />
          <Route path="posts/:id" element={<PostDetail />} />
          <Route path="people" element={<People />} />
          <Route path="study" element={<StudyPage />} />
        </Routes>
      </main>
    </div>
  );
}

function Overview() {
  const { data, error, reload } = useLoad(adminApi.overview, []);
  const toggle = useAction();
  if (!data) return error ? <ErrorText>{error}</ErrorText> : <Loading />;
  const setDecay = (decayEnabled: boolean) => toggle.run(async () => {
    await adminApi.saveSettings({ ...(await adminApi.settings()), decayEnabled });
    reload();
  });
  const facts: [string, string | number][] = [
    ["People", data.users], ["Posts", data.posts], ["Comments", data.comments], ["Steps due now", data.due],
    ["Fully degraded", data.finished], ["Stopped after errors", data.stuck], ["Model calls, last 24 h", `${data.calls24h} of ${data.dailyCallLimit}`], ["Open reports", data.openReports],
  ];
  return (
    <>
      <h1>Overview</h1>
      <div className={`banner ${data.decayEnabled ? "on" : ""}`}>
        <div><strong>Scheduled degradation is {data.decayEnabled ? "on" : "off"}</strong>
          <p>{data.decayEnabled ? "Posts change as their steps come due." : "Nothing changes on its own. Steps that come due will wait."}</p></div>
        <button className="button" disabled={toggle.busy} onClick={() => setDecay(!data.decayEnabled)}>Turn {data.decayEnabled ? "off" : "on"}</button>
      </div>
      <ErrorText>{toggle.error}</ErrorText>
      <dl className="facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <h2>Recent problems</h2>
      {data.recentFailures.length ? <RunTable runs={data.recentFailures} /> : <p className="muted">No failed or refused model calls.</p>}
    </>
  );
}

function RunTable({ runs }: { runs: AdminRun[] }) {
  return (
    <table className="table">
      <thead><tr><th>When</th><th>What</th><th>Model</th><th>Problem</th><th></th></tr></thead>
      <tbody>{runs.map((r) => (
        <tr key={r.id}><td>{ago(r.createdAt)}</td><td>{r.target}, step {r.step}</td><td>{r.connection}{r.model && ` / ${r.model}`}</td><td>{r.status === "refused" && "Declined by the provider. "}{r.error}</td><td><Link to={`/admin/posts/${r.postId}`}>Open post</Link></td></tr>
      ))}</tbody>
    </table>
  );
}

function ProfilePage() {
  const active = useLoad(adminApi.profile, []);
  const versions = useLoad(adminApi.profiles, []);
  const connections = useLoad(adminApi.connections, []);
  const [draft, setDraft] = useState<DecayProfile | null>(null);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("");
  const { busy, error, setError, run } = useAction();

  useEffect(() => {
    if (active.data) setDraft(active.data.config);
  }, [active.data]);
  const dirty = !!draft && !!active.data && JSON.stringify(draft) !== JSON.stringify(active.data.config);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (!draft || !active.data || !connections.data) return active.error ? <ErrorText>{active.error}</ErrorText> : <Loading />;

  const save = () => run(async () => {
    const { version } = await adminApi.saveProfile(draft, note);
    setNote("");
    setStatus(`Version ${version} is now active.`);
    active.setData(await adminApi.profile());
    versions.reload();
  });
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setDraft(parseProfile(JSON.parse(await file.text())));
      setStatus(`Loaded ${file.name}. Review it, then save to make it active.`);
      setError(null);
    } catch (e) {
      setError(`That file is not a decay profile.\n${describeIssues(e)}`);
    }
  };

  return (
    <>
      <div className="title-row">
        <h1>Decay profile</h1>
        <div className="button-row">
          <label className="button">Import<input type="file" accept=".json,application/json" onChange={(e) => (void importFile(e.target.files?.[0]), (e.target.value = ""))} /></label>
          <button className="button" onClick={() => downloadJson(draft, `${draft.name || "profile"}.json`)}>Export</button>
        </div>
      </div>
      <p className="muted">Version {active.data.version} is active. Saving creates a new version; every change made to a post records which version caused it.</p>
      <ProfileEditor value={draft} onChange={setDraft} connections={connections.data} kinds={CONNECTION_KINDS} />
      <div className="save-bar">
        <input aria-label="Note about this version" placeholder="What changed? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="button primary" disabled={busy || !dirty} onClick={save}>Save and make active</button>
        {dirty && <button className="button" onClick={() => setDraft(active.data!.config)}>Discard changes</button>}
        {status && !dirty && <span role="status" className="muted">{status}</span>}
        <ErrorText>{error}</ErrorText>
      </div>
      <h2>Earlier versions</h2>
      <table className="table"><tbody>{versions.data?.map((v) => (
        <tr key={v.version}><td>{v.version}</td><td>{v.name}</td><td>{v.note}</td><td>{v.createdBy}</td><td>{ago(v.createdAt)}</td>
          <td><button className="text-button" onClick={() => run(async () => {
            setDraft((await adminApi.profileVersion(v.version)).config);
            setStatus(`Loaded version ${v.version}.`);
          })}>Load</button></td></tr>
      ))}</tbody></table>
    </>
  );
}

export function downloadJson(data: unknown, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function ConnectionsPage() {
  const { data, error, reload } = useLoad(adminApi.connections, []);
  const [adding, setAdding] = useState(false);
  if (!data) return error ? <ErrorText>{error}</ErrorText> : <Loading />;
  const own = data.filter((c) => !c.builtIn);
  return (
    <>
      <div className="title-row"><h1>Connections</h1>{!adding && <button className="button primary" onClick={() => setAdding(true)}>Add connection</button>}</div>
      <p className="muted">Keys are encrypted on the server and cannot be read back, only replaced. A built-in simulator is always available for trying things out without a model.</p>
      {adding && <div className="card"><ConnectionEditor connection={null} kinds={CONNECTION_KINDS} onSave={async (name, input) => (await adminApi.saveConnection(name, input), setAdding(false), reload())} />
        <button className="text-button" onClick={() => setAdding(false)}>Cancel</button></div>}
      {own.map((c) => (
        <details key={c.name} className="card" open={own.length === 1}>
          <summary><strong>{c.name}</strong> <span className="muted">{CONNECTION_KINDS.find((k) => k.kind === c.kind)?.label}{c.keyHint ? `, key ends in ${c.keyHint}` : ", no key"}</span></summary>
          <ConnectionEditor connection={c} kinds={CONNECTION_KINDS}
            onSave={async (name, input) => (await adminApi.saveConnection(name, input), reload())}
            onDelete={async () => (await adminApi.deleteConnection(c.name), reload())}
            onTest={(input) => adminApi.testConnection(c.name, input)} />
        </details>
      ))}
      {own.length === 0 && !adding && <p>No connections yet. Add one to let a real model change photos and text.</p>}
    </>
  );
}

function StudyPage() {
  const loaded = useLoad(adminApi.settings, []);
  const [form, setForm] = useState<Settings | null>(null);
  const [status, setStatus] = useState("");
  const { busy, error, run } = useAction();
  useEffect(() => void (loaded.data && setForm(loaded.data)), [loaded.data]);
  if (!form || !loaded.data) return loaded.error ? <ErrorText>{loaded.error}</ErrorText> : <Loading />;
  const set = (patch: Partial<Settings>) => (setStatus(""), setForm({ ...form, ...patch }));
  const wordingChanged = form.consentText !== loaded.data.consentText || form.consentTitle !== loaded.data.consentTitle;
  return (
    <>
      <h1>Study</h1>
      <form className="form" onSubmit={(e) => (e.preventDefault(), run(async () => (loaded.setData(await adminApi.saveSettings(form)), setStatus("Saved."))))}>
        <fieldset><legend>Degradation</legend>
          <label className="check"><input type="checkbox" checked={form.decayEnabled} onChange={(e) => set({ decayEnabled: e.target.checked })} /> Change posts on schedule</label>
          <label>Most model calls in 24 hours<input type="number" min={0} required value={form.dailyCallLimit} onChange={(e) => set({ dailyCallLimit: e.target.valueAsNumber || 0 })} /><small>A guard against surprise bills. Work beyond it waits. A step already under way is finished, so the count can go slightly over.</small></label>
        </fieldset>
        <fieldset><legend>Joining</legend>
          <label>Sign-ups<select value={form.registration} onChange={(e) => set({ registration: e.target.value as Settings["registration"] })}>
            <option value="open">Open to anyone</option><option value="code">Need an invitation code</option><option value="closed">Closed</option></select></label>
          {form.registration === "code" && <label>Invitation code<input required value={form.registrationCode} onChange={(e) => set({ registrationCode: e.target.value })} /></label>}
        </fieldset>
        <fieldset><legend>Contact</legend>
          <label>How participants reach you<input maxLength={300} value={form.contact} placeholder="An email address or phone number" onChange={(e) => set({ contact: e.target.value })} /><small>Shown at login and in everyone's settings. They need it if they forget their password, and app stores require it.</small></label>
        </fieldset>
        <fieldset><legend>Consent</legend>
          <label>Heading<input required value={form.consentTitle} onChange={(e) => set({ consentTitle: e.target.value })} /></label>
          <label>Text<textarea required rows={18} value={form.consentText} onChange={(e) => set({ consentText: e.target.value })} /><small>Everyone must accept this before using the app. Leave an empty line between paragraphs.</small></label>
          <label className="check"><input type="checkbox" checked={form.consentVersion > loaded.data.consentVersion} onChange={(e) => set({ consentVersion: loaded.data!.consentVersion + (e.target.checked ? 1 : 0) })} /> Ask everyone to accept again (becomes version {loaded.data.consentVersion + 1})</label>
          {wordingChanged && form.consentVersion === loaded.data.consentVersion && <small>The wording changed. Tick the box unless this only corrects a typo.</small>}
        </fieldset>
        <ErrorText>{error}</ErrorText>
        <div className="button-row"><button className="button primary" disabled={busy}>Save</button><span role="status" className="muted">{status}</span></div>
      </form>
    </>
  );
}
