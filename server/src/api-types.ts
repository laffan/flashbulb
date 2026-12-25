/** The JSON the API returns. Imported (types only) by the frontend, app and testbed. */
import type { ConnectionKind, DecayProfile, HttpTemplate, Target } from "../engine/index.ts";
import type { Settings } from "./settings.ts";

export type { Settings };

export interface Person {
  id: string;
  username: string;
  displayName: string;
  avatar: string | null;
}

export interface Me extends Person {
  bio: string;
  role: "user" | "admin";
  needsConsent: boolean;
  unread: number;
}

export type Relation = "self" | "none" | "friends" | "requested" | "incoming" | "blocked";

export interface PersonWithRelation extends Person {
  relation: Relation;
}

export interface UserPage extends PersonWithRelation {
  bio: string;
  postCount: number;
  friendCount: number;
}

export interface Post {
  id: string;
  author: Person;
  image: string;
  thumb: string;
  width: number;
  height: number;
  caption: string;
  location: string;
  audience: "friends" | "everyone";
  createdAt: number;
  likes: number;
  liked: boolean;
  comments: number;
  mine: boolean;
}

export interface Comment {
  id: string;
  author: Person;
  body: string;
  createdAt: number;
  canDelete: boolean;
}

export interface Page<T> {
  items: T[];
  next: string | null;
}

export interface FriendLists {
  friends: PersonWithRelation[];
  incoming: PersonWithRelation[];
  outgoing: PersonWithRelation[];
  blocked: PersonWithRelation[];
}

export interface Notification {
  id: number;
  kind: "friend_request" | "friend_accept" | "like" | "comment";
  actor: PersonWithRelation;
  post: { id: string; thumb: string } | null;
  text: string | null;
  createdAt: number;
  read: boolean;
}

export interface StudyInfo {
  registration: "open" | "code" | "closed";
  contact: string;
  consentTitle: string;
  consentText: string;
  consentVersion: number;
}

/* ---- admin ---- */

export interface AdminConnection {
  name: string;
  kind: ConnectionKind;
  baseUrl: string;
  keyHint: string | null;
  headers: Record<string, string>;
  imageTemplate?: HttpTemplate;
  textTemplate?: HttpTemplate;
  builtIn: boolean;
}

export interface AdminProfile {
  version: number;
  config: DecayProfile;
  note: string;
  createdAt: number;
  createdBy: string | null;
}

export type ProfileSummary = Omit<AdminProfile, "config"> & { name: string };

export interface AdminOverview {
  users: number;
  posts: number;
  comments: number;
  due: number;
  stuck: number;
  finished: number;
  calls24h: number;
  dailyCallLimit: number;
  decayEnabled: boolean;
  openReports: number;
  recentFailures: AdminRun[];
}

export interface AdminRun {
  id: number;
  postId: string;
  commentId: string | null;
  step: number;
  target: Target;
  trigger: "schedule" | "manual";
  status: "ok" | "refused" | "error";
  error: string | null;
  operations: string[];
  severity: number;
  source: string;
  profileVersion: number;
  connection: string;
  model: string;
  system: string;
  prompt: string;
  durationMs: number;
  createdAt: number;
}

export interface AdminPost {
  id: string;
  author: Person;
  thumb: string;
  caption: string;
  createdAt: number;
  step: number;
  nextAt: number | null;
  paused: boolean;
  failures: number;
  /** False when the author's account is excluded from degradation. */
  authorIncluded: boolean;
}

export interface AdminVersion {
  id: number;
  target: Target;
  commentId: string | null;
  step: number;
  /** Text, or a signed image link when target is "image". */
  value: string;
  runId: number | null;
  createdAt: number;
}

export interface AdminPostDetail extends AdminPost {
  image: string;
  location: string;
  versions: AdminVersion[];
  runs: AdminRun[];
  comments: { id: string; author: Person; body: string; createdAt: number }[];
}

export interface AdminUser extends Person {
  role: "user" | "admin";
  status: "active" | "disabled";
  decayEnabled: boolean;
  consentVersion: number | null;
  consentedAt: number | null;
  createdAt: number;
  posts: number;
}

export interface AdminReport {
  id: number;
  reporter: Person;
  postId: string;
  thumb: string;
  comment: string | null;
  commentId: string | null;
  reason: string;
  createdAt: number;
  resolvedAt: number | null;
}
