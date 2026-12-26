/**
 * M6: האתר קורא את הלוח הנכון לפי סוג הפריט. בלי משתני סביבה: לוח יחיד #2, כמו תמיד. עם שני לוחות: issues מלוח ה-Issues בלבד.
 * הרצה: npm run test:node
 */
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { boardFor, boardsConfig, metaBoardItem } from './projectBoards.js'
import { issueMetaFromNode } from './issueMeta.js'
import { fetchRepoIssues, toSearchIssueRow } from './maintainerView.js'
import { issueNodeToWorkItem, prNodesToWorkItems } from './hub/workItems.js'
import { createActionsGithub } from '../devhubActions/github.js'

const KEYS = ['OTZ_PROJECTS_CONFIG', 'OTZ_PROJECT_ISSUES_NUMBER', 'OTZ_PROJECT_PRS_NUMBER', 'OTZ_PROJECT_NUMBER']
const clear = () => { for (const k of KEYS) delete process.env[k] }
clear()
afterEach(clear)
const split = (issues = '12', prs = '14') => { process.env.OTZ_PROJECT_ISSUES_NUMBER = issues; process.env.OTZ_PROJECT_PRS_NUMBER = prs }

const item = (id, number, status, owner = 'Otzaria') => ({ id, project: { id: `PVT_${number}`, number, owner: { login: owner } }, status: { name: status }, area: { name: `תחום-${number}` }, waiting: { name: `ממתין-${number}` } })
const node = (items) => ({ id: 'I_kwDO1', number: 7, state: 'OPEN', title: 'x', url: 'u', updatedAt: '2026-12-01T00:00:00Z', createdAt: '2026-12-01T00:00:00Z', repository: { name: 'otzaria', owner: { login: 'Otzaria' } }, labels: { nodes: [] }, assignees: { nodes: [] }, projectItems: { nodes: items } })

test('בלי משתני סביבה: לוח 2 יחיד לשני הסוגים, והתוצאה זהה להתנהגות הקודמת', () => {
  assert.deepEqual([boardFor('issue').number, boardFor('pr').number, boardsConfig().mode, boardsConfig().org], [2, 2, 'single', 'Otzaria'])
  const n = node([item('PVTI_4', 4, 'מוזג'), item('PVTI_x', 2, 'של ארגון אחר', 'Else'), item('PVTI_2', 2, 'בעבודה')])
  assert.deepEqual(issueMetaFromNode(n), { projectItemId: 'PVTI_2', status: 'בעבודה', area: 'תחום-2', priority: null, updatedAt: '2026-12-01T00:00:00Z' })
})

test('שני לוחות: issue נקרא מלוח ה-Issues בלבד בכל נקודת קריאה, גם כשהוא מופיע בלוח ה-PRs או בלוח הישן', () => {
  split()
  const n = node([item('PVTI_14', 14, 'מוזג'), item('PVTI_2', 2, 'ישן'), item('PVTI_12', 12, 'בסקירה')])
  assert.equal(issueMetaFromNode(n).projectItemId, 'PVTI_12')
  assert.deepEqual([toSearchIssueRow(n).status, toSearchIssueRow(n).waiting], ['בסקירה', 'ממתין-12'])
  const w = issueNodeToWorkItem(n, { org: 'Otzaria', descriptors: [{ repo: 'otzaria', area: 'ליבת התוכנה' }] })
  assert.deepEqual([w.status, w.area, w.areaSource], ['בסקירה', 'תחום-12', 'project'])
  const onlyOther = issueMetaFromNode(node([item('PVTI_14', 14, 'מוזג'), item('PVTI_2', 2, 'ישן')]))
  assert.deepEqual([onlyOther.projectItemId, onlyOther.status], [null, null], 'issue שנמצא רק בלוח ה-PRs נחשב כמי שאינו בלוח')
})

test('מזהים מעורבבים נדחים: צומת PR לא נקרא כ-issue ולהפך, ומזהה לוח שאינו תואם לתצורה לא מתקבל', () => {
  split()
  const pr = { ...node([item('PVTI_12', 12, 'בעבודה')]), id: 'PR_kwDO1' }
  assert.throws(() => issueMetaFromNode(pr), /wrong_id_kind/)
  assert.throws(() => metaBoardItem(node([item('PVTI_14', 14, 'x')]), 'pr'), /wrong_id_kind/)
  assert.equal(metaBoardItem({ ...pr, projectItems: { nodes: [item('PVTI_12', 12, 'x'), item('PVTI_14', 14, 'בסקירה')] } }, 'pr').id, 'PVTI_14')
  clear()
  process.env.OTZ_PROJECTS_CONFIG = JSON.stringify({ projects: { issues: { number: 12, id: 'PVT_expected' }, pullRequests: { number: 14 } } })
  assert.equal(issueMetaFromNode(node([item('PVTI_12', 12, 'בעבודה')])).projectItemId, null)
})

test('שורת PR במרכז העבודה אינה לוקחת סטטוס או תחום מאף לוח', () => {
  split()
  const pr = { ...node([item('PVTI_12', 12, 'בעבודה'), item('PVTI_14', 14, 'בסקירה')]), id: 'PR_kwDO1', headRefName: 'a', baseRefName: 'dev' }
  const [w] = prNodesToWorkItems([pr], { org: 'Otzaria', descriptors: [{ repo: 'otzaria', area: 'ליבת התוכנה' }] })
  assert.deepEqual([w.status, w.area, w.areaSource], [null, 'ליבת התוכנה', 'repo'])
})

test('חיפוש המתחזק וחבילת הפעולות פונים למספר הלוח מהתצורה (ברירת מחדל 2)', async () => {
  const numbers = async () => {
    const seen = []
    await fetchRepoIssues({ graphql: async (_q, v) => { seen.push(/project:Otzaria\/(\d+) /.exec(v.board)[1]); return {} } }, 'Otzaria', 'otzaria')
    const gh = createActionsGithub({ readToken: 't', fetchImpl: async (_u, init) => {
      const { variables } = JSON.parse(init.body); seen.push(String(variables.number))
      return new Response(JSON.stringify({ data: { organization: { projectV2: { id: `PVT_${variables.number}`, fields: { nodes: [] } } } } }), { status: 200, headers: { 'content-type': 'application/json' } })
    } })
    seen.push((await gh.projectMeta())?.projectId ?? null)
    return seen
  }
  assert.deepEqual(await numbers(), ['2', '2', 'PVT_2'])
  split()
  assert.deepEqual(await numbers(), ['12', '12', 'PVT_12'])
  clear()
  process.env.OTZ_PROJECTS_CONFIG = JSON.stringify({ projects: { issues: { number: 12, id: 'PVT_expected' }, pullRequests: { number: 14 } } })
  assert.deepEqual(await numbers(), ['12', '12', null], 'לוח עם מזהה אחר מהמצופה: הפעולה נכשלת סגור')
})

test('תצורה פגומה או שמות שדה שהאתר אינו קורא: שגיאה מפורשת, לא נפילה שקטה ללוח 2', () => {
  process.env.OTZ_PROJECT_PRS_NUMBER = '4'
  assert.throws(() => issueMetaFromNode(node([])), /incomplete_split_config/)
  clear()
  process.env.OTZ_PROJECTS_CONFIG = JSON.stringify({ projects: { issues: { number: 2, fields: { status: { name: 'מצב' } } } } })
  assert.throws(() => boardFor('issue'), /field_name_unsupported/)
})

test('חבילת הדפדפן: אף רכיב לקוח של אזור המפתחים אינו מייבא (גם לא בעקיפין) את תצורת הלוחות מהסביבה', () => {
  const root = path.resolve(import.meta.dirname, '../../..')
  const resolve = (from, spec) => {
    const base = spec.startsWith('@/') ? path.join(root, 'src', spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null
    if (!base) return null
    return ['', '.js', '.jsx', '.ts', '.tsx', '.mjs', '/index.js'].map((e) => base + e).find((f) => fs.existsSync(f) && fs.statSync(f).isFile()) ?? null
  }
  const list = (dir) => fs.readdirSync(path.join(root, dir), { recursive: true }).map((f) => path.join(root, dir, String(f))).filter((f) => /\.jsx?$/.test(f) && !/\.test\./.test(f))
  const files = [...list('src/components/developers'), ...list('src/app/library/developers')].filter((f) => /^\s*['"]use client/.test(fs.readFileSync(f, 'utf8')))
  assert.ok(files.length > 10)
  const seen = new Set(); const queue = [...files]
  while (queue.length) {
    const f = queue.pop()
    if (seen.has(f)) continue
    seen.add(f)
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) { const r = resolve(f, m[1]); if (r) queue.push(r) }
  }
  assert.ok(seen.size > files.length)
  const bad = [...seen].filter((f) => /devhub[\\/]projectBoards\.js$|projects[\\/]projectConfig\.js$/.test(f))
  assert.deepEqual(bad, [])
})
