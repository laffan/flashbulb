import { useState } from "react";
import { api, ApiError } from "../api.ts";
import type { Me } from "../api.ts";
import { ErrorText, Loading, Notice } from "../components/ui.tsx";
import { useAction, useLoad } from "../hooks.ts";

export function Welcome({ onSignedIn }: { onSignedIn: (me: Me) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [form, setForm] = useState({ username: "", password: "", displayName: "", code: "" });
  const study = useLoad(api.study, []);
  const { busy, error, setError, run } = useAction();
  const field = (name: keyof typeof form) => ({ value: form[name], onChange: (e: { target: { value: string } }) => setForm({ ...form, [name]: e.target.value }) });
  const signup = mode === "signup";
  const registration = study.data?.registration;

  return (
    <div className="welcome">
      <div className="welcome-mark"><h1>flashbulb</h1><p>Share photos with your friends.</p></div>
      <form className="form" onSubmit={(e) => (e.preventDefault(), run(async () => onSignedIn(await (signup ? api.signup(form) : api.login(form)))))}>
        <h2>{signup ? "Create an account" : "Log in"}</h2>
        {signup && <label>Name<input required maxLength={60} autoComplete="name" {...field("displayName")} /></label>}
        <label>Username<input required autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" {...field("username")} /></label>
        <label>Password<input required type="password" minLength={signup ? 10 : undefined} autoComplete={signup ? "new-password" : "current-password"} {...field("password")} />
          {signup && <small>At least 10 characters. There is no email on file, so a forgotten password has to be reset by the project team.</small>}
        </label>
        {signup && registration === "code" && <label>Invitation code<input required {...field("code")} /></label>}
        <ErrorText>{error ?? study.error}</ErrorText>
        <button className="button primary" disabled={busy}>{signup ? "Create account" : "Log in"}</button>
        {registration !== "closed" && (
          <p className="muted">{signup ? "Already have an account?" : "New here?"}{" "}
            <button type="button" className="text-button" onClick={() => (setMode(signup ? "login" : "signup"), setError(null))}>{signup ? "Log in" : "Create an account"}</button>
          </p>
        )}
        {study.data?.contact && <p className="muted">Need help? {study.data.contact}</p>}
      </form>
    </div>
  );
}

const Paragraphs = ({ children }: { children: string }) => children.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>);

/** What the person agreed to, and whom to ask, for reading again later. */
export function AboutStudy() {
  const { data } = useLoad(api.study, []);
  if (!data) return null;
  return (
    <section className="form">
      <h2>About this project</h2>
      <details className="prose"><summary>{data.consentTitle}</summary><Paragraphs>{data.consentText}</Paragraphs></details>
      {data.contact && <p>Questions or problems: {data.contact}</p>}
    </section>
  );
}

export function Consent({ onAccepted, onLogout }: { onAccepted: (me: Me) => void; onLogout: () => void }) {
  const study = useLoad(api.study, []);
  const [agreed, setAgreed] = useState(false);
  const { busy, error, run } = useAction();
  if (study.error) return <Notice action={<button className="button" onClick={study.reload}>Try again</button>}>{study.error}</Notice>;
  if (!study.data) return <Loading />;
  const { consentTitle, consentText, consentVersion } = study.data;
  return (
    <div className="consent">
      <h1>{consentTitle}</h1>
      <Paragraphs>{consentText}</Paragraphs>
      <form className="form" onSubmit={(e) => (e.preventDefault(), run(async () => {
        try {
          onAccepted(await api.consent(consentVersion));
        } catch (err) {
          if (err instanceof ApiError && err.code === "consent_changed") (setAgreed(false), study.reload());
          throw err;
        }
      }))}>
        <label className="check"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> I have read this, I am 18 or older, and I agree to take part.</label>
        <ErrorText>{error}</ErrorText>
        <div className="button-row">
          <button className="button primary" disabled={!agreed || busy}>Continue</button>
          <button type="button" className="button" onClick={onLogout}>Not now</button>
        </div>
      </form>
    </div>
  );
}
