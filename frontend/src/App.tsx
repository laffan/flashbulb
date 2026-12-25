import { Suspense, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router";
import { api, setSessionProblemHandler } from "./api.ts";
import type { Me } from "./api.ts";
import { Layout } from "./components/Layout.tsx";
import { Loading, Notice } from "./components/ui.tsx";
import { SessionContext } from "./hooks.ts";
import { Explore, Feed } from "./pages/Home.tsx";
import { NewPost } from "./pages/NewPost.tsx";
import { Activity, Friends, Profile, Settings } from "./pages/People.tsx";
import { PostPage } from "./pages/PostPage.tsx";
import { Consent, Welcome } from "./pages/Welcome.tsx";
import { tokenStore } from "./platform.ts";

/** `adminPage` is passed in by the website, so that the phone app does not contain it at all. */
export function App({ adminPage }: { adminPage?: ReactNode }) {
  /** undefined: still finding out. null: signed out. */
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [offline, setOffline] = useState(false);

  const load = () => {
    setOffline(false);
    api.me().then(setMe, (e) => (e.status === 401 || e.status === 403 ? setMe(null) : setOffline(true)));
  };
  useEffect(() => {
    setSessionProblemHandler((code) => {
      if (code === "unauthenticated") (tokenStore.set(null), setMe(null));
      else setMe((m) => (m ? { ...m, needsConsent: true } : m));
    });
    load();
  }, []);

  const signOut = () => setMe(null);
  if (offline && !me) return <Notice action={<button className="button" onClick={load}>Try again</button>}>Could not reach the server.</Notice>;
  if (me === undefined) return <Loading />;
  if (me === null) return <Welcome onSignedIn={setMe} />;

  const session = { me, setMe, refresh: () => void api.me().then(setMe, () => {}) };
  const admin = adminPage && me.role === "admin" && (
    <Route path="/admin/*" element={<Suspense fallback={<Loading />}>{adminPage}</Suspense>} />
  );
  return (
    <SessionContext value={session}>
      <Routes>
        {/* The admin area stays reachable without joining the study. */}
        {admin}
        {me.needsConsent ? (
          <Route path="*" element={<Consent onAccepted={setMe} onLogout={() => void api.logout().then(signOut, signOut)} />} />
        ) : (
          <Route element={<Layout />}>
            <Route path="/" element={<Feed />} />
            <Route path="/explore" element={<Explore />} />
            <Route path="/new" element={<NewPost />} />
            <Route path="/activity" element={<Activity />} />
            <Route path="/friends" element={<Friends />} />
            <Route path="/settings" element={<Settings onSignedOut={signOut} />} />
            <Route path="/p/:id" element={<PostPage />} />
            <Route path="/u/:username" element={<Profile />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        )}
      </Routes>
    </SessionContext>
  );
}
