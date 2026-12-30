import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectDatabase, seedIfEmpty, appendAuditLog, getNextId, userFilter } from './db.js';
import {
  getDashboardSnapshot,
  runDailyBudgetCheck,
  updateHabitOnLog,
  evaluateBadgesAndMilestones,
} from './financeEngine.js';
import { analyzeScannedMerchant, parseUpiNotificationText } from './merchantClassifier.js';
import { getIndiaEconomyFeed } from './indiaNews.js';
import {
  getGoogleOAuthConfig,
  getSmtpConfig,
  loginUser,
  registerUser,
  resendEmailOtp,
  resolveUserFromRequest,
  revokeSession,
  upsertGoogleUser,
  verifyEmailOtp,
} from './auth.js';

function advanceDateByCadence(dateStr, cadence) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (cadence === 'weekly') {
    dt.setUTCDate(dt.getUTCDate() + 7);
  } else if (cadence === 'monthly') {
    dt.setUTCMonth(dt.getUTCMonth() + 1);
  } else if (cadence === 'yearly') {
    dt.setUTCFullYear(dt.getUTCFullYear() + 1);
  }
  return dt.toISOString().slice(0, 10);
}

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function createApp(db) {
  const app = express();
  app.use(cors());
  app.use(express.json());

  // Attach authenticated user if Bearer session token is valid; otherwise guest mode
  app.use(
    '/api',
    asyncHandler(async (req, _res, next) => {
      req.authUser = await resolveUserFromRequest(db, req);
      req.userId = req.authUser ? req.authUser.id : 'guest';
      next();
    })
  );

  const requireAuth = (req, res, next) => {
    if (!req.authUser) {
      return res.status(401).json({
        error: 'Sign in with Google or an account to save your data permanently to MongoDB Atlas.',
        code: 'AUTH_REQUIRED_FOR_PERSISTENCE',
      });
    }
    return next();
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, database: 'mongodb', time: new Date().toISOString() });
  });

  // Authentication endpoints
  app.get('/api/auth/config', (req, res) => {
    const cfg = getGoogleOAuthConfig(req);
    const smtp = getSmtpConfig();
    res.json({
      googleConfigured: cfg.configured,
      smtpConfigured: smtp.configured,
      redirectUri: cfg.redirectUri,
    });
  });

  app.get('/api/auth/me', (req, res) => {
    res.json({ authenticated: Boolean(req.authUser), user: req.authUser });
  });

  app.post(
    '/api/auth/register',
    asyncHandler(async (req, res) => {
      const { name, email, password } = req.body || {};
      const result = await registerUser(db, { name, email, password });
      res.status(201).json(result);
    })
  );

  app.post(
    '/api/auth/verify-email',
    asyncHandler(async (req, res) => {
      const { email, otp } = req.body || {};
      const { user, token } = await verifyEmailOtp(db, { email, otp });
      await seedIfEmpty(db, new Date(), user.id);
      await runDailyBudgetCheck(db, new Date(), { recordAudit: false, userId: user.id });
      const snapshot = await getDashboardSnapshot(db, new Date(), user.id);
      res.json({ token, user, snapshot });
    })
  );

  app.post(
    '/api/auth/resend-otp',
    asyncHandler(async (req, res) => {
      const { email } = req.body || {};
      const result = await resendEmailOtp(db, { email });
      res.json(result);
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const { email, password } = req.body || {};
      const { user, token } = await loginUser(db, { email, password });
      await seedIfEmpty(db, new Date(), user.id);
      const snapshot = await getDashboardSnapshot(db, new Date(), user.id);
      res.json({ token, user, snapshot });
    })
  );

  app.post(
    '/api/auth/logout',
    asyncHandler(async (req, res) => {
      await revokeSession(db, req);
      const snapshot = await getDashboardSnapshot(db, new Date(), 'guest');
      res.json({ ok: true, snapshot });
    })
  );

  // Google OAuth 2.0 Flow
  app.get('/api/auth/google', (req, res) => {
    const cfg = getGoogleOAuthConfig(req);
    if (!cfg.configured) {
      return res.status(501).json({
        error: 'Google OAuth client credentials are not configured in .env yet.',
        redirectUri: cfg.redirectUri,
      });
    }
    const params = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'online',
      prompt: 'select_account',
    });
    return res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });

  app.get(
    '/api/auth/google/callback',
    asyncHandler(async (req, res) => {
      const cfg = getGoogleOAuthConfig(req);
      const code = String(req.query.code || '');
      if (!cfg.configured || !code) {
        return res.redirect('/?auth_error=google_not_configured');
      }

      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          redirect_uri: cfg.redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      if (!tokenRes.ok) {
        return res.redirect('/?auth_error=google_token_exchange_failed');
      }
      const tokenData = await tokenRes.json();

      const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (!profileRes.ok) {
        return res.redirect('/?auth_error=google_profile_failed');
      }
      const profile = await profileRes.json();
      const { user, token } = await upsertGoogleUser(db, {
        googleId: profile.sub,
        email: profile.email,
        name: profile.name,
        picture: profile.picture || null,
      });
      await seedIfEmpty(db, new Date(), user.id);
      await runDailyBudgetCheck(db, new Date(), { recordAudit: false, userId: user.id });

      return res.redirect(`/?auth_token=${encodeURIComponent(token)}`);
    })
  );

  // Dashboard snapshot (Guest reads clean preview; Authenticated reads their personal MongoDB Atlas account)
  app.get(
    '/api/dashboard',
    asyncHandler(async (req, res) => {
      await seedIfEmpty(db, new Date(), req.userId);
      const snapshot = await getDashboardSnapshot(db, new Date(), req.userId);
      res.json({ ...snapshot, authenticated: Boolean(req.authUser), user: req.authUser });
    })
  );

  // Stateless Smart QR & Merchant Analyzer (works in both Guest and Signed-In modes)
  app.post('/api/scanner/analyze', (req, res) => {
    const { qrPayload } = req.body || {};
    if (!qrPayload || !String(qrPayload).trim()) {
      return res.status(400).json({ error: 'QR payload or merchant text is required.' });
    }
    const analysis = analyzeScannedMerchant(String(qrPayload));
    res.json({ analysis });
  });

  // Persistent MongoDB Writes (Authenticated Users Only)
  app.post(
    '/api/transactions',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const { type, amount, category, title, notes = '', occurred_at } = req.body || {};
      const numAmount = Number(amount);
      if (!['income', 'expense'].includes(type)) {
        return res.status(400).json({ error: 'Invalid transaction type.' });
      }
      if (!Number.isFinite(numAmount) || numAmount <= 0) {
        return res.status(400).json({ error: 'Amount must be a positive number.' });
      }
      if (!category || !title || !String(title).trim()) {
        return res.status(400).json({ error: 'Title and category are required.' });
      }

      const nowIso = new Date().toISOString();
      const occurredDate = (occurred_at || nowIso).slice(0, 10);
      const txId = await getNextId(db, 'transactions', userId);

      const createdTx = {
        id: txId,
        user_id: userId,
        type,
        amount: numAmount,
        category: String(category),
        title: String(title).trim(),
        notes: String(notes || ''),
        occurred_at: occurredDate,
        status: 'posted',
        recurring_id: null,
        goal_id: null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      await db.collection('transactions').insertOne({ ...createdTx });

      await appendAuditLog(db, {
        userId,
        transactionId: txId,
        action: 'CREATE',
        afterState: createdTx,
        summary: `Logged ${type} "${createdTx.title}" (₹${numAmount.toFixed(2)}) in ${createdTx.category}`,
      });

      await updateHabitOnLog(db, occurredDate, new Date(), userId);
      const budgetCheck = await runDailyBudgetCheck(db, new Date(), { recordAudit: false, userId });

      res.status(201).json({
        transaction: createdTx,
        budgetCheck,
        snapshot: await getDashboardSnapshot(db, new Date(), userId),
      });
    })
  );

  app.patch(
    '/api/transactions/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const id = Number(req.params.id);
      const existing = await db.collection('transactions').findOne({ ...userFilter(userId), id }, { projection: { _id: 0 } });
      if (!existing) {
        return res.status(404).json({ error: 'Transaction not found.' });
      }
      if (existing.status === 'voided') {
        return res.status(400).json({ error: 'Voided transactions cannot be edited for ledger integrity.' });
      }

      const nextType = req.body.type ?? existing.type;
      const nextAmount = req.body.amount !== undefined ? Number(req.body.amount) : existing.amount;
      const nextCategory = req.body.category ?? existing.category;
      const nextTitle = req.body.title !== undefined ? String(req.body.title).trim() : existing.title;
      const nextNotes = req.body.notes !== undefined ? String(req.body.notes) : existing.notes;
      const nextDate = req.body.occurred_at ? String(req.body.occurred_at).slice(0, 10) : existing.occurred_at;

      if (!['income', 'expense'].includes(nextType) || !Number.isFinite(nextAmount) || nextAmount <= 0 || !nextTitle) {
        return res.status(400).json({ error: 'Invalid transaction update fields.' });
      }

      const nowIso = new Date().toISOString();
      await db.collection('transactions').updateOne(
        { ...userFilter(userId), id },
        {
          $set: {
            type: nextType,
            amount: nextAmount,
            category: nextCategory,
            title: nextTitle,
            notes: nextNotes,
            occurred_at: nextDate,
            updated_at: nowIso,
          },
        }
      );

      const updated = await db.collection('transactions').findOne({ ...userFilter(userId), id }, { projection: { _id: 0 } });
      await appendAuditLog(db, {
        userId,
        transactionId: id,
        action: 'UPDATE',
        beforeState: existing,
        afterState: updated,
        summary: `Updated #${id} "${updated.title}" (₹${existing.amount.toFixed(2)} -> ₹${updated.amount.toFixed(2)})`,
      });

      await runDailyBudgetCheck(db, new Date(), { recordAudit: false, userId });
      res.json({ transaction: updated, snapshot: await getDashboardSnapshot(db, new Date(), userId) });
    })
  );

  app.post(
    '/api/transactions/:id/void',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const id = Number(req.params.id);
      const existing = await db.collection('transactions').findOne({ ...userFilter(userId), id }, { projection: { _id: 0 } });
      if (!existing) {
        return res.status(404).json({ error: 'Transaction not found.' });
      }
      if (existing.status === 'voided') {
        return res.status(400).json({ error: 'Transaction is already voided.' });
      }

      const nowIso = new Date().toISOString();
      await db.collection('transactions').updateOne({ ...userFilter(userId), id }, { $set: { status: 'voided', updated_at: nowIso } });
      const voided = await db.collection('transactions').findOne({ ...userFilter(userId), id }, { projection: { _id: 0 } });

      await appendAuditLog(db, {
        userId,
        transactionId: id,
        action: 'VOID',
        beforeState: existing,
        afterState: voided,
        summary: `Voided #${id} "${existing.title}" (₹${existing.amount.toFixed(2)}) — preserved in audit trail`,
      });

      await runDailyBudgetCheck(db, new Date(), { recordAudit: false, userId });
      res.json({ transaction: voided, snapshot: await getDashboardSnapshot(db, new Date(), userId) });
    })
  );

  app.put(
    '/api/budget',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const current = await db.collection('budget_settings').findOne({ ...userFilter(userId), id: 1 }, { projection: { _id: 0 } });
      const daily_limit = Number(req.body.daily_limit ?? current.daily_limit);
      const weekly_limit = Number(req.body.weekly_limit ?? current.weekly_limit);
      const monthly_limit = Number(req.body.monthly_limit ?? current.monthly_limit);
      const warning_threshold_pct = Number(req.body.warning_threshold_pct ?? current.warning_threshold_pct);
      const alarm_threshold_pct = Number(req.body.alarm_threshold_pct ?? current.alarm_threshold_pct);
      const category_limits = req.body.category_limits ?? current.category_limits ?? {};

      if ([daily_limit, weekly_limit, monthly_limit].some((v) => !Number.isFinite(v) || v <= 0)) {
        return res.status(400).json({ error: 'Budget limits must be positive numbers.' });
      }

      const nowIso = new Date().toISOString();
      await db.collection('budget_settings').updateOne(
        { ...userFilter(userId), id: 1 },
        {
          $set: {
            daily_limit,
            weekly_limit,
            monthly_limit,
            warning_threshold_pct,
            alarm_threshold_pct,
            category_limits,
            updated_at: nowIso,
          },
        }
      );

      const checkResult = await runDailyBudgetCheck(db, new Date(), { recordAudit: true, userId });
      res.json({ checkResult, snapshot: await getDashboardSnapshot(db, new Date(), userId) });
    })
  );

  app.post(
    '/api/budget/daily-check',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const checkResult = await runDailyBudgetCheck(db, new Date(), { recordAudit: true, userId });
      res.json({ checkResult, snapshot: await getDashboardSnapshot(db, new Date(), userId) });
    })
  );

  app.post(
    '/api/alerts/:id/ack',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const id = Number(req.params.id);
      await db.collection('alerts').updateOne({ ...userFilter(userId), id }, { $set: { acknowledged: 1 } });
      res.json({ snapshot: await getDashboardSnapshot(db, new Date(), userId) });
    })
  );

  app.post(
    '/api/alerts/ack-all',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      await db.collection('alerts').updateMany(userFilter(userId), { $set: { acknowledged: 1 } });
      res.json({ snapshot: await getDashboardSnapshot(db, new Date(), userId) });
    })
  );

  app.post(
    '/api/recurring',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const { title, amount, category, cadence = 'monthly', next_due_date, alert_days_before = 3 } = req.body || {};
      const numAmount = Number(amount);
      if (!title || !Number.isFinite(numAmount) || numAmount <= 0 || !category || !next_due_date) {
        return res.status(400).json({ error: 'Title, positive amount, category, and next_due_date are required.' });
      }
      const nowIso = new Date().toISOString();
      const id = await getNextId(db, 'recurring_payments', userId);
      await db.collection('recurring_payments').insertOne({
        id,
        user_id: userId,
        title: String(title).trim(),
        amount: numAmount,
        category: String(category),
        cadence,
        next_due_date: String(next_due_date).slice(0, 10),
        alert_days_before: Number(alert_days_before),
        active: 1,
        last_paid_at: null,
        created_at: nowIso,
      });

      await runDailyBudgetCheck(db, new Date(), { recordAudit: false, userId });
      res.status(201).json({ snapshot: await getDashboardSnapshot(db, new Date(), userId) });
    })
  );

  app.post(
    '/api/recurring/:id/pay',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const id = Number(req.params.id);
      const item = await db.collection('recurring_payments').findOne({ ...userFilter(userId), id }, { projection: { _id: 0 } });
      if (!item) return res.status(404).json({ error: 'Recurring payment not found.' });

      const nowIso = new Date().toISOString();
      const todayStr = nowIso.slice(0, 10);
      const txId = await getNextId(db, 'transactions', userId);

      const createdTx = {
        id: txId,
        user_id: userId,
        type: 'expense',
        amount: item.amount,
        category: item.category,
        title: `${item.title} (Recurring)`,
        notes: `Scheduled ${item.cadence} bill payment`,
        occurred_at: todayStr,
        status: 'posted',
        recurring_id: id,
        goal_id: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      await db.collection('transactions').insertOne({ ...createdTx });

      const nextDue = advanceDateByCadence(item.next_due_date, item.cadence);
      await db
        .collection('recurring_payments')
        .updateOne({ ...userFilter(userId), id }, { $set: { next_due_date: nextDue, last_paid_at: nowIso } });

      await appendAuditLog(db, {
        userId,
        transactionId: txId,
        action: 'RECURRING_PAID',
        afterState: { transaction: createdTx, next_due_date: nextDue },
        summary: `Paid recurring "${item.title}" (₹${item.amount.toFixed(2)}); next due ${nextDue}`,
      });

      await updateHabitOnLog(db, todayStr, new Date(), userId);
      await runDailyBudgetCheck(db, new Date(), { recordAudit: false, userId });
      res.json({ snapshot: await getDashboardSnapshot(db, new Date(), userId) });
    })
  );

  app.post(
    '/api/goals',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const { name, target_amount, current_amount = 0, target_date = null, color = '#7098c8', icon = 'sparkles' } =
        req.body || {};
      const target = Number(target_amount);
      const current = Number(current_amount);
      if (!name || !Number.isFinite(target) || target <= 0 || !Number.isFinite(current) || current < 0) {
        return res.status(400).json({ error: 'Goal name and valid positive target amount are required.' });
      }
      const nowIso = new Date().toISOString();
      const id = await getNextId(db, 'savings_goals', userId);
      await db.collection('savings_goals').insertOne({
        id,
        user_id: userId,
        name: String(name).trim(),
        target_amount: target,
        current_amount: current,
        target_date: target_date ? String(target_date).slice(0, 10) : null,
        color,
        icon,
        created_at: nowIso,
        updated_at: nowIso,
      });

      await evaluateBadgesAndMilestones(db, new Date(), userId);
      res.status(201).json({ snapshot: await getDashboardSnapshot(db, new Date(), userId) });
    })
  );

  app.post(
    '/api/goals/:id/contribute',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const id = Number(req.params.id);
      const amount = Number(req.body?.amount);
      const goal = await db.collection('savings_goals').findOne({ ...userFilter(userId), id }, { projection: { _id: 0 } });
      if (!goal) return res.status(404).json({ error: 'Savings goal not found.' });
      if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ error: 'Contribution amount must be positive.' });
      }

      const nowIso = new Date().toISOString();
      const todayStr = nowIso.slice(0, 10);
      const nextAmount = goal.current_amount + amount;

      await db
        .collection('savings_goals')
        .updateOne({ ...userFilter(userId), id }, { $set: { current_amount: nextAmount, updated_at: nowIso } });

      const txId = await getNextId(db, 'transactions', userId);
      const createdTx = {
        id: txId,
        user_id: userId,
        type: 'expense',
        amount,
        category: 'Savings Transfer',
        title: `Contribution: ${goal.name}`,
        notes: `Allocated toward ${goal.name} savings fund`,
        occurred_at: todayStr,
        status: 'posted',
        recurring_id: null,
        goal_id: id,
        created_at: nowIso,
        updated_at: nowIso,
      };
      await db.collection('transactions').insertOne({ ...createdTx });

      await appendAuditLog(db, {
        userId,
        transactionId: txId,
        action: 'GOAL_CONTRIBUTION',
        beforeState: { goal_id: id, current_amount: goal.current_amount },
        afterState: { goal_id: id, current_amount: nextAmount, transaction: createdTx },
        summary: `Contributed ₹${amount.toFixed(2)} to "${goal.name}" (₹${nextAmount.toFixed(2)}/₹${goal.target_amount.toFixed(2)})`,
      });

      await updateHabitOnLog(db, todayStr, new Date(), userId);
      await evaluateBadgesAndMilestones(db, new Date(), userId);
      res.json({ snapshot: await getDashboardSnapshot(db, new Date(), userId) });
    })
  );

  app.patch(
    '/api/habits/preferences',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const { selected_avatar, selected_theme } = req.body || {};
      const current = await db.collection('habit_state').findOne({ ...userFilter(userId), id: 1 }, { projection: { _id: 0 } });
      const nextAvatar = selected_avatar || current?.selected_avatar || 'astral-seed';
      const nextTheme = selected_theme || current?.selected_theme || 'aurora-calm';
      await db
        .collection('habit_state')
        .updateOne(
          { ...userFilter(userId), id: 1 },
          { $set: { selected_avatar: nextAvatar, selected_theme: nextTheme, updated_at: new Date().toISOString() } }
        );
      res.json({ snapshot: await getDashboardSnapshot(db, new Date(), userId) });
    })
  );

  // Auto-Ingest Webhook for Google Pay / UPI Notifications (Authenticated Users Only)
  app.post(
    '/api/ingest/upi-notification',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.userId;
      const { text, title, amount: explicitAmount, category: explicitCategory, occurred_at } = req.body || {};
      const parsed = text ? parseUpiNotificationText(String(text)) : null;

      const finalAmount = Number(explicitAmount ?? parsed?.amount);
      const finalTitle = String(title || parsed?.merchantName || '').trim();
      const finalType = parsed?.type || 'expense';
      const finalCategory = String(explicitCategory || parsed?.category || 'Shopping');

      if (!finalTitle || !Number.isFinite(finalAmount) || finalAmount <= 0) {
        return res.status(400).json({ error: 'Could not extract merchant and positive amount from notification.' });
      }

      const nowIso = new Date().toISOString();
      const occurredDate = (occurred_at || nowIso).slice(0, 10);
      const txId = await getNextId(db, 'transactions', userId);

      const createdTx = {
        id: txId,
        user_id: userId,
        type: finalType,
        amount: finalAmount,
        category: finalCategory,
        title: finalTitle,
        notes: `Auto-synced via ${parsed?.paymentApp || 'UPI'} notification`,
        occurred_at: occurredDate,
        status: 'posted',
        recurring_id: null,
        goal_id: null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      await db.collection('transactions').insertOne({ ...createdTx });
      await appendAuditLog(db, {
        userId,
        transactionId: txId,
        action: 'CREATE',
        afterState: createdTx,
        summary: `Auto-ingested ${parsed?.paymentApp || 'UPI'} ${finalType} "${finalTitle}" (₹${finalAmount.toFixed(2)}) in ${finalCategory}`,
      });

      await updateHabitOnLog(db, occurredDate, new Date(), userId);
      const budgetCheck = await runDailyBudgetCheck(db, new Date(), { recordAudit: false, userId });

      res.status(201).json({
        parsed,
        transaction: createdTx,
        budgetCheck,
        snapshot: await getDashboardSnapshot(db, new Date(), userId),
      });
    })
  );

  app.get(
    '/api/india-news',
    asyncHandler(async (req, res) => {
      const forceRefresh = req.query.refresh === '1';
      const feed = await getIndiaEconomyFeed({ forceRefresh });
      const cat = typeof req.query.category === 'string' ? req.query.category.trim() : '';
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

      let articles = feed.articles;
      if (cat && cat !== 'All') {
        articles = articles.filter((a) => a.category === cat);
      }
      if (q) {
        articles = articles.filter(
          (a) =>
            a.title.toLowerCase().includes(q) ||
            a.summary.toLowerCase().includes(q) ||
            a.source.toLowerCase().includes(q)
        );
      }

      res.json({
        ...feed,
        articles,
        totalCount: feed.articles.length,
      });
    })
  );

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const distDir = path.resolve(__dirname, '..', 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message || 'Internal server error', ...(err.payload || {}) });
  });

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const PORT = Number(process.env.PORT || 3001);
  const { db } = await connectDatabase();
  await seedIfEmpty(db);
  await runDailyBudgetCheck(db, new Date(), { recordAudit: false });

  setInterval(() => {
    runDailyBudgetCheck(db, new Date(), { recordAudit: true }).catch((err) => {
      console.error('Scheduled daily budget check failed:', err);
    });
  }, 6 * 60 * 60 * 1000).unref();

  const app = createApp(db);
  app.listen(PORT, () => {
    console.log(`Lombard server listening on http://localhost:${PORT}`);
  });
}
