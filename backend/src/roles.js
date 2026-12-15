import fs from 'node:fs';
import { config } from './config.js';

// Re-read roles.json whenever it changes, so access can be granted or
// revoked without restarting the app.
let cache = { mtimeMs: -1, users: {} };

function load() {
  const stat = fs.statSync(config.rolesFile);
  if (stat.mtimeMs !== cache.mtimeMs) {
    const parsed = JSON.parse(fs.readFileSync(config.rolesFile, 'utf8'));
    const users = {};
    for (const [email, v] of Object.entries(parsed.users || {})) {
      if (!['editor', 'viewer'].includes(v.role)) continue;
      const plants = Array.isArray(v.plants) ? v.plants.map(String) : [];
      users[email.trim().toLowerCase()] = { role: v.role, plants };
    }
    cache = { mtimeMs: stat.mtimeMs, users };
  }
  return cache.users;
}

/** Returns { role, plants } for an email, or null if the person has no access. */
export function lookup(email) {
  try {
    return load()[String(email).toLowerCase()] || null;
  } catch {
    return null; // unreadable roles file = nobody gets in
  }
}

export const allPlants = (access) => access.plants.includes('*');
export const canSeePlant = (access, plant) => allPlants(access) || access.plants.includes(plant);
