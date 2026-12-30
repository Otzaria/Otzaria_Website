import { encryptToken } from '@/app/api/user/unsubscribe/route'; 
import User from '@/models/User'; 
import dbConnect from '@/lib/db';
import { formatPluginStatus } from '@/lib/pluginSubmission';
import { createSmtpTransport } from '@/lib/smtp-transport';
import {
    cleanBookName,
    escapeHtml,
    renderPluginChanges,
    buildStaleReminderHtml,
    formatPluginReportType,
    isWebPluginReport,
    renderPluginReportImagesBlock,
} from '@/lib/email-templates';
import { REPLY_ABOVE_MARKER } from '@/lib/app-reports/inbound';
import { hebrewDays, PAGE_RELEASE_AFTER_DAYS, PAGE_REMIND_AFTER_DAYS } from '@/lib/pageClaimPolicy';
import { appReportMailBranding } from '@/lib/app-reports/mail-text';

// הודעות העדכונים נבנות כאן; השליחה נעשית בתור המנות המשותף.
export { buildUpdateNotificationMail } from '@/lib/update-notifications/mail';

// Transporter מרכזי — הגדרות TLS/timeouts מאוחדות ב-src/lib/smtp-transport.js
function createTransporter() {
    return createSmtpTransport();
}

// שליחת התראה למנהלים על העלאה חדשה של משתמש
export async function sendUploadNotification(uploadData) {
    try {
        await dbConnect();
        
        // מציאת כל המנהלים שרשומים להתראות (לא כולל את המעלה עצמו)
        const admins = await User.find({
            role: 'admin',
            'uploadNotifications.enabled': true,
            isVerified: true,
            email: { $ne: uploadData.uploaderEmail }
        });
        
        if (admins.length === 0) {
            return { sent: false, reason: 'no_subscribers' };
        }

        // סינון מנהלים לפי סוג ההעלאה
        const uploadType = uploadData.uploadType || 'single_page';
        
        const subscribedAdmins = admins.filter(admin => {
            const prefs = admin.uploadNotifications;
            if (uploadType === 'full_book') return prefs.fullBook;
            if (uploadType === 'single_page') return prefs.singlePage;
            return false;
        });

        if (subscribedAdmins.length === 0) {
            return { sent: false, reason: 'no_matching_subscribers' };
        }

        const transporter = createTransporter();

        const uploadTypeLabels = {
            full_book: 'ספר שלם',
            single_page: 'עמוד אחרון בספר'
        };

        const uploadTypeLabel = uploadTypeLabels[uploadType] || 'העלאה';
        const adminUrl = `${process.env.NEXTAUTH_URL}/library/admin/uploads`;
        const logoUrl = `${process.env.NEXTAUTH_URL}/logo.png`;
        
        // ניקוי שם הספר ממספר עמוד
        const cleanedBookName = cleanBookName(uploadData.bookName);

        const sendPromises = subscribedAdmins.map(async (admin) => {
            // יצירת טוקן מאובטח להסרה מהתראות
            const secureToken = encryptToken(admin.email);
            const unsubUrl = `${process.env.NEXTAUTH_URL}/api/user/unsubscribe?t=${secureToken}&action=upload_notifications`;
            
            const emailHtml = `
            <div dir="rtl" style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 40px; text-align: center;">
                <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); overflow: hidden;">
                    <div style="background-color: #ffffff; padding: 20px; border-bottom: 3px solid #d4a373;">
                        <img src="${logoUrl}" alt="Otzaria Logo" style="width: 120px; height: auto;">
                        <h2 style="color: #d4a373; font-size: 20px; margin: 5px 0 0 0; font-weight: bold;">ספריית אוצריא</h2>
                    </div>
                    <div style="padding: 30px; color: #333333;">
                        <h1 style="color: #2c3e50; font-size: 24px; margin-bottom: 10px;">העלאה חדשה התקבלה!</h1>
                        <div style="background-color: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0; text-align: right;">
                            <p style="margin: 8px 0;"><strong>סוג:</strong> ${uploadTypeLabel}</p>
                            <p style="margin: 8px 0;"><strong>שם הספר:</strong> ${cleanedBookName || 'לא צוין'}</p>
                            <p style="margin: 8px 0;"><strong>הועלה על ידי:</strong> ${uploadData.uploadedBy || 'אורח'}</p>
                            <p style="margin: 8px 0;"><strong>שם הקובץ:</strong> ${uploadData.originalFileName || 'לא ידוע'}</p>
                        </div>
                        <div style="margin: 30px 0;">
                            <a href="${adminUrl}" style="background-color: #d4a373; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px;">
                                עבור לניהול העלאות
                            </a>
                        </div>
                    </div>
                    <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #eee; font-size: 11px; color: #999; text-align: center;">
                        קיבלת הודעה זו כי נרשמת לעדכונים על העלאות משתמשים.
                        <br>
                        <a href="${unsubUrl}" style="color: #999; text-decoration: underline;">הסרה מרשימת התפוצה<br>שים לב שלא תקבל עוד עדכונים על העלאות!</a>
                    </div>
                </div>
            </div>
            `;
            
            try {
                await transporter.sendMail({
                    from: {
                        name: "ספריית אוצריא - ניהול",
                        address: process.env.SMTP_FROM
                    },
                    to: admin.email,
                    replyTo: process.env.SMTP_REPLY_TO || process.env.SMTP_FROM,
                    subject: `📤 העלאה חדשה: ${uploadTypeLabel} - ${cleanedBookName}`,
                    headers: {
                        'List-Unsubscribe': `<${unsubUrl}>`,
                        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
                    },
                    html: emailHtml
                });
                return { success: true, email: admin.email };
            } catch (error) {
                console.error(`Failed to send email to ${admin.email}:`, error);
                return { success: false, email: admin.email, error: error.message };
            }
        });

        const results = await Promise.allSettled(sendPromises);
        
        const successful = results.filter(r => r.status === 'fulfilled' && r.value.success).length;
        const failed = results.filter(r => r.status === 'rejected' || (r.status === 'fulfilled' && !r.value.success)).length;
        
        return { sent: true, count: subscribedAdmins.length, successful, failed };

    } catch (error) {
        console.error('Upload Notification Error:', error);
        return { sent: false, error: error.message };
    }
}

// שליחת התראה למנהלים על העלאת תוסף חדש או עדכון
export async function sendPluginUploadNotification(pluginData) {
    try {
        await dbConnect();
        
        // מציאת כל המנהלים שרשומים להתראות על תוספים (לא כולל את המעלה עצמו)
        const admins = await User.find({
            role: 'admin',
            'pluginNotifications.enabled': true,
            isVerified: true,
            email: { $ne: pluginData.uploaderEmail }
        });
        
        if (admins.length === 0) {
            return { sent: false, reason: 'no_subscribers' };
        }

        const transporter = createTransporter();

        const adminUrl = `${process.env.NEXTAUTH_URL}/library/admin/plugins`;
        const logoUrl = `${process.env.NEXTAUTH_URL}/logo.png`;

        const isUpdate = pluginData.submissionType === 'update';
        const title = isUpdate ? '✏️ עדכון לתוסף קיים ממתין לאישור' : '🔌 תוסף חדש הועלה!';
        const subject = isUpdate
            ? `✏️ עדכון תוסף ממתין לאישור: ${pluginData.pluginName}`
            : `🔌 תוסף חדש הועלה: ${pluginData.pluginName}`;
        const introText = isUpdate
            ? 'נשלחה עריכה לתוסף קיים, והיא ממתינה לאישור שלך לפני שתתעדכן בחנות.'
            : 'התוסף ממתין לאישור שלך לפני שיופיע בחנות התוספים.';
        const changesHtml = renderPluginChanges(pluginData.changes);
        const safePluginName = escapeHtml(pluginData.pluginName || 'לא צוין');
        const safeVersion = escapeHtml(pluginData.version || 'לא צוין');
        const safeAuthor = escapeHtml(pluginData.author || 'לא ידוע');
        const safeUploadedBy = escapeHtml(pluginData.uploadedBy || 'אורח');
        const safeShortDescription = pluginData.shortDescription ? escapeHtml(pluginData.shortDescription) : '';

        const sendPromises = admins.map(async (admin) => {
            // יצירת טוקן מאובטח להסרה מהתראות
            const secureToken = encryptToken(admin.email);
            const unsubUrl = `${process.env.NEXTAUTH_URL}/api/user/unsubscribe?t=${secureToken}&action=plugin_notifications`;
            
            const emailHtml = `
            <div dir="rtl" style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 40px; text-align: center;">
                <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); overflow: hidden;">
                    <div style="background-color: #ffffff; padding: 20px; border-bottom: 3px solid #d4a373;">
                        <img src="${logoUrl}" alt="Otzaria Logo" style="width: 120px; height: auto;">
                        <h2 style="color: #d4a373; font-size: 20px; margin: 5px 0 0 0; font-weight: bold;">ספריית אוצריא</h2>
                    </div>
                    <div style="padding: 30px; color: #333333;">
                        <h1 style="color: #2c3e50; font-size: 24px; margin-bottom: 10px;">${title}</h1>
                        <div style="background-color: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0; text-align: right;">
                            <p style="margin: 8px 0;"><strong>שם התוסף:</strong> ${safePluginName}</p>
                            <p style="margin: 8px 0;"><strong>גרסה:</strong> ${safeVersion}</p>
                            <p style="margin: 8px 0;"><strong>מפתח:</strong> ${safeAuthor}</p>
                            <p style="margin: 8px 0;"><strong>הועלה על ידי:</strong> ${safeUploadedBy}</p>
                            ${safeShortDescription ? `<p style="margin: 8px 0;"><strong>תיאור:</strong> ${safeShortDescription}</p>` : ''}
                        </div>
                        ${changesHtml}
                        <div style="margin: 30px 0;">
                            <a href="${adminUrl}" style="background-color: #d4a373; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px;">
                                עבור לניהול תוספים
                            </a>
                        </div>
                        <p style="color: #666; font-size: 14px; margin-top: 20px;">
                            ${introText}
                        </p>
                    </div>
                    <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #eee; font-size: 11px; color: #999; text-align: center;">
                        קיבלת הודעה זו כי נרשמת לעדכונים על העלאות תוספים.
                        <br>
                        <a href="${unsubUrl}" style="color: #999; text-decoration: underline;">הסרה מרשימת התפוצה<br>שים לב שלא תקבל עוד עדכונים על העלאות!</a>
                    </div>
                </div>
            </div>
            `;
            
            try {
                await transporter.sendMail({
                    from: {
                        name: "ספריית אוצריא - ניהול",
                        address: process.env.SMTP_FROM
                    },
                    to: admin.email,
                    replyTo: process.env.SMTP_REPLY_TO || process.env.SMTP_FROM,
                    subject,
                    headers: {
                        'List-Unsubscribe': `<${unsubUrl}>`,
                        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
                    },
                    html: emailHtml
                });
                return { success: true, email: admin.email };
            } catch (error) {
                console.error(`Failed to send email to ${admin.email}:`, error);
                return { success: false, email: admin.email, error: error.message };
            }
        });

        const results = await Promise.allSettled(sendPromises);
        
        const successful = results.filter(r => r.status === 'fulfilled' && r.value.success).length;
        const failed = results.filter(r => r.status === 'rejected' || (r.status === 'fulfilled' && !r.value.success)).length;
        
        return { sent: true, count: admins.length, successful, failed };

    } catch (error) {
        console.error('Plugin Upload Notification Error:', error);
        return { sent: false, error: error.message };
    }
}

// מייל "ספר חדש בספרייה" לנמען אחד — עם קישור הסרה אישי. השליחה עצמה במנות, מתור ב-DB:
// src/lib/book-notifications/worker.js (issue #306 — שליחה של מאות מיילים בתוך הבקשה נתקעה
// והספק חסם את השליחה).
export function buildBookNotificationMail({ email, bookName, bookSlug }) {
    const secureToken = encryptToken(email);

    const unsubUrl = `${process.env.NEXTAUTH_URL}/api/user/unsubscribe?t=${secureToken}&action=new_books`;

    const safeSlug = bookSlug ? encodeURIComponent(bookSlug) : '';
    const bookLink = safeSlug
        ? `${process.env.NEXTAUTH_URL}/library/books/${safeSlug}`
        : `${process.env.NEXTAUTH_URL}/library`;
    const logoUrl = `${process.env.NEXTAUTH_URL}/logo.png`;
    const safeName = escapeHtml(bookName);

    const emailHtml = `
    <div dir="rtl" style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 40px; text-align: center;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); overflow: hidden;">
            <div style="background-color: #ffffff; padding: 20px; border-bottom: 3px solid #d4a373;">
                <img src="${logoUrl}" alt="Otzaria Logo" style="width: 120px; height: auto;">
                <h2 style="color: #d4a373; font-size: 20px; margin: 5px 0 0 0; font-weight: bold;">ספריית אוצריא</h2>
            </div>
            <div style="padding: 30px; color: #333333;">
                <h1 style="color: #2c3e50; font-size: 24px; margin-bottom: 10px;">ספר חדש עלה לספריה!</h1>
                <p style="font-size: 18px; line-height: 1.6;">
                    אנו שמחים לעדכן כי הספר 
                    <strong style="color: #d4a373;">"${safeName}"</strong>
                    נוסף כעת לספרייה וזמין לעריכה.
                </p>
                <div style="margin: 30px 0;">
                    <a href="${bookLink}" style="background-color: #d4a373; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px;">
                        כנס לספרייה לעריכה
                    </a>
                </div>
            </div>
            <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #eee; font-size: 11px; color: #999; text-align: center;">
                קיבלת הודעה זו כי נרשמת לעדכונים מאוצריא. 
                <br>
                <a href="${unsubUrl}" style="color: #999; text-decoration: underline;">הסרה מרשימת התפוצה<br>שים לב שלא תקבל עוד עדכונים על ספרים חדשים!</a>
            </div>
        </div>
    </div>
    `;

    return {
        from: {
            name: "ספריית אוצריא",
            address: process.env.SMTP_FROM
        },
        to: email,
        replyTo: process.env.SMTP_REPLY_TO || process.env.SMTP_FROM,
        subject: `📚 ספר חדש בספרייה: ${bookName}`,
        headers: {
            'List-Unsubscribe': `<${unsubUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
        },
        html: emailHtml
    };
}

// תזכורת אוטומטית על עמודים תקועים בספר רגיל. pages הוא מערך עם { pageNumber, daysSinceEdit }
export async function sendStalePageReminder({ user, book, pages }) {
    if (!user?.email || !book?.slug) return { sent: false, reason: 'missing_data' };
    if (!pages?.length) return { sent: false, reason: 'no_pages' };

    const transporter = createTransporter();
    const siteUrl = process.env.NEXTAUTH_URL || '';
    const bookUrl = `${siteUrl}/library/books/${encodeURIComponent(book.slug)}`;
    const secureToken = encryptToken(user.email);
    const unsubUrl = `${siteUrl}/api/user/unsubscribe?t=${secureToken}&action=reminder`;
    const safeBookName = escapeHtml(book.name || '');

    const pageListText = pages
        .map(p => `• עמוד ${p.pageNumber} (לא נערך כבר ${p.daysSinceEdit} ימים)`)
        .join('\n');
    const pageListHtml = pages
        .map(p => `• עמוד ${p.pageNumber} (לא נערך כבר ${p.daysSinceEdit} ימים)`)
        .join('<br/>');

    // עמוד שלא נערך PAGE_RELEASE_AFTER_DAYS ימים משתחרר; התזכורת נשלחת PAGE_REMIND_AFTER_DAYS
    // ימים אחרי העריכה האחרונה — כלומר נותרו עוד (ההפרש) ימים (pageClaimPolicy.js)
    const graceText = hebrewDays(PAGE_RELEASE_AFTER_DAYS - PAGE_REMIND_AFTER_DAYS);
    const releaseRule = `עמוד שלא נערך ${hebrewDays(PAGE_RELEASE_AFTER_DAYS)} משתחרר אוטומטית, כך שעמודים שלא ייערכו ב${graceText} הקרובים ישוחררו.`;
    const introHtml = `שמנו לב שיש עמודים שתפסת לעריכה בספר "${safeBookName}" שלא נערכו כמה ימים:`;
    const closingHtml =
        'אנא היכנס למערכת והשלם את העריכה, או שחרר את העמודים כדי שאחרים יוכלו להמשיך.<br/>' +
        `שים לב — ${releaseRule}`;

    const bodyHtml = `${introHtml}<br/><br/>${pageListHtml}<br/><br/>${closingHtml}`;

    const bodyText =
        `שמנו לב שיש עמודים שתפסת לעריכה בספר "${book.name}" שלא נערכו כמה ימים:\n\n` +
        `${pageListText}\n\n` +
        `אנא היכנס למערכת והשלם את העריכה, או שחרר את העמודים כדי שאחרים יוכלו להמשיך.\n` +
        `שים לב — ${releaseRule}`;

    const html = buildStaleReminderHtml({
        headingTitle: `תזכורת: עמודים תקועים בספר "${book.name}"`,
        bodyHtml,
        ctaUrl: bookUrl,
        ctaLabel: 'מעבר לספר',
        unsubUrl,
    });

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: user.email,
            subject: `תזכורת אוטומטית: עמודים שלא נערכו בספר "${book.name}"`,
            headers: {
                'List-Unsubscribe': `<${unsubUrl}>`,
                'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
            },
            html,
            text: `${bodyText}\n\nלהסרה: ${unsubUrl}`,
        });
        return { sent: true };
    } catch (error) {
        console.error(`Stale page reminder failed for ${user.email}:`, error.message);
        return { sent: false, error: error.message };
    }
}

export async function sendPluginApprovalNotification(pluginData) {
    try {
        const recipientEmail = (pluginData.recipientEmail || '').trim();
        if (!recipientEmail) {
            return { sent: false, reason: 'missing_recipient_email' };
        }

        const transporter = createTransporter();
        const logoUrl = `${process.env.NEXTAUTH_URL}/logo.png`;
        const pluginUrl = `${process.env.NEXTAUTH_URL}/plugins/${encodeURIComponent(pluginData.pluginId)}`;
        const safePluginName = escapeHtml(pluginData.pluginName || 'התוסף שלך');
        const safeVersion = escapeHtml(pluginData.version || 'לא צוין');
        const safeStatus = escapeHtml(formatPluginStatus(pluginData.status));
        const safeRecipientName = escapeHtml(pluginData.recipientName || pluginData.recipientEmail);
        const isUpdate = pluginData.submissionType === 'update';
        const title = isUpdate ? 'עדכון התוסף שלך אושר' : 'התוסף שלך אושר';
        const intro = isUpdate
            ? 'העדכון ששלחת אושר על ידי מנהל, והוא זמין כעת בדף התוסף ובחנות התוספים.'
            : 'התוסף ששלחת אושר על ידי מנהל, והוא זמין כעת בדף התוסף ובחנות התוספים.';

        const emailHtml = `
        <div dir="rtl" style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 40px; text-align: center;">
            <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); overflow: hidden;">
                <div style="background-color: #ffffff; padding: 20px; border-bottom: 3px solid #d4a373;">
                    <img src="${logoUrl}" alt="Otzaria Logo" style="width: 120px; height: auto;">
                    <h2 style="color: #d4a373; font-size: 20px; margin: 5px 0 0 0; font-weight: bold;">ספריית אוצריא</h2>
                </div>
                <div style="padding: 30px; color: #333333; text-align: right;">
                    <h1 style="color: #2c3e50; font-size: 24px; margin-bottom: 10px; text-align: center;">🎉 ${title}</h1>
                    <p style="font-size: 16px; line-height: 1.8; margin: 0 0 20px 0;">
                        שלום ${safeRecipientName},
                    </p>
                    <p style="font-size: 16px; line-height: 1.8; margin: 0 0 20px 0;">
                        ${intro}
                    </p>
                    <div style="background-color: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0;">
                        <p style="margin: 8px 0;"><strong>שם התוסף:</strong> ${safePluginName}</p>
                        <p style="margin: 8px 0;"><strong>גרסה:</strong> ${safeVersion}</p>
                        <p style="margin: 8px 0;"><strong>סטטוס:</strong> ${safeStatus}</p>
                    </div>
                    <div style="margin: 30px 0; text-align: center;">
                        <a href="${pluginUrl}" style="background-color: #d4a373; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px;">
                            מעבר לדף התוסף
                        </a>
                    </div>
                    <p style="color: #666; font-size: 14px; line-height: 1.8; margin-top: 20px;">
                        אפשר לפתוח את התוסף ישירות, לבדוק איך הוא מוצג בחנות, ולשתף את הקישור עם אחרים.
                    </p>
                </div>
            </div>
        </div>
        `;

        await transporter.sendMail({
            from: {
                name: "ספריית אוצריא",
                address: process.env.SMTP_FROM
            },
            to: recipientEmail,
            replyTo: process.env.SMTP_REPLY_TO || process.env.SMTP_FROM,
            subject: isUpdate
                ? `✅ עדכון התוסף אושר: ${pluginData.pluginName}`
                : `✅ התוסף אושר: ${pluginData.pluginName}`,
            html: emailHtml
        });

        return { sent: true, email: recipientEmail };
    } catch (error) {
        console.error('Plugin Approval Notification Error:', error);
        return { sent: false, error: error.message };
    }
}

// שליחת התראה למפתח התוסף על דיווח שהתקבל ממשתמש (מתוכנת אוצריא או מדף התוסף באתר)
export async function sendPluginReportNotification(reportData) {
    try {
        const recipientEmail = (reportData.recipientEmail || '').trim();
        if (!recipientEmail) {
            return { sent: false, reason: 'missing_recipient_email' };
        }

        const transporter = createTransporter();
        const logoUrl = `${process.env.NEXTAUTH_URL}/logo.png`;
        const pluginUrl = reportData.pluginSlugOrId
            ? `${process.env.NEXTAUTH_URL}/plugins/${encodeURIComponent(reportData.pluginSlugOrId)}`
            : null;
        const reporterEmail = (reportData.reporterEmail || '').trim();

        const safePluginName = escapeHtml(reportData.pluginName || 'לא צוין');
        const safePluginVersion = escapeHtml(reportData.pluginVersion || 'לא צוין');
        const safeReportType = escapeHtml(formatPluginReportType(reportData.reportType));
        const safeDetails = escapeHtml(reportData.details || '');
        const safeRecipientName = escapeHtml(reportData.recipientName || recipientEmail);
        const safeAppVersion = escapeHtml(reportData.appVersion || 'לא צוין');
        const safePlatform = escapeHtml(reportData.platform || 'לא צוין');
        const safeReporterEmail = escapeHtml(reporterEmail);

        // מקור הדיווח קובע את הנוסח: טופס בדף התוסף באתר, או מתוך תוכנת אוצריא.
        // בדיווח מהאתר אין גרסת תוכנה/מערכת הפעלה — השורות האלה מושמטות.
        const fromWeb = isWebPluginReport(reportData.platform);
        const sourceIntro = fromWeb
            ? 'משתמש שלח דיווח על התוסף שלך דרך דף התוסף באתר אוצריא.'
            : 'משתמש בתוסף שלך שלח דיווח דרך תוכנת אוצריא.';
        const sourceFooter = fromWeb
            ? 'הדיווח נשלח דרך טופס הדיווח בדף התוסף באתר אוצריא.'
            : 'הדיווח נשלח על ידי משתמש של התוסף דרך תוכנת אוצריא.';
        const sourceRow = `<p style="margin: 8px 0;"><strong>מקור הדיווח:</strong> ${fromWeb ? 'דף התוסף באתר' : 'תוכנת אוצריא'}</p>`;
        const appDetailsRows = fromWeb
            ? ''
            : `<p style="margin: 8px 0;"><strong>גרסת אוצריא:</strong> ${safeAppVersion}</p>
                        <p style="margin: 8px 0;"><strong>מערכת הפעלה:</strong> ${safePlatform}</p>`;

        const replyToBlock = reporterEmail
            ? `<p style="margin: 8px 0;"><strong>כתובת למענה:</strong> <a href="mailto:${safeReporterEmail}" style="color: #d4a373;">${safeReporterEmail}</a></p>`
            : `<p style="margin: 8px 0; color: #666;">המדווח לא השאיר כתובת למענה.</p>`;

        // בלי מייל של המדווח, תשובה למייל תגיע לתיבת אוצריא ולא למדווח — מבקשים לא להשיב
        const noReplyBlock = reporterEmail
            ? ''
            : `<div style="background-color: #fdecea; border: 1px solid #f5c2c0; color: #b42318; border-radius: 8px; padding: 12px 16px; margin: 0 0 20px 0; text-align: center; font-weight: bold;">
                        אין להשיב למייל זה
                    </div>`;

        const imagesBlock = renderPluginReportImagesBlock({
            baseUrl: process.env.NEXTAUTH_URL,
            reportId: reportData.reportId,
            images: reportData.images || []
        });

        const pluginLinkBlock = pluginUrl
            ? `<div style="margin: 30px 0; text-align: center;">
                        <a href="${pluginUrl}" style="background-color: #d4a373; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px;">
                            מעבר לדף התוסף
                        </a>
                    </div>`
            : '';

        const emailHtml = `
        <div dir="rtl" style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 40px; text-align: center;">
            <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); overflow: hidden;">
                <div style="background-color: #ffffff; padding: 20px; border-bottom: 3px solid #d4a373;">
                    <img src="${logoUrl}" alt="Otzaria Logo" style="width: 120px; height: auto;">
                    <h2 style="color: #d4a373; font-size: 20px; margin: 5px 0 0 0; font-weight: bold;">ספריית אוצריא</h2>
                </div>
                <div style="padding: 30px; color: #333333; text-align: right;">
                    <h1 style="color: #2c3e50; font-size: 24px; margin-bottom: 10px; text-align: center;">📩 התקבל דיווח על התוסף שלך</h1>
                    ${noReplyBlock}
                    <p style="font-size: 16px; line-height: 1.8; margin: 0 0 20px 0;">
                        שלום ${safeRecipientName},
                    </p>
                    <p style="font-size: 16px; line-height: 1.8; margin: 0 0 20px 0;">
                        ${sourceIntro}
                    </p>
                    <div style="background-color: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0;">
                        <p style="margin: 8px 0;"><strong>שם התוסף:</strong> ${safePluginName}</p>
                        <p style="margin: 8px 0;"><strong>גרסת התוסף:</strong> ${safePluginVersion}</p>
                        <p style="margin: 8px 0;"><strong>סוג הדיווח:</strong> ${safeReportType}</p>
                        ${sourceRow}
                        ${appDetailsRows}
                        ${replyToBlock}
                    </div>
                    <div style="background-color: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; margin: 20px 0;">
                        <p style="margin: 0 0 8px 0;"><strong>תוכן הדיווח:</strong></p>
                        <p style="margin: 0; white-space: pre-wrap; line-height: 1.7;">${safeDetails}</p>
                    </div>
                    ${imagesBlock}
                    ${pluginLinkBlock}
                    <p style="color: #666; font-size: 14px; line-height: 1.8; margin-top: 20px;">
                        ${sourceFooter}${reporterEmail ? '' : '<br><strong>זהו מייל אוטומטי — אין להשיב למייל זה.</strong>'}
                    </p>
                </div>
            </div>
        </div>
        `;

        await transporter.sendMail({
            from: {
                name: "ספריית אוצריא",
                address: process.env.SMTP_FROM
            },
            to: recipientEmail,
            // בלי מייל של המדווח — כתובת סרק (אם הוגדרה), כדי שתשובות לא יציפו את תיבת אוצריא
            replyTo: reporterEmail || process.env.SMTP_NO_REPLY || undefined,
            subject: `📩 דיווח חדש על התוסף: ${reportData.pluginName || 'ללא שם'}`,
            html: emailHtml
        });

        return { sent: true, email: recipientEmail };
    } catch (error) {
        console.error('Plugin Report Notification Error:', error);
        return { sent: false, error: error.message };
    }
}

// כתובת המענה של מיילי המערכת — מקור אחד
export function getDefaultReplyTo() {
    return process.env.SMTP_REPLY_TO || process.env.SMTP_FROM;
}

// brandName — שם המוצר בכותרת המייל (appReportMailBranding); ברירת המחדל אוצריא
function buildAppReportMailHtml({ heading, bodyHtml, ctaUrl, ctaLabel, unsubscribeUrl, replyMarker = false, brandName = 'אוצריא' }) {
    const logoUrl = `${process.env.NEXTAUTH_URL}/logo.png`;
    const cta = ctaUrl
        ? `<div style="margin: 30px 0; text-align: center;">
                <a href="${escapeHtml(ctaUrl)}" style="background-color: #d4a373; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px;">${escapeHtml(ctaLabel)}</a>
            </div>`
        : '';
    const unsub = unsubscribeUrl
        ? `<p style="color: #999; font-size: 12px; margin-top: 30px; text-align: center;">
                לא מעוניין לקבל עדכונים על הדיווחים שלך? <a href="${escapeHtml(unsubscribeUrl)}" style="color: #999;">להסרה</a>
            </p>`
        : '';
    // שורת החיתוך בראש המייל: בתשובה, כל מה שמתחתיה (הציטוט של המייל הזה) לא נשמר
    const marker = replyMarker
        ? `<p style="color: #bbb; font-size: 11px; margin: 0 0 12px 0;">↑ ${escapeHtml(REPLY_ABOVE_MARKER)}</p>`
        : '';
    return `
        <div dir="rtl" style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 40px; text-align: center;">
            ${marker}
            <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); overflow: hidden;">
                <div style="background-color: #ffffff; padding: 20px; border-bottom: 3px solid #d4a373;">
                    <img src="${logoUrl}" alt="Otzaria Logo" style="width: 120px; height: auto;">
                    <h2 style="color: #d4a373; font-size: 20px; margin: 5px 0 0 0; font-weight: bold;">${escapeHtml(brandName)}</h2>
                </div>
                <div style="padding: 30px; color: #333333; text-align: right;">
                    <h1 style="color: #2c3e50; font-size: 22px; margin-bottom: 16px; text-align: center;">${escapeHtml(heading)}</h1>
                    ${bodyHtml}
                    ${cta}
                    ${unsub}
                </div>
            </div>
        </div>
    `;
}

// תוכן הדיווח המקורי (תיאור + שלבים לשחזור) לתוך תיבת "הדיווח" במייל, כדי שהמדווח יזכור במה מדובר.
// בלי תוכן — מחזיר ריק, והמייל זהה לקודם.
function buildReportDetailsHtml({ reportDescription, reportSteps }) {
    const part = (label, text) => {
        const t = (text || '').trim();
        return t ? `
                    <p style="margin: 12px 0 4px 0; font-weight: bold;">${label}</p>
                    <p style="margin: 0; font-size: 15px; line-height: 1.7; white-space: pre-wrap;">${escapeHtml(t)}</p>` : '';
    };
    return part('תיאור הדיווח:', reportDescription) + part('שלבים לשחזור:', reportSteps);
}

// עדכון למדווח שה-issue של הדיווח שלו על התוכנה נסגר
// closingComment — התגובה שאיתה נסגר ה-issue (אם יש), מוצגת למדווח כלשונה
// replyTo — כתובת reply+ של הדיווח (src/lib/app-reports/state-change.js): מדווחים עונים למייל הזה
// (על תגובת הסגירה, או על שאלה שנשלחה לפניו), והתשובה צריכה להגיע ל-issue כמו תשובה לפנייה.
// בלעדיה — המענה הכללי, והמייל זהה לקודם.
export async function sendAppReportClosedNotification({ to, product, reportTitle, reportDescription, reportSteps, issueUrl, reasonText, closingComment, unsubscribeUrl, replyTo }) {
    try {
        if (!to) return { sent: false, reason: 'missing_recipient_email' };
        const brand = appReportMailBranding(product);
        const html = buildAppReportMailHtml({
            brandName: brand.brandName,
            heading: 'עדכון על הדיווח ששלחת',
            replyMarker: Boolean(replyTo),
            bodyHtml: `
                <p style="font-size: 16px; line-height: 1.8;">שלום,</p>
                <p style="font-size: 16px; line-height: 1.8;">${escapeHtml(reasonText)}</p>${closingComment ? `
                <div style="border-right: 4px solid #d4a373; background-color: #fbf6f0; padding: 12px 16px; border-radius: 8px; margin: 20px 0;">
                    <p style="margin: 0 0 8px 0; font-weight: bold;">תגובת הצוות בסגירת הדיווח:</p>
                    <p style="margin: 0; font-size: 15px; line-height: 1.7; white-space: pre-wrap;">${escapeHtml(closingComment)}</p>
                </div>` : ''}
                <div style="background-color: #f0f0f0; padding: 16px; border-radius: 8px; margin: 20px 0;">
                    <p style="margin: 0;"><strong>הדיווח:</strong> ${escapeHtml(reportTitle || '')}</p>${buildReportDetailsHtml({ reportDescription, reportSteps })}
                </div>${replyTo ? `
                <p style="font-size: 16px; line-height: 1.8;">התשובה שלך ותמונות שתצרף עשויות להתפרסם בדיון על הדיווח ב־GitHub.</p>` : ''}
                <p style="font-size: 16px; line-height: 1.8;">${escapeHtml(brand.thanksLine)}</p>`,
            ctaUrl: issueUrl,
            ctaLabel: 'לצפייה בדיון',
            unsubscribeUrl,
        });
        await createTransporter().sendMail({
            from: { name: brand.fromName, address: process.env.SMTP_FROM },
            to,
            replyTo: replyTo || getDefaultReplyTo(),
            subject: `עדכון על הדיווח שלך: ${reportTitle || 'דיווח על התוכנה'}`,
            html,
            ...(unsubscribeUrl ? { list: { unsubscribe: unsubscribeUrl } } : {}),
        });
        return { sent: true };
    } catch (error) {
        console.error('App Report Closed Notification Error:', error);
        return { sent: false, error: error.message };
    }
}

// פנייה של צוות הפיתוח למדווח (מטופס בדף הדיווח בניהול).
// replyTo — כתובת reply+ ייחודית לדיווח: התשובה נקלטת אוטומטית לדף הדיווח (src/lib/app-reports/inbound.js).
export async function sendAppReportContactEmail({ to, product, subject, message, reportTitle, reportDescription, reportSteps, issueUrl, replyTo }) {
    try {
        if (!to) return { sent: false, reason: 'missing_recipient_email' };
        const brand = appReportMailBranding(product);
        const html = buildAppReportMailHtml({
            brandName: brand.brandName,
            heading: subject,
            replyMarker: Boolean(replyTo),
            bodyHtml: `
                <p style="font-size: 16px; line-height: 1.8; white-space: pre-wrap;">${escapeHtml(message)}</p>
                <div style="background-color: #f0f0f0; padding: 16px; border-radius: 8px; margin: 20px 0;">
                    <p style="margin: 0;"><strong>בעניין הדיווח:</strong> ${escapeHtml(reportTitle || '')}</p>${buildReportDetailsHtml({ reportDescription, reportSteps })}
                    ${issueUrl ? `<p style="margin: 8px 0 0 0;"><a href="${escapeHtml(issueUrl)}" style="color: #d4a373;">לצפייה בדיון על הדיווח</a></p>` : ''}
                </div>
                <p style="color: #666; font-size: 14px;">אפשר להשיב למייל זה.</p>`,
        });
        await createTransporter().sendMail({
            from: { name: brand.teamName, address: process.env.SMTP_FROM },
            to,
            replyTo: replyTo || getDefaultReplyTo(),
            subject,
            html,
        });
        return { sent: true };
    } catch (error) {
        console.error('App Report Contact Email Error:', error);
        // רק דחיית נמען מפורשת ב-5xx היא סופית. Nodemailer מחזיר EENVELOPE גם בדחייה זמנית (450/451).
        const recipientRejected = error.code === 'EENVELOPE' && error.responseCode >= 500 && error.responseCode < 600
            && (error.command === 'RCPT TO' || error.rejected?.length > 0);
        return { sent: false, error: error.message, ...(recipientRejected ? { reason: 'recipient_rejected' } : {}) };
    }
}

const CORRECTION_THANKS_TEXT = {
    approved: {
        heading: 'יישר כוח! התיקון שהצעת אושר',
        intro: 'תודה רבה על הדיווח ששלחת. מתנדב בדק את התיקון שהצעת ואישר אותו, והוא ייכלל באחד מעדכוני הספרייה הקרובים.',
        merit: 'בזכותך, כל הלומדים באוצריא ילמדו מעתה מתוך טקסט מדויק יותר.',
    },
    already_fixed: {
        heading: 'יישר כוח! הטעות שמצאת תוקנה',
        intro: 'תודה רבה על הדיווח ששלחת. בדקנו אותו ומצאנו שצדקת — אכן הייתה שם טעות, והיא כבר תוקנה בספרייה. אם התיקון עדיין לא מופיע אצלך, הוא יגיע עם עדכון הספרייה הבא.',
        merit: 'עינך הפקוחה היא בדיוק מה שמשמר את הדיוק של הספרייה לכל הלומדים.',
    },
};

// תודה למדווח על טעות בספרייה, כשמתנדב אישר את התיקון שהציע או מצא שכבר תוקן
export async function sendCorrectionApprovedThanks({ to, kind = 'approved', bookTitle, currentRef, unsubscribeUrl }) {
    try {
        if (!to) return { sent: false, reason: 'missing_recipient_email' };
        const text = CORRECTION_THANKS_TEXT[kind] || CORRECTION_THANKS_TEXT.approved;
        const where = [bookTitle, currentRef].filter(Boolean).join(' — ');
        const html = buildAppReportMailHtml({
            heading: text.heading,
            bodyHtml: `
                <p style="font-size: 16px; line-height: 1.8;">שלום וברכה,</p>
                <p style="font-size: 16px; line-height: 1.8;">${text.intro}</p>
                ${where ? `<div style="background-color: #f0f0f0; padding: 16px; border-radius: 8px; margin: 20px 0;">
                    <p style="margin: 0;"><strong>המקום שתוקן:</strong> ${escapeHtml(where)}</p>
                </div>` : ''}
                <p style="font-size: 16px; line-height: 1.8;">${text.merit} זכית לזַכּוֹת את הרבים, ויהי רצון שתזכה לקיים בעצמך את הכתוב: <strong>"וּמַצְדִּיקֵי הָרַבִּים כַּכּוֹכָבִים לְעוֹלָם וָעֶד"</strong> (דניאל יב, ג).</p>
                <p style="font-size: 16px; line-height: 1.8;">נשמח שתמשיך לדווח על כל טעות שתמצא.</p>
                <p style="font-size: 16px; line-height: 1.8;">בברכה,<br>צוות אוצריא</p>`,
            unsubscribeUrl,
        });
        await createTransporter().sendMail({
            from: { name: 'אוצריא', address: process.env.SMTP_FROM },
            to,
            replyTo: getDefaultReplyTo(),
            subject: kind === 'already_fixed'
                ? `יישר כוח! הטעות שמצאת${bookTitle ? ` ב${bookTitle}` : ''} תוקנה`
                : `יישר כוח! התיקון שהצעת${bookTitle ? ` ב${bookTitle}` : ''} אושר`,
            html,
            ...(unsubscribeUrl ? { list: { unsubscribe: unsubscribeUrl } } : {}),
        });
        return { sent: true };
    } catch (error) {
        console.error('Correction Approved Thanks Error:', error);
        return { sent: false, error: error.message };
    }
}

const BOOK_SUGGESTION_TEXT = {
    approve: { heading: 'הצעת הספר שלך אושרה', intro: 'המנהלים אישרו את ההצעה שלך להוסיף את הספר' },
    reject: { heading: 'התקבלה תשובה על הצעת הספר שלך', intro: 'המנהלים בדקו את ההצעה שלך, והחליטו שלא לאשר את הספר' },
    reply: { heading: 'תגובה חדשה על הצעת הספר שלך', intro: 'המנהלים הגיבו על ההצעה שלך להוסיף את הספר' },
};

// תשובת המנהלים למי שהציע ספר חדש וביקש לקבל אותה במייל (src/lib/bookSuggestions/server.js)
export async function sendBookSuggestionReply({ to, bookName, action, reply }) {
    try {
        if (!to) return { sent: false, reason: 'missing_recipient_email' };
        const text = BOOK_SUGGESTION_TEXT[action] || BOOK_SUGGESTION_TEXT.reply;
        const html = buildAppReportMailHtml({
            heading: text.heading,
            bodyHtml: `
                <p style="font-size: 16px; line-height: 1.8;">שלום,</p>
                <p style="font-size: 16px; line-height: 1.8;">${text.intro}: <strong>${escapeHtml(bookName)}</strong>.</p>${reply ? `
                <div style="border-right: 4px solid #d4a373; background-color: #fbf6f0; padding: 12px 16px; border-radius: 8px; margin: 20px 0;">
                    <p style="margin: 0 0 8px 0; font-weight: bold;">תגובת המנהלים:</p>
                    <p style="margin: 0; font-size: 15px; line-height: 1.7; white-space: pre-wrap;">${escapeHtml(reply)}</p>
                </div>` : ''}
                <p style="font-size: 16px; line-height: 1.8;">בכל עת אפשר לראות את כל ההצעות והתשובות באזור האישי, תחת "הצעות הספרים שלי".</p>
                <p style="color: #666; font-size: 14px;">קיבלת את המייל הזה כי ביקשת, כשהצעת את הספר, לקבל את התשובה גם במייל.</p>`,
            ctaUrl: `${process.env.NEXTAUTH_URL}/library/dashboard`,
            ctaLabel: 'לאזור האישי',
        });
        await createTransporter().sendMail({
            from: { name: 'אוצריא', address: process.env.SMTP_FROM },
            to,
            replyTo: getDefaultReplyTo(),
            subject: `${text.heading}: ${bookName}`,
            html,
        });
        return { sent: true };
    } catch (error) {
        console.error('Book Suggestion Reply Error:', error);
        return { sent: false, error: error.message };
    }
}
