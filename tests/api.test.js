import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { connectDatabase, seedIfEmpty, verifyAuditChain } from '../server/db.js';
import { runDailyBudgetCheck, updateHabitOnLog, getDashboardSnapshot } from '../server/financeEngine.js';
import { createApp } from '../server/index.js';

const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

const TEST_URI = process.env.MONGODB_URI;
if (!TEST_URI) {
  throw new Error('MONGODB_URI environment variable is required to run database tests.');
}

async function withTestDb(nameSuffix, fn) {
  const dbName = `ll_t_${nameSuffix}_${String(Date.now()).slice(-7)}`;
  const { client, db } = await connectDatabase(TEST_URI, dbName);
  try {
    await fn(db);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
}

test('MongoDB seeds collections, preserves SHA-256 audit chain, and verifies 3-day streak counter', async () => {
  await withTestDb('seed', async (db) => {
    const seeded = await seedIfEmpty(db, new Date('2026-12-10T12:00:00Z'));
    assert.equal(seeded, true);

    const chain = await verifyAuditChain(db);
    assert.equal(chain.valid, true);
    assert.ok(chain.count >= 15);

    await db.collection('habit_state').deleteMany({});
    await updateHabitOnLog(db, '2026-12-08', new Date('2026-12-10T12:00:00Z'));
    let h = await db.collection('habit_state').findOne({ id: 1 });
    assert.equal(h.three_day_counter, 0);

    await updateHabitOnLog(db, '2026-12-09', new Date('2026-12-10T12:00:00Z'));
    h = await db.collection('habit_state').findOne({ id: 1 });
    assert.equal(h.three_day_counter, 0);

    await updateHabitOnLog(db, '2026-12-10', new Date('2026-12-10T12:00:00Z'));
    h = await db.collection('habit_state').findOne({ id: 1 });
    assert.equal(h.current_streak, 3);
    assert.equal(h.three_day_counter, 1);
    assert.equal((await verifyAuditChain(db)).valid, true);
  });
});

test('Daily budget check in MongoDB triggers warning and alarm alerts when spending exceeds limit', async () => {
  await withTestDb('budget', async (db) => {
    const refNow = new Date('2026-12-10T12:00:00Z');
    await seedIfEmpty(db, refNow);

    await db.collection('budget_settings').updateOne({ id: 1 }, { $set: { daily_limit: 600 } });
    const res = await runDailyBudgetCheck(db, refNow, { recordAudit: true });

    assert.ok(res.daily.spend > 600);
    assert.ok(res.daily.pct >= 100);
    assert.ok(res.alertsTriggered.some((a) => a.kind === 'budget_alarm'));

    const snap = await getDashboardSnapshot(db, refNow);
    assert.equal(snap.auditChainStatus.valid, true);
  });
});

test('Express + MongoDB API isolates guest previews and persists authenticated user transactions & goals', async () => {
  await withTestDb('api', async (db) => {
    await seedIfEmpty(db);
    const app = createApp(db);

    const server = app.listen(0);
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Guest dashboard read succeeds, while unauthenticated DB persistence is blocked
      const guestDash = await fetch(`${baseUrl}/api/dashboard`);
      assert.equal(guestDash.status, 200);
      const guestJson = await guestDash.json();
      assert.equal(guestJson.authenticated, false);

      const guestWrite = await fetch(`${baseUrl}/api/transactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'expense',
          amount: 245,
          category: 'Food & Dining',
          title: 'Unauth Guest Entry',
        }),
      });
      assert.equal(guestWrite.status, 401);

      // Register -> issues 6-digit verification OTP before granting persistent MongoDB session
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Neeraj',
          email: 'neeraj@example.com',
          password: 'password123',
        }),
      });
      assert.equal(regRes.status, 201);
      const regData = await regRes.json();
      assert.equal(regData.requiresVerification, true);
      assert.ok(regData.previewOtp);

      // Login blocked while email is unverified
      const unverifiedLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'neeraj@example.com', password: 'password123' }),
      });
      assert.equal(unverifiedLogin.status, 403);
      const loginPrompt = await unverifiedLogin.json();
      assert.equal(loginPrompt.requiresVerification, true);

      // Wrong OTP rejected
      const badOtpRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'neeraj@example.com', otp: '000000' }),
      });
      assert.equal(badOtpRes.status, 400);

      // Valid OTP verifies ownership and returns Bearer session token
      const verifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'neeraj@example.com', otp: loginPrompt.previewOtp }),
      });
      assert.equal(verifyRes.status, 200);
      const verifiedData = await verifyRes.json();
      assert.ok(verifiedData.token);
      assert.equal(verifiedData.user.name, 'Neeraj');
      assert.equal(verifiedData.user.emailVerified, true);

      const authHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${verifiedData.token}`,
      };

      const createRes = await fetch(`${baseUrl}/api/transactions`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          type: 'expense',
          amount: 245,
          category: 'Food & Dining',
          title: 'Test Matcha & Sandwich',
          notes: 'MongoDB API test',
        }),
      });
      assert.equal(createRes.status, 201);
      const created = await createRes.json();
      const txId = created.transaction.id;
      assert.equal(created.snapshot.auditChainStatus.valid, true);

      const patchRes = await fetch(`${baseUrl}/api/transactions/${txId}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ amount: 270 }),
      });
      assert.equal(patchRes.status, 200);
      const patched = await patchRes.json();
      assert.equal(patched.transaction.amount, 270);

      const voidRes = await fetch(`${baseUrl}/api/transactions/${txId}/void`, {
        method: 'POST',
        headers: authHeaders,
      });
      assert.equal(voidRes.status, 200);
      const voided = await voidRes.json();
      assert.equal(voided.transaction.status, 'voided');
      assert.equal(voided.snapshot.auditChainStatus.valid, true);

      const goalRes = await fetch(`${baseUrl}/api/goals/1/contribute`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ amount: 1000 }),
      });
      assert.equal(goalRes.status, 200);
      const goalData = await goalRes.json();
      assert.equal(goalData.snapshot.savingsGoals[0].current_amount, 65000);
      assert.equal(goalData.snapshot.auditChainStatus.valid, true);

      const scanFoodRes = await fetch(`${baseUrl}/api/scanner/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          qrPayload: 'upi://pay?pa=chaipoint@okaxis&pn=Chai%20Point%20Cafe&am=185&mc=5814&tn=Evening%20Chai',
        }),
      });
      assert.equal(scanFoodRes.status, 200);
      const scanFood = await scanFoodRes.json();
      assert.equal(scanFood.analysis.category, 'Food & Dining');
      assert.equal(scanFood.analysis.amount, 185);
      assert.equal(scanFood.analysis.merchantName, 'Chai Point Cafe');

      const scanShopRes = await fetch(`${baseUrl}/api/scanner/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          qrPayload: 'upi://pay?pa=zudio.retail@icici&pn=Zudio%20Fashion%20Store&am=899&mc=5651',
        }),
      });
      assert.equal(scanShopRes.status, 200);
      const scanShop = await scanShopRes.json();
      assert.equal(scanShop.analysis.category, 'Shopping');

      const gpayRes = await fetch(`${baseUrl}/api/ingest/upi-notification`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          text: 'Paid ₹240.00 to Chai Point Cafe using Google Pay',
        }),
      });
      assert.equal(gpayRes.status, 201);
      const gpayData = await gpayRes.json();
      assert.equal(gpayData.transaction.title, 'Chai Point Cafe');
      assert.equal(gpayData.transaction.amount, 240);
      assert.equal(gpayData.transaction.category, 'Food & Dining');
    } finally {
      server.close();
    }
  });
});
