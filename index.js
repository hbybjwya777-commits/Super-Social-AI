require("dotenv").config();
const { Telegraf, Markup } = require("telegraf");
const { createClient } = require("@supabase/supabase-js");

const required = ["BOT_TOKEN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "ADMIN_TELEGRAM_ID"];
for (const key of required) {
  if (!process.env[key]) throw new Error(`Missing environment variable: ${key}`);
}
const bot = new Telegraf(process.env.BOT_TOKEN);
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const ADMIN_ID = String(process.env.ADMIN_TELEGRAM_ID);
const sessions = new Map();

const fa = {
  welcome: "به سوپر سوشیال AI خوش آمدید 🌟",
  language: "زبان را انتخاب کنید:",
  menu: "منوی اصلی:",
  social: "مدیریت حساب‌های شبکه‌های اجتماعی",
  ai: "بخش هوش مصنوعی (پس از اتصال سرویس AI فعال می‌شود).",
  sub: "برای استفاده از امکانات ویژه، اشتراک فعال لازم است.",
  support: "پیام خود را برای پشتیبانی بفرستید.",
  admin: "پنل مدیریت",
  channels: "برای استفاده از ربات، ابتدا در کانال‌های زیر عضو شوید و سپس «بررسی عضویت» را بزنید."
};
const en = {
  welcome: "Welcome to Super Social AI 🌟",
  language: "Choose your language:",
  menu: "Main menu:",
  social: "Social account management",
  ai: "AI section (available after an AI provider is connected).",
  sub: "An active subscription is required for premium features.",
  support: "Send your support message.",
  admin: "Admin panel",
  channels: "Join the channels below, then tap Check membership."
};
function isAdmin(ctx) { return String(ctx.from.id) === ADMIN_ID; }
function lang(ctx) { return sessions.get(ctx.from.id)?.lang || "fa"; }
function tr(ctx, key) { return (lang(ctx) === "en" ? en : fa)[key]; }
function mainKeyboard(ctx) {
  const rows = lang(ctx) === "en"
    ? [["👤 Profile", "📱 Social accounts"], ["🤖 AI tools", "💳 Subscription"], ["🛍 Marketplace", "🆘 Support"]]
    : [["👤 پروفایل", "📱 حساب‌های اجتماعی"], ["🤖 ابزارهای هوش مصنوعی", "💳 اشتراک"], ["🛍 بازار خریدوفروش", "🆘 پشتیبانی"]];
  if (isAdmin(ctx)) rows.push(["⚙️ مدیریت"]);
  return Markup.keyboard(rows).resize();
}
async function saveUser(ctx) {
  const id = String(ctx.from.id);
  const { data: existing } = await db.from("ssa_users").select("id,telegram_id").eq("telegram_id", id).maybeSingle();
  if (!existing) {
    const { error } = await db.from("ssa_users").insert({
      telegram_id: id,
      username: ctx.from.username || null,
      first_name: ctx.from.first_name || null,
      language: lang(ctx)
    });
    if (error) console.error("User insert:", error.message);
    const { data: user } = await db.from("ssa_users").select("id").eq("telegram_id", id).maybeSingle();
    if (user?.id) {
      const start = new Date();
      const end = new Date(start.getTime() + 3 * 86400000);
      await db.from("ssa_subscriptions").insert({
        user_id: user.id, plan: "trial", status: "active",
        start_date: start.toISOString(), end_date: end.toISOString()
      });
    }
  } else {
    await db.from("ssa_users").update({
      username: ctx.from.username || null,
      first_name: ctx.from.first_name || null,
      language: lang(ctx)
    }).eq("telegram_id", id);
  }
}
async function getUser(ctx) {
  const { data } = await db.from("ssa_users").select("id").eq("telegram_id", String(ctx.from.id)).maybeSingle();
  return data;
}
async function activeSub(ctx) {
  const user = await getUser(ctx);
  if (!user) return false;
  const { data } = await db.from("ssa_subscriptions").select("id").eq("user_id", user.id)
    .eq("status", "active").gt("end_date", new Date().toISOString()).limit(1);
  return !!data?.length;
}
async function activeChannels() {
  const { data } = await db.from("ssa_channels").select("channel_id,channel_name,channel_url").eq("is_active", true);
  return data || [];
}
async function joinedRequired(ctx) {
  const channels = await activeChannels();
  for (const ch of channels) {
    try {
      const member = await ctx.telegram.getChatMember(ch.channel_id, ctx.from.id);
      if (!["creator", "administrator", "member"].includes(member.status)) return false;
    } catch { return false; }
  }
  return true;
}
async function channelGate(ctx) {
  const channels = await activeChannels();
  if (!channels.length || isAdmin(ctx)) return true;
  if (await joinedRequired(ctx)) return true;
  const buttons = channels.map(c => [Markup.button.url(c.channel_name || "Join channel", c.channel_url)]);
  buttons.push([Markup.button.callback("✅ بررسی عضویت", "check_channels")]);
  await ctx.reply(tr(ctx, "channels"), Markup.inlineKeyboard(buttons));
  return false;
}
async function showMenu(ctx) {
  await ctx.reply(tr(ctx, "menu"), mainKeyboard(ctx));
}
bot.start(async ctx => {
  sessions.set(ctx.from.id, { lang: null });
  await ctx.reply("زبان / Language", Markup.inlineKeyboard([
    [Markup.button.callback("فارسی", "lang_fa"), Markup.button.callback("English", "lang_en")]
  ]));
});
bot.action(/^lang_(fa|en)$/, async ctx => {
  const selected = ctx.match[1];
  sessions.set(ctx.from.id, { ...(sessions.get(ctx.from.id) || {}), lang: selected });
  await ctx.answerCbQuery();
  await saveUser(ctx);
  await ctx.reply(selected === "en" ? en.welcome : fa.welcome);
  if (await channelGate(ctx)) await showMenu(ctx);
});
bot.action("check_channels", async ctx => {
  await ctx.answerCbQuery();
  if (await joinedRequired(ctx)) await showMenu(ctx);
  else await ctx.reply(lang(ctx) === "en" ? "Membership not confirmed yet." : "عضویت شما هنوز تأیید نشده است.");
});
bot.hears(["👤 پروفایل", "👤 Profile"], async ctx => {
  const user = await getUser(ctx);
  const { data: subs } = user ? await db.from("ssa_subscriptions").select("plan,status,end_date").eq("user_id", user.id).order("end_date", { ascending: false }).limit(1) : { data: [] };
  const s = subs?.[0];
  await ctx.reply(`Telegram ID: ${ctx.from.id}\nاشتراک: ${s ? `${s.plan} / ${s.status}\nتا: ${s.end_date}` : "ندارد"}`);
});
bot.hears(["📱 حساب‌های اجتماعی", "📱 Social accounts"], async ctx => {
  if (!(await channelGate(ctx))) return;
  await ctx.reply(tr(ctx, "social"), Markup.inlineKeyboard([
    ["Instagram", "YouTube"].map(x => Markup.button.callback(x, `platform_${x}`)),
    ["TikTok", "Facebook"].map(x => Markup.button.callback(x, `platform_${x}`)),
    [Markup.button.callback("📋 فهرست حساب‌های من", "my_social")]
  ]));
});
bot.action(/^platform_(Instagram|YouTube|TikTok|Facebook)$/, async ctx => {
  sessions.set(ctx.from.id, { ...(sessions.get(ctx.from.id) || {}), step: "social_name", platform: ctx.match[1] });
  await ctx.answerCbQuery();
  await ctx.reply("نام کاربری یا لینک حساب را بفرستید (رمز عبور نفرستید).");
});
bot.action("my_social", async ctx => {
  const user = await getUser(ctx);
  const { data } = user ? await db.from("ssa_social_accounts").select("platform,account_name,status").eq("user_id", user.id) : { data: [] };
  await ctx.reply(data?.length ? data.map(x => `${x.platform}: ${x.account_name} (${x.status})`).join("\n") : "هنوز حسابی ثبت نشده است.");
});
bot.hears(["🤖 ابزارهای هوش مصنوعی", "🤖 AI tools"], async ctx => {
  if (!(await activeSub(ctx))) return ctx.reply(tr(ctx, "sub"));
  await ctx.reply(tr(ctx, "ai") + "\nبرای فعال‌سازی تولید متن، ویدیو و هشتگ باید کلید API ارائه‌دهنده هوش مصنوعی در Railway تنظیم شود.");
});
bot.hears(["💳 اشتراک", "💳 Subscription"], async ctx => {
  await ctx.reply("طرح‌ها:\n۱ ماهه\n۳ ماهه\n۱۲ ماهه\nبرای دریافت قیمت و روش پرداخت، با مدیر تماس بگیرید.");
});
bot.hears(["🛍 بازار خریدوفروش", "🛍 Marketplace"], async ctx => {
  await ctx.reply("ثبت آگهی فروش حساب", Markup.inlineKeyboard([
    [Markup.button.callback("ثبت حساب برای فروش", "market_sell")]
  ]));
});
bot.action("market_sell", async ctx => {
  sessions.set(ctx.from.id, { ...(sessions.get(ctx.from.id) || {}), step: "market_platform" });
  await ctx.answerCbQuery();
  await ctx.reply("نام پلتفرم و تعداد دنبال‌کنندگان را در یک پیام بفرستید. نمونه: Instagram, 12000");
});
bot.hears(["🆘 پشتیبانی", "🆘 Support"], async ctx => {
  sessions.set(ctx.from.id, { ...(sessions.get(ctx.from.id) || {}), step: "support" });
  await ctx.reply(tr(ctx, "support"));
});
bot.hears(["⚙️ مدیریت"], async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.reply("پنل مدیریت", Markup.inlineKeyboard([
    [Markup.button.callback("آمار کاربران", "admin_stats")],
    [Markup.button.callback("پرداخت‌های در انتظار", "admin_payments")],
    [Markup.button.callback("آگهی‌های در انتظار", "admin_market")]
  ]));
});
bot.action("admin_stats", async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery("دسترسی ندارید");
  const { count } = await db.from("ssa_users").select("*", { count: "exact", head: true });
  await ctx.answerCbQuery();
  await ctx.reply(`تعداد کاربران: ${count ?? "نامشخص"}`);
});
bot.action("admin_payments", async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery("دسترسی ندارید");
  const { data } = await db.from("ssa_payments").select("id,user_id,amount,currency,status").eq("status", "pending").limit(20);
  await ctx.answerCbQuery();
  if (!data?.length) return ctx.reply("پرداخت در انتظار وجود ندارد.");
  for (const p of data) await ctx.reply(`پرداخت #${p.id}\nمبلغ: ${p.amount} ${p.currency}`, Markup.inlineKeyboard([
    [Markup.button.callback("تأیید", `pay_ok_${p.id}`), Markup.button.callback("رد", `pay_no_${p.id}`)]
  ]));
});
bot.action(/^pay_(ok|no)_(\d+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery("دسترسی ندارید");
  const status = ctx.match[1] === "ok" ? "approved" : "rejected";
  const id = Number(ctx.match[2]);
  const { error } = await db.from("ssa_payments").update({ status }).eq("id", id);
  await ctx.answerCbQuery(error ? "خطا" : "انجام شد");
  await ctx.reply(error ? error.message : `پرداخت #${id}: ${status}`);
});
bot.action("admin_market", async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery("دسترسی ندارید");
  const { data } = await db.from("ssa_marketplace").select("id,seller_id,platform,followers,price,description,status").eq("status", "pending").limit(20);
  await ctx.answerCbQuery();
  if (!data?.length) return ctx.reply("آگهی در انتظار وجود ندارد.");
  for (const item of data) await ctx.reply(`آگهی #${item.id}\n${item.platform} | دنبال‌کننده: ${item.followers}\nقیمت: ${item.price}\n${item.description || ""}`, Markup.inlineKeyboard([
    [Markup.button.callback("تأیید", `market_ok_${item.id}`), Markup.button.callback("رد", `market_no_${item.id}`)]
  ]));
});
bot.action(/^market_(ok|no)_(\d+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery("دسترسی ندارید");
  const status = ctx.match[1] === "ok" ? "approved" : "rejected";
  const { error } = await db.from("ssa_marketplace").update({ status }).eq("id", Number(ctx.match[2]));
  await ctx.answerCbQuery(error ? "خطا" : "انجام شد");
});
bot.on("photo", async ctx => {
  const session = sessions.get(ctx.from.id) || {};
  if (session.step === "payment_receipt") {
    const user = await getUser(ctx);
    const { data: payment, error } = await db.from("ssa_payments").insert({
      user_id: user?.id, method: "bank_card", amount: 0, currency: "IRR", status: "pending"
    }).select("id").single();
    if (!error && payment) await db.from("ssa_payment_receipts").insert({
      payment_id: payment.id, telegram_file_id: ctx.message.photo.at(-1).file_id
    });
    sessions.delete(ctx.from.id);
    return ctx.reply("رسید دریافت شد و پس از بررسی مدیر نتیجه اعلام می‌شود.");
  }
  if (session.step === "market_screenshots") {
    session.photos = session.photos || [];
    session.photos.push(ctx.message.photo.at(-1).file_id);
    sessions.set(ctx.from.id, session);
    return ctx.reply("تصویر دریافت شد. برای پایان ارسال عکس‌ها /done را بفرستید.");
  }
});
bot.command("done", async ctx => {
  const session = sessions.get(ctx.from.id) || {};
  if (session.step !== "market_screenshots") return;
  const user = await getUser(ctx);
  const { error } = await db.from("ssa_marketplace").insert({
    seller_id: user?.id, platform: session.platform, followers: session.followers,
    price: session.price, description: session.description || "",
    screenshot_file_ids: session.photos || [], status: "pending", commission_percent: 5
  });
  sessions.delete(ctx.from.id);
  await ctx.reply(error ? `خطا در ثبت آگهی: ${error.message}` : "آگهی برای بررسی مدیر ارسال شد.");
});
bot.on("text", async ctx => {
  const session = sessions.get(ctx.from.id) || {};
  const text = ctx.message.text;
  if (text.startsWith("/")) return;
  if (session.step === "social_name") {
    const user = await getUser(ctx);
    const { error } = await db.from("ssa_social_accounts").insert({
      user_id: user?.id, platform: session.platform, account_name: text, status: "active"
    });
    sessions.delete(ctx.from.id);
    return ctx.reply(error ? `خطا: ${error.message}` : "حساب ثبت شد.");
  }
  if (session.step === "support") {
    const user = await getUser(ctx);
    const { error } = await db.from("ssa_support_messages").insert({ user_id: user?.id, message: text, status: "open" });
    sessions.delete(ctx.from.id);
    return ctx.reply(error ? "ارسال پیام ناموفق بود." : "پیام شما برای پشتیبانی ارسال شد.");
  }
  if (session.step === "market_platform") {
    const parts = text.split(",");
    session.platform = (parts[0] || "").trim();
    session.followers = Number((parts[1] || "0").trim());
    session.step = "market_price";
    sessions.set(ctx.from.id, session);
    return ctx.reply("قیمت پیشنهادی را به عدد بفرستید.");
  }
  if (session.step === "market_price") {
    session.price = Number(text);
    session.step = "market_description";
    sessions.set(ctx.from.id, session);
    return ctx.reply("توضیحات آگهی را بفرستید.");
  }
  if (session.step === "market_description") {
    session.description = text;
    session.step = "market_screenshots";
    session.photos = [];
    sessions.set(ctx.from.id, session);
    return ctx.reply("اکنون عکس‌های حساب را بفرستید؛ پس از پایان /done را بزنید.");
  }
});
bot.command("setcard", async ctx => {
  if (!isAdmin(ctx)) return;
  const value = ctx.message.text.replace("/setcard", "").trim();
  if (!value) return ctx.reply("استفاده: /setcard شماره‌کارت و نام صاحب کارت");
  await db.from("ssa_settings").upsert({ setting_key: "bank_card", setting_value: value, updated_at: new Date().toISOString() });
  await ctx.reply("اطلاعات کارت ذخیره شد.");
});
bot.command("settrial", async ctx => {
  if (!isAdmin(ctx)) return;
  const days = Number(ctx.message.text.split(" ")[1]);
  if (!Number.isInteger(days) || days < 0 || days > 30) return ctx.reply("استفاده: /settrial 3");
  await db.from("ssa_settings").upsert({ setting_key: "trial_days", setting_value: String(days), updated_at: new Date().toISOString() });
  await ctx.reply("مدت آزمایشی ذخیره شد. برای ثبت‌نام‌های بعدی اعمال می‌شود.");
});
bot.catch(err => console.error("Bot error:", err));
bot.launch().then(() => console.log("Super Social AI bot started"));
process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
      
