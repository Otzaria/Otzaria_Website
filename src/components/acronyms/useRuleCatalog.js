'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { APP_ONLY_KINDS, applyRuleOps, booksPerRule, compileRules, deriveCatalog, derivedOwners, prepareBooks } from '@/lib/acronyms/aliasRules'
import { isRuleOp } from '@/lib/acronyms/changes'

const EMPTY = new Map()

/**
 * הכינויים שנגזרים מהכללים לכל הספרים: לפי master, ולפי master עם שינויי הכללים שבסל.
 * החישוב לכל הספרים (כ-0.1–0.3 שנייה) רץ אחרי הציור, ומחדש רק כשהספרים או שינויי הכללים משתנים;
 * הנרמול של הכינויים המפורשים נשמר בין חישובים.
 * @returns {{ready:boolean, master:Map, effective:Map, owners:Map, perRule:Map, rulesById:Map, effectiveRules:object[], prepared:object[]|null}}
 */
export default function useRuleCatalog(books, rules, basket) {
  // מפתח ולא מערך: הסל משתנה גם בשינויי כינויים, שאינם משפיעים על הכללים
  const ruleOpsKey = JSON.stringify(basket.filter(isRuleOp))
  const prepared = useRef({ books: null, value: null })
  const masterCache = useRef({ input: null, rules: null, value: null })
  const [result, setResult] = useState(null)

  useEffect(() => {
    if (books.length === 0) return undefined
    const timer = setTimeout(() => {
      if (prepared.current.books !== books) prepared.current = { books, value: prepareBooks(books) }
      const input = prepared.current.value
      const ruleOps = JSON.parse(ruleOpsKey)
      if (masterCache.current.input !== input || masterCache.current.rules !== rules) {
        masterCache.current = { input, rules, value: deriveCatalog(input, compileRules(rules)) }
      }
      const master = masterCache.current.value
      const effectiveRules = applyRuleOps(rules, ruleOps)
      const effective = ruleOps.some((op) => !APP_ONLY_KINDS.has(op.kind))
        ? deriveCatalog(input, compileRules(effectiveRules)) : master
      setResult({ master, effective, effectiveRules, owners: derivedOwners(effective), perRule: booksPerRule(master), prepared: input })
    }, 0)
    return () => clearTimeout(timer)
  }, [books, rules, ruleOpsKey])

  return useMemo(() => {
    const effectiveRules = result?.effectiveRules || rules
    return {
      ready: result !== null,
      master: result?.master || EMPTY,
      effective: result?.effective || EMPTY,
      owners: result?.owners || EMPTY,
      perRule: result?.perRule || EMPTY,
      prepared: result?.prepared || null,
      effectiveRules,
      // כולל כללים שהסל מוחק: הכינויים שלהם עדיין מוצגים, מחוקים
      rulesById: new Map([...rules, ...effectiveRules].map((r) => [r.id, r])),
    }
  }, [result, rules])
}
