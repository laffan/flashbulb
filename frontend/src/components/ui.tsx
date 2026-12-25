import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Person } from "../api.ts";
import { mediaUrl } from "../platform.ts";
import { Icon } from "./Icon.tsx";

export function Avatar({ person, size = 36 }: { person: Person; size?: number }) {
  const style = { width: size, height: size, fontSize: size * 0.42 };
  return person.avatar
    ? <img className="avatar" style={style} src={mediaUrl(person.avatar)} alt="" />
    : <span className="avatar avatar-letter" style={style} aria-hidden="true">{person.displayName.slice(0, 1).toUpperCase()}</span>;
}

export function PersonLink({ person, children }: { person: Person; children?: ReactNode }) {
  return <Link className="person-link" to={`/u/${person.username}`}>{children ?? person.username}</Link>;
}

export function Notice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="notice"><p>{children}</p>{action}</div>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <p className="error" role="alert">{children}</p> : null;
}

export function Loading() {
  return <div className="loading" role="status"><span className="visually-hidden">Loading</span></div>;
}

export function PageHeader({ title, back, action }: { title: string; back?: () => void; action?: ReactNode }) {
  return (
    <header className="page-header">
      {back && <button className="icon-button" onClick={back} aria-label="Back"><Icon name="back" /></button>}
      <h1>{title}</h1>
      {action}
    </header>
  );
}

/** A modal built on the platform's own <dialog>, which handles focus and Escape. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className="sheet" onCancel={(e) => (e.preventDefault(), onClose())} onClick={(e) => e.target === ref.current && onClose()} aria-label={title}>
      <div className="sheet-body">
        <header><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>
        {children}
      </div>
    </dialog>
  );
}
