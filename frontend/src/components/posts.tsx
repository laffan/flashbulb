import { useRef, useState } from "react";
import { Link } from "react-router";
import { confirm } from "../confirm.ts";
import type { Post } from "../api.ts";
import { api } from "../api.ts";
import { ago, dateTime, useAction } from "../hooks.ts";
import { mediaUrl } from "../platform.ts";
import { Icon } from "./Icon.tsx";
import { Avatar, ErrorText, PersonLink, Sheet } from "./ui.tsx";

/** Photos arrive the way a flashbulb leaves them on your eye: white first, then the picture. */
export function Photo({ post }: { post: Post }) {
  const [ready, setReady] = useState(false);
  return (
    <div className="photo" style={{ aspectRatio: `${post.width} / ${post.height}` }}>
      <img key={post.image} className={ready ? "ready" : ""} src={mediaUrl(post.image)} alt={`Photo by ${post.author.displayName}${post.caption ? `: ${post.caption}` : ""}`}
        loading="lazy" draggable={false} onLoad={() => setReady(true)} />
    </div>
  );
}

export function PostCard({ post, onChange, onDelete, single = false }: {
  post: Post; onChange: (p: Post) => void; onDelete: () => void; single?: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const lastTap = useRef(0);
  const { error, run } = useAction();

  const like = (on: boolean) => run(async () => {
    onChange({ ...post, liked: on, likes: post.likes + (on ? 1 : -1) });
    try {
      onChange(await api.like(post.id, on));
    } catch (e) {
      onChange(post);
      throw e;
    }
  });
  const tap = (time: number) => {
    if (time - lastTap.current < 300 && !post.liked) void like(true);
    lastTap.current = time;
  };

  return (
    <article className="post">
      <header>
        <PersonLink person={post.author}><Avatar person={post.author} /></PersonLink>
        <div>
          <PersonLink person={post.author} />
          {post.location && <small><Icon name="pin" size={12} /> {post.location}</small>}
        </div>
        <button className="icon-button" onClick={() => setMenu(true)} aria-label="More options"><Icon name="more" /></button>
      </header>

      <div onPointerUp={(e) => tap(e.timeStamp)}><Photo post={post} /></div>

      <div className="post-actions">
        <button className={`icon-button ${post.liked ? "liked" : ""}`} onClick={() => like(!post.liked)} aria-pressed={post.liked} aria-label={post.liked ? "Unlike" : "Like"}>
          <Icon name="heart" filled={post.liked} />
        </button>
        <Link className="icon-button" to={`/p/${post.id}`} aria-label="Comments"><Icon name="comment" /></Link>
        <span>{post.likes > 0 && `${post.likes} ${post.likes === 1 ? "like" : "likes"}`}</span>
      </div>

      <div className="post-text">
        {post.caption && <p><PersonLink person={post.author} /> {post.caption}</p>}
        {!single && post.comments > 0 && (
          <Link className="muted" to={`/p/${post.id}`}>{post.comments === 1 ? "View 1 comment" : `View all ${post.comments} comments`}</Link>
        )}
        <time className="muted" dateTime={new Date(post.createdAt).toISOString()} title={dateTime(post.createdAt)}>
          {ago(post.createdAt)}{post.audience === "friends" ? " · friends" : ""}
        </time>
        <ErrorText>{error}</ErrorText>
      </div>
      {menu && <PostMenu post={post} onClose={() => setMenu(false)} onDelete={onDelete} />}
    </article>
  );
}

function PostMenu({ post, onClose, onDelete }: { post: Post; onClose: () => void; onDelete: () => void }) {
  const [reporting, setReporting] = useState(false);
  const { busy, error, run } = useAction();

  if (reporting) return <ReportSheet postId={post.id} onClose={onClose} />;
  return (
    <Sheet title="Post options" onClose={onClose}>
      <div className="menu">
        {post.mine ? (
          <button className="danger" disabled={busy} onClick={async () => (await confirm("Delete this post for good?", "Delete")) && run(async () => {
            await api.deletePost(post.id);
            onClose();
            onDelete();
          })}>Delete post</button>
        ) : (
          <>
            <button onClick={() => setReporting(true)}>Report post</button>
            <button className="danger" disabled={busy} onClick={async () => (await confirm(`Block ${post.author.username}? You will no longer see each other.`, "Block")) && run(async () => {
              await api.block(post.author.id);
              onClose();
              onDelete();
            })}>Block {post.author.username}</button>
          </>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
    </Sheet>
  );
}

export function ReportSheet({ postId, commentId, onClose }: { postId: string; commentId?: string; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <Sheet title={commentId ? "Report comment" : "Report post"} onClose={onClose}>
      {sent ? <p>Report sent. The project team will look at it.</p> : (
        <form className="form" onSubmit={(e) => (e.preventDefault(), run(async () => (await api.report({ postId, commentId, reason }), setSent(true))))}>
          <label>What is wrong with it?<textarea required rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <ErrorText>{error}</ErrorText>
          <button className="button primary" disabled={busy || !reason.trim()}>Send report</button>
        </form>
      )}
    </Sheet>
  );
}

export function PostGrid({ posts }: { posts: Post[] }) {
  return (
    <div className="grid">
      {posts.map((p) => (
        <Link key={p.id} to={`/p/${p.id}`}>
          <img src={mediaUrl(p.thumb)} loading="lazy" alt={`Photo by ${p.author.displayName}${p.caption ? `: ${p.caption}` : ""}`} />
        </Link>
      ))}
    </div>
  );
}
