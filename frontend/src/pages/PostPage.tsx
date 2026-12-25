import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { confirm } from "../confirm.ts";
import { api } from "../api.ts";
import type { Comment } from "../api.ts";
import { Icon } from "../components/Icon.tsx";
import { PostCard, ReportSheet } from "../components/posts.tsx";
import { Avatar, ErrorText, Loading, Notice, PageHeader, PersonLink } from "../components/ui.tsx";
import { ago, useAction, useLoad } from "../hooks.ts";

export function PostPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const post = useLoad(() => api.post(id), [id]);
  const comments = useLoad(() => api.comments(id), [id]);
  const [draft, setDraft] = useState("");
  const [reporting, setReporting] = useState<Comment | null>(null);
  const { busy, error, run } = useAction();
  const back = () => (history.length > 1 ? navigate(-1) : navigate("/"));

  if (post.error) return <div className="column"><PageHeader title="Post" back={back} /><Notice>{post.error}</Notice></div>;
  if (!post.data) return <Loading />;
  const setCount = (n: number) => post.setData({ ...post.data!, comments: n });

  return (
    <div className="column">
      <PageHeader title="Post" back={back} />
      <PostCard single post={post.data} onChange={post.setData} onDelete={() => navigate("/")} />
      <ul className="comments">
        {comments.data?.map((c) => (
          <li key={c.id}>
            <PersonLink person={c.author}><Avatar person={c.author} size={30} /></PersonLink>
            <div><p><PersonLink person={c.author} /> {c.body}</p><small className="muted">{ago(c.createdAt)}</small></div>
            {c.canDelete
              ? <button className="icon-button" aria-label="Delete comment" disabled={busy} onClick={async () => (await confirm("Delete this comment?", "Delete")) && run(async () => {
                  await api.deleteComment(c.id);
                  comments.setData((all) => all!.filter((x) => x.id !== c.id));
                  setCount(post.data!.comments - 1);
                })}><Icon name="close" size={16} /></button>
              : <button className="icon-button" aria-label="Report comment" onClick={() => setReporting(c)}><Icon name="more" size={16} /></button>}
          </li>
        ))}
      </ul>
      <ErrorText>{comments.error ?? error}</ErrorText>
      <form className="comment-form" onSubmit={(e) => (e.preventDefault(), run(async () => {
        const all = await api.comment(id, draft);
        comments.setData(all);
        setCount(all.length);
        setDraft("");
      }))}>
        <input value={draft} maxLength={1000} onChange={(e) => setDraft(e.target.value)} placeholder="Add a comment" aria-label="Add a comment" />
        <button className="text-button" disabled={busy || !draft.trim()}>Post</button>
      </form>
      {reporting && <ReportSheet postId={id} commentId={reporting.id} onClose={() => setReporting(null)} />}
    </div>
  );
}
