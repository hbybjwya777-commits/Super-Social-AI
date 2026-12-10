require("dotenv").config();

const { Telegraf, Markup, session } = require("telegraf");
const { createClient } = require("@supabase/supabase-js");

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN_ID = Number(process.env.ADMIN_TELEGRAM_ID);
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY;

if (!TOKEN || !Number.isSafeInteger(ADMIN_ID) || !SUPABASE_URL || !SUPABASE_KEY) {
  throw new Error("Missing or invalid environment variables. Check Railway Variables.");
}

const bot = new Telegraf(TOKEN);
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

bot.use(session());

const states = new Map();

const messages = {
  fa: {
    welcome: "به Super Social AI خوش آمدید 🌟",
    registered: "ثبت‌نام شما انجام شد.",
    main: "منوی اصلی:",
    chooseLanguage: "زبان را انتخاب کنید:",
    choosePlatform: "شبکه اجتماعی را انتخاب کنید:",
    joinFirst: "برای استفاده از ربات، ابتدا در کانال‌های زیر عضو شوید:",
    checkJoin: "بررسی عضویت",
    aiLocked: "🔒 بخش هوش مصنوعی برای کاربران دارای اشتراک فعال است. با خرید اشتراک می‌توانید برای فعال‌سازی این بخش اقدام کنید.",
    aiNotConnected: "اشتراک شما فعال است؛ اما سرویس تولید هوش مصنوعی هنوز به API متصل نشده است.",
    noUser: "ابتدا دستور /start را اجرا کنید.",
    error: "خطایی رخ داد. لطفاً بعداً دوباره تلاش کنید.",
    back: "بازگشت",
    receipt: "لطفاً تصویر رسید پرداخت را ارسال کنید.",
    sentForReview: "رسید شما برای بررسی مدیر ارسال شد.",
    supportPrompt: "پیام خود را برای پشتیبانی بنویسید.",
    accountNamePrompt: "نام کاربری حساب را ارسال کنید.",
    followersPrompt: "تعداد دنبال‌کنندگان را به عدد وارد کنید.",
    pricePrompt: "قیمت موردنظر را به عدد وارد کنید.",
    descriptionPrompt: "توضیحات حساب را ارسال کنید.",
    approved: "پرداخت شما تأیید شد و اشتراک فعال گردید.",
    rejected: "پرداخت شما رد شد. برای راهنمایی با پشتیبانی تماس بگیرید."
  },
  en: {
    welcome: "Welcome to Super Social AI 🌟",
    registered: "Your registration is complete.",
    main: "Main menu:",
    chooseLanguage: "Choose your language:",
    choosePlatform: "Choose a social network:",
    joinFirst: "Please join these channels before using the bot:",
    checkJoin: "Check membership",
    aiLocked: "🔒 AI features are available to active subscribers. Buy a subscription to request access.",
    aiNotConnected: "Your subscription is active, but the AI provider has not been connected yet.",
    noUser: "Please run /start first.",
    error: "An error occurred. Please try again later.",
    back: "Back",
    receipt: "Please send a picture of your payment receipt.",
    sentForReview: "Your receipt has been sent to the administrator for review.",
    supportPrompt: "Please write your support message.",
    accountNamePrompt: "Send the account username.",
    followersPrompt: "Enter the follower count as a number.",
    pricePrompt: "Enter the requested price as a number.",
    descriptionPrompt: "Send a description of the account.",
    approved: "Your payment was approved and your subscription is active.",
    rejected: "Your payment was rejected. Please contact support."
  }
};

function lang(ctx) {
  return ctx.session?.lang === "en" ? "en" : "fa";
}

function t(ctx, key) {
  return messages[lang(ctx)][key] || messages.fa[key] || key;
}

function isAdmin(ctx) {
  return Number(ctx.from.id) === ADMIN_ID;
}

async function registerUser(ctx, language) {
  const { data, error } = await supabase
    .from("ss_users")
    .upsert({
      telegram_id: ctx.from.id,
      username: ctx.from.username || null,
      first_name: ctx.from.first_name || null,
      language
    }, { onConflict: "telegram_id" })
    .select("id")
    .single();

  if (error) throw error;

  if (isAdmin(ctx)) {
    const { error: adminError } = await supabase
      .from("ss_admins")
      .upsert({ telegram_id: ctx.from.id }, { onConflict: "telegram_id" });
    if (adminError) console.error("Admin registration:", adminError.message);
  }

  return data;
}

async function findUser(telegramId) {
  const { data, error } = await supabase
    .from("ss_users")
    .select("*")
    .eq("telegram_id", telegramId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

async function getSetting(key, fallback = "") {
  const { data, error } = await supabase
    .from("ss_settings")
    .select("setting_value")
    .eq("setting_key", key)
    .maybeSingle();

  if (error) {
    console.error("Setting read:", error.message);
    return fallback;
  }
  return data?.setting_value ?? fallback;
}

async function hasActiveSubscription(userId) {
  const { data, error } = await supabase
    .from("ss_subscriptions")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "active")
    .gt("end_date", new Date().toISOString())
    .limit(1);

  if (error) throw error;
  return Boolean(data && data.length);
}

function mainKeyboard(ctx) {
  const rows = [
    [Markup.button.callback("📱 شبکه‌های اجتماعی / Social", "SOCIAL")],
    [Markup.button.callback("🤖 هوش مصنوعی / AI", "AI")],
    [Markup.button.callback("🛒 بازار حساب‌ها / Marketplace", "MARKET")],
    [Markup.button.callback("💎 خرید اشتراک / Subscription", "SUBSCRIPTION")],
    [Markup.button.callback("🆘 پشتیبانی / Support", "SUPPORT")],
    [Markup.button.callback("⚙️ تنظیمات / Settings", "SETTINGS")]
  ];
  if (isAdmin(ctx)) rows.push([Markup.button.callback("👑 مدیریت / Admin", "ADMIN")]);
  return Markup.inlineKeyboard(rows);
}

async function showMain(ctx) {
  await ctx.reply(t(ctx, "main"), mainKeyboard(ctx));
}

async function checkRequiredChannels(ctx) {
  const { data, error } = await supabase
    .from("ss_channels")
    .select("channel_id, channel_name")
    .eq("is_active", true);

  if (error) {
    console.error("Channel list:", error.message);
    return true;
  }
  if (!data?.length) return true;

  const notJoined = [];
  for (const channel of data) {
    try {
      const member = await ctx.telegram.getChatMember(channel.channel_id, ctx.from.id);
      if (["left", "kicked"].includes(member.status)) notJoined.push(channel);
    } catch (err) {
      console.error("Channel membership check:", err.message);
      notJoined.push(channel);
    }
  }

  if (notJoined.length) {
    const lines = notJoined.map(c => `• ${c.channel_name || c.channel_id}: ${c.channel_id}`);
    await ctx.reply(
      `${t(ctx, "joinFirst")}\n\n${lines.join("\n")}`,
      Markup.inlineKeyboard([[Markup.button.callback(t(ctx, "checkJoin"), "CHECK_CHANNELS")]])
    );
    return false;
  }
  return true;
}

bot.start(async (ctx) => {
  ctx.session = ctx.session || {};
  await ctx.reply(
    `${t(ctx, "chooseLanguage")}\n\nفارسی یا English`,
    Markup.inlineKeyboard([[
      Markup.button.callback("فارسی", "LANG_FA"),
      Markup.button.callback("English", "LANG_EN")
    ]])
  );
});

async function selectLanguage(ctx, language) {
  await ctx.answerCbQuery();
  ctx.session.lang = language;
  try {
    await registerUser(ctx, language);
    await ctx.reply(t(ctx, "registered"));
    if (await checkRequiredChannels(ctx)) await showMain(ctx);
  } catch (err) {
    console.error("Language/register:", err);
    await ctx.reply(t(ctx, "error"));
  }
}

bot.action("LANG_FA", ctx => selectLanguage(ctx, "fa"));
bot.action("LANG_EN", ctx => selectLanguage(ctx, "en"));

bot.action("CHECK_CHANNELS", async (ctx) => {
  await ctx.answerCbQuery();
  if (await checkRequiredChannels(ctx)) await showMain(ctx);
});

bot.action("MAIN", async (ctx) => {
  await ctx.answerCbQuery();
  await showMain(ctx);
});

bot.action("SOCIAL", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply(t(ctx, "choosePlatform"), Markup.inlineKeyboard([
    [Markup.button.callback("Instagram", "SOCIAL_INSTAGRAM")],
    [Markup.button.callback("YouTube", "SOCIAL_YOUTUBE")],
    [Markup.button.callback("TikTok", "SOCIAL_TIKTOK")],
    [Markup.button.callback("Facebook", "SOCIAL_FACEBOOK")],
    [Markup.button.callback(t(ctx, "back"), "MAIN")]
  ]));
});

bot.action(/^SOCIAL_(INSTAGRAM|YOUTUBE|TIKTOK|FACEBOOK)$/, async (ctx) => {
  await ctx.answerCbQuery();
  ctx.session.platform = ctx.match[1].toLowerCase();
  states.set(ctx.from.id, "SOCIAL_USERNAME");
  await ctx.reply(t(ctx, "accountNamePrompt"));
});

bot.action("SUBSCRIPTION", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply("💎 پلن اشتراک را انتخاب کنید:", Markup.inlineKeyboard([
    [Markup.button.callback("یک ماهه / Monthly", "PLAN_monthly")],
    [Markup.button.callback("سه ماهه / Quarterly", "PLAN_quarterly")],
    [Markup.button.callback("یک ساله / Yearly", "PLAN_yearly")],
    [Markup.button.callback(t(ctx, "back"), "MAIN")]
  ]));
});

bot.action(/^PLAN_(monthly|quarterly|yearly)$/, async (ctx) => {
  await ctx.answerCbQuery();
  try {
    const user = await findUser(ctx.from.id);
    if (!user) return ctx.reply(t(ctx, "noUser"));

    const plan = ctx.match[1];
    const price = await getSetting(`price_${plan}`, "0");
    const card = await getSetting("payment_card", "اطلاعات کارت هنوز توسط مدیر ثبت نشده است.");
    const cardName = await getSetting("payment_name", "");

    const { data: subscription, error: subError } = await supabase
      .from("ss_subscriptions")
      .insert({ user_id: user.id, plan, status: "pending" })
      .select("id")
      .single();
    if (subError) throw subError;

    const { data: payment, error: payError } = await supabase
      .from("ss_payments")
      .insert({
        user_id: user.id,
        subscription_id: subscription.id,
        method: "iran_card",
        amount: Number(price),
        currency: "IRR",
        status: "pending"
      })
      .select("id")
      .single();
    if (payError) throw payError;

    ctx.session.paymentId = payment.id;
    states.set(ctx.from.id, "PAYMENT_RECEIPT");

    await ctx.reply(
      `💳 اطلاعات پرداخت:\nشماره کارت: ${card}\nنام صاحب کارت: ${cardName}\nمبلغ: ${price}\n\n${t(ctx, "receipt")}`
    );
  } catch (err) {
    console.error("Create payment:", err);
    await ctx.reply(t(ctx, "error"));
  }
});

bot.on("photo", async (ctx) => {
  if (states.get(ctx.from.id) !== "PAYMENT_RECEIPT") return;

  try {
    const paymentId = ctx.session?.paymentId;
    if (!paymentId) return ctx.reply("درخواست پرداخت پیدا نشد. دوباره پلن را انتخاب کنید.");

    const photo = ctx.message.photo[ctx.message.photo.length - 1];
    const { error } = await supabase
      .from("ss_payment_receipts")
      .insert({ payment_id: paymentId, storage_path: photo.file_id });
    if (error) throw error;

    states.delete(ctx.from.id);
    await ctx.reply(t(ctx, "sentForReview"));

    await bot.telegram.sendPhoto(ADMIN_ID, photo.file_id, {
      caption: `رسید پرداخت جدید\nشناسه پرداخت: ${paymentId}\nشناسه تلگرام کاربر: ${ctx.from.id}`,
      ...Markup.inlineKeyboard([[
        Markup.button.callback("✅ تأیید", `PAY_APPROVE_${paymentId}`),
        Markup.button.callback("❌ رد", `PAY_REJECT_${paymentId}`)
      ]])
    });
  } catch (err) {
    console.error("Receipt handling:", err);
    await ctx.reply(t(ctx, "error"));
  }
});

bot.action(/^PAY_APPROVE_(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx)) return ctx.reply("دسترسی غیرمجاز.");

  try {
    const paymentId = Number(ctx.match[1]);
    const { data: payment, error: pErr } = await supabase
      .from("ss_payments").select("*").eq("id", paymentId).single();
    if (pErr || !payment) throw pErr || new Error("Payment not found");

    const { data: sub, error: sErr } = await supabase
      .from("ss_subscriptions").select("*").eq("id", payment.subscription_id).single();
    if (sErr || !sub) throw sErr || new Error("Subscription not found");

    const now = new Date();
    const end = new Date(now);
    if (sub.plan === "monthly") end.setMonth(end.getMonth() + 1);
    else if (sub.plan === "quarterly") end.setMonth(end.getMonth() + 3);
    else if (sub.plan === "yearly") end.setFullYear(end.getFullYear() + 1);
    else throw new Error("Unknown subscription plan");

    const { error: updatePaymentError } = await supabase
      .from("ss_payments").update({ status: "approved" }).eq("id", paymentId);
    if (updatePaymentError) throw updatePaymentError;

    const { error: updateSubError } = await supabase
      .from("ss_subscriptions")
      .update({ status: "active", start_date: now.toISOString(), end_date: end.toISOString() })
      .eq("id", sub.id);
    if (updateSubError) throw updateSubError;

    const { data: user, error: userError } = await supabase
      .from("ss_users").select("telegram_id, language").eq("id", payment.user_id).single();
    if (userError) throw userError;

    await bot.telegram.sendMessage(user.telegram_id, messages[user.language === "en" ? "en" : "fa"].approved);
    await ctx.reply("پرداخت تأیید و اشتراک فعال شد.");
  } catch (err) {
    console.error("Approve payment:", err);
    await ctx.reply("تأیید پرداخت انجام نشد. گزارش Railway را بررسی کنید.");
  }
});

bot.action(/^PAY_REJECT_(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx)) return ctx.reply("دسترسی غیرمجاز.");

  try {
    const paymentId = Number(ctx.match[1]);
    const { data: payment, error } = await supabase
      .from("ss_payments").select("*").eq("id", paymentId).single();
    if (error || !payment) throw error || new Error("Payment not found");

    const { error: payUpdateError } = await supabase
      .from("ss_payments").update({ status: "rejected" }).eq("id", paymentId);
    if (payUpdateError) throw payUpdateError;

    const { error: subUpdateError } = await supabase
      .from("ss_subscriptions").update({ status: "rejected" }).eq("id", payment.subscription_id);
    if (subUpdateError) throw subUpdateError;

    const { data: user, error: userError } = await supabase
      .from("ss_users").select("telegram_id, language").eq("id", payment.user_id).single();
    if (userError) throw userError;

    await bot.telegram.sendMessage(user.telegram_id, messages[user.language === "en" ? "en" : "fa"].rejected);
    await ctx.reply("پرداخت رد شد.");
  } catch (err) {
    console.error("Reject payment:", err);
    await ctx.reply("رد پرداخت انجام نشد.");
  }
});

bot.action("AI", async (ctx) => {
  await ctx.answerCbQuery();
  try {
    const user = await findUser(ctx.from.id);
    if (!user) return ctx.reply(t(ctx, "noUser"));

    if (!(await hasActiveSubscription(user.id))) {
      return ctx.reply(t(ctx, "aiLocked"), Markup.inlineKeyboard([
        [Markup.button.callback("💎 خرید اشتراک", "SUBSCRIPTION")],
        [Markup.button.callback(t(ctx, "back"), "MAIN")]
      ]));
    }
    await ctx.reply(t(ctx, "aiNotConnected"));
  } catch (err) {
    console.error("AI access:", err);
    await ctx.reply(t(ctx, "error"));
  }
});

bot.action("MARKET", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply(
    "🛒 بازار خریدوفروش حساب‌ها\nبرای ثبت حساب جهت بررسی مدیر، گزینه زیر را انتخاب کنید.",
    Markup.inlineKeyboard([
      [Markup.button.callback("➕ ثبت حساب برای فروش", "SELL_ACCOUNT")],
      [Markup.button.callback(t(ctx, "back"), "MAIN")]
    ])
  );
});

bot.action("SELL_ACCOUNT", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply(t(ctx, "choosePlatform"), Markup.inlineKeyboard([
    [Markup.button.callback("Instagram", "SELL_INSTAGRAM")],
    [Markup.button.callback("YouTube", "SELL_YOUTUBE")],
    [Markup.button.callback("TikTok", "SELL_TIKTOK")],
    [Markup.button.callback("Facebook", "SELL_FACEBOOK")]
  ]));
});

bot.action(/^SELL_(INSTAGRAM|YOUTUBE|TIKTOK|FACEBOOK)$/, async (ctx) => {
  await ctx.answerCbQuery();
  ctx.session.sellPlatform = ctx.match[1].toLowerCase();
  states.set(ctx.from.id, "SELL_FOLLOWERS");
  await ctx.reply(t(ctx, "followersPrompt"));
});

bot.action("SUPPORT", async (ctx) => {
  await ctx.answerCbQuery();
  states.set(ctx.from.id, "SUPPORT_MESSAGE");
  await ctx.reply(t(ctx, "supportPrompt"));
});

bot.action("SETTINGS", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply(t(ctx, "chooseLanguage"), Markup.inlineKeyboard([
    [Markup.button.callback("فارسی", "LANG_FA"), Markup.button.callback("English", "LANG_EN")],
    [Markup.button.callback(t(ctx, "back"), "MAIN")]
  ]));
});

bot.action("ADMIN", async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx)) return ctx.reply("دسترسی غیرمجاز.");
  await ctx.reply("👑 پنل مدیریت", Markup.inlineKeyboard([
    [Markup.button.callback("👥 تعداد کاربران", "ADMIN_USERS")],
    [Markup.button.callback("💳 پرداخت‌های در انتظار", "ADMIN_PAYMENTS")],
    [Markup.button.callback("📢 کانال‌های اجباری", "ADMIN_CHANNELS")],
    [Markup.button.callback("⚙️ تنظیمات فعلی", "ADMIN_SETTINGS")],
    [Markup.button.callback("🏠 منوی اصلی", "MAIN")]
  ]));
});

bot.action("ADMIN_USERS", async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx)) return ctx.reply("دسترسی غیرمجاز.");
  const { count, error } = await supabase.from("ss_users").select("*", { count: "exact", head: true });
  if (error) {
    console.error(error);
    return ctx.reply("خطا در دریافت تعداد کاربران.");
  }
  await ctx.reply(`👥 تعداد کاربران ثبت‌شده: ${count || 0}`);
});

bot.action("ADMIN_PAYMENTS", async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx)) return ctx.reply("دسترسی غیرمجاز.");

  const { data, error } = await supabase
    .from("ss_payments").select("*").eq("status", "pending").order("id", { ascending: false }).limit(20);
  if (error) {
    console.error(error);
    return ctx.reply("خطا در دریافت پرداخت‌ها.");
  }
  if (!data?.length) return ctx.reply("پرداخت در انتظار وجود ندارد.");

  for (const payment of data) {
    await ctx.reply(
      `پرداخت شماره ${payment.id}\nمبلغ: ${payment.amount} ${payment.currency || ""}`,
      Markup.inlineKeyboard([[
        Markup.button.callback("✅ تأیید", `PAY_APPROVE_${payment.id}`),
        Markup.button.callback("❌ رد", `PAY_REJECT_${payment.id}`)
      ]])
    );
  }
});

bot.action("ADMIN_CHANNELS", async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx)) return ctx.reply("دسترسی غیرمجاز.");

  const { data, error } = await supabase.from("ss_channels").select("*");
  if (error) {
    console.error(error);
    return ctx.reply("خطا در دریافت کانال‌ها.");
  }
  if (!data?.length) return ctx.reply("هنوز کانالی ثبت نشده است. مدیریت افزودن کانال در نسخه بعدی تکمیل می‌شود.");

  for (const channel of data) {
    await ctx.reply(
      `📢 ${channel.channel_name || "Channel"}\nشناسه: ${channel.channel_id}\nفعال: ${channel.is_active ? "بله" : "خیر"}`
    );
  }
});

bot.action("ADMIN_SETTINGS", async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx)) return ctx.reply("دسترسی غیرمجاز.");

  const commission = await getSetting("commission_percent", "5");
  const trial = await getSetting("trial_days", "3");
  const card = await getSetting("payment_card", "ثبت نشده");
  await ctx.reply(`⚙️ تنظیمات\nکمیسیون: ${commission}%\nمدت آزمایشی: ${trial} روز\nشماره کارت: ${card}`);
});

bot.on("text", async (ctx) => {
  const state = states.get(ctx.from.id);
  if (!state) return;

  try {
    const user = await findUser(ctx.from.id);
    if (!user) return ctx.reply(t(ctx, "noUser"));
    const value = ctx.message.text.trim();

    if (state === "SOCIAL_USERNAME") {
      const { error } = await supabase.from("ss_social_accounts").insert({
        user_id: user.id,
        platform: ctx.session.platform,
        account_name: value,
        status: "pending"
      });
      if (error) throw error;
      states.delete(ctx.from.id);
      return ctx.reply("حساب شما برای بررسی ثبت شد. رمز عبور یا اطلاعات ورود را ارسال نکنید.");
    }

    if (state === "SELL_FOLLOWERS") {
      const followers = Number(value);
      if (!Number.isSafeInteger(followers) || followers < 0) return ctx.reply(t(ctx, "followersPrompt"));
      ctx.session.sellFollowers = followers;
      states.set(ctx.from.id, "SELL_PRICE");
      return ctx.reply(t(ctx, "pricePrompt"));
    }

    if (state === "SELL_PRICE") {
      const price = Number(value);
      if (!Number
