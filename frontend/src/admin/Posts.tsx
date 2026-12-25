import type { ReactNode } from "react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { confirm } from "../confirm.ts";
import { adminApi } from "../api.ts";
import type { AdminPost, AdminPostDetail, AdminRun, AdminVersion } from "../api.ts";
import { ErrorText, Loading } from "../components/ui.tsx";
import { ago, dateTime, useAction, useLoad, usePages } from "../hooks.ts";
import { mediaUrl } from "../platform.ts";

function state(p: AdminPost): string {
  if (p.paused) return "Paused";
  if (!p.authorIncluded) return "Author excluded";
  if (p.failures >= 5) return "Stopped after errors";
  if (p.nextAt === null) return "Fully degraded";
  return p.nextAt <= Date.now() ? "Due now" : `Next ${dateTime(p.nextAt)}`;
}

export function PostList() {
  const posts = usePages(adminApi.posts, []);
  return (
    <>
      <h1>Posts</h1>
      <ErrorText>{posts.error}</ErrorText>
      {posts.empty && <p>No posts yet.</p>}
      <table className="table post-table"><tbody>{posts.items.map((p) => (
        <tr key={p.id}>
          <td><Link to={`/admin/posts/${p.id}`}><img src={mediaUrl(p.thumb)} alt="" /></Link></td>
          <td><Link to={`/admin/posts/${p.id}`}>{p.caption || "No caption"}</Link><br /><span className="muted">{p.author.username}, {ago(p.createdAt)}</span></td>
          <td>Step {p.step}</td><td>{state(p)}</td>
        </tr>
      ))}</tbody></table>
      {posts.loading && <Loading />}
      <div ref={posts.sentinel} />
    </>
  );
}

export function PostDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { data: post, setData, error } = useLoad(() => adminApi.post(id), [id]);
  const [status, setStatus] = useState("");
  const action = useAction();
  if (!post) return error ? <ErrorText>{error}</ErrorText> : <Loading />;

  const step = () => action.run(async () => {
    setStatus("");
    const { result, post: next } = await adminApi.step(id);
    setData(next);
    setStatus(`Step ${result.step}: ${result.changed} changed${result.refused ? `, ${result.refused} declined by the provider` : ""}${result.changed + result.refused === 0 ? " (no operation happened to fire)" : ""}.`);
  });
  const of = (target: AdminVersion["target"], commentId: string | null = null) => post.versions.filter((v) => v.target === target && v.commentId === commentId);

  return (
    <>
      <div className="title-row"><h1>Post by {post.author.username}</h1><span className="muted">{state(post)}</span></div>
      <div className="button-row">
        <button className="button primary" disabled={action.busy} onClick={step}>{action.busy ? "Working" : "Degrade one step now"}</button>
        <button className="button" disabled={action.busy} onClick={() => action.run(async () => setData(await adminApi.pause(id, !post.paused)))}>{post.paused ? "Resume" : "Pause"}</button>
        {post.failures > 0 && !post.paused && <button className="button" disabled={action.busy} onClick={() => action.run(async () => setData(await adminApi.pause(id, false)))}>Clear errors</button>}
        <button className="button" disabled={action.busy || post.step === 0} onClick={async () => (await confirm("Put this post back to how it was shared? Its history is kept.", "Restore")) && action.run(async () => setData(await adminApi.restore(id)))}>Restore original</button>
        <button className="button danger" disabled={action.busy} onClick={async () => (await confirm("Delete this post, its original and its whole history?", "Delete")) && action.run(async () => (await adminApi.deletePost(id), navigate("/admin/posts")))}>Delete</button>
      </div>
      <p role="status" className="muted">{status}</p>
      <ErrorText>{action.error}</ErrorText>

      <h2>Photo</h2>
      <div className="film">{of("image").map((v, i) => <Frame key={v.id} version={v} first={i === 0} run={post.runs.find((r) => r.id === v.runId)} />)}</div>
      <TextHistory title="Caption" versions={of("caption")} />
      <TextHistory title="Location" versions={of("location")} />
      {post.comments.map((c) => (
        <TextHistory key={c.id} title={`Comment by ${c.author.username}`} versions={of("comment", c.id)}
          action={<button className="text-button danger" onClick={async () => (await confirm("Delete this comment and its history?", "Delete")) && action.run(async () => (await adminApi.deleteComment(c.id), setData(await adminApi.post(id))))}>Delete comment</button>} />
      ))}
      <Runs post={post} />
    </>
  );
}

function label(v: AdminVersion, first: boolean) {
  return first ? "Original" : v.runId === null ? "Restored" : `Step ${v.step}`;
}

function Frame({ version, first, run }: { version: AdminVersion; first: boolean; run?: AdminRun }) {
  return (
    <figure>
      <a href={mediaUrl(version.value)} target="_blank" rel="noreferrer"><img src={mediaUrl(version.value)} loading="lazy" alt={label(version, first)} /></a>
      <figcaption><strong>{label(version, first)}</strong> <span className="muted">{dateTime(version.createdAt)}</span>
        {run && <span className="muted">{run.operations.join(", ")}</span>}</figcaption>
    </figure>
  );
}

function TextHistory({ title, versions, action }: { title: string; versions: AdminVersion[]; action?: ReactNode }) {
  if (!versions[0]?.value) return null;
  return (
    <section className="text-history"><div className="title-row"><h2>{title}</h2>{action}</div>
      <ol>{versions.map((v, i) => <li key={v.id}><span className="muted">{label(v, i === 0)}</span><p>{v.value}</p></li>)}</ol>
    </section>
  );
}

function Runs({ post }: { post: AdminPostDetail }) {
  return (
    <section><h2>Model calls</h2>
      {post.runs.length === 0 && <p className="muted">None yet.</p>}
      {post.runs.map((r) => (
        <details key={r.id} className="card">
          <summary>Step {r.step}, {r.target} <span className={r.status === "ok" ? "muted" : "error"}>{r.status === "ok" ? "" : r.status === "refused" ? "declined " : "failed "}</span>
            <span className="muted">{r.connection}{r.model && ` / ${r.model}`}, {(r.durationMs / 1000).toFixed(1)} s, profile {r.profileVersion}, {r.trigger}, {dateTime(r.createdAt)}</span></summary>
          {r.error && <p className="error">{r.error}</p>}
          <p className="muted">Operations: {r.operations.join(", ")}. Severity {Math.round(r.severity * 100)}%. Worked from the {r.source} version.</p>
          {r.system && <><h4>System prompt</h4><pre>{r.system}</pre></>}
          <h4>Prompt</h4><pre>{r.prompt}</pre>
        </details>
      ))}
    </section>
  );
}
