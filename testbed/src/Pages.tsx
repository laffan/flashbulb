import { checkConnection, CONNECTION_KINDS, dataUrl, DEFAULT_PROFILE, describeIssues, parseProfile } from "@flashbulb/engine";
import type { DecayProfile } from "@flashbulb/engine";
import { ConnectionEditor } from "@flashbulb/frontend/admin/ConnectionEditor.tsx";
import { ProfileEditor } from "@flashbulb/frontend/admin/ProfileEditor.tsx";
import { adminApi, api } from "@flashbulb/frontend/api.ts";
import type { AdminConnection, AdminProfile, Me } from "@flashbulb/frontend/api.ts";
import { ErrorText } from "@flashbulb/frontend/components/ui.tsx";
import { confirm } from "@flashbulb/frontend/confirm.ts";
import { useAction } from "@flashbulb/frontend/hooks.ts";
import { platform } from "@flashbulb/frontend/platform.ts";
import { useState } from "react";
import { drawing } from "./image.ts";
import { saveFile, secrets } from "./native.ts";
import { benchHost, removeConnection, saveConnection } from "./store.ts";

export interface Shared {
  profile: DecayProfile;
  setProfile: (p: DecayProfile) => void;
  /** Why the profile cannot be used as it stands, or null. */
  problem: string | null;
  connections: AdminConnection[];
  setConnections: (c: AdminConnection[]) => void;
}

const REPLACE = "Replace the profile you are working on? Export it first if you want to keep it.";
const label = (kind: string) => CONNECTION_KINDS.find((k) => k.kind === kind)?.label;

export function ProfilePage({ profile, setProfile, problem, connections }: Shared) {
  const [status, setStatus] = useState("");
  const { error, run } = useAction();

  const importFile = (file: File | undefined) => file && run(async () => {
    let next: DecayProfile;
    try {
      next = parseProfile(JSON.parse(await file.text()));
    } catch (e) {
      throw new Error(`That file is not a decay profile.\n${describeIssues(e)}`);
    }
    if (await confirm(REPLACE, "Replace")) (setProfile(next), setStatus(`Opened ${file.name}.`));
  });
  const exportFile = () => run(async () => {
    const path = await saveFile({ name: `${profile.name || "profile"}.json`.replace(/[/\\]/g, "-"), bytes: new TextEncoder().encode(JSON.stringify(profile, null, 2)) });
    if (path) setStatus(`Saved ${path}`);
  });

  return (
    <>
      <div className="title-row"><h1>Decay profile</h1>
        <div className="button-row">
          <label className="button">Import<input type="file" accept=".json,application/json" onChange={(e) => (importFile(e.target.files?.[0]), (e.target.value = ""))} /></label>
          <button className="button" disabled={!!problem} onClick={exportFile}>Export</button>
          <button className="button" onClick={async () => (await confirm(REPLACE, "Start again")) && setProfile(DEFAULT_PROFILE)}>Built-in profile</button>
        </div>
      </div>
      <p className="muted">Changes are kept on this Mac as you type. They reach the study only when you send them from the Server tab or import the exported file on the admin page.</p>
      <ErrorText>{problem ?? error}</ErrorText>
      {status && <p role="status" className="muted">{status}</p>}
      <ProfileEditor value={profile} onChange={setProfile} connections={connections} kinds={CONNECTION_KINDS} />
    </>
  );
}

export function ConnectionsPage({ connections, setConnections }: Shared) {
  const [adding, setAdding] = useState(false);
  const own = connections.filter((c) => !c.builtIn);
  const save = async (name: string, input: Parameters<typeof saveConnection>[2]) => setConnections(await saveConnection(connections, name, input));

  return (
    <>
      <div className="title-row"><h1>Connections</h1>{!adding && <button className="button primary" onClick={() => setAdding(true)}>Add connection</button>}</div>
      <p className="muted">Keys are kept in this Mac's Keychain. A built-in simulator is always available for trying things out without a model.</p>
      {adding && <div className="card"><ConnectionEditor connection={null} kinds={CONNECTION_KINDS} onSave={async (name, input) => {
        if (connections.some((c) => c.name === name)) throw new Error(`There is already a connection called ${name}`);
        await save(name, input);
        setAdding(false);
      }} /><button className="text-button" onClick={() => setAdding(false)}>Cancel</button></div>}
      {own.map((c) => (
        <details key={c.name} className="card" open={own.length === 1}>
          <summary><strong>{c.name}</strong> <span className="muted">{label(c.kind)}{c.keyHint ? `, key ends in ${c.keyHint}` : ", no key"}</span></summary>
          <ConnectionEditor connection={c} kinds={CONNECTION_KINDS} onSave={save}
            onDelete={async () => setConnections(await removeConnection(connections, c.name))}
            onTest={async (what) => {
              const host = await benchHost(connections, [c.name]);
              const { image, ...result } = await checkConnection(host.connection(c.name)!, what, await drawing(), host);
              return { ...result, ...(image ? { image: dataUrl(image.mime, image.bytes) } : {}) };
            }} />
        </details>
      ))}
      {own.length === 0 && !adding && <p>No connections yet. Add one to try a real model.</p>}
    </>
  );
}

interface Remote {
  me: Me;
  active: AdminProfile;
  connections: AdminConnection[];
}

/** Moves the profile and connections between this Mac and a running server. */
export function ServerPage({ profile, setProfile, problem, connections, setConnections }: Shared) {
  const [address, setAddress] = useState(() => localStorage.getItem("testbed.server") ?? "http://localhost:4100");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remote, setRemote] = useState<Remote | null>(null);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("");
  const { busy, error, run } = useAction();

  const refresh = async (me: Me) => {
    const [active, list] = await Promise.all([adminApi.profile(), adminApi.connections()]);
    setRemote({ me, active, connections: list });
  };
  const connect = () => run(async () => {
    const base = address.trim().replace(/\/+$/, "");
    platform.apiBase = base;
    const me = await api.login({ username, password });
    setPassword("");
    if (me.role !== "admin") {
      await api.logout();
      throw new Error("That account is not an admin.");
    }
    localStorage.setItem("testbed.server", base);
    setAddress(base);
    await refresh(me);
  });

  if (!remote) {
    return (
      <>
        <h1>Server</h1>
        <p className="muted">Log in as an admin to bring the study's settings here, or to put yours into use.</p>
        <form className="form narrow" onSubmit={(e) => (e.preventDefault(), connect())}>
          <label>Address<input type="url" required value={address} onChange={(e) => setAddress(e.target.value)} /></label>
          <label>Username<input required autoCapitalize="none" autoComplete="off" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} /></label>
          <label>Password<input required type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <ErrorText>{error}</ErrorText>
          <button className="button primary" disabled={busy}>Log in</button>
        </form>
      </>
    );
  }

  const theirs = remote.connections.filter((c) => !c.builtIn);
  const ours = connections.filter((c) => !c.builtIn);
  const names = [...new Set([...ours, ...theirs].map((c) => c.name))].sort();
  const missing = [...new Set([profile.image.connection, profile.text.connection])].filter((n) => !remote.connections.some((c) => c.name === n));
  const did = (what: string) => async () => (await refresh(remote.me), setStatus(what));

  return (
    <>
      <div className="title-row"><h1>Server</h1>
        <button className="button" onClick={() => run(async () => (await api.logout().catch(() => {}), setRemote(null), setStatus("")))}>Log out</button></div>
      <p className="muted">Logged in to {address} as {remote.me.username}.</p>
      {error ? <ErrorText>{error}</ErrorText> : status && <p role="status">{status}</p>}

      <section className="card stack">
        <h2>Decay profile</h2>
        <p>Version {remote.active.version}, “{remote.active.config.name}”, is in use there.</p>
        <div className="button-row">
          <button className="button" disabled={busy} onClick={async () => (await confirm(REPLACE, "Replace")) && (setProfile(remote.active.config), setStatus(`Version ${remote.active.version} is now open here.`))}>Open it here</button>
        </div>
        <label>Note about this version<input value={note} placeholder="What changed? (optional)" onChange={(e) => setNote(e.target.value)} /></label>
        {problem && <ErrorText>{problem}</ErrorText>}
        {missing.length > 0 && <p className="error">The server has no connection called {missing.join(" or ")}. Send it first, or steps will fail.</p>}
        <div className="button-row">
          <button className="button primary" disabled={busy || !!problem} onClick={async () => (await confirm(`Make “${profile.name}” the active profile on ${address}? Participants' posts will follow it from their next step.`, "Make active")) && run(async () => {
            const { version } = await adminApi.saveProfile(profile, note);
            setNote("");
            await did(`Sent. Version ${version} is now active.`)();
          })}>Send mine and make it active</button>
        </div>
      </section>

      <section className="card stack">
        <h2>Connections</h2>
        <p className="muted">A server never gives its keys back, so connections copied from there arrive without one.</p>
        <table className="table"><tbody>{names.map((name) => {
          const mine = ours.find((c) => c.name === name);
          const its = theirs.find((c) => c.name === name);
          return (
            <tr key={name}><td><strong>{name}</strong></td><td>{label((mine ?? its)!.kind)}</td>
              <td>{mine ? `Here${mine.keyHint ? `, key ends in ${mine.keyHint}` : ", no key"}` : "Not here"}</td>
              <td>{its ? `On the server${its.keyHint ? `, key ends in ${its.keyHint}` : ", no key"}` : "Not on the server"}</td>
              <td className="button-row">
                {mine && <button className="text-button" disabled={busy} onClick={async () => (await confirm(`Send “${name}”${mine.keyHint ? " and its API key" : ""} to ${address}?`, "Send")) && run(async () => {
                  const { name: _, builtIn, keyHint, ...settings } = mine;
                  await adminApi.saveConnection(name, { ...settings, apiKey: keyHint ? ((await secrets.get(name)) ?? undefined) : undefined });
                  await did(`Sent ${name}.`)();
                })}>{mine.keyHint ? "Send with key" : "Send"}</button>}
                {its && !mine && <button className="text-button" disabled={busy} onClick={() => run(async () => {
                  const { name: _, builtIn, keyHint, ...settings } = its;
                  setConnections(await saveConnection(connections, name, settings));
                  setStatus(`Copied ${name}. Add its key on the Connections tab.`);
                })}>Copy here</button>}
              </td></tr>
          );
        })}</tbody></table>
        {names.length === 0 && <p>Neither side has any connections yet.</p>}
      </section>
    </>
  );
}
