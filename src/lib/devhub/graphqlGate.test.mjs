/**
 * שער הקריאה-בלבד של לקוח ה-GraphQL (github.js): כל מסמך שמכיל פעולת mutation נדחה לפני הרשת — גם כשהיא אחרי
 * הערה, רווחים או שאילתה אחרת באותו מסמך. fetch מדומה: אם משהו הגיע אליו, השער נעקף. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDevhubGithub, createTtlCache } from './github.js'

function client() {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return { status: 200, ok: true, text: async () => JSON.stringify({ data: { ok: true } }) }
  }
  return { gh: createDevhubGithub({ token: 'tok', fetchImpl, cache: createTtlCache() }), calls }
}

const BLOCKED = {
  'mutation רגיל': 'mutation { addStar(input:{starrableId:"x"}) { clientMutationId } }',
  'אחרי רווחים ושורות ריקות': '\n\n   \t mutation M { addStar(input:{starrableId:"x"}) { clientMutationId } }',
  'אחרי הערת שורה': '# רק קריאה\nmutation { addStar(input:{starrableId:"x"}) { clientMutationId } }',
  'אחרי כמה הערות': '# a\n# b\r\n  # c\nmutation { addStar(input:{starrableId:"x"}) { clientMutationId } }',
  'אחרי שאילתה באותו מסמך (פעולה שנייה)': 'query Q { viewer { login } }\nmutation M { addStar(input:{starrableId:"x"}) { clientMutationId } }',
  'אחרי שאילתה אנונימית בסוגריים מסולסלים': '{ viewer { login } } mutation { addStar(input:{starrableId:"x"}) { clientMutationId } }',
  'אותיות גדולות': 'MUTATION { addStar(input:{starrableId:"x"}) { clientMutationId } }',
  'צמוד לסוגריים': 'query{viewer{login}}mutation{addStar(input:{starrableId:"x"}){clientMutationId}}',
  'אחרי מחרוזת עם גרשיים וסוגריים': 'query { search(query: "a\\" b # c", type: ISSUE) { issueCount } }\nmutation { addStar(input:{starrableId:"x"}) { clientMutationId } }',
  'אחרי block string עם גרשיים משולשים escaped': String.raw`query Q { search(query: """a \""" b""", type: ISSUE) { issueCount } } mutation M { addStar(input:{starrableId:"x"}) { clientMutationId } }`,
  'אחרי BOM': '﻿mutation { addStar(input:{starrableId:"x"}) { clientMutationId } }',
}

for (const [name, query] of Object.entries(BLOCKED)) {
  test(`נחסם לפני הרשת: ${name}`, async () => {
    const { gh, calls } = client()
    await assert.rejects(async () => gh.graphql(query), /read-only/)
    assert.equal(calls.length, 0, 'שום בקשה לא יצאה')
  })
}

const ALLOWED = {
  'שאילתה רגילה': 'query Q($n:Int!){ repository(owner:"Otzaria", name:"otzaria"){ issues(first:$n){ nodes{ number } } } }',
  'שאילתה אנונימית': '{ viewer { login } }',
  'המילה mutation בתוך הערה': '# this is not a mutation\nquery { viewer { login } }',
  'המילה mutation בתוך מחרוזת': 'query { search(query: "mutation in title", type: ISSUE) { issueCount } }',
  'block string עם גרשיים משולשים escaped ומילת mutation בתוכו': String.raw`query Q { search(query: """a \""" mutation b""", type: ISSUE) { issueCount } }`,
  'שם שדה שמכיל את המילה': 'query { __schema { mutationType { name } } }',
}

for (const [name, query] of Object.entries(ALLOWED)) {
  test(`עובר (קריאה): ${name}`, async () => {
    const { gh, calls } = client()
    assert.deepEqual(await gh.graphql(query), { ok: true })
    assert.equal(calls.length, 1)
  })
}
