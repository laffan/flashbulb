import { describeIssues, profileSchema } from "@flashbulb/engine";
import type { DecayProfile } from "@flashbulb/engine";
import { useMemo, useState } from "react";
import { Bench } from "./Bench.tsx";
import { ConnectionsPage, ProfilePage, ServerPage } from "./Pages.tsx";
import { loadConnections, loadProfile, storeProfile } from "./store.ts";

const TABS = ["Bench", "Decay profile", "Connections", "Server"] as const;

export function Testbed() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Bench");
  const [profile, setProfileState] = useState(loadProfile);
  const [connections, setConnections] = useState(loadConnections);
  const problem = useMemo(() => {
    const checked = profileSchema.safeParse(profile);
    return checked.success ? null : describeIssues(checked.error);
  }, [profile]);

  const setProfile = (p: DecayProfile) => (setProfileState(p), storeProfile(p));
  const shared = { profile, setProfile, problem, connections, setConnections };

  return (
    <div className="admin testbed">
      <header>
        <nav aria-label="Testbed">{TABS.map((t) => (
          <button key={t} className={t === tab ? "active" : ""} aria-current={t === tab ? "page" : undefined} onClick={() => (setTab(t), scrollTo(0, 0))}>{t}</button>
        ))}</nav>
        <span className="muted">{profile.name || "Untitled profile"}</span>
      </header>
      {/* Hidden rather than unmounted, so results and logins survive a look at another tab. */}
      <main className="wide" hidden={tab !== "Bench"}><Bench {...shared} /></main>
      <main hidden={tab !== "Decay profile"}><ProfilePage {...shared} /></main>
      <main hidden={tab !== "Connections"}><ConnectionsPage {...shared} /></main>
      <main hidden={tab !== "Server"}><ServerPage {...shared} /></main>
    </div>
  );
}
