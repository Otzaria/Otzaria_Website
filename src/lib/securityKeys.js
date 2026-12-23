// נתוני עמוד /security: טביעות מפתחות החתימה ומצב הפרסום של הגרסה החתומה הראשונה.
// הטביעות מועתקות מ-tool/signing/keys/keyring.json בריפו Otzaria/otzaria (ענף dev); כל שינוי בהן נעשה שם קודם.
// securityKeys.test.mjs משווה אותן לעותק הנעול securityKeyring.fixture.json; לרענון העותק מעתיקים את tool/signing/keys/keyring.json מענף dev כמות שהוא

/**
 * מתג יחיד ל"עדיין לא פורסמה גרסה חתומה". כשהגרסה החתומה הראשונה מתפרסמת, מחליפים את null בתג שלה
 * (התג כפי שהוא ב-GitHub, בלי v, למשל '0.9.99+812'): הבאנר "עדיין לא פורסמה" והמשפט האנגלי המקביל נעלמים, והעמוד מציין מאיזו גרסה ואילך הגרסאות חתומות.
 * @type {{ publishedTag: string | null, checkedOn: string, checkedOnEn: string, latestUnsignedVersion: string }}
 */
export const SIGNED_RELEASE = {
  publishedTag: null,
  checkedOn: '7 בדצמבר 2026',
  checkedOnEn: '7 December 2026',
  latestUnsignedVersion: '0.9.98.3+809',
}

export const KEYS = [
  {
    purpose: 'מפתח הפצה (OpenPGP) - המפתח הראשי',
    fingerprint: '9C7D57DB621206A60481CEEEF94CEF2388BF47A1',
    subkey: 'F0A72246DB3BB6AB52C0D79EE73AA44FC840EA32',
    detail: 'תת-מפתח החתימה בתוקף עד 7.12.2027',
    file: 'otzaria-release-signing-key.asc',
  },
  {
    purpose: 'מפתח חבילות Linux RPM (OpenPGP) - המפתח הראשי',
    fingerprint: '1EAA504101D7C5C0CD4C9502F7162D502065F888',
    subkey: 'F4E770B7E3DC56D942708A4CAE9EB608FE4A5E86',
    detail: 'תת-מפתח החתימה בתוקף עד 7.12.2027',
    file: 'otzaria-linux-rpm-signing-key.asc',
  },
  {
    purpose: 'Windows - תעודת חתימה עצמאית (SHA-256 של התעודה)',
    fingerprint: 'F7F66F87C62F815442F014C1A6A7D9E591E3B2D21831277F20A4C5C85FD72BDD',
    detail: 'בתוקף עד 6.12.2029',
    file: 'otzaria-windows-signing.cer',
  },
  {
    purpose: 'macOS - תעודת חתימה עצמאית (SHA-256 של התעודה)',
    fingerprint: 'AEEE1E6E0B20546A319E0B90EEBE1E1154DC6C15A4DB5557FF6CA6965DA6D65D',
    detail: 'בתוקף עד 6.12.2029. אינה Developer ID, והאפליקציה אינה עוברת notarization',
    file: 'otzaria-macos-signing.crt.pem',
  },
  {
    purpose: 'Android - מפתח ההפצה הקיים (SHA-256 של התעודה)',
    fingerprint: '3F8F3260622BCC744645700AD9A0E802BD0AB222E865D51310B82347D23774F3',
    detail: 'בתוקף עד 20.5.2053. מפתח זה לא הוחלף, כדי שעדכונים להתקנות קיימות ימשיכו לעבוד',
    file: 'otzaria-android-release.cer',
  },
]
