import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { transaction } from './postgres-connection.mjs';

const minute = 60_000;
const day = 24 * 60 * minute;
const sessionAge = 7 * day;
const idleAge = day;
const randomToken = () => randomBytes(32).toString('base64url');
const digest = (token) => createHash('sha256').update('google-session-v1:' + token).digest('hex');
const isToken = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const normalizeEmail = (value) => value?.trim().toLowerCase() ?? '';
const isEmail = (email) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
export function openAccounts(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      verified_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS account_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS account_sessions_user ON account_sessions(user_id);
    CREATE TABLE IF NOT EXISTS google_identities (
      subject TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      linked_at INTEGER NOT NULL
    );
  `);
  const user = db.prepare('SELECT * FROM users WHERE email = ?');
  // Older databases require an empty password_hash on new rows.
  const legacyUsers = db.prepare('PRAGMA table_info(users)').all().some(column => column.name === 'password_hash');
  const insertUser = db.prepare(legacyUsers
    ? "INSERT INTO users (id,email,verified_at,password_hash) VALUES (?,?,?,'')"
    : 'INSERT INTO users (id,email,verified_at) VALUES (?,?,?)');
  const createSession = db.prepare('INSERT INTO account_sessions VALUES (?, ?, ?, ?)');
  const findSession = db.prepare(`SELECT users.id, users.email, account_sessions.last_seen
    FROM account_sessions JOIN users ON users.id = account_sessions.user_id
    WHERE token_hash = ? AND expires_at > ? AND last_seen > ?`);
  const touch = db.prepare('UPDATE account_sessions SET last_seen = ? WHERE token_hash = ?');
  const revoke = db.prepare('DELETE FROM account_sessions WHERE token_hash = ?');
  const pruneSessions = db.prepare('DELETE FROM account_sessions WHERE expires_at <= ? OR last_seen <= ?');
  const googleOwner = db.prepare('SELECT user_id FROM google_identities WHERE subject = ?');
  const saveGoogle = db.prepare('INSERT INTO google_identities VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING');
  function issueSession(userId) {
    const now = Date.now();
    const token = randomToken();
    pruneSessions.run(now, now - idleAge);
    createSession.run(digest(token), userId, now + sessionAge, now);
    return token;
  }

  return {
    sessionBinding(request) {
      const token = sessionToken(request);
      return token ? digest(token) : null;
    },
    loginWithGoogle(subject, address) {
      const email = normalizeEmail(address);
      if (!isEmail(email)) return { status: 'invalid-email' };

      db.exec('BEGIN IMMEDIATE');
      try {
        const identity = googleOwner.get(subject);
        if (!identity && user.get(email)) {
          db.exec('ROLLBACK');
          return { status: 'existing-account' };
        }
        const userId = identity?.user_id ?? randomUUID();
        if (!identity) {
          insertUser.run(userId, email, Date.now());
          if (saveGoogle.run(subject, userId, email, Date.now()).changes !== 1) {
            throw new Error('Unable to save Google identity');
          }
        }
        const token = issueSession(userId);
        db.exec('COMMIT');
        return { status: 'ok', token };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    session(request) {
      const token = sessionToken(request);
      if (!token) return null;
      const now = Date.now();
      const hash = digest(token);
      const account = findSession.get(hash, now, now - idleAge);
      if (account && now - account.last_seen >= 5 * minute) touch.run(now, hash);
      return account ?? null;
    },
    logout(request) {
      const token = sessionToken(request);
      if (token) revoke.run(digest(token));
    },
  };
}

// Cloud account records use the same session token and Google identity rules
// as local Studio. The database retains only the token digest.
export function openPostgresAccounts(pool) {
  return {
    sessionBinding(request) {
      const token = sessionToken(request);
      return token ? digest(token) : null;
    },
    async loginWithGoogle(subject, address) {
      const email = normalizeEmail(address);
      if (!isEmail(email)) return { status: 'invalid-email' };
      return transaction(pool, async db => {
        // Serialize account creation so concurrent Google sign-ins cannot
        // create duplicate or incorrectly linked identities.
        await db.query('LOCK TABLE creator_studio.users, creator_studio.google_identities IN SHARE ROW EXCLUSIVE MODE');
        const { rows: [identity] } = await db.query('SELECT user_id FROM creator_studio.google_identities WHERE subject = $1', [subject]);
        if (!identity) {
          const existing = await db.query('SELECT id FROM creator_studio.users WHERE email = $1', [email]);
          if (existing.rowCount) return { status: 'existing-account' };
        }
        const id = identity?.user_id ?? randomUUID();
        const now = Date.now();
        if (!identity) {
          await db.query('INSERT INTO creator_studio.users(id,email,verified_at) VALUES ($1,$2,$3)', [id, email, now]);
          await db.query('INSERT INTO creator_studio.google_identities(subject,user_id,email,linked_at) VALUES ($1,$2,$3,$4)', [subject, id, email, now]);
        }
        const token = randomToken();
        await db.query('DELETE FROM creator_studio.account_sessions WHERE expires_at <= $1 OR last_seen <= $2', [now, now - idleAge]);
        await db.query('INSERT INTO creator_studio.account_sessions(token_hash,user_id,expires_at,last_seen) VALUES ($1,$2,$3,$4)',
          [digest(token), id, now + sessionAge, now]);
        return { status: 'ok', token };
      });
    },
    async session(request) {
      const token = sessionToken(request);
      if (!token) return null;
      const now = Date.now();
      const hash = digest(token);
      const { rows: [account] } = await pool.query(`SELECT u.id,u.email,s.last_seen FROM creator_studio.account_sessions s
        JOIN creator_studio.users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>$2 AND s.last_seen>$3`,
        [hash, now, now - idleAge]);
      if (account && now - Number(account.last_seen) >= 5 * minute) {
        await pool.query('UPDATE creator_studio.account_sessions SET last_seen=GREATEST(last_seen,$1) WHERE token_hash=$2', [now, hash]);
      }
      return account ?? null;
    },
    async logout(request) {
      const token = sessionToken(request);
      if (token) await pool.query('DELETE FROM creator_studio.account_sessions WHERE token_hash=$1', [digest(token)]);
    },
  };
}

function sessionToken(request) {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [name, token] = part.trim().split('=');
    if (name === 'studio_session' && isToken(token)) return token;
  }
  return null;
}

export function sessionCookie(token, origin) {
  const secure = origin.startsWith('https:') ? '; Secure' : '';
  return `studio_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? sessionAge / 1000 : 0}${secure}`;
}
