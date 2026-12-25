import type * as T from "@flashbulb/server/api-types";
import { platform, tokenStore } from "./platform.ts";

export type * from "@flashbulb/server/api-types";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Called when the server says the session has ended or new terms need accepting. */
let onSessionProblem: (code: "unauthenticated" | "consent_required") => void = () => {};
export const setSessionProblemHandler = (fn: typeof onSessionProblem) => void (onSessionProblem = fn);

export async function request<R>(method: Method, path: string, body?: object): Promise<R> {
  const token = tokenStore.get();
  const form = body instanceof FormData;
  let res: Response;
  try {
    res = await platform.fetch(`${platform.apiBase}/api${path}`, {
      method,
      headers: {
        "x-flashbulb-client": platform.client,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body && !form ? { "content-type": "application/json" } : {}),
      },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "offline", "Could not reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new ApiError(res.status, data?.code ?? "error", data?.error ?? `The server answered with an error (${res.status})`);
    if (error.code === "unauthenticated" || error.code === "consent_required") onSessionProblem(error.code);
    throw error;
  }
  return data as R;
}

const get = <R>(path: string) => request<R>("GET", path);
const post = <R>(path: string, body?: object) => request<R>("POST", path, body);
const put = <R>(path: string, body?: object) => request<R>("PUT", path, body);
const patch = <R>(path: string, body?: object) => request<R>("PATCH", path, body);
const del = <R>(path: string) => request<R>("DELETE", path);

type Ok = { ok: true };
type Rel = { relation: T.Relation };

async function start(path: string, body: object): Promise<T.Me> {
  const { me, token } = await post<{ me: T.Me; token?: string }>(path, { ...body, client: platform.client });
  if (token) tokenStore.set(token);
  return me;
}

export const api = {
  study: () => get<T.StudyInfo>("/study"),
  signup: (b: { username: string; password: string; displayName: string; code: string }) => start("/auth/signup", b),
  login: (b: { username: string; password: string }) => start("/auth/login", b),
  logout: () => post<Ok>("/auth/logout").finally(() => tokenStore.set(null)),

  me: () => get<T.Me>("/me"),
  consent: (version: number) => post<T.Me>("/me/consent", { version }),
  updateMe: (b: { displayName?: string; bio?: string }) => patch<T.Me>("/me", b),
  setAvatar: (image: Blob) => {
    const form = new FormData();
    form.append("image", image, "avatar.jpg");
    return post<T.Me>("/me/avatar", form);
  },
  changePassword: (current: string, next: string) => post<Ok>("/me/password", { current, next }),
  deleteMe: (password: string) => post<Ok>("/me/delete", { password }).then(() => tokenStore.set(null)),

  search: (q: string) => get<T.PersonWithRelation[]>(`/users/search?q=${encodeURIComponent(q)}`),
  suggested: () => get<T.PersonWithRelation[]>("/users/suggested"),
  user: (username: string) => get<T.UserPage>(`/users/${encodeURIComponent(username)}`),
  friends: () => get<T.FriendLists>("/friends"),
  befriend: (id: string) => put<Rel>(`/friends/${id}`),
  unfriend: (id: string) => del<Rel>(`/friends/${id}`),
  block: (id: string) => put<Rel>(`/blocks/${id}`),
  unblock: (id: string) => del<Rel>(`/blocks/${id}`),

  posts: (path: string, before?: string | null) => get<T.Page<T.Post>>(before ? `${path}?before=${before}` : path),
  post: (id: string) => get<T.Post>(`/posts/${id}`),
  share: (image: Blob, fields: { caption: string; location: string; audience: string; filter: string }) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append("image", image, "photo.jpg");
    return post<T.Post>("/posts", form);
  },
  deletePost: (id: string) => del<Ok>(`/posts/${id}`),
  like: (id: string, on: boolean) => request<T.Post>(on ? "PUT" : "DELETE", `/posts/${id}/like`),
  comments: (id: string) => get<T.Comment[]>(`/posts/${id}/comments`),
  comment: (id: string, body: string) => post<T.Comment[]>(`/posts/${id}/comments`, { body }),
  deleteComment: (id: string) => del<Ok>(`/comments/${id}`),
  report: (b: { postId: string; commentId?: string; reason: string }) => post<Ok>("/reports", b),
  notifications: () => get<T.Notification[]>("/notifications"),
  markRead: () => post<Ok>("/notifications/read"),
};

export interface ConnectionInput {
  kind: string;
  baseUrl: string;
  apiKey?: string;
  headers: Record<string, string>;
  imageTemplate?: T.AdminConnection["imageTemplate"];
  textTemplate?: T.AdminConnection["textTemplate"];
}
export interface ConnectionCheck {
  ok: boolean;
  ms: number;
  text?: string;
  image?: string;
  error?: string;
}

export const adminApi = {
  overview: () => get<T.AdminOverview>("/admin/overview"),
  settings: () => get<T.Settings>("/admin/settings"),
  saveSettings: (s: T.Settings) => put<T.Settings>("/admin/settings", s),
  connections: () => get<T.AdminConnection[]>("/admin/connections"),
  saveConnection: (name: string, b: ConnectionInput) => put<T.AdminConnection>(`/admin/connections/${encodeURIComponent(name)}`, b),
  deleteConnection: (name: string) => del<Ok>(`/admin/connections/${name}`),
  testConnection: (name: string, b: { target: "image" | "text"; model: string }) => post<ConnectionCheck>(`/admin/connections/${name}/test`, b),
  profile: () => get<T.AdminProfile>("/admin/profile"),
  profiles: () => get<T.ProfileSummary[]>("/admin/profiles"),
  profileVersion: (v: number) => get<T.AdminProfile>(`/admin/profiles/${v}`),
  saveProfile: (config: unknown, note: string) => post<{ version: number }>("/admin/profile", { config, note }),
  posts: (before?: string | null) => get<T.Page<T.AdminPost>>(before ? `/admin/posts?before=${before}` : "/admin/posts"),
  post: (id: string) => get<T.AdminPostDetail>(`/admin/posts/${id}`),
  step: (id: string) => post<{ result: { step: number; changed: number; refused: number }; post: T.AdminPostDetail }>(`/admin/posts/${id}/step`),
  restore: (id: string) => post<T.AdminPostDetail>(`/admin/posts/${id}/restore`),
  pause: (id: string, paused: boolean) => post<T.AdminPostDetail>(`/admin/posts/${id}/pause`, { paused }),
  deletePost: (id: string) => del<Ok>(`/admin/posts/${id}`),
  deleteComment: (id: string) => del<Ok>(`/admin/comments/${id}`),
  users: () => get<T.AdminUser[]>("/admin/users"),
  updateUser: (id: string, b: { role?: string; status?: string; decayEnabled?: boolean }) => patch<T.AdminUser>(`/admin/users/${id}`, b),
  resetPassword: (id: string, password: string) => post<Ok>(`/admin/users/${id}/password`, { password }),
  deleteUser: (id: string) => del<Ok>(`/admin/users/${id}`),
  reports: () => get<T.AdminReport[]>("/admin/reports"),
  resolveReport: (id: number) => post<Ok>(`/admin/reports/${id}/resolve`),
};
