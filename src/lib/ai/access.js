/**
 * שער ההרשאה של צ'אט ה-AI בראוטים. התפקיד נטען מה-DB ולא מה-JWT, כדי שהסרת תפקיד תחול מיד.
 * 401 = לא מחובר; 403 = מחובר בלי הרשאה (ההבחנה מכוונת — ראו apiResponse.ts).
 */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import User from '@/models/User'
import { getRoles, hasAiChatAccess, isAdmin } from '@/lib/roles'

const NO_STORE = { 'cache-control': 'private, no-store' }

/** תשובת JSON שאינה נשמרת במטמון (כל נתוני ה-AI תלויי-הרשאה) */
export const aiJson = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { ...NO_STORE, ...headers } })

export const aiError = (status, error, extra = {}) => aiJson({ error, ...extra }, status)

async function loadUser(check) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return { ok: false, response: aiError(401, 'יש להתחבר כדי להשתמש בצ\'אט ה-AI') }
  await connectDB()
  const user = await User.findById(session.user.id).select('name role roles').lean()
  if (!user || !check(user)) return { ok: false, response: aiError(403, 'אין לך הרשאה למערכת ה-AI') }
  return { ok: true, user: { id: String(user._id), name: user.name, roles: getRoles(user), isAdmin: isAdmin(user) } }
}

/** @returns {Promise<{ok:true, user:{id:string,name:string,roles:string[],isAdmin:boolean}} | {ok:false, response:Response}>} */
export function requireAiAccess() {
  return loadUser(hasAiChatAccess)
}

/** ניהול ה-AI — מנהל כללי בלבד */
export function requireAiAdmin() {
  return loadUser(isAdmin)
}

/** מזהה ObjectId תקין (24 תווי hex) */
export function isObjectId(id) {
  return typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id)
}
