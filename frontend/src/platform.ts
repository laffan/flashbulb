/** The few things that differ between the website and the phone app. Set once, before rendering. */
export interface Platform {
  /** "web" uses an httpOnly cookie; "app" uses a bearer token, since its origin differs from the API's. */
  client: "web" | "app";
  /** Origin of the server; empty means same origin. */
  apiBase: string;
}

const TOKEN = "flashbulb.token";

export const platform: Platform = { client: "web", apiBase: "" };

/** The server sends photo addresses without a host, so it never needs to know its own. */
export const mediaUrl = (path: string) => platform.apiBase + path;

export const tokenStore = {
  get: () => (platform.client === "app" ? localStorage.getItem(TOKEN) : null),
  set: (token: string | null) => (token ? localStorage.setItem(TOKEN, token) : localStorage.removeItem(TOKEN)),
};
