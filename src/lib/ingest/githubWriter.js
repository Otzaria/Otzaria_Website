/**
 * כותב ל-Projects דרך GraphQL. ממשק (writer): addItem({projectId, contentId, readFields?}) -> {itemId, existing?};
 * setFieldValue({projectId, itemId, fieldId, value}) -> {}. ה-transport (`graphql(query, variables)`) מסופק על ידי הפריסה
 * (טוקן התקנה של ה-GitHub App); כאן אין טוקנים, ואין חיבור לשום דבר שרץ היום.
 *
 * הגנות: (1) רק שתי מוטציות מותרות (addProjectV2ItemById, updateProjectV2ItemFieldValue); מחיקה/ארכוב נדחים. (2) סירוב
 * לכתוב כשהתצורה לא מתירה כתיבה (dry-run). (3) סוגי מזהים נבדקים לפני כל שליחה (issue/PR node id, project, item, field).
 * (4) לוח/שדה/אפשרות מגיעים מה-registry של אותו Project בלבד (ראו executor.js).
 */
import { assertIdKind } from '../projects/projectConfig.js'

export const ALLOWED_MUTATIONS = Object.freeze(['addProjectV2ItemById', 'updateProjectV2ItemFieldValue'])

/** הוספה + קריאת הערכים הקיימים באותה בקשה: addProjectV2ItemById על פריט שכבר בלוח מחזיר אותו עם ערכיו. שמות השדות עוברים כמשתנים. */
const addMutation = (n) => {
  const idx = Array.from({ length: n }, (_, i) => i)
  return `mutation($p:ID!,$c:ID!${idx.map((i) => `,$n${i}:String!`).join('')}){addProjectV2ItemById(input:{projectId:$p,contentId:$c}){item{id${idx.map((i) => ` f${i}:fieldValueByName(name:$n${i}){... on ProjectV2ItemFieldSingleSelectValue{name}}`).join('')}}}}`
}
const SET = `mutation($p:ID!,$i:ID!,$f:ID!,$v:ProjectV2FieldValue!){updateProjectV2ItemFieldValue(input:{projectId:$p,itemId:$i,fieldId:$f,value:$v}){projectV2Item{id}}}`

export function assertAllowedMutation(query) {
  const names = [...String(query).matchAll(/\b([A-Za-z0-9_]+)\s*\(\s*input\s*:/g)].map((m) => m[1])
  if (!names.length || !names.every((n) => ALLOWED_MUTATIONS.includes(n))) {
    const e = new Error(`mutation not allowed: ${names.join(',') || 'unknown'}`); e.code = 'MUTATION_NOT_ALLOWED'; throw e
  }
}

export function createGithubWriter({ graphql, cfg }) {
  const guard = () => {
    if (!cfg.writesAllowed) { const e = new Error('writes are disabled (dry-run)'); e.code = 'WRITES_DISABLED'; throw e }
  }
  const run = async (query, variables) => { assertAllowedMutation(query); guard(); return graphql(query, variables) }
  return {
    async addItem({ projectId, contentId, readFields = [] }) {
      assertIdKind('project', projectId, 'projectId')
      assertIdKind(/^PR_/.test(contentId) ? 'pullRequest' : 'issue', contentId, 'contentId')
      const data = await run(addMutation(readFields.length), { p: projectId, c: contentId, ...Object.fromEntries(readFields.map((f, i) => [`n${i}`, f.name])) })
      const { item } = data.addProjectV2ItemById
      const itemId = assertIdKind('item', item.id, 'itemId')
      if (!readFields.length) return { itemId }
      return { itemId, existing: Object.fromEntries(readFields.map((f, i) => [f.key, item[`f${i}`]?.name]).filter(([, v]) => v)) }
    },
    async setFieldValue({ projectId, itemId, fieldId, value }) {
      assertIdKind('project', projectId, 'projectId'); assertIdKind('item', itemId, 'itemId'); assertIdKind('field', fieldId, 'fieldId')
      const keys = Object.keys(value ?? {})
      if (keys.length !== 1 || !['singleSelectOptionId', 'text', 'date'].includes(keys[0])) throw new TypeError('setFieldValue: value must have exactly one of singleSelectOptionId|text|date')
      if (keys[0] === 'singleSelectOptionId') assertIdKind('option', value.singleSelectOptionId, 'optionId')
      await run(SET, { p: projectId, i: itemId, f: fieldId, v: value })
      return {}
    },
  }
}
