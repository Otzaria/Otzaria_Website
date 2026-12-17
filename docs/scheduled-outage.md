# השבתה מתוזמנת — 17.12.2026, 21:00–22:30 (שעון ירושלים)

האתר והפורום מושבתים בחלון אחד, עם דף הודעה מעוצב ("אום אני חומה"). האתר נחסם בקוד (נפרס עם ה-PR); הפורום
(NodeBB) אינו חלק מהריפו ומוגש דרך nginx, ולכן נחסם בהגדרת nginx — הוראות להלן.

## האתר (בקוד — אוטומטי)

- `src/lib/scheduledOutage.js` — החלון (`OUTAGE_WINDOW`) והכרעה "האם עכשיו בחלון", לפי שעון ירושלים.
- `src/lib/scheduledOutagePage.js` + `public/outage/` — דף ההודעה והגופנים שלו.
- `src/proxy.js` — כל בקשה בחלון מקבלת 503 עם `Retry-After` (דף HTML; ל-API — JSON). `/api/cron` ו-`/api/auth` מוחרגים.
- `src/lib/servicePlugins/http.js` — אותה חסימה לנתיב העלאת הקבצים, שמוחרג מה-proxy.

אין מה להפעיל: ברגע שהקוד נפרס, החסימה נכנסת לבד ב-21:00 ויוצאת לבד ב-22:30. **חובה שהפריסה תסתיים לפני 21:00.**

## הפורום (nginx — ידני, פעם אחת, לפני 21:00)

הרעיון: בחלון הזמן, הבקשות ל-`/forum/` מועברות לאפליקציית האתר, שמחזירה לכל נתיב את דף ההשבתה (503). מחוץ לחלון
nginx ממשיך להעביר לפורום כרגיל. הכתובת `forum.otzaria.org` מפנה ל-`otzaria.org/forum`, ולכן מכוסה גם היא.

### 1. הגדרת החלון — קובץ חדש בתיקיית ההגדרות הכלליות (`http`), למשל `/etc/nginx/conf.d/otzaria-outage.conf`

```nginx
# החלון לפי UTC (ירושלים בחורף = UTC+2): 21:00–22:30 בירושלים = 19:00–20:30 UTC. הסוף אינו כלול.
# ההנחה: אזור הזמן של השרת הוא UTC (`date` מראה UTC). אחרת — מתאימים את השעות לפי הקידומת `+HH:MM`
# שב-$time_iso8601.
map $time_iso8601 $otzaria_outage {
    default 0;
    "~^2026-12-17T(19:[0-5][0-9]|20:[0-2][0-9]):" 1;
}
```

### 2. הפניה בזמן החלון — בתוך `location ^~ /forum/ { ... }` הקיים, לפני ה-`proxy_pass` של הפורום

```nginx
        if ($otzaria_outage) {
            proxy_pass <אותה כתובת upstream של האתר שמופיעה ב-location / של אותו server>;
        }
```

שאר ההגדרות ב-location (`proxy_set_header` וכו') נשארות כמות שהן ויורשות גם לבלוק הזה.

### 3. טעינה

```bash
sudo nginx -t && sudo systemctl reload nginx
```

אם `nginx -t` נכשל — לא טוענים; מתקנים או מבטלים (ראו למטה). טעינה מחדש אינה מנתקת חיבורים קיימים.

### בדיקה

- לפני 21:00 הפורום נראה כרגיל: `curl -sI https://otzaria.org/forum/` מחזיר את תשובת הפורום הרגילה (לא 503).
- ב-21:00–22:30: אותה בקשה מחזירה `503` עם `Retry-After`, ובדפדפן — דף ההודעה.
- אחרי 22:30: חזרה אוטומטית לפורום, בלי טעינה מחדש.

## ביטול ההשבתה

### לפני שהחלה, או באמצע (דחוף)

1. **הפורום:** מוחקים את בלוק ה-`if ($otzaria_outage) { ... }` מה-location (קובץ ה-`map` יכול להישאר — הוא לא עושה כלום
   בלי ה-`if`), ואז `sudo nginx -t && sudo systemctl reload nginx`. הפורום חוזר מיד.
2. **האתר:** החסימה בקוד, ולכן מבטלים ב-revert של ה-PR ל-`master` (הפריסה לוקחת כמה דקות). לביטול מהיר יותר —
   לשנות ב-`OUTAGE_WINDOW` את `date` לתאריך עתידי ולפרוס.

### ניקוי אחרי האירוע

1. nginx: מוחקים את `otzaria-outage.conf` ואת בלוק ה-`if`, ואז `nginx -t` ו-reload.
2. קוד: מוחקים את `src/lib/scheduledOutage.js`, `src/lib/scheduledOutagePage.js`, `src/lib/scheduledOutage.test.mjs`,
   את `public/outage/` ואת הקובץ הזה; ובשני הקבצים `src/proxy.js` ו-`src/lib/servicePlugins/http.js` — את הייבוא
   ואת הבדיקה של `scheduledOutage` (חיפוש: `scheduledOutage`).
