import { MongoClient } from 'mongodb';
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { createAuthIndexes } from './auth.js';

const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

// Windows Node.js c-ares can default to 127.0.0.1, causing querySrv ECONNREFUSED for mongodb+srv://
if (dns.getServers().every((s) => s === '127.0.0.1' || s === '::1')) {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
}

export const CATEGORIES = [
  { id: 'Food & Dining', type: 'expense', color: '#fb923c', clusterPos: [-7.8, 1.0, -1.8] },
  { id: 'Housing & Bills', type: 'expense', color: '#818cf8', clusterPos: [7.6, 1.7, -4.4] },
  { id: 'Transport', type: 'expense', color: '#a78bfa', clusterPos: [-7.6, 0.8, 4.4] },
  { id: 'Utilities', type: 'expense', color: '#38bdf8', clusterPos: [7.6, 1.0, 4.4] },
  { id: 'Health & Wellness', type: 'expense', color: '#2dd4bf', clusterPos: [1.0, 1.85, -8.4] },
  { id: 'Entertainment', type: 'expense', color: '#f43f5e', clusterPos: [-4.9, 0.65, 7.2] },
  { id: 'Shopping', type: 'expense', color: '#facc15', clusterPos: [3.6, 0.7, 7.2] },
  { id: 'Savings Transfer', type: 'expense', color: '#60a5fa', clusterPos: [0, 2.3, 3.6] },
  { id: 'Salary & Primary', type: 'income', color: '#10b981', clusterPos: [-6.8, 2.4, -5.6] },
  { id: 'Freelance & Yield', type: 'income', color: '#34d399', clusterPos: [4.2, 2.3, 0.4] },
];

export function userFilter(userId = 'guest') {
  if (!userId || userId === 'guest') {
    return { $or: [{ user_id: 'guest' }, { user_id: { $exists: false } }] };
  }
  return { user_id: userId };
}

async function dropLegacyIdIndexIfNeeded(collection) {
  try {
    const indexes = await collection.indexes();
    const legacy = indexes.find((idx) => idx.name === 'id_1' && idx.unique);
    if (legacy) {
      await collection.dropIndex('id_1');
    }
  } catch {
    // Collection may not exist yet
  }
}

export async function connectDatabase(
  uri = process.env.MONGODB_URI,
  dbName = process.env.MONGODB_DB || 'lumina_ledger'
) {
  if (!uri) {
    throw new Error('MONGODB_URI environment variable is required. Configure it in .env or Render Environment Variables.');
  }
  const client = new MongoClient(uri);
  await client.connect();
  try {
    const db = client.db(dbName);

    const scopedCollections = [
      'transactions',
      'transaction_audit_log',
      'recurring_payments',
      'savings_goals',
      'alerts',
      'budget_settings',
      'habit_state',
    ];

    // Tag any unowned seeded documents as 'guest' and drop single-field unique id_1 indexes so each user has isolated sequences
    await Promise.all(
      scopedCollections.map(async (name) => {
        await dropLegacyIdIndexIfNeeded(db.collection(name));
        await db.collection(name).updateMany({ user_id: { $exists: false } }, { $set: { user_id: 'guest' } });
      })
    );

    await Promise.all([
      db.collection('transactions').createIndex({ user_id: 1, id: 1 }, { unique: true }),
      db.collection('transactions').createIndex({ user_id: 1, occurred_at: -1, id: -1 }),
      db.collection('transactions').createIndex({ user_id: 1, status: 1 }),
      db.collection('transaction_audit_log').createIndex({ user_id: 1, id: 1 }, { unique: true }),
      db.collection('recurring_payments').createIndex({ user_id: 1, id: 1 }, { unique: true }),
      db.collection('recurring_payments').createIndex({ user_id: 1, active: 1, next_due_date: 1 }),
      db.collection('savings_goals').createIndex({ user_id: 1, id: 1 }, { unique: true }),
      db.collection('alerts').createIndex({ user_id: 1, id: 1 }, { unique: true }),
      db.collection('alerts').createIndex({ user_id: 1, dedupe_key: 1 }),
      db.collection('budget_settings').createIndex({ user_id: 1, id: 1 }, { unique: true }),
      db.collection('habit_state').createIndex({ user_id: 1, id: 1 }, { unique: true }),
      createAuthIndexes(db),
    ]);

    return { client, db };
  } catch (err) {
    await client.close().catch(() => {});
    throw err;
  }
}

export async function getNextId(db, sequenceName, userId = 'guest') {
  const key = `${userId}:${sequenceName}`;
  // Seed counter above existing max if migrating guest sequences
  const existingCounter = await db.collection('counters').findOne({ _id: key });
  if (!existingCounter && userId === 'guest') {
    const legacy = await db.collection('counters').findOne({ _id: sequenceName });
    if (legacy?.seq) {
      await db.collection('counters').updateOne({ _id: key }, { $setOnInsert: { seq: legacy.seq } }, { upsert: true });
    }
  }
  const result = await db.collection('counters').findOneAndUpdate(
    { _id: key },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' }
  );
  return result.seq;
}

export async function appendAuditLog(
  db,
  { transactionId = null, action, beforeState = null, afterState = null, summary, userId = 'guest' }
) {
  const prev = await db
    .collection('transaction_audit_log')
    .find(userFilter(userId), { projection: { checksum: 1 } })
    .sort({ id: -1 })
    .limit(1)
    .next();

  const prevChecksum = prev ? prev.checksum : 'GENESIS';
  const createdAt = new Date().toISOString();
  const beforeJson = beforeState ? JSON.stringify(beforeState) : '';
  const afterJson = afterState ? JSON.stringify(afterState) : '';
  const payload = `${prevChecksum}|${transactionId ?? 'null'}|${action}|${beforeJson}|${afterJson}|${summary}|${createdAt}`;
  const checksum = crypto.createHash('sha256').update(payload).digest('hex').slice(0, 16);
  const id = await getNextId(db, 'transaction_audit_log', userId);

  const doc = {
    id,
    user_id: userId,
    transaction_id: transactionId,
    action,
    before_state: beforeState,
    after_state: afterState,
    summary,
    checksum,
    created_at: createdAt,
  };

  await db.collection('transaction_audit_log').insertOne(doc);
  return doc;
}

export async function verifyAuditChain(db, userId = 'guest') {
  const rows = await db
    .collection('transaction_audit_log')
    .find(userFilter(userId), { projection: { _id: 0 } })
    .sort({ id: 1 })
    .toArray();

  let prevChecksum = 'GENESIS';
  for (const row of rows) {
    const beforeJson = row.before_state ? JSON.stringify(row.before_state) : '';
    const afterJson = row.after_state ? JSON.stringify(row.after_state) : '';
    const payload = `${prevChecksum}|${row.transaction_id ?? 'null'}|${row.action}|${beforeJson}|${afterJson}|${row.summary}|${row.created_at}`;
    const expected = crypto.createHash('sha256').update(payload).digest('hex').slice(0, 16);
    if (expected !== row.checksum) {
      return { valid: false, brokenAtId: row.id, count: rows.length };
    }
    prevChecksum = row.checksum;
  }
  return { valid: true, count: rows.length };
}

function isoDateDaysAgo(daysAgo, baseDate = new Date()) {
  const d = new Date(baseDate);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

function isoDateDaysAhead(daysAhead, baseDate = new Date()) {
  const d = new Date(baseDate);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + daysAhead);
  return d.toISOString().slice(0, 10);
}

export async function seedIfEmpty(db, referenceNow = new Date(), userId = 'guest') {
  const txCount = await db.collection('transactions').countDocuments(userFilter(userId));
  if (txCount > 0) return false;

  const nowIso = referenceNow.toISOString();

  await db.collection('budget_settings').updateOne(
    { user_id: userId, id: 1 },
    {
      $setOnInsert: {
        id: 1,
        user_id: userId,
        daily_limit: 950,
        weekly_limit: 5800,
        monthly_limit: 24000,
        warning_threshold_pct: 80,
        alarm_threshold_pct: 95,
        category_limits: {
          'Food & Dining': 4500,
          'Housing & Bills': 15000,
          Transport: 1800,
          Utilities: 2200,
          'Health & Wellness': 1600,
          Entertainment: 1500,
          Shopping: 2400,
        },
        last_daily_check_at: nowIso,
        updated_at: nowIso,
      },
    },
    { upsert: true }
  );

  const sampleTransactions = [
    { type: 'income', amount: 48500, category: 'Salary & Primary', title: 'Monthly Studio Salary', notes: 'Direct bank credit', daysAgo: 13 },
    { type: 'expense', amount: 14500, category: 'Housing & Bills', title: 'Apartment Rent Share', notes: 'Auto-debit verified', daysAgo: 12 },
    { type: 'expense', amount: 999, category: 'Utilities', title: 'Fiber Internet & Cloud', notes: 'Monthly gigabit line', daysAgo: 11 },
    { type: 'expense', amount: 640, category: 'Food & Dining', title: 'Fresh Market Groceries', notes: 'Produce and pantry', daysAgo: 10 },
    { type: 'expense', amount: 320, category: 'Transport', title: 'Metro Card Top-Up', notes: 'Weekly transit card', daysAgo: 9 },
    { type: 'income', amount: 6500, category: 'Freelance & Yield', title: 'Design Systems Advisory', notes: 'Client milestone', daysAgo: 8 },
    { type: 'expense', amount: 1200, category: 'Health & Wellness', title: 'Climbing Gym & Recovery', notes: 'Monthly pass', daysAgo: 7 },
    { type: 'expense', amount: 420, category: 'Food & Dining', title: 'Chai Point & Lunch Bowl', notes: 'Team lunch', daysAgo: 6 },
    { type: 'expense', amount: 1490, category: 'Shopping', title: 'Studio Desk Lamp', notes: 'Workspace upgrade', daysAgo: 5 },
    { type: 'expense', amount: 860, category: 'Utilities', title: 'Electricity & Clean Grid', notes: 'Monthly statement', daysAgo: 4 },
    { type: 'expense', amount: 540, category: 'Entertainment', title: 'Indie Cinema & Soundtrack', notes: 'Weekend tickets', daysAgo: 3 },
    { type: 'expense', amount: 380, category: 'Food & Dining', title: 'Artisan Bakery & Filter Coffee', notes: 'Morning provisions', daysAgo: 2 },
    { type: 'expense', amount: 260, category: 'Transport', title: 'Metro & Auto Commute', notes: 'Downtown trip', daysAgo: 1 },
    { type: 'expense', amount: 490, category: 'Food & Dining', title: 'Organic Dinner Bowl & Groceries', notes: 'Evening meal prep', daysAgo: 0 },
    { type: 'expense', amount: 240, category: 'Entertainment', title: 'Music Streaming & Audio', notes: 'Creative toolkit', daysAgo: 0 },
  ];

  for (const tx of sampleTransactions) {
    const id = await getNextId(db, 'transactions', userId);
    const occurredAt = isoDateDaysAgo(tx.daysAgo, referenceNow);
    const doc = {
      id,
      user_id: userId,
      type: tx.type,
      amount: tx.amount,
      category: tx.category,
      title: tx.title,
      notes: tx.notes,
      occurred_at: occurredAt,
      status: 'posted',
      recurring_id: null,
      goal_id: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    await db.collection('transactions').insertOne(doc);
    const { _id, ...cleanDoc } = doc;
    await appendAuditLog(db, {
      transactionId: id,
      userId,
      action: 'CREATE',
      afterState: cleanDoc,
      summary: `Logged ${tx.type} "${tx.title}" (₹${tx.amount.toFixed(2)}) in ${tx.category}`,
    });
  }

  const recurringSamples = [
    { title: 'Apartment Rent', amount: 14500, category: 'Housing & Bills', cadence: 'monthly', daysAhead: 2, alertDays: 5 },
    { title: 'Fiber Gigabit Internet', amount: 999, category: 'Utilities', cadence: 'monthly', daysAhead: 4, alertDays: 4 },
    { title: 'Clean Energy Electric Bill', amount: 860, category: 'Utilities', cadence: 'monthly', daysAhead: 9, alertDays: 3 },
    { title: 'Cloud Storage & Music Bundle', amount: 299, category: 'Entertainment', cadence: 'monthly', daysAhead: 1, alertDays: 3 },
  ];

  for (const r of recurringSamples) {
    const id = await getNextId(db, 'recurring_payments', userId);
    await db.collection('recurring_payments').insertOne({
      id,
      user_id: userId,
      title: r.title,
      amount: r.amount,
      category: r.category,
      cadence: r.cadence,
      next_due_date: isoDateDaysAhead(r.daysAhead, referenceNow),
      alert_days_before: r.alertDays,
      active: 1,
      last_paid_at: null,
      created_at: nowIso,
    });
  }

  const goalSamples = [
    { name: 'Emergency Reserve', target_amount: 100000, current_amount: 64000, daysAhead: 90, color: '#69ad8d', icon: 'shield' },
    { name: 'Ladakh & Spiti Expedition', target_amount: 45000, current_amount: 18500, daysAhead: 150, color: '#7098c8', icon: 'compass' },
    { name: 'Audio & Studio Desk', target_amount: 25000, current_amount: 11200, daysAhead: 60, color: '#9c8ac4', icon: 'sparkles' },
  ];

  for (const g of goalSamples) {
    const id = await getNextId(db, 'savings_goals', userId);
    await db.collection('savings_goals').insertOne({
      id,
      user_id: userId,
      name: g.name,
      target_amount: g.target_amount,
      current_amount: g.current_amount,
      target_date: isoDateDaysAhead(g.daysAhead, referenceNow),
      color: g.color,
      icon: g.icon,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  const loggedDates = [isoDateDaysAgo(2, referenceNow), isoDateDaysAgo(1, referenceNow), isoDateDaysAgo(0, referenceNow)];
  await db.collection('habit_state').updateOne(
    { user_id: userId, id: 1 },
    {
      $setOnInsert: {
        id: 1,
        user_id: userId,
        current_streak: 3,
        longest_streak: 3,
        three_day_counter: 1,
        total_logged_days: 3,
        last_logged_date: isoDateDaysAgo(0, referenceNow),
        logged_dates: loggedDates,
        unlocked_badges: ['first-spark', 'three-day-rhythm'],
        selected_avatar: 'astral-seed',
        selected_theme: 'aurora-calm',
        xp: 150,
        updated_at: nowIso,
      },
    },
    { upsert: true }
  );

  return true;
}
