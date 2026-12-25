import { Link } from "react-router";
import { confirm } from "../confirm.ts";
import { adminApi } from "../api.ts";
import type { AdminUser } from "../api.ts";
import { ErrorText, Loading } from "../components/ui.tsx";
import { ago, dateTime, useAction, useLoad, useSession } from "../hooks.ts";
import { mediaUrl } from "../platform.ts";

export function People() {
  const users = useLoad(adminApi.users, []);
  const reports = useLoad(adminApi.reports, []);
  const { me } = useSession();
  const { busy, error, run } = useAction();

  const update = (u: AdminUser, patch: Parameters<typeof adminApi.updateUser>[1]) => run(async () => {
    const next = await adminApi.updateUser(u.id, patch);
    users.setData((all) => all!.map((x) => (x.id === u.id ? next : x)));
  });
  const resetPassword = (u: AdminUser) => {
    const next = prompt(`New password for ${u.username} (at least 10 characters). They will be logged out everywhere.`);
    if (next) void run(() => adminApi.resetPassword(u.id, next));
  };
  const remove = async (u: AdminUser) => (await confirm(`Permanently delete ${u.username}, all their photos, comments and every record of them?`, "Delete")) && run(async () => {
    await adminApi.deleteUser(u.id);
    users.setData((all) => all!.filter((x) => x.id !== u.id));
  });

  return (
    <>
      <h1>People</h1>
      <ErrorText>{error ?? users.error ?? reports.error}</ErrorText>
      {!users.data && !users.error && <Loading />}
      {!!reports.data?.length && (
        <section><h2>Reports</h2>
          <table className="table post-table"><tbody>{reports.data.map((r) => (
            <tr key={r.id} className={r.resolvedAt ? "muted" : ""}>
              <td><Link to={`/admin/posts/${r.postId}`}><img src={mediaUrl(r.thumb)} alt="Reported post" /></Link></td>
              <td>{r.reason}{r.comment && <blockquote>{r.comment}</blockquote>}<br /><span className="muted">{r.reporter.username}, {ago(r.createdAt)}</span></td>
              <td>{r.resolvedAt ? "Resolved" : <button className="button" disabled={busy} onClick={() => run(async () => (await adminApi.resolveReport(r.id), reports.reload()))}>Mark resolved</button>}</td>
            </tr>
          ))}</tbody></table>
        </section>
      )}
      <section>
        {reports.data?.length ? <h2>Accounts</h2> : null}
        <div className="scroll"><table className="table">
          <thead><tr><th>Person</th><th>Joined</th><th>Posts</th><th>Consent</th><th>Degradation</th><th>Role</th><th></th></tr></thead>
          <tbody>{users.data?.map((u) => (
            <tr key={u.id}>
              <td><strong>{u.username}</strong><br /><span className="muted">{u.displayName}{u.status === "disabled" && ", disabled"}</span></td>
              <td title={dateTime(u.createdAt)}>{ago(u.createdAt)}</td>
              <td>{u.posts}</td>
              <td title={u.consentedAt ? dateTime(u.consentedAt) : undefined}>{u.consentVersion ? `Version ${u.consentVersion}` : "Not given"}</td>
              <td><label className="check"><input type="checkbox" checked={u.decayEnabled} disabled={busy} onChange={(e) => update(u, { decayEnabled: e.target.checked })} /> {u.decayEnabled ? "Included" : "Excluded"}</label></td>
              <td><select aria-label={`Role of ${u.username}`} value={u.role} disabled={busy || u.id === me.id} onChange={(e) => update(u, { role: e.target.value })}><option value="user">Participant</option><option value="admin">Admin</option></select></td>
              <td><div className="button-row">
                <button className="text-button" onClick={() => resetPassword(u)}>Reset password</button>
                {u.id !== me.id && <>
                  <button className="text-button" disabled={busy} onClick={() => update(u, { status: u.status === "active" ? "disabled" : "active" })}>{u.status === "active" ? "Disable" : "Enable"}</button>
                  <button className="text-button danger" disabled={busy} onClick={() => remove(u)}>Delete</button>
                </>}
              </div></td>
            </tr>
          ))}</tbody>
        </table></div>
        <p className="muted">Excluding someone stops scheduled changes to their posts and to comments they write anywhere. Use it for control groups or withdrawals.</p>
      </section>
    </>
  );
}
