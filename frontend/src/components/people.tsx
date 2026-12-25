import { useState } from "react";
import { Link } from "react-router";
import { confirm } from "../confirm.ts";
import type { PersonWithRelation, Relation } from "../api.ts";
import { api } from "../api.ts";
import { useAction } from "../hooks.ts";
import { Avatar } from "./ui.tsx";

export function FriendButton({ person, onChange }: { person: PersonWithRelation; onChange?: (r: Relation) => void }) {
  const [relation, setRelation] = useState(person.relation);
  const { busy, run } = useAction();
  const act = (call: () => Promise<{ relation: Relation }>) => run(async () => {
    const r = (await call()).relation;
    setRelation(r);
    onChange?.(r);
  });
  const add = () => act(() => api.befriend(person.id));
  const remove = () => act(() => api.unfriend(person.id));

  switch (relation) {
    case "self": return null;
    case "none": return <button className="button primary" disabled={busy} onClick={add}>Add friend</button>;
    case "requested": return <button className="button" disabled={busy} onClick={remove}>Cancel request</button>;
    case "incoming": return (
      <span className="button-row">
        <button className="button primary" disabled={busy} onClick={add}>Accept</button>
        <button className="button" disabled={busy} onClick={remove}>Decline</button>
      </span>
    );
    case "friends": return (
      <button className="button" disabled={busy} onClick={async () => (await confirm(`Remove ${person.username} from your friends?`, "Remove")) && remove()}>Friends</button>
    );
    case "blocked": return <button className="button" disabled={busy} onClick={() => act(() => api.unblock(person.id))}>Unblock</button>;
  }
}

export function PersonRow({ person, onChange }: { person: PersonWithRelation; onChange?: (r: Relation) => void }) {
  return (
    <li className="person-row">
      <Link to={`/u/${person.username}`}>
        <Avatar person={person} size={44} />
        <span><strong>{person.username}</strong><small>{person.displayName}</small></span>
      </Link>
      <FriendButton key={person.relation} person={person} onChange={onChange} />
    </li>
  );
}
