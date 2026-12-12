import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const kdfOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
const dummySalt = randomBytes(16);
const dummyVerifier = randomBytes(32);
const cookieName = 'pocket_tx_session';
const sessionSeconds = 7 * 24 * 60 * 60;
const bodyLimit = 32 * 1024;
const attemptBuckets = new Map();
let activeDerivations = 0;
let db;

class AccountError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

function database() {
  if (db) return db;
  const directory = resolve(process.env.POCKET_TX_DATA_DIR || fileURLToPath(new URL('./.private-data/', import.meta.url)));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = resolve(directory, 'accounts.sqlite');
  closeSync(openSync(path, 'a', 0o600));
  const connection = new DatabaseSync(path);
  try {
    connection.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY, username TEXT NOT NULL, login TEXT NOT NULL UNIQUE,
        salt BLOB NOT NULL, verifier BLOB NOT NULL, wrapped_key BLOB NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
        wrapped_key BLOB NOT NULL, expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);
      CREATE TABLE IF NOT EXISTS entries (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), sealed BLOB NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS entry_owner ON entries(account_id);
      CREATE TABLE IF NOT EXISTS removed_entry_ids (digest TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS plan_days (
        account_id TEXT NOT NULL REFERENCES accounts(id), day_tag TEXT NOT NULL, sealed BLOB NOT NULL,
        PRIMARY KEY (account_id, day_tag)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS removed_plan_visits (digest TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS saved_places (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id), sealed BLOB NOT NULL
      ) STRICT;
    `);
    db = connection;
    return db;
  } catch (error) {
    connection.close();
    throw error;
  }
}

function transaction(connection, action) {
  connection.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    connection.exec('COMMIT');
    return result;
  } catch (error) {
    connection.exec('ROLLBACK');
    throw error;
  }
}

function seal(key, purpose, plaintext) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(purpose));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
}

function unseal(key, purpose, blob) {
  const decipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
  decipher.setAAD(Buffer.from(purpose));
  decipher.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]);
}

function requestOrigin(req) {
  let url;
  try {
    // Set an explicit public HTTPS origin when TLS terminates at a trusted proxy.
    // Forwarded host/protocol headers never decide whether to accept a password.
    url = new URL(process.env.POCKET_TX_ORIGIN ||
      `${req.socket.encrypted ? 'https:' : 'http:'}//${req.headers.host}`);
  } catch {
    throw new AccountError(400, 'invalid_request');
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  const localSocket = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && localSocket)) {
    throw new AccountError(403, 'insecure_connection');
  }
  return url.origin;
}

function reply(res, status, data) {
  const json = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(json) });
  res.end(json);
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new AccountError(415, 'invalid_request');
  }
  if (Number(req.headers['content-length']) > bodyLimit) throw new AccountError(413, 'request_too_large');
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > bodyLimit) throw new AccountError(413, 'request_too_large');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Invalid JSON uses the same translated input error as a non-object. */ }
  throw new AccountError(400, 'invalid_request');
}

function tokenFrom(req) {
  const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName + '='));
  const token = cookie?.slice(cookieName.length + 1);
  return token && /^[\w-]{43}$/.test(token) ? token : null;
}

function sessionHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function sessionWrappingKey(token) {
  // The token's stored lookup hash cannot be used to unwrap the account key.
  return createHmac('sha256', token).update('POCKET TX session wrapping key v1').digest();
}

function setCookie(res, origin, token, lifetime) {
  const secure = origin.startsWith('https:') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${cookieName}=${token}; Path=/api/account; Max-Age=${lifetime}; HttpOnly; SameSite=Strict${secure}`);
}

function currentSession(req) {
  const token = tokenFrom(req);
  if (!token) return null;
  const hash = sessionHash(token);
  const row = database().prepare(`SELECT a.id AS accountId, a.username, s.wrapped_key
    FROM sessions s JOIN accounts a ON a.id=s.account_id
    WHERE s.token_hash=? AND s.expires_at>?`).get(hash, Date.now());
  if (!row) return null;
  const expectedUser = req.headers['x-pocket-account'];
  if (expectedUser !== undefined && expectedUser !== encodeURIComponent(row.username)) {
    throw new AccountError(401, 'unauthorized');
  }
  return { ...row, token, hash };
}

function createSession(connection, accountId, dataKey, previousToken) {
  const token = randomBytes(32).toString('base64url');
  const hash = sessionHash(token);
  const wrappingKey = sessionWrappingKey(token);
  try {
    const wrapped = seal(wrappingKey, `session:${accountId}:${hash}`, dataKey);
    const now = Date.now();
    connection.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now);
    if (previousToken) connection.prepare('DELETE FROM sessions WHERE token_hash=?').run(sessionHash(previousToken));
    connection.prepare('INSERT INTO sessions (token_hash,account_id,wrapped_key,expires_at) VALUES (?,?,?,?)')
      .run(hash, accountId, wrapped, now + sessionSeconds * 1000);
    return token;
  } finally {
    wrappingKey.fill(0);
  }
}

function countAttempt(key, limit, windowMs) {
  const now = Date.now();
  let bucket = attemptBuckets.get(key);
  if (!bucket || bucket.expires <= now) {
    if (attemptBuckets.size >= 4096) {
      for (const [otherKey, other] of attemptBuckets) if (other.expires <= now) attemptBuckets.delete(otherKey);
      if (attemptBuckets.size >= 4096) throw new AccountError(429, 'rate_limited');
    }
    bucket = { count: 0, expires: now + windowMs };
    attemptBuckets.set(key, bucket);
  }
  if (bucket.count >= limit) throw new AccountError(429, 'rate_limited');
  bucket.count++;
}

async function authorize(req, data, signup) {
  const username = typeof data.username === 'string' ? data.username.trim().normalize('NFKC') : '';
  const password = data.password;
  const ip = req.socket.remoteAddress;
  countAttempt(`${signup ? 'signup' : 'login'}:ip:${ip}`, signup ? 20 : 80, 15 * 60 * 1000);
  if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(username)) throw new AccountError(400, signup ? 'invalid_username' : 'invalid_credentials');
  if (typeof password !== 'string' || [...password].length < 8 || [...password].length > 128) {
    throw new AccountError(400, signup ? 'invalid_password' : 'invalid_credentials');
  }
  const login = username.toLowerCase();
  const nameBucket = 'login:user:' + login;
  if (!signup) countAttempt(nameBucket, 10, 15 * 60 * 1000);
  if (activeDerivations >= 2) throw new AccountError(429, 'rate_limited');
  const connection = database();
  const existing = connection.prepare('SELECT * FROM accounts WHERE login=?').get(login);
  const salt = signup ? randomBytes(16) : existing?.salt || dummySalt;
  let keys;
  let dataKey;
  activeDerivations++;
  try {
    // Distinct halves of scrypt's output are used for verification and key wrapping.
    keys = await derive(password, salt, 64, kdfOptions);
    const verifier = keys.subarray(0, 32);
    const wrappingKey = keys.subarray(32);
    const accountId = signup ? randomUUID() : existing?.id;
    if (signup) {
      dataKey = randomBytes(32);
    } else {
      const verified = timingSafeEqual(verifier, existing?.verifier || dummyVerifier);
      if (!verified || !existing) throw new AccountError(401, 'invalid_credentials');
      dataKey = unseal(wrappingKey, 'account:' + accountId, existing.wrapped_key);
      attemptBuckets.delete(nameBucket);
    }
    const token = transaction(connection, () => {
      if (signup) {
        const wrapped = seal(wrappingKey, 'account:' + accountId, dataKey);
        const inserted = connection.prepare(`INSERT INTO accounts (id,username,login,salt,verifier,wrapped_key)
          VALUES (?,?,?,?,?,?) ON CONFLICT(login) DO NOTHING`).run(accountId, username, login, salt, verifier, wrapped);
        if (!inserted.changes) throw new AccountError(409, 'username_taken');
      }
      return createSession(connection, accountId, dataKey, tokenFrom(req));
    });
    return { token, user: { username: signup ? username : existing.username } };
  } finally {
    keys?.fill(0);
    dataKey?.fill(0);
    activeDerivations--;
  }
}

function entryFields(data) {
  const { date, rating = null, notes = '' } = data;
  const placeId = typeof data.placeId === 'string' ? data.placeId.trim() : '';
  const placeName = typeof data.placeName === 'string' ? data.placeName.trim() : '';
  const time = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date) : NaN;
  const control = /[\u0000-\u001f\u007f]/;
  if (!placeId || [...placeId].length > 128 || control.test(placeId) ||
      !placeName || [...placeName].length > 200 || control.test(placeName) ||
      !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date ||
      (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) ||
      typeof notes !== 'string' || [...notes].length > 2000) throw new AccountError(400, 'invalid_entry');
  return { placeId, placeName, date, rating, notes };
}

const visitIdPattern = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

function entriesResponse(connection, session, dataKey, method, id, fields, clientId) {
  const owner = session.accountId;
  const purpose = entryId => `entry:${owner}:${entryId}`;
  const read = row => JSON.parse(unseal(dataKey, purpose(row.id), row.sealed).toString('utf8'));
  if (method === 'GET') {
    const entries = connection.prepare('SELECT id,sealed FROM entries WHERE account_id=?').all(owner).map(read);
    entries.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
    return { status: 200, body: { entries } };
  }
  return transaction(connection, () => {
    if (method === 'DELETE') {
      const result = connection.prepare('DELETE FROM entries WHERE account_id=? AND id=?').run(owner, id);
      if (!result.changes) throw new AccountError(404, 'not_found');
      // Remember only the identifier digest, so a delayed create retry cannot restore a deleted visit.
      connection.prepare('INSERT INTO removed_entry_ids (digest) VALUES (?)').run(createHash('sha256').update(id).digest('hex'));
      return { status: 200, body: { ok: true } };
    }
    const now = new Date().toISOString();
    if (method === 'POST') {
      if (clientId) {
        const existing = connection.prepare('SELECT id,account_id,sealed FROM entries WHERE id=?').get(clientId);
        if (existing) {
          if (existing.account_id !== owner) throw new AccountError(400, 'invalid_entry');
          return { status: 200, body: { entry: read(existing) } };
        }
        const digest = createHash('sha256').update(clientId).digest('hex');
        if (connection.prepare('SELECT 1 FROM removed_entry_ids WHERE digest=?').get(digest)) throw new AccountError(409, 'not_found');
      }
      const count = connection.prepare('SELECT COUNT(*) AS n FROM entries WHERE account_id=?').get(owner).n;
      if (count >= 5000) throw new AccountError(409, 'entry_limit');
      const entry = { id: clientId || randomUUID(), ...fields, createdAt: now, updatedAt: now };
      connection.prepare('INSERT INTO entries (id,account_id,sealed) VALUES (?,?,?)')
        .run(entry.id, owner, seal(dataKey, purpose(entry.id), JSON.stringify(entry)));
      return { status: 201, body: { entry } };
    }
    const row = connection.prepare('SELECT id,sealed FROM entries WHERE account_id=? AND id=?').get(owner, id);
    if (!row) throw new AccountError(404, 'not_found');
    const entry = { id, ...fields, createdAt: read(row).createdAt, updatedAt: now };
    connection.prepare('UPDATE entries SET sealed=? WHERE account_id=? AND id=?')
      .run(seal(dataKey, purpose(id), JSON.stringify(entry)), owner, id);
    return { status: 200, body: { entry } };
  });
}

function planDate(value) {
  const timestamp = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
  if (!Number.isFinite(timestamp) || value.startsWith('0000') || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    throw new AccountError(400, 'invalid_plan');
  }
  return value;
}

function visitId(value) {
  if (typeof value !== 'string' || !visitIdPattern.test(value)) throw new AccountError(400, 'invalid_plan');
  return value.toLowerCase();
}

function planTime(value) {
  if (value !== '' && (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))) {
    throw new AccountError(400, 'invalid_plan');
  }
  return value;
}

function plannedVisit(input) {
  if (!input || typeof input !== 'object') throw new AccountError(400, 'invalid_plan');
  const { placeId, name, nameEn = name, nameBg = name, category = '', lat = null, lng = null } = input;
  if (![placeId, name, nameEn, nameBg].every(s => typeof s === 'string' && s.trim()) ||
      typeof category !== 'string' || (lat !== null && (!Number.isFinite(lat) || Math.abs(lat) > 90)) ||
      (lng !== null && (!Number.isFinite(lng) || Math.abs(lng) > 180))) throw new AccountError(400, 'invalid_plan');
  return { id: visitId(input.id), placeId, name, nameEn, nameBg, lat, lng, category,
    time: planTime(input.time ?? ''), addedAt: Number.isSafeInteger(input.addedAt) ? input.addedAt : Date.now() };
}

// Store routing choices with the encrypted day. Live positions and calculated
// tracks stay on the device. Refresh departure predictions on each new trip.
function travelSettings(input) {
  const {start, mode, when, time, stay, optimize} = input || {};
  if (typeof start !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(start) ||
      !['fastest','walk','bus','least-walk','fewest-transfers'].includes(mode) ||
      !['depart','arrive'].includes(when) || !planTime(time) ||
      !Number.isInteger(stay) || stay < 0 || stay > 720 || typeof optimize !== 'boolean') {
    throw new AccountError(400, 'invalid_plan');
  }
  const settings = {start, mode, when, time, stay, optimize};
  // Only an explicitly dropped pin can supply coordinates. Match the bounds in map.js.
  if (start === 'pin') {
    const {lat, lng} = input.pin || {};
    if (!Number.isFinite(lat) || lat < 43.492 || lat > 43.616 ||
        !Number.isFinite(lng) || lng < 27.744 || lng > 27.885) {
      throw new AccountError(400, 'invalid_plan');
    }
    settings.pin = {lat:Number(lat.toFixed(6)), lng:Number(lng.toFixed(6))};
  }
  return settings;
}

function plansResponse(connection, session, dataKey, data) {
  const owner = session.accountId;
  const purpose = tag => `plan:${owner}:${tag}`;
  // Keyed lookup tags allow updating a single day without storing its date or removed visit IDs.
  const tagFor = label => createHmac('sha256', dataKey).update(label).digest('hex');
  const load = requestedDate => {
    const days = {};
    const travel = {};
    let importTimes = {};
    for (const row of connection.prepare('SELECT day_tag, sealed FROM plan_days WHERE account_id=?').all(owner)) {
      const day = JSON.parse(unseal(dataKey, purpose(row.day_tag), row.sealed).toString('utf8'));
      days[day.date] = day.visits;
      if (day.travel) travel[day.date] = day.travel;
      if (day.date === requestedDate) importTimes = day.importTimes || {};
    }
    return { days, importTimes, travel };
  };
  const response = (days, travel) => Object.keys(travel).length ? {days,travel} : {days};
  if (!data) {
    const {days, travel} = load();
    return response(days,travel);
  }
  return transaction(connection, () => {
    const date = planDate(data.date);
    const { days, importTimes, travel } = load(date);
    const conflicts = [];
    const visits = days[date] || [];
    if (data.action === 'travel') {
      if (!visits.length) throw new AccountError(404, 'not_found');
      if (!Array.isArray(data.order) || visits.length !== data.order.length ||
          visits.some((visit,i) => visit.id !== data.order[i])) throw new AccountError(409, 'changed_plan');
      if (data.settings === null) delete travel[date];
      else travel[date] = travelSettings(data.settings);
    } else if (data.action === 'add' || data.action === 'import') {
      const incoming = data.action === 'add' ? [data.visit] : data.visits;
      if (!Array.isArray(incoming)) throw new AccountError(400, 'invalid_plan');
      const existing = new Map(Object.values(days).flat().map(visit => [visit.id, visit]));
      const removed = connection.prepare('SELECT 1 FROM removed_plan_visits WHERE digest=?');
      for (const visit of incoming.map(plannedVisit)) {
        const saved = existing.get(visit.id);
        if (saved) {
          // A legacy tab can change a time during an upload. Compare against
          // the last imported snapshot before merging it with independent account edits.
          const previous = importTimes[visit.id];
          if (data.action === 'import' && previous !== undefined && visit.time !== previous) {
            if (saved.time === previous || saved.time === visit.time) {
              saved.time = visit.time;
              importTimes[visit.id] = visit.time;
            } else conflicts.push(visit.id);
          }
          continue;
        }
        if (removed.get(tagFor('removed:' + visit.id))) continue;
        visits.push(visit);
        existing.set(visit.id, visit);
        if (data.action === 'import') importTimes[visit.id] = visit.time;
      }
    } else {
      const id = visitId(data.id);
      const index = visits.findIndex(visit => visit.id === id);
      if (data.action === 'remove') {
        if (index >= 0) {
          visits.splice(index, 1);
          delete importTimes[id];
          connection.prepare('INSERT INTO removed_plan_visits(digest) VALUES (?)').run(tagFor('removed:' + id));
        }
      } else if (data.action === 'time' || data.action === 'move') {
        if (index < 0) throw new AccountError(404, 'not_found');
        if (data.action === 'time') {
          if (Object.hasOwn(data, 'expectedTime') && visits[index].time !== planTime(data.expectedTime)) {
            throw new AccountError(409, 'import_changed');
          }
          visits[index].time = planTime(data.time);
        }
        else {
          if (![1, -1].includes(data.delta)) throw new AccountError(400, 'invalid_plan');
          const target = index + data.delta;
          if (visits[target] && (!Object.hasOwn(data, 'neighborId') || visits[target].id === visitId(data.neighborId))) {
            [visits[index], visits[target]] = [visits[target], visits[index]];
          }
        }
      } else throw new AccountError(400, 'invalid_plan');
    }
    const tag = tagFor('day:' + date);
    if (visits.length) {
      const sealed = seal(dataKey, purpose(tag), JSON.stringify({ date, visits, importTimes, travel:travel[date] }));
      connection.prepare(`INSERT INTO plan_days(account_id, day_tag, sealed) VALUES (?, ?, ?)
        ON CONFLICT(account_id, day_tag) DO UPDATE SET sealed=excluded.sealed`).run(owner, tag, sealed);
      days[date] = visits;
    } else {
      connection.prepare('DELETE FROM plan_days WHERE account_id=? AND day_tag=?').run(owner, tag);
      delete days[date];
      delete travel[date];
    }
    const result = response(days,travel);
    if (conflicts.length) result.conflicts = conflicts;
    return result;
  });
}

function savedResponse(connection, session, dataKey, data) {
  const owner = session.accountId;
  const purpose = 'saved:' + owner;
  const load = () => {
    const row = connection.prepare('SELECT sealed FROM saved_places WHERE account_id=?').get(owner);
    return row ? JSON.parse(unseal(dataKey, purpose, row.sealed).toString('utf8')) : [];
  };
  if (!data) return { ids: load() };
  const incoming = data.action === 'import' ? data.ids : [data.id];
  if (!['add', 'remove', 'import'].includes(data.action) || !Array.isArray(incoming) ||
      !incoming.every(id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id))) {
    throw new AccountError(400, 'invalid_saved');
  }
  // Apply each operation to the latest list, including edits from other devices.
  return transaction(connection, () => {
    const current = load();
    const saved = new Set(current);
    if (data.action === 'remove') saved.delete(data.id);
    else for (const id of incoming) saved.add(id);
    if (saved.size > 5000) throw new AccountError(409, 'saved_limit');
    if (saved.size === current.length) return { ids: current };
    const ids = [...saved];
    if (ids.length) {
      const sealed = seal(dataKey, purpose, JSON.stringify(ids));
      connection.prepare(`INSERT INTO saved_places(account_id, sealed) VALUES (?, ?)
        ON CONFLICT(account_id) DO UPDATE SET sealed=excluded.sealed`).run(owner, sealed);
    } else {
      connection.prepare('DELETE FROM saved_places WHERE account_id=?').run(owner);
    }
    return { ids };
  });
}

async function route(req, res, pathname) {
  const method = req.method;
  const origin = requestOrigin(req);
  if (method !== 'GET' && req.headers.origin !== origin) throw new AccountError(403, 'forbidden_origin');
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new AccountError(403, 'forbidden_origin');
  const route = pathname.slice('/api/account/'.length);
  if (method === 'POST' && (route === 'signup' || route === 'login')) {
    const signup = route === 'signup';
    const result = await authorize(req, await readJson(req), signup);
    setCookie(res, origin, result.token, sessionSeconds);
    return reply(res, signup ? 201 : 200, { user: result.user });
  }
  if (route === 'me' && method === 'GET') {
    const session = currentSession(req);
    return reply(res, 200, { user: session ? { username: session.username } : null });
  }
  if (route === 'logout' && method === 'POST') {
    const session = currentSession(req);
    if (session) database().prepare('DELETE FROM sessions WHERE token_hash=?').run(session.hash);
    setCookie(res, origin, '', 0);
    return reply(res, 200, { user: null });
  }
  const match = /^entries(?:\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}))?$/.exec(route);
  const isPlanner = route === 'plans';
  const isSaved = route === 'saved';
  if (!match && !isPlanner && !isSaved) throw new AccountError(404, 'not_found');
  const id = match?.[1];
  if (!(id ? ['PUT', 'DELETE'] : ['POST', 'GET']).includes(method)) throw new AccountError(405, 'invalid_request');
  const data = ['POST', 'PUT'].includes(method) ? await readJson(req) : null;
  // Recheck the cookie after the asynchronous read, immediately before accessing private data.
  const session = currentSession(req);
  if (!session) throw new AccountError(401, 'unauthorized');
  if ((isPlanner || isSaved) && method === 'POST' && !req.headers['x-pocket-account']) throw new AccountError(401, 'unauthorized');
  const fields = match && data ? entryFields(data) : null;
  let clientId;
  if (match && method === 'POST' && Object.hasOwn(data, 'clientId')) {
    if (typeof data.clientId !== 'string' || !visitIdPattern.test(data.clientId)) {
      throw new AccountError(400, 'invalid_entry');
    }
    clientId = data.clientId.toLowerCase();
  }
  const wrappingKey = sessionWrappingKey(session.token);
  let dataKey;
  try {
    dataKey = unseal(wrappingKey, `session:${session.accountId}:${session.hash}`, session.wrapped_key);
    if (isPlanner) return reply(res, 200, plansResponse(database(), session, dataKey, data));
    if (isSaved) return reply(res, 200, savedResponse(database(), session, dataKey, data));
    const result = entriesResponse(database(), session, dataKey, method, id, fields, clientId);
    return reply(res, result.status, result.body);
  } finally {
    wrappingKey.fill(0);
    dataKey?.fill(0);
  }
}

export async function handlePrivateAccount(req, res, pathname) {
  if (pathname !== '/api/account' && !pathname.startsWith('/api/account/')) return false;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    await route(req, res, pathname);
  } catch (error) {
    if (error instanceof AccountError) {
      reply(res, error.status, { error: error.message });
    } else {
      console.error('Private account storage unavailable.');
      reply(res, 503, { error: 'unavailable' });
    }
  } finally {
    if (!req.readableEnded) req.resume();
  }
  return true;
}
