// Turns an OAuth profile into a wordsmith user, linking providers that share an email verified by both.
import { encryptText } from './crypto.js';

/**
 * Finds or creates the user for a provider profile.
 * Order: existing identity, then the already signed-in user (explicit linking), then a user who already holds a
 * verified identity with the same email (this profile's email must be verified too).
 * @param {Record<string, any>} env
 * @param {string} provider
 * @param {import('./oauth.js').Profile} profile
 * @param {string | null} signedInUserId
 * @param {boolean} mayCreate false while sign-up is locked (see signupLocked) and no beta password was given
 * @returns {Promise<string | null>} user id, or null when the profile needs a new account and mayCreate is false
 */
export async function upsertUserForProfile(env, provider, profile, signedInUserId, mayCreate) {
  const now = Date.now();
  // identities.email is kept lowercased here, in JavaScript, the way the Buy Me a Coffee webhook keeps memberships.email:
  // SQLite's lower() folds only A to Z, so "ÜNAL@" would never meet "ünal@" (security gate 20). Nothing else is folded,
  // so a look-alike address (a Cyrillic "а", a fullwidth letter, a zero-width space) stays a different address.
  const email = profile.email ? profile.email.trim().toLowerCase() : null;
  // Memberships only follow verified emails (identities.email_verified, read in api/lib/auth.js).
  const verified = email && profile.emailVerified ? 1 : 0;
  const sealedToken = profile.accessToken && env.TOKEN_ENCRYPTION_KEY ? await encryptText(profile.accessToken, env.TOKEN_ENCRYPTION_KEY) : null;

  const identity = await env.DB.prepare('SELECT user_id FROM identities WHERE provider = ? AND provider_user_id = ?')
    .bind(provider, profile.providerUserId).first();
  if (identity) {
    await env.DB.batch([
      env.DB.prepare('UPDATE identities SET email = ?, email_verified = ?, access_token = COALESCE(?, access_token) WHERE provider = ? AND provider_user_id = ?')
        .bind(email, verified, sealedToken, provider, profile.providerUserId),
      env.DB.prepare('UPDATE users SET name = COALESCE(name, ?), avatar_url = COALESCE(?, avatar_url), email = COALESCE(email, ?) WHERE id = ?')
        .bind(profile.name, profile.avatarUrl, profile.email, identity.user_id),
    ]);
    return String(identity.user_id);
  }

  let userId = signedInUserId;
  if (!userId && email && profile.emailVerified) {
    // Only an account that already signed in with this address *verified* (security gate 4). users.email can come from
    // an unverified profile: matching on it would let someone who signed up first with an unverified copy of your
    // address receive your later, verified sign-in, and with it everything you write.
    const match = await env.DB.prepare('SELECT user_id FROM identities WHERE lower(email) = lower(?) AND email_verified = 1 ORDER BY created_at LIMIT 1')
      .bind(email).first();
    userId = match ? String(match.user_id) : null;
  }

  if (!userId && !mayCreate) return null;
  const statements = [];
  if (!userId) {
    userId = crypto.randomUUID();
    statements.push(env.DB.prepare('INSERT INTO users (id, email, name, avatar_url, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(userId, profile.email, profile.name, profile.avatarUrl, now));
  }
  statements.push(env.DB.prepare('INSERT INTO identities (provider, provider_user_id, user_id, email, email_verified, access_token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(provider, profile.providerUserId, userId, email, verified, sealedToken, now));
  await env.DB.batch(statements);
  return userId;
}
