// Super Social AI — Node.js 20+ Telegram bot for Railway

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.SUPABASE_SECRET_KEY;
const ADMIN = String(process.env.ADMIN_TELEGRAM_ID || "");

if (!TOKEN || !URL || !KEY || !ADMIN) {
  console.error("Set TELEGRAM_BOT_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY and ADMIN_TELEGRAM_ID");
  process.exit(1);
}

const TG = `https://api.telegram.org/bot${TOKEN}`;
const DB = `${URL}/rest/v1`;
const states = new Map();
let offset = 0;

const wait = ms => new Promise(r => setTimeout(r, ms));

async function tg(method, body = {}) {
  const r = await fetch(`${TG}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const j = await r.json();
  if (!j.ok) throw Error(j.description || method);
  return j.result;
}

async function db(path, opt = {}) {
  const r = await fetch(`${DB}/${path}`, {
    ...opt,
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      ...(opt.headers || {})
    }
  });
  const t = await r.text();
  if (!r.ok) throw Error(`Supabase ${r.status}: ${t}`);
  return t ? JSON.parse(t) : null;
}

async function getUser(id) {
  const a = await db(`bot_users?telegram_id=eq.${id}&select=*&limit=1`);
  return a[0] || null;
}

async function userFor(from) {
  let u = await getUser(from.id);
  if (u) return u;

  const n = new Date();
  const e = new Date(Date.now() + 3 * 86400000);

  const a = await db("bot_users", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify([{
      telegram_id: from.id,
      username: from.username || "",
      full_name: [from.first_name, from.last_name].filter(Boolean).join(" "),
      plan: "free",
      trial_started_at: n.toISOString(),
      trial_ends_at: e.toISOString(),
      is_admin: String(from.id) === ADMIN
    }])
  });

  return a[0];
}

const trial = u =>
  !!u?.trial_ends_at && Date.parse(u.trial_ends_at) > Date.now();

const paid = u =>
  !!u?.paid_until && Date.parse(u.paid_until) > Date.now();

async function count(id) {
  return (await db(`social_accounts?user_id=eq.${id}&select=id`)).length;
}

async function setting(name) {
  const a = await db(
    `bot_settings?setting_name=eq.${name}&select=setting_value&limit=1`
  );
  return a[0]?.setting_value || "";
}

const kb = {
  keyboard: [
    [{ text: "👤 حساب من" }, { text: "➕ افزودن حساب" }],
    [{ text: "💳 خرید اشتراک" }, { text: "ℹ️ راهنما" }]
  ],
  resize_keyboard: true
};

const inline = rows => ({ inline_keyboard: rows });

async function send(id, text, reply_markup) {
  return tg("sendMessage", {
    chat_id: id,
    text,
    reply_markup,
    disable_web_page_preview: true
  });
}

async function home(id, u) {
  await send(
    id,
    `به Super Social AI خوش آمدید 🤖
وضعیت: ${paid(u) ? "اشتراک فعال" : trial(u) ? "دوره آزمایشی فعال" : "اشتراک فعال ندارید"}
حساب‌های ثبت‌شده: ${await count(u.id)}`,
    kb
  );
}

async function plans(id) {
  await send(
    id,
    "نوع اشتراک را انتخاب کنید:",
    inline([
      [{ text: "ماهانه", callback_data: "plan_monthly" }],
      [{ text: "سه‌ماهه", callback_data: "plan_quarterly" }],
      [{ text: "سالانه", callback_data: "plan_yearly" }]
    ])
  );
}

async function callback(q) {
  const chat = q.message.chat.id;
  const uid = String(q.from.id);
  const d = q.data || "";

  await tg("answerCallbackQuery", {
    callback_query_id: q.id
  });

  if (d.startsWith("plan_")) {
    states.set(String(chat), {
      type: "method",
      plan: d.slice(5)
    });

    return send(
      chat,
      "روش پرداخت را انتخاب کنید:",
      inline([
        [{ text: "USDT", callback_data: "method_usdt" }],
        [{ text: "Bitcoin", callback_data: "method_btc" }]
      ])
    );
  }

  if (d.startsWith("method_")) {
    const s = states.get(String(chat));
    if (!s) return send(chat, "خرید را دوباره آغاز کنید.");

    const m = d.endsWith("usdt") ? "USDT" : "BTC";
    const w = await setting(
      m === "USDT" ? "usdt_wallet" : "btc_wallet"
    );

    if (!w) {
      return send(chat, `آدرس کیف پول ${m} هنوز توسط مدیر تنظیم نشده است.`);
    }

    states.set(String(chat), {
      type: "txid",
      plan: s.plan,
      method: m
    });

    return send(
      chat,
      `طرح: ${s.plan}
روش: ${m}
آدرس کیف پول:
${w}
پس از پرداخت، TXID را بفرستید.`
    );
  }

  if (d.startsWith("approve_") || d.startsWith("reject_")) {
    if (uid !== ADMIN) {
      return send(chat, "فقط مدیر می‌تواند این کار را انجام دهد.");
    }

    const [act, id] = d.split("_");
    const a = await db(`payments?id=eq.${id}&select=*&limit=1`);
    const p = a[0];

    if (!p) return send(chat, "پرداخت پیدا نشد.");

    if (act === "reject") {
      await db(`payments?id=eq.${id}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ status: "rejected" })
      });

      return send(chat, "پرداخت رد شد.");
    }

    await db(`payments?id=eq.${id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status: "approved" })
    });

    const plan =
      (String(p.transaction_id).match(/PLAN:([a-z]+)/) || [])[1] ||
      "monthly";

    const months =
      plan === "yearly" ? 12 :
      plan === "quarterly" ? 3 : 1;

    const until = new Date(
      Date.now() + months * 30 * 86400000
    ).toISOString();

    await db(`bot_users?id=eq.${p.user_id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        plan,
        paid_until: until
      })
    });

    return send(chat, `پرداخت تأیید شد؛ اشتراک ${plan} فعال گردید.`);
  }
}

async function message(m) {
  const chat = m.chat.id;
  const t = (m.text || "").trim();
  const u = await userFor(m.from);
  const key = String(chat);
  const s = states.get(key);

  if (t === "/start" || t === "منوی اصلی") {
    return home(chat, u);
  }

  if (t === "👤 حساب من") {
    return send(
      chat,
      `نام: ${u.full_name || "—"}
شناسه: ${u.telegram_id}
طرح: ${u.plan || "free"}
وضعیت: ${paid(u) ? "اشتراک فعال" : trial(u) ? "آزمایشی" : "رایگان"}
تعداد حساب‌ها: ${await count(u.id)}`
    );
  }

  if (t === "💳 خرید اشتراک") {
    return plans(chat);
  }

  if (t === "ℹ️ راهنما") {
    return send(
      chat,
      "برای ثبت حساب اجتماعی «افزودن حساب» و برای خرید «خرید اشتراک» را انتخاب کنید.",
      kb
    );
  }

  if (t === "➕ افزودن حساب") {
    states.set(key, { type: "platform" });
    return send(
      chat,
      "نام شبکه اجتماعی را بفرستید (مثلاً Instagram یا YouTube)."
    );
  }

  if (s?.type === "platform") {
    states.set(key, {
      type: "account",
      platform: t
    });

    return send(chat, "نام کاربری یا نام حساب را بفرستید.");
  }

  if (s?.type === "account") {
    if (!paid(u) && await count(u.id) >= 2) {
      states.delete(key);
      return send(
        chat,
        "در طرح رایگان حداکثر دو حساب مجاز است. برای حساب بیشتر اشتراک بخرید."
      );
    }

    await db("social_accounts", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify([{
        user_id: u.id,
        platform: s.platform,
        account_name: t
      }])
    });

    states.delete(key);
    return send(chat, "حساب ثبت شد. ✅", kb);
  }

  if (s?.type === "txid") {
    const tx = t.replace(/\s/g, "");

    if (tx.length < 8 || tx.length > 200) {
      return send(chat, "TXID معتبر نیست؛ دوباره بفرستید.");
    }

    const packed =
      `PLAN:${s.plan};METHOD:${s.method};TXID:${tx}`;

    const a = await db("payments", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify([{
        user_id: u.id,
        payment_method: s.method,
        amount: 0,
        currency: s.method,
        transaction_id: packed,
        status: "pending"
      }])
    });

    states.delete(key);

    await send(
      chat,
      "درخواست پرداخت ثبت شد و پس از بررسی مدیر نتیجه اعلام می‌شود. ✅",
      kb
    );

    const p = a[0];

    return send(
      ADMIN,
      `پرداخت جدید
کاربر: ${u.telegram_id}
طرح: ${s.plan}
روش: ${s.method}
TXID: ${tx}`,
      inline([[
        { text: "تأیید", callback_data: `approve_${p.id}` },
        { text: "رد", callback_data: `reject_${p.id}` }
      ]])
    );
  }

  return send(chat, "از منوی زیر یک گزینه انتخاب کنید.", kb);
}

async function handle(u) {
  try {
    if (u.callback_query) {
      await callback(u.callback_query);
    } else if (u.message?.text) {
      await message(u.message);
    }
  } catch (e) {
    console.error("Update error:", e.message);

    const id =
      u.message?.chat?.id ||
      u.callback_query?.message?.chat?.id;

    if (id) {
      try {
        await send(
          id,
          "خطایی رخ داد. لطفاً بعداً دوباره تلاش کنید."
        );
      } catch {}
    }
  }
}

async function main() {
  console.log("Super Social AI is starting");

  await tg("deleteWebhook", {
    drop_pending_updates: false
  });

  for (;;) {
    try {
      const r = await fetch(
        `${TG}/getUpdates?timeout=50&offset=${offset}&allowed_updates=${encodeURIComponent('["message","callback_query"]')}`
      );

      const j = await r.json();
      if (!j.ok) throw Error(j.description);

      for (const u of j.result) {
        offset = u.update_id + 1;
        await handle(u);
      }
    } catch (e) {
      console.error("Polling:", e.message);
      await wait(5000);
    }
  }
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
