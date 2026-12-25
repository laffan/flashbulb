/** Fills an empty development database with made-up people and drawn pictures. Usage: npm run seed */
import sharp from "sharp";
import { nextDecayAt } from "../../engine/index.ts";
import { createContext } from "../app.ts";
import { loadConfig } from "../config.ts";
import { hashPassword, newId } from "../crypto.ts";
import { activeProfile } from "../decay/profiles.ts";
import { pair } from "../social.ts";

const PASSWORD = "flashbulb-demo";
const config = loadConfig();
if (config.production) throw new Error("Refusing to add demo data in production");
const ctx = createContext(config);
const { db } = ctx;
if (db.prepare("SELECT 1 FROM users LIMIT 1").get()) {
  console.error(`${config.dataDir} already has users. Delete that folder first to start again.`);
  process.exit(1);
}

const HOUR = 3_600_000;
const now = Date.now();
const hash = await hashPassword(PASSWORD);

const addUser = (username: string, name: string, bio: string, role = "user") => {
  const id = newId();
  db.prepare("INSERT INTO users (id, username, display_name, bio, password_hash, role, consent_version, consented_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)")
    .run(id, username, name, bio, hash, role, now, now - 900 * HOUR);
  return id;
};
const admin = addUser("admin", "Project Admin", "", "admin");
const mara = addUser("mara", "Mara Quill", "ceramics, tide tables");
const theo = addUser("theo", "Theo Brandt", "mostly bicycles");
const ines = addUser("ines", "Ines Calder", "I photograph lunch");
const wren = addUser("wren", "Wren Okafor", "");

const befriend = (a: string, b: string, status = "accepted") =>
  db.prepare("INSERT INTO friendships (user_a, user_b, requested_by, status, created_at) VALUES (?, ?, ?, ?, ?)").run(...pair(a, b), a, status, now);
befriend(admin, mara);
befriend(mara, theo);
befriend(mara, ines);
befriend(theo, ines);
befriend(wren, mara, "pending");
db.prepare("INSERT INTO notifications (user_id, actor_id, kind, created_at) VALUES (?, ?, 'friend_request', ?)").run(mara, wren, now - HOUR);

type Scene = { w: number; h: number; art: string };
const scenes: Record<string, Scene> = {
  harbour: { w: 1536, h: 1024, art: `
    <linearGradient id="g" x2="0" y2="1"><stop stop-color="#f3b27a"/><stop offset="1" stop-color="#7fa3c7"/></linearGradient>
    <rect width="1536" height="560" fill="url(#g)"/><circle cx="1130" cy="330" r="74" fill="#fff1cf"/>
    <rect y="560" width="1536" height="464" fill="#2f5a78"/><path d="M0 640q190-40 380 0t380 0 380 0 396 0v30q-190-40-380 0t-380 0-380 0-396 0z" fill="#477c9c"/>
    <path d="M300 620h420l-70 120H380z" fill="#b5402f"/><path d="M500 610V230l200 360z" fill="#f7f3e8"/><rect x="492" y="200" width="10" height="420" fill="#503b2c"/>
    <path d="M930 660h300l-50 84H980z" fill="#e8d9b0"/><path d="M1070 650V400l130 240z" fill="#d95f4b"/>
    <rect y="860" width="1536" height="164" fill="#6d5847"/><rect x="180" y="800" width="26" height="100" fill="#3a2f27"/><rect x="1300" y="800" width="26" height="100" fill="#3a2f27"/>` },
  lunch: { w: 1024, h: 1024, art: `
    <rect width="1024" height="1024" fill="#c79a66"/><path d="M0 200h1024M0 480h1024M0 760h1024" stroke="#b2854f" stroke-width="6"/>
    <circle cx="500" cy="540" r="300" fill="#f5f3ee"/><circle cx="500" cy="540" r="215" fill="#e6e2d8"/>
    <path d="M360 480q140-130 280 0t-40 190-240-40z" fill="#e2b04a"/><circle cx="440" cy="520" r="44" fill="#c8402f"/><circle cx="560" cy="600" r="38" fill="#c8402f"/><circle cx="540" cy="480" r="26" fill="#4f7d3b"/><circle cx="430" cy="620" r="24" fill="#4f7d3b"/>
    <circle cx="850" cy="190" r="110" fill="#3f6ea5"/><circle cx="850" cy="190" r="82" fill="#5b3a21"/><rect x="60" y="260" width="22" height="520" rx="10" fill="#b9bec6"/><rect x="110" y="260" width="22" height="520" rx="10" fill="#b9bec6"/>` },
  bicycle: { w: 1024, h: 1536, art: `
    <rect width="1024" height="1536" fill="#d8c7ae"/><rect y="1120" width="1024" height="416" fill="#8d8377"/>
    <rect x="600" y="180" width="300" height="480" fill="#38596b"/><path d="M750 180v480M600 420h300" stroke="#e8e0d0" stroke-width="16"/><rect x="580" y="660" width="340" height="50" fill="#a5522f"/>
    <circle cx="650" cy="630" r="40" fill="#c9413c"/><circle cx="730" cy="610" r="46" fill="#e0a03a"/><circle cx="820" cy="630" r="42" fill="#c9413c"/>
    <g fill="none" stroke="#23282e" stroke-width="16"><circle cx="280" cy="1100" r="160"/><circle cx="730" cy="1100" r="160"/></g>
    <g fill="none" stroke="#2d6a4f" stroke-width="22"><path d="M280 1100l130-270h220l-150 270zM480 1100L410 830M630 830l100 270"/></g><path d="M360 810h110M620 830l-20-70h90" stroke="#23282e" stroke-width="20" fill="none"/>` },
  hill: { w: 1536, h: 1024, art: `
    <rect width="1536" height="1024" fill="#a9c9dd"/><path d="M0 620L420 300l340 260 260-180 516 300v344H0z" fill="#6f8c7a"/><path d="M0 760q400-160 800-20t736-40v324H0z" fill="#4c7048"/>
    <rect x="980" y="560" width="190" height="150" fill="#efe4cd"/><path d="M955 565l120-95 120 95z" fill="#934531"/><rect x="1055" y="630" width="44" height="80" fill="#5a3b2a"/>
    <g fill="#2f4d32"><path d="M260 790l70-210 70 210zM440 810l60-180 60 180zM1290 780l64-190 64 190z"/></g><g fill="#fff"><ellipse cx="380" cy="170" rx="120" ry="38"/><ellipse cx="470" cy="150" rx="90" ry="44"/><ellipse cx="1130" cy="220" rx="140" ry="36"/></g>` },
};

const comments: Record<string, [string, string][]> = {
  harbour: [[theo, "that was the day the wind took your hat"], [ines, "I still have sand in my left shoe"]],
  lunch: [[mara, "the tomatoes from your aunt's garden!"]],
  bicycle: [[mara, "did you ever fix the back brake?"], [ines, "green suits you"]],
  hill: [],
};

async function addPost(author: string, scene: keyof typeof scenes, caption: string, location: string, audience: string, hoursAgo: number) {
  const { w, h, art } = scenes[scene]!;
  const noise = await sharp({ create: { width: w, height: h, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 14 } } }).png().toBuffer();
  const image = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${art}</svg>`))
    .composite([{ input: noise, blend: "soft-light" }]).jpeg().toBuffer();
  const saved = await ctx.media.save(image);
  const id = newId();
  const at = now - hoursAgo * HOUR;
  const version = db.prepare("INSERT INTO versions (post_id, comment_id, target, step, value, created_at) VALUES (?, ?, ?, 0, ?, ?)");
  db.prepare("INSERT INTO posts (id, author_id, audience, image_key, width, height, caption, location, created_at, next_decay_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, author, audience, saved.key, saved.width, saved.height, caption, location, at, nextDecayAt(activeProfile(db).config.schedule, 0, at));
  version.run(id, null, "image", saved.key, at);
  version.run(id, null, "caption", caption, at);
  version.run(id, null, "location", location, at);
  for (const [i, [who, body]] of comments[scene]!.entries()) {
    const cid = newId();
    const when = at + (i + 1) * 20 * 60_000;
    db.prepare("INSERT INTO comments (id, post_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)").run(cid, id, who, body, when);
    version.run(id, cid, "comment", body, when);
    db.prepare("INSERT INTO likes (post_id, user_id, created_at) VALUES (?, ?, ?)").run(id, who, when);
    db.prepare("INSERT INTO notifications (user_id, actor_id, kind, post_id, comment_id, created_at) VALUES (?, ?, 'comment', ?, ?, ?)").run(author, who, id, cid, when);
  }
}
await addPost(mara, "harbour", "Regatta day with Theo and Ines, 14 June. The red one won.", "Moss Landing", "everyone", 60);
await addPost(ines, "lunch", "Tomato tart, the last of the summer ones", "Aunt Rosa's kitchen", "friends", 30);
await addPost(theo, "bicycle", "Found her outside the flower shop on Pacific Avenue. Forty dollars.", "Santa Cruz", "friends", 8);
await addPost(wren, "hill", "The house we almost bought", "Corralitos", "everyone", 3);

db.close();
console.log(`Added admin, mara, theo, ines and wren. Everyone's password is: ${PASSWORD}`);
