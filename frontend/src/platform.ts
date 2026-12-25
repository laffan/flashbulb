/** What differs between the website, the phone app and the testbed. Set once, before rendering. */
export interface Platform {
  /** "web" uses an httpOnly cookie; "app" uses a bearer token, since its origin differs from the API's. */
  client: "web" | "app";
  /** Origin of the server; empty means same origin. */
  apiBase: string;
  /** The testbed replaces this, so that a server need not allow it as a browser origin. */
  fetch: typeof fetch;
}

const TOKEN = "flashbulb.token";

export const platform: Platform = { client: "web", apiBase: "", fetch: (input, init) => fetch(input, init) };

/** The server sends photo addresses without a host, so it never needs to know its own. */
export const mediaUrl = (path: string) => platform.apiBase + path;

export const tokenStore = {
  get: () => (platform.client === "app" ? localStorage.getItem(TOKEN) : null),
  set: (token: string | null) => (token ? localStorage.setItem(TOKEN, token) : localStorage.removeItem(TOKEN)),
};
