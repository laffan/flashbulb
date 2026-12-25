import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../api.ts";
import { PersonRow } from "../components/people.tsx";
import { PostCard, PostGrid } from "../components/posts.tsx";
import { ErrorText, Loading, Notice } from "../components/ui.tsx";
import { messageOf, useLoad, usePosts } from "../hooks.ts";
import type { PersonWithRelation } from "../api.ts";

export function Feed() {
  const feed = usePosts("/feed");
  return (
    <div className="column">
      <header className="mobile-brand"><span className="wordmark">flashbulb</span></header>
      {feed.items.map((post) => (
        <PostCard key={post.id} post={post}
          onChange={(p) => feed.setItems((all) => all.map((x) => (x.id === p.id ? p : x)))}
          onDelete={() => feed.setItems((all) => all.filter((x) => x.id !== post.id))} />
      ))}
      {feed.empty && <Notice action={<div className="button-row"><Link className="button primary" to="/new">Share a photo</Link><Link className="button" to="/explore">Find friends</Link></div>}>
        Photos from you and your friends appear here.
      </Notice>}
      {feed.loading && <Loading />}
      {feed.error && <Notice action={<button className="button" onClick={feed.retry}>Try again</button>}>{feed.error}</Notice>}
      <div ref={feed.sentinel} />
    </div>
  );
}

export function Explore() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PersonWithRelation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const suggested = useLoad(api.suggested, []);
  const photos = usePosts("/explore");

  useEffect(() => {
    const query = q.trim();
    if (!query) return setResults(null);
    let stale = false;
    const timer = setTimeout(() => {
      api.search(query).then((r) => !stale && (setResults(r), setError(null)), (e) => !stale && setError(messageOf(e)));
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [q]);

  return (
    <div className="wide">
      <input className="search" type="search" placeholder="Search for people" aria-label="Search for people" value={q} onChange={(e) => setQ(e.target.value)} />
      <ErrorText>{error}</ErrorText>
      {results ? (
        results.length ? <ul className="people">{results.map((p) => <PersonRow key={p.id} person={p} />)}</ul> : <Notice>Nobody matches “{q.trim()}”.</Notice>
      ) : (
        <>
          {!!suggested.data?.length && (
            <section>
              <h2>People you may know</h2>
              <ul className="people suggested">{suggested.data.slice(0, 6).map((p) => <PersonRow key={p.id} person={p} />)}</ul>
            </section>
          )}
          <section>
            <h2>Shared with everyone</h2>
            <PostGrid posts={photos.items} />
            {photos.empty && <Notice>Nobody outside your friends has shared anything publicly yet.</Notice>}
            {photos.loading && <Loading />}
            <ErrorText>{photos.error}</ErrorText>
            <div ref={photos.sentinel} />
          </section>
        </>
      )}
    </div>
  );
}
