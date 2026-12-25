import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api } from "../api.ts";
import type { Notification } from "../api.ts";
import { Icon } from "../components/Icon.tsx";
import { FriendButton, PersonRow } from "../components/people.tsx";
import { PostGrid } from "../components/posts.tsx";
import { Avatar, ErrorText, Loading, Notice, PageHeader, PersonLink, Sheet } from "../components/ui.tsx";
import { decode, draw, toJpeg } from "../photo.ts";
import { ago, useAction, useLoad, usePosts, useSession } from "../hooks.ts";
import { mediaUrl } from "../platform.ts";
import { AboutStudy } from "./Welcome.tsx";

export function Profile() {
  const { username = "" } = useParams();
  const user = useLoad(() => api.user(username), [username]);
  const posts = usePosts(`/users/${encodeURIComponent(username)}/posts`);
  const [menu, setMenu] = useState(false);
  const { busy, error, run } = useAction();

  if (user.error) return <div className="wide"><Notice>{user.error}</Notice></div>;
  if (!user.data) return <Loading />;
  const u = user.data;
  const mine = u.relation === "self";
  return (
    <div className="wide">
      <header className="profile">
        <Avatar person={u} size={96} />
        <div>
          <h1>{u.username}</h1>
          <p className="muted">{u.postCount} {u.postCount === 1 ? "post" : "posts"} · {mine ? <Link to="/friends">{u.friendCount} {u.friendCount === 1 ? "friend" : "friends"}</Link> : `${u.friendCount} ${u.friendCount === 1 ? "friend" : "friends"}`}</p>
          <p><strong>{u.displayName}</strong>{u.bio && <><br />{u.bio}</>}</p>
          <div className="button-row">
            {mine
              ? <><Link className="button" to="/settings">Edit profile</Link><Link className="button" to="/friends">Friends</Link></>
              : <><FriendButton key={u.relation} person={u} onChange={() => user.reload()} /><button className="icon-button" onClick={() => setMenu(true)} aria-label="More options"><Icon name="more" /></button></>}
          </div>
        </div>
      </header>
      <PostGrid posts={posts.items} />
      {posts.empty && <Notice action={mine && <Link className="button primary" to="/new">Share a photo</Link>}>{mine ? "Your photos will appear here." : u.relation === "friends" ? "No photos yet." : "No public photos."}</Notice>}
      {posts.loading && <Loading />}
      <ErrorText>{posts.error}</ErrorText>
      <div ref={posts.sentinel} />
      {menu && (
        <Sheet title={u.username} onClose={() => setMenu(false)}>
          <div className="menu"><button className="danger" disabled={busy} onClick={() => run(async () => {
            await (u.relation === "blocked" ? api.unblock(u.id) : api.block(u.id));
            setMenu(false);
            user.reload();
          })}>{u.relation === "blocked" ? "Unblock" : "Block"} {u.username}</button></div>
          <ErrorText>{error}</ErrorText>
        </Sheet>
      )}
    </div>
  );
}

export function Friends() {
  const lists = useLoad(api.friends, []);
  const navigate = useNavigate();
  const groups = [["incoming", "Requests"], ["friends", "Friends"], ["outgoing", "Waiting for an answer"], ["blocked", "Blocked"]] as const;
  return (
    <div className="column">
      <PageHeader title="Friends" back={() => navigate(-1)} />
      <ErrorText>{lists.error}</ErrorText>
      {!lists.data && !lists.error && <Loading />}
      {lists.data && groups.map(([key, title]) => lists.data![key].length > 0 && (
        <section key={key}><h2>{title}</h2><ul className="people">{lists.data![key].map((p) => <PersonRow key={p.id} person={p} onChange={lists.reload} />)}</ul></section>
      ))}
      {lists.data && groups.every(([key]) => lists.data![key].length === 0) && (
        <Notice action={<Link className="button primary" to="/explore">Find people</Link>}>You have not added any friends yet.</Notice>
      )}
    </div>
  );
}

const VERBS: Record<Notification["kind"], string> = {
  friend_request: "wants to be your friend", friend_accept: "accepted your friend request", like: "liked your photo", comment: "commented:",
};

export function Activity() {
  const notes = useLoad(api.notifications, []);
  const { refresh } = useSession();
  useEffect(() => {
    if (notes.data?.some((n) => !n.read)) void api.markRead().then(refresh, () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes.data]);
  return (
    <div className="column">
      <PageHeader title="Activity" />
      <ErrorText>{notes.error}</ErrorText>
      {!notes.data && !notes.error && <Loading />}
      {notes.data?.length === 0 && <Notice>Likes, comments and friend requests appear here.</Notice>}
      <ul className="activity">
        {notes.data?.map((n) => (
          <li key={n.id} className={n.read ? "" : "unread"}>
            <PersonLink person={n.actor}><Avatar person={n.actor} size={40} /></PersonLink>
            <p><PersonLink person={n.actor} /> {VERBS[n.kind]} {n.text} <span className="muted">{ago(n.createdAt)}</span></p>
            {n.kind === "friend_request" && n.actor.relation === "incoming" && <FriendButton person={n.actor} />}
            {n.post && <Link to={`/p/${n.post.id}`}><img src={mediaUrl(n.post.thumb)} alt="Your photo" /></Link>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Settings({ onSignedOut }: { onSignedOut: () => void }) {
  const { me, setMe } = useSession();
  const navigate = useNavigate();
  const [form, setForm] = useState({ displayName: me.displayName, bio: me.bio });
  const [pw, setPw] = useState({ current: "", next: "" });
  const [leaving, setLeaving] = useState(false);
  const [leavePassword, setLeavePassword] = useState("");
  const [saved, setSaved] = useState("");
  const profile = useAction();
  const password = useAction();
  const leave = useAction();

  const pickAvatar = (file: File | undefined) => file && profile.run(async () => {
    const bitmap = await decode(file);
    const canvas = document.createElement("canvas");
    draw(canvas, bitmap, 512, 512, { cx: 0.5, cy: 0.5, zoom: 1 }, "none", 1);
    setMe(await api.setAvatar(await toJpeg(canvas)));
  });

  return (
    <div className="column">
      <PageHeader title="Settings" back={() => navigate(-1)} />
      <form className="form" onSubmit={(e) => (e.preventDefault(), profile.run(async () => (setMe(await api.updateMe(form)), setSaved("Profile saved."))))}>
        <div className="avatar-edit"><Avatar person={me} size={72} /><label className="button">Change photo<input type="file" accept="image/*" onChange={(e) => pickAvatar(e.target.files?.[0])} /></label></div>
        <label>Name<input required maxLength={60} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>
        <label>About you<textarea rows={2} maxLength={200} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} /></label>
        <ErrorText>{profile.error}</ErrorText>
        <button className="button primary" disabled={profile.busy}>Save profile</button>
      </form>
      <form className="form" onSubmit={(e) => (e.preventDefault(), password.run(async () => (await api.changePassword(pw.current, pw.next), setPw({ current: "", next: "" }), setSaved("Password changed."))))}>
        <h2>Password</h2>
        <label>Current password<input type="password" required autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></label>
        <label>New password<input type="password" required minLength={10} autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></label>
        <ErrorText>{password.error}</ErrorText>
        <button className="button" disabled={password.busy}>Change password</button>
      </form>
      {saved && <p role="status" className="muted">{saved}</p>}
      <AboutStudy />
      <section className="form">
        <h2>Leave</h2>
        <button className="button" onClick={() => leave.run(async () => (await api.logout(), onSignedOut()))}>Log out</button>
        {leaving ? (
          <form className="form" onSubmit={(e) => (e.preventDefault(), leave.run(async () => (await api.deleteMe(leavePassword), onSignedOut())))}>
            <p>This permanently removes your account, photos and comments, including the originals. It cannot be undone.</p>
            <label>Password<input type="password" required autoComplete="current-password" value={leavePassword} onChange={(e) => setLeavePassword(e.target.value)} /></label>
            <div className="button-row"><button className="button danger" disabled={leave.busy}>Delete my account</button><button type="button" className="button" onClick={() => setLeaving(false)}>Keep it</button></div>
          </form>
        ) : <button className="button danger" onClick={() => setLeaving(true)}>Delete account</button>}
        <ErrorText>{leave.error}</ErrorText>
      </section>
    </div>
  );
}
