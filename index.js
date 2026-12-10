require("dotenv").config();

const { Telegraf, Markup } = require("telegraf");
const { createClient } = require("@supabase/supabase-js");

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY;
const ADMIN_ID = String(process.env.ADMIN_TELEGRAM_ID || "");

if (!BOT_TOKEN || !SUPABASE_URL || !SUPABASE_KEY || !ADMIN_ID) {
    throw new Error("Missing required Railway environment variables");
}

const bot = new Telegraf(BOT_TOKEN);

const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_KEY
);

// ===============================
// LANGUAGE
// ===============================

const languages = {};

function lang(ctx) {
    return languages[String(ctx.from.id)] || "fa";
}

function isAdmin(ctx) {
    return String(ctx.from.id) === ADMIN_ID;
}

// ===============================
// DATABASE
// ===============================

async function getUser(telegramId) {
    const { data, error } = await supabase
        .from("ss_users")
        .select("*")
        .eq("telegram_id", telegramId)
        .maybeSingle();

    if (error) throw error;
    return data;
}

async function registerUser(ctx) {
    const telegramId = ctx.from.id;

    const { error } = await supabase
        .from("ss_users")
        .upsert({
            telegram_id: telegramId,
            username: ctx.from.username || "",
            first_name: ctx.from.first_name || "",
            language: lang(ctx)
        }, {
            onConflict: "telegram_id"
        });

    if (error) throw error;

    const { error: adminError } = await supabase
        .from("ss_admins")
        .upsert({
            telegram_id: Number(ADMIN_ID)
        }, {
            onConflict: "telegram_id"
        });

    if (adminError) throw adminError;
}

// ===============================
// SUBSCRIPTION CHECK
// ===============================

async function hasActiveSubscription(telegramId) {

    const user = await getUser(telegramId);

    if (!user) return false;

    const { data, error } = await supabase
        .from("ss_subscriptions")
        .select("*")
        .eq("user_id", user.id)
        .eq("status", "active")
        .order("end_date", { ascending: false });

    if (error) throw error;

    const now = new Date();

    return (data || []).some(sub => {
        return sub.end_date &&
            new Date(sub.end_date) > now;
    });
}

// ===============================
// REQUIRED CHANNELS
// ===============================

async function checkChannels(ctx) {

    const { data, error } = await supabase
        .from("ss_channels")
        .select("*")
        .eq("is_active", true);

    if (error) throw error;

    for (const channel of (data || [])) {

        try {
            const member = await ctx.telegram.getChatMember(
                channel.channel_id,
                ctx.from.id
            );

            if (
                member.status === "left" ||
                member.status === "kicked"
            ) {
                return false;
            }

        } catch (error) {
            console.error("Channel check:", error.message);
            return false;
        }
    }

    return true;
}

// ===============================
// MAIN MENU
// ===============================

function mainMenu(ctx) {

    const fa = lang(ctx) === "fa";

    const buttons = [
        [
            Markup.button.callback(
                fa ? "🤖 هوش مصنوعی" : "🤖 AI",
                "AI"
            )
        ],
        [
            Markup.button.callback(
                fa ? "💎 خرید اشتراک" : "💎 Buy Subscription",
                "PLANS"
            )
        ],
        [
            Markup.button.callback(
                fa ? "📱 شبکه‌های اجتماعی" : "📱 Social Media",
                "SOCIAL"
            )
        ],
        [
            Markup.button.callback(
                fa ? "🛒 خرید و فروش حساب" : "🛒 Marketplace",
                "MARKET"
            )
        ],
        [
            Markup.button.callback(
                fa ? "🎫 پشتیبانی" : "🎫 Support",
                "SUPPORT"
            )
        ],
        [
            Markup.button.callback(
                fa ? "🌐 تغییر زبان" : "🌐 Language",
                "LANGUAGE"
            )
        ]
    ];

    if (isAdmin(ctx)) {
        buttons.push([
            Markup.button.callback(
                "👑 مدیریت / Admin",
                "ADMIN"
            )
        ]);
    }

    return Markup.inlineKeyboard(buttons);
}

async function showMenu(ctx) {

    const fa = lang(ctx) === "fa";

    await ctx.reply(
        fa
            ? "🌟 به Super Social AI خوش آمدید!\n\nیک بخش را انتخاب کنید:"
            : "🌟 Welcome to Super Social AI!\n\nChoose a section:",
        mainMenu(ctx)
    );
}

// ===============================
// START
// ===============================

bot.start(async (ctx) => {

    try {

        const user = await getUser(ctx.from.id);

        if (!user) {
            return ctx.reply(
                "🌍 زبان خود را انتخاب کنید:\n\nChoose your language:",
                Markup.inlineKeyboard([
                    [
                        Markup.button.callback("فارسی", "SET_FA"),
                        Markup.button.callback("English", "SET_EN")
                    ]
                ])
            );
        }

        languages[String(ctx.from.id)] = user.language || "fa";

        await showMenu(ctx);

    } catch (error) {
        console.error(error);
        ctx.reply("مشکلی در اتصال به دیتابیس وجود دارد.");
    }
});

// ===============================
// LANGUAGE
// ===============================

bot.action("SET_FA", async (ctx) => {

    languages[String(ctx.from.id)] = "fa";

    await registerUser(ctx);

    await ctx.answerCbQuery("زبان فارسی انتخاب شد");

    await showMenu(ctx);
});

bot.action("SET_EN", async (ctx) => {

    languages[String(ctx.from.id)] = "en";

    await registerUser(ctx);

    await ctx.answerCbQuery("English selected");

    await showMenu(ctx);
});

bot.action("LANGUAGE", async (ctx) => {

    await ctx.answerCbQuery();

    await ctx.reply(
        "زبان موردنظر را انتخاب کنید / Choose language:",
        Markup.inlineKeyboard([
            [
                Markup.button.callback("فارسی", "SET_FA"),
                Markup.button.callback("English", "SET_EN")
            ]
        ])
    );
});

// ===============================
// AI SECTION
// ===============================

bot.action("AI", async (ctx) => {

    await ctx.answerCbQuery();

    try {

        const active = await hasActiveSubscription(ctx.from.id);

        if (!active) {

            const fa = lang(ctx) === "fa";

            return ctx.reply(
                fa
                ? `🚀 به دنیای هوش مصنوعی Super Social AI خوش آمدید!

🤖 قدرت هوش مصنوعی را برای رشد شبکه‌های اجتماعی خود کشف کنید!

✨ تولید متن‌های حرفه‌ای و تبلیغاتی
🎬 ساخت ویدیو با هوش مصنوعی
🔥 تولید هشتگ‌های فارسی و انگلیسی
📈 ایده‌پردازی برای رشد پیج
💡 تولید محتوای جذاب و خلاقانه

━━━━━━━━━━━━━━

🔒 امکانات هوش مصنوعی در حال حاضر قفل هستند.

💎 با خرید اشتراک، قفل این دنیای شگفت‌انگیز را باز کنید!

👇 همین حالا اشتراک خود را انتخاب کنید.`
                : `🚀 Welcome to Super Social AI!

🤖 Discover AI-powered social media growth!

✨ Professional content writing
🎬 AI video generation
🔥 Persian and English hashtags
📈 Social media growth ideas
💡 Creative content generation

━━━━━━━━━━━━━━

🔒 AI features are currently locked.

💎 Subscribe to unlock the full AI experience!`,
                Markup.inlineKeyboard([
                    [
                        Markup.button.callback(
                            fa ? "💎 خرید اشتراک" : "💎 Buy Subscription",
                            "PLANS"
                        )
                    ],
                    [
                        Markup.button.callback(
                            fa ? "🔙 بازگشت" : "🔙 Back",
                            "HOME"
                        )
                    ]
                ])
            );
        }

        return ctx.reply(
            lang(ctx) === "fa"
                ? "🤖 اشتراک شما فعال است!\n\nبخش‌های هوش مصنوعی به‌زودی با اتصال سرویس AI فعال می‌شوند."
                : "🤖 Your subscription is active!\n\nAI services will be available after connecting the AI provider."
        );

    } catch (error) {
        console.error(error);
        ctx.reply("خطا در بررسی اشتراک.");
    }
});

// ===============================
// SUBSCRIPTION PLANS
// ===============================

bot.action("PLANS", async (ctx) => {

    await ctx.answerCbQuery();

    const fa = lang(ctx) === "fa";

    await ctx.reply(
        fa
            ? "💎 یکی از طرح‌های اشتراک را انتخاب کنید:"
            : "💎 Choose your subscription plan:",
        Markup.inlineKeyboard([
            [
                Markup.button.callback(
                    fa ? "📅 ماهانه" : "📅 Monthly",
                    "PLAN_MONTHLY"
                )
            ],
            [
                Markup.button.callback(
                    fa ? "📆 سه‌ماهه" : "📆 Quarterly",
                    "PLAN_QUARTERLY"
                )
            ],
            [
                Markup.button.callback(
                    fa ? "🗓 سالانه" : "🗓 Yearly",
                    "PLAN_YEARLY"
                )
            ],
            [
                Markup.button.callback(
                    fa ? "🔙 بازگشت" : "🔙 Back",
                    "HOME"
                )
            ]
        ])
    );
});

// ===============================
// CREATE SUBSCRIPTION REQUEST
// ===============================

bot.action(
    /^PLAN_(MONTHLY|QUARTERLY|YEARLY)$/,
    async (ctx) => {

        await ctx.answerCbQuery();

        try {

            const user = await getUser(ctx.from.id);

            if (!user) {
                return ctx.reply("ابتدا /start را اجرا کنید.");
            }

            const plan = ctx.match[1].toLowerCase();

            const { error } = await supabase
                .from("ss_subscriptions")
                .insert({
                    user_id: user.id,
                    plan: plan,
                    status: "pending"
                });

            if (error) throw error;

            await ctx.reply(
                lang(ctx) === "fa"
                    ? "✅ درخواست اشتراک شما ثبت شد.\n\nپس از بررسی و تأیید مدیر، اشتراک شما فعال می‌شود."
                    : "✅ Your subscription request has been registered.\n\nYour subscription will activate after admin approval."
            );

            await bot.telegram.sendMessage(
                ADMIN_ID,
                `🔔 درخواست اشتراک جدید

User ID: ${ctx.from.id}
Plan: ${plan}

برای بررسی وارد پنل مدیریت شوید.`
            );

        } catch (error) {
            console.error(error);
            ctx.reply("خطا در ثبت درخواست اشتراک.");
        }
    }
);

// ===============================
// ADMIN PANEL
// ===============================

bot.action("ADMIN", async (ctx) => {

    await ctx.answerCbQuery();

    if (!isAdmin(ctx)) {
        return ctx.reply("⛔ دسترسی غیرمجاز.");
    }

    await ctx.reply(
        "👑 پنل مدیریت Super Social AI\n\nبخش موردنظر را انتخاب کنید:",
        Markup.inlineKeyboard([
            [
                Markup.button.callback(
                    "👥 تعداد کاربران",
                    "ADMIN_USERS"
                )
            ],
            [
                Markup.button.callback(
                    "💎 درخواست‌های اشتراک",
                    "ADMIN_PENDING"
                )
            ],
            [
                Markup.button.callback(
                    "📢 مدیریت کانال‌ها",
                    "ADMIN_CHANNELS"
                )
            ],
            [
                Markup.button.callback(
                    "🔙 منوی اصلی",
                    "HOME"
                )
            ]
        ])
    );
});

// ===============================
// ADMIN: USER COUNT
// ===============================

bot.action("ADMIN_USERS", async (ctx) => {

    await ctx.answerCbQuery();

    if (!isAdmin(ctx)) return;

    const { count, error } = await supabase
        .from("ss_users")
        .select("*", { count: "exact", head: true });

    if (error) {
        return ctx.reply("خطا در دریافت تعداد کاربران.");
    }

    await ctx.reply(`👥 تعداد کاربران ثبت‌شده: ${count}`);
