// Super Social AI - Node.js 20+
// Telegram Bot for Railway + Supabase

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.SUPABASE_SECRET_KEY;
const ADMIN = String(process.env.ADMIN_TELEGRAM_ID || "");

if (!TOKEN || !URL || !KEY || !ADMIN) {
  console.error("Missing required environment variables.");
  process.exit(1);
}

const TG = `https://api.telegram.org/bot${TOKEN}`;
const DB = `${URL}/rest/v1`;

const states = new Map();
let offset = 0;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function tg(method, body = {}) {
  const r = await fetch(`${TG}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  const j = await r.json();

  if (!j.ok) {
    throw Error(j.description || method);
  }

  return j.result;
}

async function db(path, options = {}) {
  const r = await fetch(`${DB}/${path}`, {
    ...options,
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  const text = await r.text();

  if (!r.ok) {
    throw Error(`Supabase ${r.status}: ${text}`);
  }

  return text ? JSON.parse(text) : null;
}

// ---------------- USERS ----------------

async function getUser(id) {
  const rows = await db(
    `bot_users?telegram_id=eq.${id}&select=*&limit=1`
  );

  return rows[0] || null;
}

async function userFor(from) {
  let user = await getUser(from.id);

  if (user) return user;

  const now = new Date();
  const end = new Date(Date.now() + 3 * 86400000);

  const rows = await db("bot_users", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify([{
      telegram_id: from.id,
      username: from.username || "",
      full_name: [
        from.first_name,
        from.last_name
      ].filter(Boolean).join(" "),
      plan: "free",
      trial_started_at: now.toISOString(),
      trial_ends_at: end.toISOString(),
      is_admin: String(from.id) === ADMIN
    }])
  });

  return rows[0];
}

function trial(user) {
  return !!user?.trial_ends_at &&
    Date.parse(user.trial_ends_at) > Date.now();
}

function paid(user) {
  return !!user?.paid_until &&
    Date.parse(user.paid_until) > Date.now();
}

async function countAccounts(userId) {
  const rows = await db(
    `social_accounts?user_id=eq.${userId}&select=id`
  );

  return rows.length;
}

// ---------------- SETTINGS ----------------

async function getSetting(name) {
  const rows = await db(
    `bot_settings?key=eq.${encodeURIComponent(name)}&select=value&limit=1`
  );

  return rows[0]?.value || "";
}

async function saveSetting(name, value) {
  const filter = `key=eq.${encodeURIComponent(name)}`;

  const rows = await db(
    `bot_settings?${filter}&select=key`
  );

  if (rows.length) {
    await db(`bot_settings?${filter}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ value: String(value) })
    });
  } else {
    await db("bot_settings", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        key: name,
        value: String(value)
      })
    });
  }
}

async function getPrice(plan, currency) {
  return getSetting(`price_${plan}_${currency}`);
}

// ---------------- KEYBOARDS ----------------

const userKeyboard = {
  keyboard: [
    [
      { text: "👤 حساب من" },
      { text: "➕ افزودن حساب" }
    ],
    [
      { text: "💳 خرید اشتراک" },
      { text: "ℹ️ راهنما" }
    ]
  ],
  resize_keyboard: true
};

const adminKeyboard = {
  keyboard: [
    [
      { text: "💵 تنظیم قیمت‌ها" },
      { text: "💰 کیف پول‌ها" }
    ],
    [
      { text: "📋 پرداخت‌های در انتظار" },
      { text: "👥 تعداد کاربران" }
    ],
    [
      { text: "🏠 منوی اصلی" }
    ]
  ],
  resize_keyboard: true
};

const inline = rows => ({
  inline_keyboard: rows
});

async function send(chat, text, replyMarkup) {
  return tg("sendMessage", {
    chat_id: chat,
    text,
    reply_markup: replyMarkup,
    disable_web_page_preview: true
  });
}

// ---------------- MAIN MENUS ----------------

async function home(chat, user) {
  const total = await countAccounts(user.id);

  const status = paid(user)
    ? "اشتراک فعال"
    : trial(user)
      ? "دوره آزمایشی فعال"
      : "اشتراک فعال ندارید";

  const keyboard = String(user.telegram_id) === ADMIN
    ? adminKeyboard
    : userKeyboard;

  return send(
    chat,
    `به Super Social AI خوش آمدید 🤖

وضعیت: ${status}
تعداد حساب‌های ثبت‌شده: ${total}

از منوی زیر انتخاب کنید.`,
    keyboard
  );
}

async function showPlans(chat) {
  const plans = [
    ["monthly", "ماهانه"],
    ["quarterly", "سه‌ماهه"],
    ["yearly", "سالانه"]
  ];

  const rows = [];

  for (const [plan, title] of plans) {
    const usdt = await getPrice(plan, "USDT");
    const btc = await getPrice(plan, "BTC");

    rows.push([{
      text: `${title} | USDT: ${usdt || "تنظیم نشده"} | BTC: ${btc || "تنظیم نشده"}`,
      callback_data: `plan_${plan}`
    }]);
  }

  return send(
    chat,
    "نوع اشتراک را انتخاب کنید:",
    inline(rows)
  );
}

// ---------------- ADMIN PANEL ----------------

async function adminPanel(chat) {
  return send(
    chat,
    `پنل مدیریت Super Social AI 🛠

از منوی زیر استفاده کنید.

در این بخش می‌توانید:
- آدرس کیف پول‌ها را تنظیم کنید.
- قیمت اشتراک‌ها را تغییر دهید.
- پرداخت‌های کاربران را بررسی کنید.
- تعداد کاربران را ببینید.`,
    adminKeyboard
  );
}

async function showWalletMenu(chat) {
  return send(
    chat,
    "کدام کیف پول را می‌خواهید تنظیم کنید؟",
    inline([
      [{
        text: "USDT - TRC20",
        callback_data: "wallet_usdt"
      }],
      [{
        text: "Bitcoin",
        callback_data: "wallet_btc"
      }]
    ])
  );
}

async function showPriceMenu(chat) {
  return send(
    chat,
    "برای کدام اشتراک قیمت تعیین می‌کنید؟",
    inline([
      [{
        text: "ماهانه",
        callback_data: "price_monthly"
      }],
      [{
        text: "سه‌ماهه",
        callback_data: "price_quarterly"
      }],
      [{
        text: "سالانه",
        callback_data: "price_yearly"
      }]
    ])
  );
}

async function showCurrencyMenu(chat, plan) {
  return send(
    chat,
    "ارز مورد نظر را انتخاب کنید:",
    inline([
      [{
        text: "USDT",
        callback_data: `currency_${plan}_USDT`
      }],
      [{
        text: "BTC",
        callback_data: `currency_${plan}_BTC`
      }]
    ])
  );
}

async function showPendingPayments(chat) {
  const rows = await db(
    "payments?status=eq.pending&select=id,user_id,payment_method,amount,currency,transaction_id&order=id.desc&limit=20"
  );

  if (!rows.length) {
    return send(chat, "پرداخت در انتظار بررسی وجود ندارد.");
  }

  for (const p of rows) {
    const tx = String(p.transaction_id || "");
    const plan = (tx.match(/PLAN:([a-z]+)/) || [])[1] || "نامشخص";
    const hash = (tx.match(/TXID:([^;]+)/) || [])[1] || tx;

    await send(
      chat,
      `پرداخت در انتظار بررسی

شناسه پرداخت: ${p.id}
شناسه کاربر: ${p.user_id}
طرح: ${plan}
روش پرداخت: ${p.payment_method}
مبلغ: ${p.amount} ${p.currency}
TXID: ${hash}`,
      inline([[
        {
          text: "تأیید پرداخت",
          callback_data: `approve_${p.id}`
        },
        {
          text: "رد پرداخت",
          callback_data: `reject_${p.id}`
        }
      ]])
    );
  }
}

// ---------------- CALLBACKS ----------------

async function callback(q) {
  const chat = q.message.chat.id;
  const uid = String(q.from.id);
  const data = q.data || "";

  await tg("answerCallbackQuery", {
    callback_query_id: q.id
  });

  // User selects subscription

  if (data.startsWith("plan_")) {
    const plan = data.slice(5);

    states.set(String(chat), {
      type: "payment_method",
      plan
    });

    return send(
      chat,
      "روش پرداخت را انتخاب کنید:",
      inline([
        [{
          text: "USDT",
          callback_data: "method_USDT"
        }],
        [{
          text: "Bitcoin",
          callback_data: "method_BTC"
        }]
      ])
    );
  }

  // User selects payment currency

  if (data.startsWith("method_")) {
    const state = states.get(String(chat));

    if (!state || state.type !== "payment_method") {
      return send(chat, "لطفاً خرید اشتراک را دوباره آغاز کنید.");
    }

    const currency = data.slice(7);

    const wallet = await getSetting(
      currency === "USDT" ? "usdt_wallet" : "btc_wallet"
    );

    const price = await getPrice(state.plan, currency);

    if (!wallet) {
      return send(
        chat,
        `آدرس کیف پول ${currency} هنوز توسط مدیر تنظیم نشده است.`
      );
    }

    if (!price) {
      return send(
        chat,
        `قیمت اشتراک ${state.plan} برای ${currency} هنوز تنظیم نشده است.`
      );
    }

    states.set(String(chat), {
      type: "txid",
      plan: state.plan,
      currency,
      price
    });

    return send(
      chat,
      `طرح: ${state.plan}
مبلغ پرداخت: ${price} ${currency}

آدرس کیف پول:
${wallet}

پس از پرداخت، شناسه تراکنش (TXID) را ارسال کنید.`
    );
  }

  // Admin wallet selection

  if (data.startsWith("wallet_")) {
    if (uid !== ADMIN) {
      return send(chat, "فقط مدیر اجازه این کار را دارد.");
    }

    const currency = data.slice(7);

    states.set(String(chat), {
      type: "wallet",
      currency
    });

    return send(
      chat,
      currency === "usdt"
        ? "آدرس کیف پول USDT روی شبکه TRC20 را ارسال کنید."
        : "آدرس کیف پول Bitcoin را ارسال کنید."
    );
  }

  // Admin price selection

  if (data.startsWith("price_")) {
    if (uid !== ADMIN) {
      return send(chat, "فقط مدیر اجازه این کار را دارد.");
    }

    const plan = data.slice(6);

    return showCurrencyMenu(chat, plan);
  }

  if (data.startsWith("currency_")) {
    if (uid !== ADMIN) {
      return send(chat, "فقط مدیر اجازه این کار را دارد.");
    }

    const parts = data.split("_");
    const plan = parts[1];
    const currency = parts[2];

    states.set(String(chat), {
      type: "price",
      plan,
      currency
    });

    return send(
      chat,
      `قیمت اشتراک ${plan} را به ${currency} ارسال کنید.

فقط عدد وارد کنید.`
    );
  }

  // Admin approves or rejects payments

  if (data.startsWith("approve_") || data.startsWith("reject_")) {
    if (uid !== ADMIN) {
      return send(chat, "فقط مدیر می‌تواند این کار را انجام دهد.");
    }

    const [action, paymentId] = data.split("_");

    const rows = await db(
      `payments?id=eq.${encodeURIComponent(paymentId)}&select=*&limit=1`
    );

    const payment = rows[0];

    if (!payment) {
      return send(chat, "پرداخت پیدا نشد.");
    }

    if (payment.status !== "pending") {
      return send(chat, "این پرداخت قبلاً بررسی شده است.");
    }

    if (action === "reject") {
      await db(`payments?id=eq.${encodeURIComponent(paymentId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "rejected"
        })
      });

      return send(chat, "پرداخت رد شد.");
    }

    const packed = String(payment.transaction_id || "");
    const plan = (packed.match(/PLAN:([a-z]+)/) || [])[1];

    if (!["monthly", "quarterly", "yearly"].includes(plan)) {
      return send(chat, "نوع اشتراک در اطلاعات پرداخت معتبر نیست.");
    }

    const months =
      plan === "yearly" ? 12 :
      plan === "quarterly" ? 3 : 1;

    const until = new Date(
      Date.now() + months * 30 * 86400000
    ).toISOString();

    await db(`payments?id=eq.${encodeURIComponent(paymentId)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "approved"
      })
    });

    await db(`bot_users?id=eq.${payment.user_id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        plan: "paid",
        paid_until: until
      })
    });

    return send(
      chat,
      `پرداخت تأیید شد. ✅

اشتراک ${plan} فعال گردید.
کاربر: ${payment.user_id}`
    );
  }
}

// ---------------- MESSAGES ----------------

async function message(m) {
  const chat = m.chat.id;
  const text = (m.text || "").trim();
  const user = await userFor(m.from);
  const key = String(chat);
  const state = states.get(key);
  const isAdmin = String(m.from.id) === ADMIN;

  if (text === "/start" || text === "🏠 منوی اصلی" || text === "منوی اصلی") {
    states.delete(key);
    return home(chat, user);
  }

  if (text === "/admin" || text === "پنل مدیریت") {
    if (!isAdmin) {
      return send(chat, "شما اجازه دسترسی به پنل مدیریت را ندارید.");
    }

    states.delete(key);
    return adminPanel(chat);
  }

  // Admin menu

  if (isAdmin && text === "💵 تنظیم قیمت‌ها") {
    states.delete(key);
    return showPriceMenu(chat);
  }

  if (isAdmin && text === "💰 کیف پول‌ها") {
    states.delete(key);
    return showWalletMenu(chat);
  }

  if (isAdmin && text === "📋 پرداخت‌های در انتظار") {
    states.delete(key);
    return showPendingPayments(chat);
  }

  if (isAdmin && text === "👥 تعداد کاربران") {
    const rows = await db("bot_users?select=id");
    return send(chat, `تعداد کاربران ثبت‌شده: ${rows.length}`);
  }

  // Admin saves wallet address

  if (state?.type === "wallet" && isAdmin) {
    const address = text.replace(/\s/g, "");

    if (state.currency === "usdt") {
      if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) {
        return send(
          chat,
          "آدرس واردشده شبیه آدرس معتبر TRC20 نیست. دوباره بررسی کنید."
        );
      }

      await saveSetting("usdt_wallet", address);
    } else {
      if (address.length < 20 || address.length > 120) {
        return send(chat, "آدرس Bitcoin معتبر به نظر نمی‌رسد.");
      }

      await saveSetting("btc_wallet", address);
    }

    states.delete(key);

    return send(chat, "آدرس کیف پول با موفقیت ذخیره شد. ✅", adminKeyboard);
  }

  // Admin saves subscription price

  if (state?.type === "price" && isAdmin) {
    const amount = Number(text);

    if (!Number.isFinite(amount) || amount <= 0) {
      return send(chat, "لطفاً یک مبلغ عددی معتبر وارد کنید.");
    }

    await saveSetting(
      `price_${state.plan}_${state.currency}`,
      amount
    );

    states.delete(key);

    return send(
      chat,
      `قیمت ذخیره شد. ✅

طرح: ${state.plan}
قیمت: ${amount} ${state.currency}`,
      adminKeyboard
    );
  }

  // User account information

  if (text === "👤 حساب من") {
    return send(
      chat,
      `نام: ${user.full_name || "—"}
شناسه تلگرام: ${user.telegram_id}
طرح: ${user.plan || "free"}
وضعیت: ${
        paid(user) ? "اشتراک فعال" :
        trial(user) ? "دوره آزمایشی" : "رایگان"
      }
تعداد حساب‌ها: ${await countAccounts(user.id)}`
    );
  }

  // Subscription

  if (text === "💳 خرید اشتراک") {
    states.delete(key);
    return showPlans(chat);
  }

  // Help

  if (text === "ℹ️ راهنما") {
    return send(
      chat,
      `راهنمای Super Social AI 🤖

برای دیدن حساب خود گزینه «حساب من» را انتخاب کنید.

برای ثبت حساب اجتماعی گزینه «افزودن حساب» را انتخاب کنید.

برای خرید اشتراک گزینه «خرید اشتراک» را انتخاب کنید.

دوره آزمایشی سه روزه است.`
    );
  }

  // Add social account

  if (text === "➕ افزودن حساب") {
    states.set(key, {
      type: "platform"
    });

    return send(
      chat,
      "نام شبکه اجتماعی را بفرستید. مثال: Instagram یا YouTube"
    );
  }

  if (state?.type === "platform") {
    if (text.length < 2 || text.length > 50) {
      return send(chat, "نام شبکه اجتماعی معتبر نیست.");
    }

    states.set(key, {
      type: "account",
      platform: text
    });

    return send(chat, "نام کاربری یا نام حساب را ارسال کنید.");
  }

  if (state?.type === "account") {
    if (!paid(user) && await countAccounts(user.id) >= 2) {
      states.delete(key);

      return send(
        chat,
        "در طرح رایگان حداکثر دو حساب مجاز است. برای حساب بیشتر اشتراک بخرید.",
        userKeyboard
      );
    }

    await db("social_accounts", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify([{
        user_id: user.id,
        platform: state.platform,
        account_name: text
      }])
    });

    states.delete(key);

    return send(chat, "حساب با موفقیت ثبت شد. ✅", userKeyboard);
  }

  // User submits transaction ID

  if (state?.type === "txid") {
    const tx = text.replace(/\s/g, "");

    if (tx.length < 8 || tx.length > 200) {
      return send(chat, "TXID معتبر نیست؛ دوباره ارسال کنید.");
    }

    const packed =
      `PLAN:${state.plan};METHOD:${state.currency};TXID:${tx}`;

    const rows = await db("payments", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify([{
        user_id: user.id,
        payment_method: state.currency,
        amount: Number(state.price),
        currency: state.currency,
        transaction_id: packed,
        status: "pending"
      }])
    });

    states.delete(key);

    const payment = rows[0];

    await send(
      chat,
      "درخواست پرداخت شما ثبت شد. ✅\nپس از بررسی مدیر، نتیجه اعلام می‌شود.",
      userKeyboard
    );

    return send(
      ADMIN,
      `پرداخت جدید 💳

کاربر: ${user.telegram_id}
شناسه پرداخت: ${payment.id}
طرح: ${state.plan}
روش: ${state.currency}
مبلغ: ${state.price} ${state.currency}
TXID: ${tx}`,
      inline([[
        {
          text: "تأیید",
          callback_data: `approve_${payment.id}`
        },
        {
          text: "رد",
          callback_data: `reject_${payment.id}`
        }
      ]])
    );
  }

  return send(
    chat,
    "لطفاً یکی از گزینه‌های منو را انتخاب کنید.",
    isAdmin ? adminKeyboard : userKeyboard
  );
}

// ---------------- ERROR HANDLING ----------------

async function handle(update) {
  try {
    if (update.callback_query) {
      await callback(update.callback_query);
    } else if (update.message?.text) {
      await message(update.message);
    }
  } catch (error) {
    console.error("Update error:", error.message);

    const chat =
      update.message?.chat?.id ||
      update.callback_query?.message?.chat?.id;

    if (chat) {
      try {
        await send(
          chat,
          "خطایی رخ داد. لطفاً بعداً دوباره تلاش کنید."
        );
      } catch {}
    }
  }
}

// ---------------- START BOT ----------------

async function main() {
  console.log("Super Social AI is starting...");

  await tg("deleteWebhook", {
    drop_pending_updates: false
  });

  while (true) {
    try {
      const response = await fetch(
        `${TG}/getUpdates?timeout=50&offset=${offset}&allowed_updates=${encodeURIComponent('["message","callback_query"]')}`
      );

      const result = await response.json();

      if (!result.ok) {
        throw Error(result.description);
      }

      for (const update of result.result) {
        offset = update.update_id + 1;
        await handle(update);
      }
    } catch (error) {
      console.error("Polling error:", error.message);
      await wait(5000);
    }
  }
}

main().catch(error => {
  console.error("Fatal error:", error);
  process.exit(1);
});
