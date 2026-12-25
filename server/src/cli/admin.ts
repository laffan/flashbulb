/** Creates an admin, or promotes an existing account. Usage: npm run admin -- <username> */
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { loadConfig } from "../config.ts";
import { hashPassword, newId } from "../crypto.ts";
import { openDb } from "../db.ts";

const username = process.argv[2]?.trim().toLowerCase();
if (!username || !/^[a-z0-9._]{3,30}$/.test(username)) {
  console.error("Usage: npm run admin -- <username>   (3-30 letters, numbers, dots or underscores)");
  process.exit(1);
}

const db = openDb(loadConfig().dataDir);
const existing = db.prepare("SELECT id FROM users WHERE username = ?").get(username) as { id: string } | undefined;

if (existing) {
  db.prepare("UPDATE users SET role = 'admin', status = 'active' WHERE id = ?").run(existing.id);
  console.log(`${username} is now an admin.`);
} else {
  const rl = createInterface({ input: stdin, output: stdout });
  const password = process.env.ADMIN_PASSWORD ?? (await rl.question(`Password for ${username} (at least 10 characters, shown as you type): `));
  rl.close();
  if (password.length < 10) {
    console.error("Password is too short.");
    process.exit(1);
  }
  db.prepare("INSERT INTO users (id, username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)")
    .run(newId(), username, username, await hashPassword(password), Date.now());
  console.log(`Created admin ${username}.`);
}
db.close();
