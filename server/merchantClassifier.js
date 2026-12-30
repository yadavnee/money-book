const MCC_MAP = {
  '5812': { category: 'Food & Dining', merchantType: 'Food & Restaurant Merchant' },
  '5814': { category: 'Food & Dining', merchantType: 'Fast Food / Cafe Merchant' },
  '5411': { category: 'Food & Dining', merchantType: 'Grocery & Provisions Merchant' },
  '5499': { category: 'Food & Dining', merchantType: 'Specialty Food Merchant' },
  '5311': { category: 'Shopping', merchantType: 'Department Store / Retail Merchant' },
  '5651': { category: 'Shopping', merchantType: 'Apparel & Lifestyle Merchant' },
  '5732': { category: 'Shopping', merchantType: 'Electronics Retail Merchant' },
  '5999': { category: 'Shopping', merchantType: 'Retail Shopping Merchant' },
  '4111': { category: 'Transport', merchantType: 'Transit & Commute Merchant' },
  '4121': { category: 'Transport', merchantType: 'Ride & Cab Merchant' },
  '5541': { category: 'Transport', merchantType: 'Fuel & EV Charging Station' },
  '4900': { category: 'Utilities', merchantType: 'Electric / Water / Gas Utility' },
  '4814': { category: 'Utilities', merchantType: 'Telecom & Fiber Internet' },
  '5912': { category: 'Health & Wellness', merchantType: 'Pharmacy & Medical Merchant' },
  '8011': { category: 'Health & Wellness', merchantType: 'Clinic & Healthcare Provider' },
  '7997': { category: 'Health & Wellness', merchantType: 'Fitness & Gym Club' },
  '7832': { category: 'Entertainment', merchantType: 'Cinema & Media Venue' },
  '7999': { category: 'Entertainment', merchantType: 'Recreation & Gaming Merchant' },
  '6513': { category: 'Housing & Bills', merchantType: 'Housing / Rent & Property' },
};

const KEYWORD_RULES = [
  {
    category: 'Food & Dining',
    merchantType: 'Food & Dining Merchant',
    keywords: ['cafe', 'coffee', 'chai', 'tea', 'bakery', 'bistro', 'restaurant', 'kitchen', 'food', 'zomato', 'swiggy', 'blinkit', 'zepto', 'grocery', 'mart', 'sweet', 'dine', 'pizza', 'burger', 'biryani'],
  },
  {
    category: 'Shopping',
    merchantType: 'Retail & Shopping Merchant',
    keywords: ['shop', 'store', 'fashion', 'zudio', 'mall', 'amazon', 'flipkart', 'myntra', 'retail', 'apparel', 'electronics', 'studio', 'lifestyle', 'market', 'traders', 'emporium'],
  },
  {
    category: 'Transport',
    merchantType: 'Transport & Transit Merchant',
    keywords: ['metro', 'uber', 'ola', 'rapido', 'rail', 'irctc', 'fuel', 'petrol', 'shell', 'parking', 'toll', 'fastag', 'cab', 'airlines', 'transit', 'ev'],
  },
  {
    category: 'Utilities',
    merchantType: 'Utilities & Telecom Merchant',
    keywords: ['airtel', 'jio', 'fiber', 'broadband', 'electric', 'power', 'bescom', 'water', 'gas', 'bill', 'recharge', 'internet', 'cloud'],
  },
  {
    category: 'Health & Wellness',
    merchantType: 'Health & Pharmacy Merchant',
    keywords: ['pharmacy', 'medical', 'apollo', 'pharmeasy', 'clinic', 'hospital', 'gym', 'fitness', 'wellness', 'dental', 'medplus'],
  },
  {
    category: 'Entertainment',
    merchantType: 'Entertainment & Media Merchant',
    keywords: ['cinema', 'pvr', 'inox', 'bookmyshow', 'spotify', 'netflix', 'game', 'steam', 'arcade', 'concert', 'audio', 'music'],
  },
  {
    category: 'Housing & Bills',
    merchantType: 'Housing & Property Merchant',
    keywords: ['rent', 'landlord', 'apartment', 'housing', 'maintenance', 'society', 'lease', 'nobroker'],
  },
];

function parseUpiOrRaw(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    return { isUpi: false, raw: '' };
  }

  if (trimmed.toLowerCase().startsWith('upi://')) {
    try {
      const normalized = trimmed.replace(/^upi:\/\/pay\??/i, 'https://upi.local/?');
      const url = new URL(normalized);
      return {
        isUpi: true,
        vpa: url.searchParams.get('pa') || '',
        payeeName: url.searchParams.get('pn') || '',
        amount: url.searchParams.get('am') ? Number(url.searchParams.get('am')) : null,
        mcc: url.searchParams.get('mc') || '',
        note: url.searchParams.get('tn') || '',
        raw: trimmed,
      };
    } catch {
      return { isUpi: false, raw: trimmed };
    }
  }

  return { isUpi: false, raw: trimmed };
}

export function analyzeScannedMerchant(rawPayload) {
  const parsed = parseUpiOrRaw(rawPayload);
  const searchCorpus = [parsed.payeeName, parsed.vpa, parsed.note, parsed.raw].filter(Boolean).join(' ').toLowerCase();

  let category = 'Shopping';
  let merchantType = 'General Retail Merchant';
  let confidence = 0.62;
  let reason = 'Classified from merchant text';

  if (parsed.mcc && MCC_MAP[parsed.mcc]) {
    category = MCC_MAP[parsed.mcc].category;
    merchantType = MCC_MAP[parsed.mcc].merchantType;
    confidence = 0.96;
    reason = `Matched Merchant Category Code (MCC ${parsed.mcc})`;
  } else {
    for (const rule of KEYWORD_RULES) {
      const matched = rule.keywords.find((kw) => searchCorpus.includes(kw));
      if (matched) {
        category = rule.category;
        merchantType = rule.merchantType;
        confidence = 0.89;
        reason = `Matched merchant keyword "${matched}"`;
        break;
      }
    }
  }

  const merchantName =
    parsed.payeeName?.trim() ||
    (parsed.vpa ? parsed.vpa.split('@')[0].replace(/[._-]+/g, ' ') : '') ||
    parsed.raw.slice(0, 48);

  return {
    merchantName: merchantName || 'Scanned Merchant',
    vpa: parsed.vpa || null,
    mcc: parsed.mcc || null,
    amount: Number.isFinite(parsed.amount) && parsed.amount > 0 ? parsed.amount : null,
    note: parsed.note || '',
    category,
    merchantType,
    confidence,
    reason,
    isUpi: parsed.isUpi,
  };
}

export function parseUpiNotificationText(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;

  // Match currency amounts like ₹240.00, Rs. 899, INR 1,450.00, $24.50
  const amtMatch = raw.match(/(?:₹|rs\.?|inr|\$)\s*([0-9,]+(?:\.[0-9]{1,2})?)/i);
  const amount = amtMatch ? Number(amtMatch[1].replace(/,/g, '')) : null;

  // Match payee after "to <merchant>" or "at <merchant>" or "UPI/<merchant>"
  const toMatch =
    raw.match(/(?:\bto\b|\bat\b)\s+([A-Za-z0-9 &._'-]{2,48}?)(?=\s+(?:via|using|on|from|for|ref|upi|$)|[.;,]|$)/i) ||
    raw.match(/UPI\/([A-Za-z0-9 &._'-]{2,48}?)(?=[/;,.]|$)/i);

  const merchantCandidate = toMatch ? toMatch[1].trim() : raw.slice(0, 40);
  const classified = analyzeScannedMerchant(merchantCandidate);

  const isIncome = /\bcredited\b|\breceived\b|\brefund\b/i.test(raw);
  const appMatch = raw.match(/\b(google pay|gpay|phonepe|paytm|bhim|upi)\b/i);

  return {
    type: isIncome ? 'income' : 'expense',
    amount: Number.isFinite(amount) && amount > 0 ? amount : null,
    merchantName: classified.merchantName,
    category: isIncome ? 'Freelance & Yield' : classified.category,
    merchantType: classified.merchantType,
    paymentApp: appMatch ? appMatch[1] : 'UPI',
    reason: classified.reason,
  };
}
