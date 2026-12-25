import { NavLink, Outlet, useLocation } from "react-router";
import { useEffect } from "react";
import { useSession } from "../hooks.ts";
import { platform } from "../platform.ts";
import { Icon } from "./Icon.tsx";
import type { IconName } from "./Icon.tsx";
import { Avatar } from "./ui.tsx";

export function Layout() {
  const { me, refresh } = useSession();
  const { pathname } = useLocation();
  useEffect(() => {
    scrollTo(0, 0);
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const link = (to: string, icon: IconName, label: string, badge = 0) => (
    <NavLink to={to} end={to === "/"}>
      {({ isActive }) => (
        <>
          <span className="nav-icon"><Icon name={icon} filled={isActive && (icon === "home" || icon === "heart")} />{badge > 0 && <b aria-label={`${badge} new`}>{badge > 9 ? "9+" : badge}</b>}</span>
          <span className="nav-label">{label}</span>
        </>
      )}
    </NavLink>
  );

  return (
    <div className="shell">
      <nav aria-label="Main">
        <NavLink to="/" className="wordmark">flashbulb</NavLink>
        {link("/", "home", "Home")}
        {link("/explore", "search", "Explore")}
        {link("/new", "plus", "New post")}
        {link("/activity", "heart", "Activity", me.unread)}
        <NavLink to={`/u/${me.username}`}>
          <span className="nav-icon"><Avatar person={me} size={26} /></span>
          <span className="nav-label">Profile</span>
        </NavLink>
        {me.role === "admin" && platform.client === "web" && <span className="desktop-only">{link("/admin", "lab", "Admin")}</span>}
      </nav>
      <main><Outlet /></main>
    </div>
  );
}
