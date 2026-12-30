import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const OTP_TTL_MS = 15 * 60 * 1000;

export async function createAuthIndexes(db) {
  await Promise.all([
    db.collection('users').createIndex({ id: 1 }, { unique: true }),
    db.collection('users').createIndex({ email: 1 }, { unique: true }),
    db.collection('sessions').createIndex({ tokenHash: 1 }, { unique: true }),
    db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection('email_verifications').createIndex({ email: 1 }, { unique: true }),
    db.collection('email_verifications').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const expectedBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  if (expectedBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, derivedBuf);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function hashOtp(email, otp) {
  return crypto.createHash('sha256').update(`${email.toLowerCase()}:${String(otp).trim()}`).digest('hex');
}

export function getSmtpConfig() {
  const user = process.env.GMAIL_USER || process.env.SMTP_USER || '';
  const pass = process.env.GMAIL_APP_PASSWORD || process.env.SMTP_PASS || '';
  const host = process.env.SMTP_HOST || (user ? 'smtp.gmail.com' : '');
  const port = Number(process.env.SMTP_PORT || 465);
  return {
    configured: Boolean(user && pass && host),
    user,
    pass,
    host,
    port,
  };
}

export async function sendVerificationEmail({ toEmail, name, otp }) {
  const smtp = getSmtpConfig();
  if (!smtp.configured) {
    return { sent: false, smtpConfigured: false, previewOtp: otp };
  }

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
  });

  await transporter.sendMail({
    from: `"Lombard Personal Treasury" <${smtp.user}>`,
    to: toEmail,
    subject: `Your Lombard verification code: ${otp}`,
    text: `Hi ${name},\n\nYour Lombard email verification code is: ${otp}\n\nThis code expires in 15 minutes. Entering it activates permanent cloud storage for your ledger.\n`,
    html: `<div style="font-family:Inter,sans-serif;background:#090b0f;color:#f3f4f6;padding:24px;border:1px solid #262a33">
      <h2 style="margin:0 0 8px;font-weight:600">Lombard · Email Verification</h2>
      <p style="color:#9ca3af">Hi ${name}, enter this 6-digit code to verify ownership of <strong>${toEmail}</strong>:</p>
      <div style="font-size:28px;letter-spacing:6px;font-weight:600;padding:14px 18px;background:#131720;border-left:3px solid #7aa2d4;display:inline-block;margin:12px 0">${otp}</div>
      <p style="color:#8b919e;font-size:12px">Valid for 15 minutes.</p>
    </div>`,
  });

  return { sent: true, smtpConfigured: true, sender: smtp.user };
}

export async function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  await db.collection('sessions').insertOne({
    tokenHash,
    userId,
    createdAt: now,
    expiresAt,
  });

  return token;
}

export async function resolveUserFromRequest(db, req) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  const token = match[1].trim();
  if (!token) return null;

  const session = await db.collection('sessions').findOne({
    tokenHash: hashToken(token),
    expiresAt: { $gt: new Date() },
  });
  if (!session) return null;

  const user = await db
    .collection('users')
    .findOne({ id: session.userId }, { projection: { _id: 0, passwordHash: 0 } });
  return user || null;
}

export async function revokeSession(db, req) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return;
  await db.collection('sessions').deleteOne({ tokenHash: hashToken(match[1].trim()) });
}

async function issueEmailOtp(db, { email, name }) {
  const otp = String(crypto.randomInt(100000, 999999));
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  await db.collection('email_verifications').updateOne(
    { email },
    {
      $set: {
        email,
        otpHash: hashOtp(email, otp),
        attempts: 0,
        createdAt: now,
        expiresAt,
      },
    },
    { upsert: true }
  );

  return sendVerificationEmail({ toEmail: email, name, otp });
}

export async function registerUser(db, { name, email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  if (!cleanName || !cleanEmail || !cleanEmail.includes('@')) {
    const err = new Error('Valid name and email are required.');
    err.status = 400;
    throw err;
  }
  if (!password || String(password).length < 6) {
    const err = new Error('Password must be at least 6 characters.');
    err.status = 400;
    throw err;
  }

  const existing = await db.collection('users').findOne({ email: cleanEmail });
  if (existing && existing.emailVerified) {
    const err = new Error('An account with this email already exists. Please sign in.');
    err.status = 409;
    throw err;
  }

  const passwordHash = hashPassword(password);
  if (existing && !existing.emailVerified) {
    await db
      .collection('users')
      .updateOne({ email: cleanEmail }, { $set: { name: cleanName, passwordHash } });
  } else {
    await db.collection('users').insertOne({
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      name: cleanName,
      email: cleanEmail,
      provider: 'password',
      emailVerified: false,
      picture: null,
      passwordHash,
      createdAt: new Date().toISOString(),
    });
  }

  const delivery = await issueEmailOtp(db, { email: cleanEmail, name: cleanName });
  return {
    requiresVerification: true,
    email: cleanEmail,
    ...delivery,
  };
}

export async function verifyEmailOtp(db, { email, otp }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanOtp = String(otp || '').trim();
  if (!cleanEmail || !cleanOtp) {
    const err = new Error('Email and 6-digit verification code are required.');
    err.status = 400;
    throw err;
  }

  const record = await db.collection('email_verifications').findOne({ email: cleanEmail });
  if (!record || record.expiresAt <= new Date()) {
    const err = new Error('Verification code expired or not found. Request a new code.');
    err.status = 400;
    throw err;
  }

  if (record.attempts >= 5) {
    const err = new Error('Too many failed attempts. Request a fresh verification code.');
    err.status = 429;
    throw err;
  }

  if (record.otpHash !== hashOtp(cleanEmail, cleanOtp)) {
    await db.collection('email_verifications').updateOne({ email: cleanEmail }, { $inc: { attempts: 1 } });
    const err = new Error('Invalid verification code. Please check your inbox and try again.');
    err.status = 400;
    throw err;
  }

  await db.collection('users').updateOne({ email: cleanEmail }, { $set: { emailVerified: true } });
  await db.collection('email_verifications').deleteOne({ email: cleanEmail });

  const user = await db
    .collection('users')
    .findOne({ email: cleanEmail }, { projection: { _id: 0, passwordHash: 0 } });
  const token = await createSession(db, user.id);
  return { user, token };
}

export async function resendEmailOtp(db, { email }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const user = await db.collection('users').findOne({ email: cleanEmail }, { projection: { _id: 0, passwordHash: 0 } });
  if (!user) {
    const err = new Error('No pending account found for this email.');
    err.status = 404;
    throw err;
  }
  const delivery = await issueEmailOtp(db, { email: cleanEmail, name: user.name });
  return { email: cleanEmail, ...delivery };
}

export async function loginUser(db, { email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const user = await db.collection('users').findOne({ email: cleanEmail }, { projection: { _id: 0 } });
  if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
    const err = new Error('Invalid email or password.');
    err.status = 401;
    throw err;
  }

  if (user.emailVerified === false) {
    const delivery = await issueEmailOtp(db, { email: cleanEmail, name: user.name });
    const err = new Error('Please verify your email address before signing in.');
    err.status = 403;
    err.payload = {
      requiresVerification: true,
      email: cleanEmail,
      ...delivery,
    };
    throw err;
  }

  const token = await createSession(db, user.id);
  const { passwordHash: _omit, ...safeUser } = user;
  return { user: safeUser, token };
}

export async function upsertGoogleUser(db, { googleId, email, name, picture = null }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  let user = await db.collection('users').findOne({ email: cleanEmail }, { projection: { _id: 0, passwordHash: 0 } });
  if (!user) {
    user = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      name: String(name || cleanEmail.split('@')[0]).trim(),
      email: cleanEmail,
      provider: 'google',
      emailVerified: true,
      googleId,
      picture,
      createdAt: new Date().toISOString(),
    };
    await db.collection('users').insertOne({ ...user });
  } else {
    await db
      .collection('users')
      .updateOne(
        { id: user.id },
        { $set: { googleId, emailVerified: true, picture: picture ?? user.picture, provider: 'google' } }
      );
  }
  const token = await createSession(db, user.id);
  return { user, token };
}

export function getGoogleOAuthConfig(req) {
  const clientId = process.env.GOOGLE_CLIENT_ID || '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || '';
  const host = req?.get?.('host') || `localhost:${process.env.PORT || 3001}`;
  const protocol = req?.protocol || 'http';
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${protocol}://${host}/api/auth/google/callback`;
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    redirectUri,
  };
}
