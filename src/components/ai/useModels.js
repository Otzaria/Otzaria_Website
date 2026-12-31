'use client'

import { useCallback, useEffect, useState } from 'react'

export const MODELS_URL = '/api/ai/models'
export const MODEL_STORAGE_KEY = 'ai-chat:model'
export const MODELS_LOAD_ERROR = 'טעינת רשימת המודלים נכשלה'

// בקשה אחת לטעינת עמוד: כל הרכיבים שמשתמשים ב-useModels חולקים אותה. כישלון מנקה את המטמון — הניסיון הבא מבקש שוב.
let modelsPromise = null
// הבורר, "נסה שוב" ועריכת הודעה משתמשים באותו מודל גם כשהם צורכים את ה-hook ברכיבים שונים.
const selectionListeners = new Set()

function loadModels() {
  if (!modelsPromise) {
    modelsPromise = fetch(MODELS_URL, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        if (!res.ok) throw new Error(typeof body?.error === 'string' && body.error ? body.error : MODELS_LOAD_ERROR)
        return {
          models: Array.isArray(body?.models) ? body.models.filter((m) => m && typeof m.id === 'string') : [],
          defaultModel: typeof body?.defaultModel === 'string' ? body.defaultModel : null,
        }
      })
      .catch((err) => {
        modelsPromise = null
        throw err
      })
  }
  return modelsPromise
}

/** לטסטים: איפוס הבקשה המשותפת */
export function resetModelsCache() {
  modelsPromise = null
}

function readStoredModel() {
  try {
    return window.localStorage.getItem(MODEL_STORAGE_KEY)
  } catch {
    return null
  }
}

/**
 * המודל שנבחר: מה שהמשתמש בחר בפעם הקודמת, אם הוא עדיין ברשימה; אחרת ברירת המחדל של השרת (ואם גם היא
 * חסרה ברשימה — הראשון). null — אין מודלים (השרת יבחר בעצמו).
 */
export function resolveModel(models, defaultModel, stored) {
  const has = (id) => Boolean(id) && models.some((m) => m.id === id)
  if (has(stored)) return stored
  if (has(defaultModel)) return defaultModel
  return models[0]?.id ?? defaultModel ?? null
}

/**
 * רשימת המודלים הפעילים (GET /api/ai/models, פעם אחת לטעינת עמוד) ובחירת המשתמש, שנזכרת ב-localStorage
 * ('ai-chat:model').
 * @returns {{ models: { id: string, label: string, description?: string }[], defaultModel: string|null,
 *   loading: boolean, error: string|null, model: string|null, setModel: (id: string) => void }}
 */
export function useModels() {
  const [state, setState] = useState({ models: [], defaultModel: null, loading: true, error: null, stored: null })

  useEffect(() => {
    let alive = true
    const onSelection = (id) => setState((s) => ({ ...s, stored: id }))
    selectionListeners.add(onSelection)
    loadModels().then(
      (data) => {
        if (alive) setState((s) => ({ ...s, ...data, loading: false, error: null, stored: s.stored ?? readStoredModel() }))
      },
      (err) => {
        if (alive) setState((s) => ({ ...s, loading: false, error: err?.message || MODELS_LOAD_ERROR }))
      }
    )
    return () => {
      alive = false
      selectionListeners.delete(onSelection)
    }
  }, [])

  const setModel = useCallback((id) => {
    for (const listener of selectionListeners) listener(id)
    try {
      window.localStorage.setItem(MODEL_STORAGE_KEY, id)
    } catch {
      // אין איפה לשמור — הבחירה תחזיק עד רענון
    }
  }, [])

  const { models, defaultModel, loading, error, stored } = state
  return { models, defaultModel, loading, error, model: resolveModel(models, defaultModel, stored), setModel }
}

export default useModels
