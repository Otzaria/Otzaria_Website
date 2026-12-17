/**
 * scheduledOutagePage — דף ה-HTML של ההשבתה המתוזמנת (scheduledOutage.js), בסגנון האתר והתוכנה:
 * רקע קלף, כרטיס חמים, כותרות OT Vilna וטקסט Assistant (העתקים תחת public/outage, כי ה-proxy
 * אינו מגיש קבצים עם סיומת ו-/_next/static חסום בו מהחסימה).
 * הצבעים הם ערכי הפלטה של האתר (src/app/styles/palette.css) — עמוד עצמאי, בלי Tailwind.
 */

export const OM_ANI_CHOMA_URL =
  'https://www.hamichlol.org.il/%D7%94%D7%A8%D7%91_%D7%A6%D7%91%D7%99_%D7%9E%D7%90%D7%99%D7%A8_%D7%96%D7%99%D7%9C%D7%91%D7%A8%D7%91%D7%A8%D7%92#%D7%94%D7%9E%D7%90%D7%91%D7%A7_%D7%91%D7%A4%D7%92%D7%A2%D7%99_%D7%94%D7%98%D7%9B%D7%A0%D7%95%D7%9C%D7%95%D7%92%D7%99%D7%94_%D7%95%D7%97%D7%91%D7%95%D7%A8%D7%AA_%22%D7%90%D7%95%D7%9D_%D7%90%D7%A0%D7%99_%D7%97%D7%95%D7%9E%D7%94%22';

/** @param {{retryAfter:number}} outage — לרענון אוטומטי בתום ההשבתה */
export function outageHtml(outage) {
  const refresh = outage.retryAfter + 5;
  return `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<meta http-equiv="refresh" content="${refresh}" />
<title>אוצריא — מושבתים זמנית</title>
<style>
  @font-face{font-family:'OT Vilna';src:url('/outage/OTVilna-Regular.woff2') format('woff2');font-weight:400;font-display:swap}
  @font-face{font-family:'Assistant';src:url('/outage/Assistant-Variable.woff2') format('woff2');font-weight:200 800;font-display:swap}
  *{box-sizing:border-box}
  html,body{margin:0;min-height:100%}
  body{min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px;
       background:#f8f1ea;color:#3a2610;direction:rtl;
       font-family:'Assistant','Segoe UI',Tahoma,Arial,sans-serif;line-height:1.9}
  .card{width:100%;max-width:640px;background:#fff8f4;border:1px solid #d3c4b4;border-radius:28px;
        padding:clamp(28px,6vw,52px) clamp(22px,6vw,56px);text-align:center;
        box-shadow:0 1px 2px rgba(58,38,16,.06),0 12px 32px rgba(58,38,16,.08)}
  .logo{display:block;margin:0 auto 18px;height:72px;width:auto;object-fit:contain}
  .brand{margin:0;font-family:'OT Vilna','Assistant',serif;font-weight:400;font-size:2.4rem;line-height:1.2;color:#805610}
  .chip{display:inline-block;margin:14px 0 0;padding:4px 16px;border-radius:999px;
        background:#ffddb3;color:#291800;font-weight:700;font-size:.95rem;letter-spacing:.02em;direction:ltr}
  .divider{display:flex;align-items:center;gap:12px;margin:26px auto 24px;max-width:280px;color:#d3c4b4}
  .divider::before,.divider::after{content:"";flex:1;height:1px;background:currentColor}
  .divider i{width:8px;height:8px;background:#805610;transform:rotate(45deg);flex:none}
  .main{margin:0 0 22px;font-size:clamp(1.2rem,3.6vw,1.45rem);font-weight:600;color:#3a2610}
  .main a{color:#805610;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:5px}
  .main a:hover{color:#8a6423}
  .thanks{margin:0;font-size:1.08rem;color:#664d33}
  .sign{display:block;margin-top:6px;font-family:'OT Vilna','Assistant',serif;font-size:1.5rem;color:#805610}
</style>
</head>
<body>
  <main class="card">
    <img class="logo" src="/logo.webp" alt="לוגו אוצריא" />
    <h1 class="brand">אוצריא</h1>
    <span class="chip">21:00 – 22:30</span>
    <div class="divider" aria-hidden="true"><i></i></div>
    <p class="main">כהזדהות עם ״<a href="${OM_ANI_CHOMA_URL}" target="_blank" rel="noopener noreferrer">חבורת אום אני חומה</a>״ המכנסת בזמן זה לאסיפתה השנתית, להצלה מפגעי הטכנולוגיה, אתר ופורום אוצריא מושבתים מ־21:00 ועד 22:30.</p>
    <p class="thanks">בהוקרה לאברכי הכוללים, בחורי הישיבות, ולומדי התורה המתנזרים מהאינטרנט,
      <span class="sign">מערכת אוצריא</span></p>
  </main>
</body>
</html>`;
}
