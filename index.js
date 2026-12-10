require("dotenv").config();

const { Telegraf, Markup } = require("telegraf");
const { createClient } = require("@supabase/supabase-js");

// ===============================
// 1. CONFIGURATION
// ===============================

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN_ID = Number(process.env.ADMIN_TELEGRAM_ID);

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY;

if (!TOKEN || !ADMIN_ID || !SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error("Missing required environment variables.");
}

const bot = new Telegraf(TOKEN);

const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_KEY
);

// Temporary conversation states
const states = new Map();

// ===============================
// 2. LANGUAGES
// ===============================

const texts = {
    fa: {
        welcome: "به Super Social AI خوش آمدید 🌟",
        main: "منوی اصلی:",
        social: "شبکه‌های اجتماعی",
        ai: "هوش مصنوعی",
        market: "خرید و فروش حساب",
        subscription: "خرید اشتراک",
        support: "پشتیبانی",
        settings: "تنظیمات",
        admin: "مدیریت",
        back: "بازگشت",
        locked: "🔒 بخش هوش مصنوعی مخصوص کاربران دارای اشتراک فعال است.",
        choose: "لطفاً یک گزینه انتخاب کنید.",
        registered: "ثبت‌نام شما با موفقیت انجام شد.",
        payment: "لطفاً تصویر رسید پرداخت را ارسال کنید.",
        waiting: "درخواست شما برای بررسی مدیر ارسال شد.",
        approved: "پرداخت شما تأیید شد. اشتراک شما فعال گردید.",
        rejected: "پرداخت شما رد شد. لطفاً با پشتیبانی تماس بگیرید.",
        supportMessage: "پیام خود را برای پشتیبانی بنویسید.",
        platform: "شبکه اجتماعی موردنظر را انتخاب کنید:",
        notMember: "برای استفاده از ربات، ابتدا در کانال‌های زیر عضو شوید:",
        check: "بررسی عضویت",
        noSubscription: "شما اشتراک فعال ندارید.",
        adminPanel: "پنل مدیریت",
        userCount: "تعداد کاربران",
        pendingPayments: "پرداخت‌های در انتظار",
        error: "خطایی رخ داد. لطفاً دوباره تلاش کنید."
    },

    en: {
        welcome: "Welcome to Super Social AI 🌟",
        main: "Main Menu:",
        social: "Social Networks",
        ai: "Artificial Intelligence",
        market: "Account Marketplace",
        subscription: "Buy Subscription",
        support: "Support",
        settings: "Settings",
        admin: "Admin",
        back: "Back",
        locked: "🔒 AI features are available to active subscribers only.",
        choose: "Please choose an option.",
        registered: "Registration completed successfully.",
        payment: "Please send your payment receipt image.",
        waiting: "Your request has been sent to the administrator.",
        approved: "Your payment was approved. Subscription activated.",
        rejected: "Your payment was rejected.",
        supportMessage: "Please write your support message.",
        platform: "Choose your social network:",
        notMember: "Please join the following channels first:",
        check: "Check Membership",
        noSubscription: "You do not have an active subscription.",
        adminPanel: "Admin Panel",
        userCount: "Number of Users",
        pendingPayments: "Pending Payments",
        error: "An error occurred. Please try again."
    }
};

function T(ctx, key) {
    const lang = ctx.session?.lang || "fa";
    return texts[lang]?.[key] || texts.fa[key] || key;
}

// ===============================
// 3. DATABASE FUNCTIONS
// ===============================

async function registerUser(ctx, language = "fa") {
    const telegramId = ctx.from.id;

    const { data, error } = await supabase
        .from("ss_users")
        .upsert({
            telegram_id: telegramId,
            username: ctx.from.username || null,
            first_name: ctx.from.first_name || null,
            language
        }, {
            onConflict: "telegram_id"
        })
        .select("id")
        .single();

    if (error) {
        console.error("Registration error:", error);
        throw error;
    }

    if (telegramId === ADMIN_ID) {
        await supabase
            .from("ss_admins")
            .upsert({
                telegram_id: telegramId
            }, {
                onConflict: "telegram_id"
            });
    }

    return data;
}

async function getUser(telegramId) {
    const { data, error } = await supabase
        .from("ss_users")
        .select("*")
        .eq("telegram_id", telegramId)
        .maybeSingle();

    if (error) throw error;

    return data;
}

async function isSubscribed(userId) {
    const now = new Date().toISOString();

    const { data, error } = await supabase
        .from("ss_subscriptions")
        .select("id")
        .eq("user_id", userId)
        .eq("status", "active")
        .gt("end_date", now)
        .limit(1);

    if (error) throw error;

    return data && data.length > 0;
}

async function getSetting(key, fallback = "") {
    const { data, error } = await supabase
        .from("ss_settings")
        .select("setting_value")
        .eq("setting_key", key)
        .maybeSingle();

    if (error) {
        console.error("Setting error:", error);
        return fallback;
    }

    return data?.setting_value ?? fallback;
}

// ===============================
// 4. ADMIN CHECK
// ===============================

function isAdmin(ctx) {
    return Number(ctx.from.id) === ADMIN_ID;
}

function adminKeyboard() {
    return Markup.inlineKeyboard([
        [
            Markup.button.callback("👥 Users", "ADMIN_USERS")
        ],
        [
            Markup.button.callback("💳 Pending Payments", "ADMIN_PAYMENTS")
        ],
        [
            Markup.button.callback("📢 Channels", "ADMIN_CHANNELS")
        ],
        [
            Markup.button.callback("⚙️ Settings", "ADMIN_SETTINGS")
        ],
        [
            Markup.button.callback("🏠 Main Menu", "MAIN")
        ]
    ]);
}

// ===============================
// 5. MAIN MENU
// ===============================

function mainKeyboard(ctx) {
    const buttons = [
        [
            Markup.button.callback("📱 " + T(ctx, "social"), "SOCIAL")
        ],
        [
            Markup.button.callback("🤖 " + T(ctx, "ai"), "AI")
        ],
        [
            Markup.button.callback("🛒 " + T(ctx, "market"), "MARKET")
        ],
        [
            Markup.button.callback("💎 " + T(ctx, "subscription"), "SUBSCRIPTION")
        ],
        [
            Markup.button.callback("🆘 " + T(ctx, "support"), "SUPPORT")
        ],
        [
            Markup.button.callback("⚙️ " + T(ctx, "settings"), "SETTINGS")
        ]
    ];

    if (isAdmin(ctx)) {
        buttons.push([
            Markup.button.callback("👑 " + T(ctx, "admin"), "ADMIN")
        ]);
    }

    return Markup.inlineKeyboard(buttons);
}

async function showMain(ctx) {
    await ctx.reply(
        T(ctx, "main"),
        mainKeyboard(ctx)
    );
}

// ===============================
// 6. CHANNEL MEMBERSHIP
// ===============================

async function checkChannels(ctx) {
    const { data, error } = await supabase
        .from("ss_channels")
        .select("*")
        .eq("is_active", true);

    if (error) {
        console.error("Channel error:", error);
        return true;
    }

    if (!data || data.length === 0) {
        return true;
    }

    const missing = [];

    for (const channel of data) {
        try {
            const member = await ctx.telegram.getChatMember(
                channel.channel_id,
                ctx.from.id
            );

            if (
                member.status === "left" ||
                member.status === "kicked"
            ) {
                missing.push(channel);
            }
        } catch (error) {
            console.error("Membership check error:", error);
            missing.push(channel);
        }
    }

    if (missing.length > 0) {
        let message = T(ctx, "notMember") + "\n\n";

        for (const channel of missing) {
            message += "📢 " + channel.channel_name + "\n";
            message += channel.channel_id + "\n\n";
        }

        await ctx.reply(
            message,
            Markup.inlineKeyboard([
                [
                    Markup.button.callback(
                        "✅ " + T(ctx, "check"),
                        "CHECK_CHANNELS"
                    )
                ]
            ])
        );

        return false;
    }

    return true;
}

// ===============================
// 7. START
// ===============================

bot.start(async (ctx) => {
    try {
        ctx.session = ctx.session || {};

        await ctx.reply(
            "🌍 زبان خود را انتخاب کنید:\nChoose your language:",
            Markup.inlineKeyboard([
                [
                    Markup.button.callback("فارسی", "LANG_FA"),
                    Markup.button.callback("English", "LANG_EN")
                ]
            ])
        );
    } catch (error) {
        console.error(error);
        await ctx.reply("خطا در شروع ربات.");
    }
});

// ===============================
// 8. LANGUAGE SELECTION
// ===============================

bot.action("LANG_FA", async (ctx) => {
    await ctx.answerCbQuery();

    ctx.session = ctx.session || {};
    ctx.session.lang = "fa";

    try {
        await registerUser(ctx, "fa");

        await ctx.reply(T(ctx, "registered"));

        if (await checkChannels(ctx)) {
            await showMain(ctx);
        }
    } catch (error) {
        console.error(error);
        await ctx.reply(T(ctx, "error"));
    }
});

bot.action("LANG_EN", async (ctx) => {
    await ctx.answerCbQuery();

    ctx.session = ctx.session || {};
    ctx.session.lang = "en";

    try {
        await registerUser(ctx, "en");

        await ctx.reply(T(ctx, "registered"));

        if (await checkChannels(ctx)) {
            await showMain(ctx);
        }
    } catch (error) {
        console.error(error);
        await ctx.reply(T(ctx, "error"));
    }
});

// ===============================
// 9. CHECK CHANNELS
// ===============================

bot.action("CHECK_CHANNELS", async (ctx) => {
    await ctx.answerCbQuery();

    if (await checkChannels(ctx)) {
        await showMain(ctx);
    }
});

// ===============================
// 10. MAIN MENU BUTTON
// ===============================

bot.action("MAIN", async (ctx) => {
    await ctx.answerCbQuery();
    await showMain(ctx);
});

// ===============================
// 11. SOCIAL NETWORKS
// ===============================

bot.action("SOCIAL", async (ctx) => {
    await ctx.answerCbQuery();

    await ctx.reply(
        T(ctx, "platform"),
        Markup.inlineKeyboard([
            [
                Markup.button.callback("Instagram", "PLATFORM_INSTAGRAM")
            ],
            [
                Markup.button.callback("YouTube", "PLATFORM_YOUTUBE")
            ],
            [
                Markup.button.callback("TikTok", "PLATFORM_TIKTOK")
            ],
            [
                Markup.button.callback("Facebook", "PLATFORM_FACEBOOK")
            ],
            [
                Markup.button.callback("⬅️ Back", "MAIN")
            ]
        ])
    );
});

bot.action(
    /^PLATFORM_(INSTAGRAM|YOUTUBE|TIKTOK|FACEBOOK)$/,
    async (ctx) => {
        await ctx.answerCbQuery();

        const platform = ctx.match[1].toLowerCase();

        ctx.session = ctx.session || {};
        ctx.session.platform = platform;

        await ctx.reply(
            "شبکه انتخاب‌شده: " + platform +
            "\n\nبرای ثبت حساب، نام کاربری حساب خود را ارسال کنید."
        );

        states.set(ctx.from.id, "SOCIAL_USERNAME");
    }
);

// ===============================
// 12. SUBSCRIPTION
// ===============================

bot.action("SUBSCRIPTION", async (ctx) => {
    await ctx.answerCbQuery();

    await ctx.reply(
        "💎 پلن اشتراک خود را انتخاب کنید:",
        Markup.inlineKeyboard([
            [
                Markup.button.callback("یک ماهه", "PLAN_MONTHLY")
            ],
            [
                Markup.button.callback("سه ماهه", "PLAN_QUARTERLY")
            ],
            [
                Markup.button.callback("یک ساله", "PLAN_YEARLY")
            ],
            [
                Markup.button.callback("⬅️ بازگشت", "MAIN")
            ]
        ])
    );
});

bot.action(
    /^PLAN_(MONTHLY|QUARTERLY|YEARLY)$/,
    async (ctx) => {
        await ctx.answerCbQuery();

        const plan = ctx.match[1].toLowerCase();

        const user = await getUser(ctx.from.id);

        if (!user) {
            return ctx.reply("ابتدا /start را اجرا کنید.");
        }

        const price = await getSetting(
            "price_" + plan,
            "0"
        );

        const card = await getSetting(
            "payment_card",
            "اطلاعات کارت هنوز توسط مدیر ثبت نشده است."
        );

        const cardName = await getSetting(
            "payment_name",
            ""
        );

        const { data: subscription, error } = await supabase
            .from("ss_subscriptions")
            .insert({
                user_id: user.id,
                plan,
                status: "pending"
            })
            .select("id")
            .single();

        if (error) {
            console.error(error);
            return ctx.reply(T(ctx, "error"));
        }

        const { data: payment, error: paymentError } = await supabase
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

        if (paymentError) {
            console.error(paymentError);
            return ctx.reply(T(ctx, "error"));
        }

        ctx.session = ctx.session || {};
        ctx.session.paymentId = payment.id;

        await ctx.reply(
            "💳 اطلاعات پرداخت:\n\n" +
            "شماره کارت: " + card +
            "\nنام صاحب کارت: " + cardName +
            "\nمبلغ: " + price +
            "\n\n" + T(ctx, "payment")
        );

        states.set(ctx.from.id, "PAYMENT_RECEIPT");
    }
);

// ===============================
// 13. PAYMENT RECEIPT
// ===============================

bot.on("photo", async (ctx) => {
    if (states.get(ctx.from.id) !== "PAYMENT_RECEIPT") {
        return;
    }

    const paymentId = ctx.session?.paymentId;

    if (!paymentId) {
        return ctx.reply("درخواست پرداخت پیدا نشد.");
    }

    const photo = ctx.message.photo;
    const fileId = photo[photo.length - 1].file_id;

    const { error } = await supabase
        .from("ss_payment_receipts")
        .insert({
            payment_id: paymentId,
            storage_path: fileId
        });

    if (error) {
        console.error(error);
        return ctx.reply(T(ctx, "error"));
    }

    states.delete(ctx.from.id);

    await ctx.reply(T(ctx, "waiting"));

    await bot.telegram.sendMessage(
        ADMIN_ID,
        "💳 رسید پرداخت جدید\n" +
        "شناسه پرداخت: " + paymentId,
        Markup.inlineKeyboard([
            [
                Markup.button.callback(
                    "✅ تأیید",
                    "PAY_APPROVE_" + paymentId
                ),
                Markup.button.callback(
                    "❌ رد",
                    "PAY_REJECT_" + paymentId
                )
            ]
        ])
    );

    await bot.telegram.sendPhoto(
        ADMIN_ID,
        fileId
    );
});

// ===============================
// 14. ADMIN PAYMENT APPROVAL
// ===============================

bot.action(/^PAY_APPROVE_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();

    if (!isAdmin(ctx)) {
        return ctx.reply("دسترسی غیرمجاز.");
    }

    const paymentId = Number(ctx.match[1]);

    const { data: payment, error } = await supabase
        .from("ss_payments")
        .select("*")
        .eq("id", paymentId)
        .single();

    if (error || !payment) {
        return ctx.reply("پرداخت پیدا نشد.");
    }

    const { data: subscription, error: subError } = await supabase
        .from("ss_subscriptions")
        .select("*")
        .eq("id", payment.subscription_id)
        .single();

    if (subError || !subscription) {
        return ctx.reply("اشتراک پیدا نشد.");
    }

    const now = new Date();
    const end = new Date(now);

    if (subscription.plan === "monthly") {
        end.setMonth(end.getMonth() + 1);
    } else if (subscription.plan === "quarterly") {
        end.setMonth(end.getMonth() + 3);
    } else if (subscription.plan === "yearly") {
        end.setFullYear(end.getFullYear() + 1);
    }

    const { error: paymentUpdateError } = await supabase
        .from("ss_payments")
        .update({ status: "approved" })
        .eq("id", paymentId);

    if (paymentUpdateError) {
        return ctx.reply("خطا در تأیید پرداخت.");
    }

    const { error: subscriptionUpdateError } = await supabase
        .from("ss_subscriptions")
        .update({
            status: "active",
            start_date: now.toISOString(),
            end_date: end.toISOString()
        })
        .eq("id", subscription.id);

    if (subscriptionUpdateError) {
        return ctx.reply("خطا در فعال‌سازی اشتراک.");
    }

    await bot.telegram.sendMessage(
        payment.user_id === null ? ADMIN_ID :
        (await supabase
            .from("ss_users")
            .select("telegram_id")
            .eq("id", payment.user_id)
            .single()).data.telegram_id,
        T({ session: { lang: "fa" } }, "approved")
    );

    await ctx.reply("اشتراک با موفقیت فعال شد.");
});

bot.action(/^PAY_REJECT_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();

    if (!isAdmin(ctx)) {
        return ctx.reply("دسترسی غیرمجاز.");
    }

    const paymentId = Number(ctx.match[1]);

    const { data: payment } = await supabase
        .from("ss_payments")
        .select("*")
        .eq("id", paymentId)
        .single();

    if (!payment) {
        return ctx.reply("پرداخت پیدا نشد.");
    }

    await supabase
        .from("ss_payments")
        .update({ status: "rejected" })
        .eq("id", paymentId);

    await supabase
        .from("ss_subscriptions")
        .update({ status: "rejected" })
        .eq("id", payment.subscription_id);

    const { data: user } = await supabase
        .from("ss_users")
        .select("telegram_id")
        .eq("id", payment.user_id)
        .single();

    if (user) {
        await bot.telegram.sendMessage(
            user.telegram_id,
            T({ session: { lang: "fa" } }, "rejected")
        );
    }

    await ctx.reply("پرداخت رد شد.");
});

// ===============================
// 15. AI SECTION
// ===============================

bot.action("AI", async (ctx) => {
    await ctx.answerCbQuery();

    const user = await getUser(ctx.from.id);

    if (!user) {
        return ctx.reply("ابتدا /start را اجرا کنید.");
    }

    if (!(await isSubscribed(user.id))) {
        return ctx.reply(
            "🔒 بخش هوش مصنوعی قفل است.\n\n" +
            "با خرید اشتراک می‌توانید به امکانات ویژه دسترسی پیدا کنید.\n\n" +
            "✨ تولید متن با هوش مصنوعی\n" +
            "🎬 تولید ویدیو\n" +
            "#️⃣ ساخت هشتگ فارسی و انگلیسی\n\n" +
            "برای فعال‌سازی اشتراک اقدام کنید.",
            Markup.inlineKeyboard([
                [
                    Markup.button.callback("💎 خرید اشتراک", "SUBSCRIPTION")
                ],
                [
                    Markup.button.callback("⬅️ بازگشت", "MAIN")
                ]
            ])
        );
    }

    await ctx.reply(
        "🤖 اشتراک شما فعال است.\n\n" +
        "اتصال سرویس تولید متن و ویدیو هنوز باید با کلید API انجام شود."
    );
});

// ===============================
// 16. MARKETPLACE
// ===============================

bot.action("MARKET", async (ctx) => {
    await ctx.answerCbQuery();

   
