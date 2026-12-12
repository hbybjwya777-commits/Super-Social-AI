require("dotenv").config();
const { Telegraf, Markup } = require("telegraf");
const { createClient } = require("@supabase/supabase-js");
const WebSocket = require("ws");

const required = ["BOT_TOKEN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "ADMIN_TELEGRAM_ID"];
for (const k of required) if (!process.env[k]) console.error(`Missing environment variable: ${k}`);

const bot = new Telegraf(process.env.BOT_TOKEN);

const db = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: { persistSession: false },
    realtime: { transport: WebSocket }
  }
);
const ADMIN_ID = String(process.env.ADMIN_TELEGRAM_ID || "");
const sessions = new Map();

const TXT = {
  fa: {
    welcome: "به سوپر سوشیال AI خوش آمدید 🌟\nیک گزینه را انتخاب کنید:",
    language: "زبان را انتخاب کنید:",
    social: "شبکه اجتماعی را انتخاب کنید:",
    ai: "بخش هوش مصنوعی:",
    sub: "اشتراک شما:",
    trial: "دوره آزمایشی سه‌روزه برای حساب شما فعال شد.",
    join: "برای استفاده، ابتدا در کانال‌های زیر عضو شوید و سپس «بررسی عضویت» را بزنید.",
    support: "پیام خود را برای پشتیبانی بفرستید.",
    market: "بازار خرید و فروش حساب‌های شبکه‌های اجتماعی",
    admin: "پنل مدیریت",
    back: "⬅️ بازگشت",
    unknown: "درخواست نامعتبر است. از منوی اصلی استفاده کنید."
  },
  en: {
    welcome: "Welcome to Super Social AI 🌟\nChoose an option:",
    language: "Choose your language:",
    social: "Choose a social platform:",
    ai: "AI tools:",
    sub: "Your subscription:",
    trial: "Your 3-day free trial has been activated.",
    join: "Join the channels below, then tap “Check membership”.",
    support: "Send your support message.",
    market: "Social account marketplace",
    admin: "Admin panel",
    back: "⬅️ Back",
    unknown: "Invalid request. Please use the main menu."
  }
};
const platforms = ["Instagram", "YouTube", "TikTok", "Facebook"];

function lang(ctx) { return ctx.session?.lang || sessions.get(String(ctx.from.id))?.lang || "fa"; }
function t(ctx, key) { return TXT[lang(ctx)][key] || key; }
function isAdmin(ctx) { return String(ctx.from.id) === ADMIN_ID; }
function setSession(id, data) {
  const old = sessions.get(String(id)) || {};
  sessions.set(String(id), { ...old, ...data });
}
function menu(ctx) {
  const fa = lang(ctx) === "fa";
  const rows = fa
    ? [["🌐 شبکه‌های اجتماعی", "🤖 هوش مصنوعی"], ["💳 اشتراک و پرداخت", "🛍 بازار حساب‌ها"], ["🗓 انتشار زمان‌بندی‌شده", "🆘 پشتیبانی"], ["🌍 تغییر زبان"]]
    : [["🌐 Social accounts", "🤖 AI tools"], ["💳 Subscription & payment", "🛍 Marketplace"], ["🗓 Scheduled publishing", "🆘 Support"], ["🌍 Change language"]];
  if (isAdmin(ctx)) rows.push(["🛠 مدیریت"]);
  return Markup.keyboard(rows).resize();
}
async function sendHome(ctx) {
  await ctx.reply(t(ctx, "welcome"), menu(ctx));
}
async function getUser(id) {
  const { data, error } = await db.from("ssa_users").select("*").eq("telegram_id", String(id)).maybeSingle();
  if (error) throw error;
  return data;
}
async function saveUser(ctx) {
  const id = String(ctx.from.id);
  let user = await getUser(id);
  if (!user) {
    const now = new Date();
    const end = new Date(now.getTime() + 3 * 86400000);
    const { data, error } = await db.from("ssa_users").insert({
      telegram_id: id,
      username: ctx.from.username || null,
      first_name: ctx.from.first_name || null,
      language: lang(ctx)
    }).select("*").single();
    if (error) throw error;
    user = data;
    await db.from("ssa_subscriptions").insert({
      user_id: user.id, plan: "trial", status: "active",
      start_date: now.toISOString(), end_date: end.toISOString()
    });
    await ctx.reply(t(ctx, "trial"));
  } else {
    await db.from("ssa_users").update({
      username: ctx.from.username || null,
      first_name: ctx.from.first_name || null
    }).eq("telegram_id", id);
  }
  return user;
}
async function activeSubscription(userId) {
  const { data, error } = await db.from("ssa_subscriptions").select("*")
    .eq("user_id", userId).eq("status", "active").order("end_date", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data && new Date(data.end_date) > new Date() ? data : null;
}
async function activeChannels() {
  const { data, error } = await db.from("ssa_channels").select("channel_id,channel_name,channel_url,is_active").eq("is_active", true);
  if (error) throw error;
  return data || [];
}
async function joinedRequired(ctx) {
  const channels = await activeChannels();
  for (const c of channels) {
    try {
      const m = await ctx.telegram.getChatMember(c.channel_id, ctx.from.id);
      if (!["creator", "administrator", "member"].includes(m.status)) return false;
    } catch { return false; }
  }
  return true;
}
async function gate(ctx) {
  if (isAdmin(ctx)) return true;
  const channels = await activeChannels();
  if (channels.length && !(await joinedRequired(ctx))) {
    const buttons = channels.map(c => [Markup.button.url(c.channel_name || c.channel_id, c.channel_url)]);
    buttons.push([Markup.button.callback("✅ بررسی عضویت", "check_join")]);
    await ctx.reply(t(ctx, "join"), Markup.inlineKeyboard(buttons));
    return false;
  }
  return true;
}
async function requireSub(ctx) {
  const user = await getUser(String(ctx.from.id));
  if (!user) return false;
  const sub = await activeSubscription(user.id);
  if (!sub) {
    await ctx.reply(lang(ctx)==="fa" ? "اشتراک فعال ندارید. از بخش «اشتراک و پرداخت» اقدام کنید." : "No active subscription. Open Subscription & payment.");
    return false;
  }
  return true;
}
async function notifyAdmin(text) {
  if (ADMIN_ID) await bot.telegram.sendMessage(ADMIN_ID, text).catch(()=>{});
}
async function aiText(prompt, language) {
  const key = process.env.AI_API_KEY;
  const endpoint = process.env.AI_API_URL || "https://api.openai.com/v1/chat/completions";
  const model = process.env.AI_MODEL || "gpt-4o-mini";
  if (!key) throw new Error("AI_API_KEY تنظیم نشده است.");
  const r = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages: [
      { role: "system", content: `You are a helpful social media marketing assistant. Reply in ${language === "fa" ? "Persian" : "English"}.` },
      { role: "user", content: prompt }
    ], temperature: 0.7 })
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || "AI provider error");
  return j.choices?.[0]?.message?.content || "پاسخی دریافت نشد.";
}

bot.use(async (ctx, next) => {
  if (ctx.from) {
    const s = sessions.get(String(ctx.from.id)) || {};
    ctx.session = s;
  }
  await next();
});

bot.start(async ctx => {
  try {
    setSession(ctx.from.id, { lang: "fa" });
    ctx.session = sessions.get(String(ctx.from.id));
    await saveUser(ctx);
    if (!(await gate(ctx))) return;
    await sendHome(ctx);
  } catch (e) { console.error(e); await ctx.reply("خطا در اتصال به پایگاه داده. تنظیمات Supabase را بررسی کنید."); }
});

bot.action("check_join", async ctx => {
  await ctx.answerCbQuery();
  if (await joinedRequired(ctx)) await sendHome(ctx);
  else await ctx.reply("هنوز عضویت همه کانال‌ها تأیید نشده است.");
});

bot.hears(["🌍 تغییر زبان", "🌍 Change language"], ctx =>
  ctx.reply(t(ctx, "language"), Markup.inlineKeyboard([
    [Markup.button.callback("فارسی", "lang_fa"), Markup.button.callback("English", "lang_en")]
  ]))
);
bot.action(/lang_(fa|en)/, async ctx => {
  setSession(ctx.from.id, { lang: ctx.match[1] });
  await ctx.answerCbQuery();
  await ctx.reply(ctx.match[1] === "fa" ? "زبان فارسی انتخاب شد." : "English selected.");
  await sendHome(ctx);
});

bot.hears(["🌐 شبکه‌های اجتماعی", "🌐 Social accounts"], async ctx => {
  if (!(await gate(ctx))) return;
  await ctx.reply(t(ctx, "social"), Markup.inlineKeyboard(platforms.map(p => [Markup.button.callback(p, `platform_${p}`)])));
});
bot.action(/platform_(.+)/, async ctx => {
  await ctx.answerCbQuery();
  setSession(ctx.from.id, { step: "social_name", platform: ctx.match[1] });
  await ctx.reply(lang(ctx)==="fa" ? `نام کاربری یا لینک حساب ${ctx.match[1]} را بفرستید. رمز عبور نفرستید.` : `Send your ${ctx.match[1]} username or profile URL. Never send a password.`);
});

bot.hears(["🤖 هوش مصنوعی", "🤖 AI tools"], async ctx => {
  if (!(await gate(ctx)) || !(await requireSub(ctx))) return;
  await ctx.reply(t(ctx, "ai"), Markup.inlineKeyboard([
    [Markup.button.callback(lang(ctx)==="fa" ? "✍️ تولید متن" : "✍️ Generate text", "ai_text")],
    [Markup.button.callback(lang(ctx)==="fa" ? "🏷 هشتگ‌های پرطرفدار" : "🏷 Hashtags", "ai_tags")],
    [Markup.button.callback(lang(ctx)==="fa" ? "🎬 تبدیل متن به ویدیو" : "🎬 Text to video", "ai_video")]
  ]));
});
bot.action("ai_text", async ctx => {
  await ctx.answerCbQuery();
  if (!(await requireSub(ctx))) return;
  setSession(ctx.from.id, { step: "ai_text" });
  await ctx.reply(lang(ctx)==="fa" ? "موضوع یا توضیح پست را بفرستید." : "Send the post topic or description.");
});
bot.action("ai_tags", async ctx => {
  await ctx.answerCbQuery();
  if (!(await requireSub(ctx))) return;
  setSession(ctx.from.id, { step: "ai_tags" });
  await ctx.reply(lang(ctx)==="fa" ? "موضوع و شبکه اجتماعی را بنویسید." : "Send the topic and social platform.");
});
bot.action("ai_video", async ctx => {
  await ctx.answerCbQuery();
  if (!(await requireSub(ctx))) return;
  await ctx.reply(lang(ctx)==="fa"
    ? "برای تولید واقعی ویدیو، سرویس ویدیو باید جداگانه تهیه و در تنظیمات سرور متصل شود. فعلاً متن سناریو را می‌توانم آماده کنم؛ متن را بفرستید."
    : "A video-generation provider must be separately configured. I can prepare a video script; send your text.");
  setSession(ctx.from.id, { step: "ai_video_script" });
});bot.hears(["💳 اشتراک و پرداخت", "💳 Subscription & payment"], async ctx => {
  const user = await getUser(String(ctx.from.id));
  const sub = user ? await activeSubscription(user.id) : null;
  let msg = sub
    ? `اشتراک فعال: ${sub.plan}\nپایان: ${new Date(sub.end_date).toLocaleString()}`
    : "اشتراک فعال ندارید.";
  const { data: settings } = await db.from("ssa_settings").select("setting_key,setting_value").in("setting_key", ["bank_card","bank_name","card_owner"]);
  const map = Object.fromEntries((settings || []).map(x => [x.setting_key, x.setting_value]));
  msg += `\n\nروش پرداخت: انتقال بانکی\nبانک: ${map.bank_name || "توسط مدیریت تنظیم نشده"}\nشماره کارت: ${map.bank_card || "توسط مدیریت تنظیم نشده"}\nصاحب کارت: ${map.card_owner || "—"}\n\nپس از پرداخت، تصویر رسید را ارسال کنید.`;
  setSession(ctx.from.id, { step: "payment_receipt" });
  await ctx.reply(msg);
});
bot.hears(["🛍 بازار حساب‌ها", "🛍 Marketplace"], async ctx => {
  if (!(await gate(ctx))) return;
  await ctx.reply(t(ctx, "market"), Markup.inlineKeyboard([
    [Markup.button.callback(lang(ctx)==="fa" ? "ثبت حساب برای فروش" : "List account for sale", "market_sell")],
    [Markup.button.callback(lang(ctx)==="fa" ? "مشاهده حساب‌ها" : "Browse listings", "market_browse")]
  ]));
});
bot.action("market_sell", async ctx => {
  await ctx.answerCbQuery();
  setSession(ctx.from.id, { step: "market_platform", market: {} });
  await ctx.reply("نام پلتفرم را بنویسید (Instagram / YouTube / TikTok / Facebook):");
});
bot.action("market_browse", async ctx => {
  await ctx.answerCbQuery();
  const { data, error } = await db.from("ssa_marketplace").select("id,platform,followers,price,description,status").eq("status", "approved").limit(20);
  if (error) return ctx.reply("خطا در دریافت آگهی‌ها.");
  if (!data?.length) return ctx.reply("فعلاً آگهی تأییدشده‌ای وجود ندارد.");
  for (const x of data) await ctx.reply(`${x.platform} | دنبال‌کننده: ${x.followers}\nقیمت: ${x.price}\n${x.description || ""}`);
});
bot.hears(["🗓 انتشار زمان‌بندی‌شده", "🗓 Scheduled publishing"], async ctx => {
  if (!(await gate(ctx)) || !(await requireSub(ctx))) return;
  await ctx.reply("برای انتشار خودکار باید دسترسی رسمی API هر شبکه اجتماعی و توکن OAuth همان حساب فراهم شود. این نسخه زمان‌بندی را ثبت نمی‌کند تا بدون اتصال رسمی ادعای انتشار نکند.");
});
bot.hears(["🆘 پشتیبانی", "🆘 Support"], ctx => {
  setSession(ctx.from.id, { step: "support" });
  return ctx.reply(t(ctx, "support"));
});

bot.hears(["🛠 مدیریت"], async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.reply(t(ctx, "admin"), Markup.inlineKeyboard([
    [Markup.button.callback("📊 آمار", "adm_stats")],
    [Markup.button.callback("💰 پرداخت‌های در انتظار", "adm_payments")],
    [Markup.button.callback("🛍 آگهی‌های در انتظار", "adm_market")],
    [Markup.button.callback("📣 افزودن کانال", "adm_add_channel")],
    [Markup.button.callback("💳 تنظیم شماره کارت", "adm_card")],
    [Markup.button.callback("⏳ تنظیم روزهای آزمایشی", "adm_trial")]
  ]));
});
bot.action("adm_stats", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.answerCbQuery();
  const { count } = await db.from("ssa_users").select("*", { count: "exact", head: true });
  await ctx.reply(`تعداد کاربران: ${count ?? "نامشخص"}`);
});
bot.action("adm_payments", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.answerCbQuery();
  const { data, error } = await db.from("ssa_payments").select("id,user_id,amount,currency,status").eq("status", "pending").limit(20);
  if (error || !data?.length) return ctx.reply("پرداخت در انتظار وجود ندارد.");
  for (const p of data) await ctx.reply(`پرداخت #${p.id}\nمبلغ: ${p.amount} ${p.currency || ""}`,
    Markup.inlineKeyboard([[Markup.button.callback("تأیید", `payok_${p.id}`), Markup.button.callback("رد", `payno_${p.id}`)]]));
});
bot.action(/payok_(.+)/, async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.answerCbQuery();
  const { data: p } = await db.from("ssa_payments").select("*").eq("id", ctx.match[1]).maybeSingle();
  if (!p) return ctx.reply("پرداخت پیدا نشد.");
  await db.from("ssa_payments").update({ status: "approved" }).eq("id", p.id);
  if (p.subscription_id) await db.from("ssa_subscriptions").update({ status: "active" }).eq("id", p.subscription_id);
  await ctx.reply("پرداخت تأیید شد. اگر اشتراک از قبل ساخته نشده باشد، باید برای کاربر ایجاد شود.");
});
bot.action(/payno_(.+)/, async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.answerCbQuery();
  await db.from("ssa_payments").update({ status: "rejected" }).eq("id", ctx.match[1]);
  await ctx.reply("پرداخت رد شد.");
});
bot.action("adm_market", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.answerCbQuery();
  const { data } = await db.from("ssa_marketplace").select("id,platform,followers,price,description,seller_id").eq("status", "pending").limit(20);
  if (!data?.length) return ctx.reply("آگهی در انتظار وجود ندارد.");
  for (const x of data) await ctx.reply(`آگهی #${x.id}\n${x.platform} | ${x.followers} دنبال‌کننده\nقیمت: ${x.price}\n${x.description || ""}`,
    Markup.inlineKeyboard([[Markup.button.callback("تأیید", `mktok_${x.id}`), Markup.button.callback("رد", `mktno_${x.id}`)]]));
});
bot.action(/mkt(ok|no)_(.+)/, async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.answerCbQuery();
  await db.from("ssa_marketplace").update({ status: ctx.match[1] === "ok" ? "approved" : "rejected" }).eq("id", ctx.match[2]);
  await ctx.reply("وضعیت آگهی به‌روزرسانی شد.");
});
bot.action("adm_add_channel", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.answerCbQuery();
  setSession(ctx.from.id, { step: "admin_channel" });
  await ctx.reply("اطلاعات کانال را در یک خط بفرستید:\nchannel_id | channel_name | channel_url\nربات باید در کانال ادمین باشد.");
});
bot.action("adm_card", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.answerCbQuery();
  setSession(ctx.from.id, { step: "admin_card" });
  await ctx.reply("اطلاعات کارت را بفرستید:\nشماره کارت | نام بانک | نام صاحب کارت");
});
bot.action("adm_trial", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.answerCbQuery();
  setSession(ctx.from.id, { step: "admin_trial" });
  await ctx.reply("تعداد روز دوره آزمایشی را به عدد بفرستید. (این مقدار برای ثبت‌های بعدی ذخیره می‌شود.)");
});

bot.on("photo", async ctx => {
  const s = sessions.get(String(ctx.from.id)) || {};
  if (s.step !== "payment_receipt") return;
  try {
    const user = await getUser(String(ctx.from.id));
    if (!user) return ctx.reply("ابتدا /start را بزنید.");
    const photo = ctx.message.photo[ctx.message.photo.length - 1];
    const { data: pay, error } = await db.from("ssa_payments").insert({
      user_id: user.id, method: "bank_transfer", amount: 0, currency: "IRR", status: "pending"
    }).select("id").single();
    if (error) throw error;
    await db.from("ssa_payment_receipts").insert({ payment_id: pay.id, telegram_file_id: photo.file_id });
    setSession(ctx.from.id, { step: null });
    await notifyAdmin(`رسید پرداخت جدید از کاربر ${ctx.from.id} ثبت شد. شناسه پرداخت: ${pay.id}`);
    await ctx.reply("رسید دریافت شد و برای بررسی مدیریت ارسال شد.");
  } catch (e) { console.error(e); await ctx.reply("ثبت رسید ناموفق بود. نام ستون‌های جدول پرداخت را بررسی کنید."); }
});

bot.on("text", async ctx => {
  const id = String(ctx.from.id), s = sessions.get(id) || {}, text = ctx.message.text.trim();
  if (text.startsWith("/")) return;
  try {
    if (s.step === "social_name") {
      const user = await getUser(id);
      const { error } = await db.from("ssa_social_accounts").insert({ user_id: user.id, platform: s.platform, account_name: text, status: "submitted" });
      if (error) throw error;
      setSession(id, { step: null });
      return ctx.reply("حساب ثبت شد. رمز عبور لازم نیست و هرگز ارسال نکنید.", menu(ctx));
    }
    if (s.step === "ai_text" || s.step === "ai_tags" || s.step === "ai_video_script") {
      if (!(await requireSub(ctx))) return;
      const prompt = s.step === "ai_tags" ? `Suggest 20 relevant popular hashtags for: ${text}` :
        s.step === "ai_video_script" ? `Create a short video script based on: ${text}` : `Write an engaging social media post about: ${text}`;
      const result = await aiText(prompt, lang(ctx));
      const user = await getUser(id);
      await db.from("ssa_ai_contents").insert({ user_id: user.id, content_type: s.step, prompt: text, result });
      setSession(id, { step: null });
      return ctx.reply(result, menu(ctx));
    }
    if (s.step === "support") {
      const user = await getUser(id);
      await db.from("ssa_support_messages").insert({ user_id: user.id, message: text, status: "open" });
      setSession(id, { step: null });
      await notifyAdmin(`پیام پشتیبانی جدید از ${id}:\n${text}`);
      return ctx.reply("پیام شما برای پشتیبانی ثبت شد.", menu(ctx));
    }
    if (s.step === "payment_receipt") return ctx.reply("لطفاً تصویر رسید پرداخت را به‌صورت عکس ارسال کنید.");
    if (s.step === "market_platform") { s.market.platform = text; setSession(id, { step: "market_followers", market: s.market }); return ctx.reply("تعداد دنبال‌کنندگان را بفرستید."); }
    if (s.step === "market_followers") { s.market.followers = text; setSession(id, { step: "market_price", market: s.market }); return ctx.reply("قیمت پیشنهادی را بفرستید."); }
    if (s.step === "market_price") { s.market.price = text; setSession(id, { step: "market_description", market: s.market }); return ctx.reply("توضیحات آگهی را بفرستید."); }
    if (s.step === "market_description") {
      const user = await getUser(id);
      const { error } = await db.from("ssa_marketplace").insert({
        seller_id: user.id, platform: s.market.platform, followers: s.market.followers,
        price: s.market.price, description: text, status: "pending", commission_percent: 5
      });
      if (error) throw error;
      setSession(id, { step: null });
      await notifyAdmin(`آگهی جدید بازار از کاربر ${id} نیازمند بررسی است.`);
      return ctx.reply("آگهی برای بررسی مدیریت ارسال شد.", menu(ctx));
    }
    if (isAdmin(ctx) && s.step === "admin_channel") {
      const [channel_id, channel_name, channel_url] = text.split("|").map(x => x.trim());
      if (!channel_id || !channel_name || !channel_url) return ctx.reply("فرمت نادرست است. سه بخش را با | جدا کنید.");
      const { error } = await db.from("ssa_channels").insert({ channel_id, channel_name, channel_url, is_active: true });
      if (error) throw error;
      setSession(id, { step: null });
      return ctx.reply("کانال اضافه شد.");
  if (isAdmin(ctx) && s.step === "admin_card") {
      const [bank_card, bank_name, card_owner] = text.split("|").map(x => x.trim());

      if (!bank_card || !bank_name || !card_owner) {
        return ctx.reply("فرمت نادرست است: شماره کارت | نام بانک | صاحب کارت");
      }

      for (const [setting_key, setting_value] of [
        ["bank_card", bank_card],
        ["bank_name", bank_name],
        ["card_owner", card_owner]
      ]) {
        const { error } = await db.from("ssa_settings").upsert(
          { setting_key, setting_value },
          { onConflict: "setting_key" }
        );
        if (error) throw error;
      }

      setSession(id, { step: null });
      return ctx.reply("اطلاعات کارت ذخیره شد.");
    }

    if (isAdmin(ctx) && s.step === "admin_trial") {
      const days = Number(text);

      if (!Number.isInteger(days) || days < 1 || days > 365) {
        return ctx.reply("یک عدد بین ۱ تا ۳۶۵ بفرستید.");
      }

      const { error } = await db.from("ssa_settings").upsert(
        { setting_key: "trial_days", setting_value: String(days) },
        { onConflict: "setting_key" }
      );
      if (error) throw error;

      setSession(id, { step: null });
      return ctx.reply("تعداد روزهای آزمایشی ذخیره شد.");
    }

  } catch (e) {
    console.error(e);
    return ctx.reply("خطا رخ داد. لطفاً دوباره تلاش کنید.");
  }

  return ctx.reply(t(ctx, "unknown"), menu(ctx));
});

bot.catch((err) => {
  console.error("Telegram bot error:", err);
});

bot.launch()
  .then(() => console.log("Super Social AI bot started"))
  .catch(err => console.error("Bot launch error:", err));

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
