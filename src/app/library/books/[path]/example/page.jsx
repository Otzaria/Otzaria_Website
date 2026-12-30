'use client'

import { useState, useEffect, useRef } from 'react'
import { useParams } from 'next/navigation'
import ImagePanel from '@/components/editor/ImagePanel'
import TextEditor from '@/components/editor/TextEditor'
import Loader from '@/components/ui/Loader'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'
import EditorShell from '@/components/editor/v2/EditorShell'
import ExampleTopBar from '@/components/editor/v2/ExampleTopBar'
import ExampleTextBar from '@/components/editor/v2/ExampleTextBar'
import ScanToolbar from '@/components/editor/v2/ScanToolbar'
import DisplaySettingsSheet from '@/components/editor/v2/DisplaySettingsSheet'
import { clampZoom, editorFontFamily, editorStyleVars, fitZoomPercent, IMAGE_ZOOM, scanFilterCss } from '@/components/editor/v2/editorShellLogic'
import { useEditorPrefs } from '@/hooks/useEditorPrefs'
import { DEFAULT_EDITOR_PREFS } from '@/hooks/editorPrefs'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { libraryTitle } from '@/lib/pageTitle'
import { computeImagePanelWidth } from '../[pageNumber]/panelResizeGeometry'
import '@/app/styles/editor-themes.css'

const noop = () => {}

/**
 * עמוד הדוגמה של ספר — עמוד שהושלם, לצפייה בלבד, באותה מעטפת של עורך העמוד (EditorShell):
 * צילום מימין, טקסט משמאל, אותן ערכות תצוגה וגופן מההעדפות של המשתמש.
 */
export default function ExamplePageViewer() {
  const params = useParams()
  const bookPath = decodeURIComponent(params.path)
  const bookHref = `/library/books/${encodeURIComponent(bookPath)}`

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [data, setData] = useState(null)
  useDocumentTitle(data?.bookName && libraryTitle('עמוד לדוגמה', data.bookName))

  const { prefs, setPrefs } = useEditorPrefs()
  const isMobile = useMediaQuery('(max-width: 767px)')
  const isPortraitTablet = useMediaQuery('(min-width: 768px) and (max-width: 1023px) and (orientation: portrait)')
  const orientation = isMobile || isPortraitTablet ? 'horizontal' : 'vertical'

  const [imageZoom, setImageZoom] = useState(100)
  const [scanSize, setScanSize] = useState(50)
  const [showDisplay, setShowDisplay] = useState(false)
  // מעוצב / קוד — מקומי לעמוד הזה, כדי לא לשנות את ההעדפה של העורך עצמו
  const [textViewOverride, setTextViewOverride] = useState(null)
  const textView = textViewOverride ?? (prefs.textView === 'code' ? 'code' : 'rich')
  const splitContainerRef = useRef(null)
  const fitOnLoadRef = useRef(true)

  useEffect(() => {
    const fetchExample = async () => {
      try {
        const res = await fetch(`/api/book/${encodeURIComponent(bookPath)}/example`)
        const result = await res.json()
        if (result.success) setData(result)
        else setError(result.error)
      } catch {
        setError('שגיאה בטעינת הדף')
      } finally {
        setLoading(false)
      }
    }
    fetchExample()
  }, [bookPath])

  // הגיליון מציג ומשנה את התצוגה של העמוד הזה (מעוצב / קוד) — לא את ההעדפה של העורך
  const sheetValue = { ...prefs, textView }
  const handleSheetChange = (patch) => {
    const { textView: nextView, ...rest } = patch
    if (nextView) setTextViewOverride(nextView)
    if (Object.keys(rest).length > 0) setPrefs(rest)
  }
  const handleResetDisplay = () => {
    setTextViewOverride(DEFAULT_EDITOR_PREFS.textView)
    // מצב התצוגה של הדוגמה מקומי גם באיפוס: שומרים את הבחירה של העורך.
    setPrefs((current) => ({ ...DEFAULT_EDITOR_PREFS, textView: current.textView }))
  }

  const zoomBy = (delta) => setImageZoom((z) => clampZoom(z + delta))
  const handleFitZoom = () => {
    const host = document.querySelector('[data-editor-shell] [data-scan-host]')
    const img = host?.querySelector('img')
    // 48 — הריפוד של ImagePanel ופס הגלילה (כמו בעורך)
    const zoom = fitZoomPercent({ containerWidth: host?.clientWidth ?? 0, imageWidth: img?.naturalWidth ?? 0, padding: 48 })
    if (zoom) setImageZoom(zoom)
  }
  const handleSplitterPointer = (clientX, clientY) => {
    const rect = splitContainerRef.current?.getBoundingClientRect()
    if (!rect) return
    setScanSize(computeImagePanelWidth(rect, clientX, clientY, orientation, false))
  }

  if (loading || error) {
    return (
      <main id="main-content" className="flex min-h-dvh items-center justify-center bg-background px-4">
        {loading ? (
          <Loader size="lg" label="טוען עמוד דוגמה…" />
        ) : (
          <EmptyState
            as="h1"
            icon="error_outline"
            title="לא ניתן להציג את עמוד הדוגמה"
            description={error}
            className="w-full max-w-md"
            actions={
              <>
                <Button variant="filled" icon="arrow_forward" href={bookHref}>חזרה לספר</Button>
                <Button variant="text" onClick={() => window.close()}>סגירת הכרטיסייה</Button>
              </>
            }
          />
        )}
      </main>
    )
  }

  const { twoColumns, rightColumn, leftColumn, content, rightColumnName, leftColumnName } = data.text

  return (
    <EditorShell
      theme={prefs.theme}
      styleVars={editorStyleVars(prefs)}
      isMobile={isMobile}
      orientation={orientation}
      scanSize={scanSize}
      onScanSizeChange={setScanSize}
      onSplitterPointer={handleSplitterPointer}
      splitContainerRef={splitContainerRef}
      scanFilter={scanFilterCss(prefs)}
      topBar={
        <ExampleTopBar
          bookTitle={data.bookName || bookPath}
          bookHref={bookHref}
          pageNumber={data.pageNumber}
          onOpenDisplay={() => setShowDisplay((open) => !open)}
          displayOpen={showDisplay}
        />
      }
      scanToolbar={
        <ScanToolbar
          zoom={imageZoom}
          onZoomIn={() => zoomBy(IMAGE_ZOOM.step)}
          onZoomOut={() => zoomBy(-IMAGE_ZOOM.step)}
          onZoomReset={() => setImageZoom(100)}
          onFit={handleFitZoom}
          hasImage={Boolean(data.image)}
        />
      }
      scan={
        <ImagePanel
          thumbnailUrl={data.image}
          pageNumber={data.pageNumber}
          imageZoom={imageZoom}
          setImageZoom={setImageZoom}
          layoutOrientation="vertical"
          imagePanelWidth={100}
          showSplitter={false}
          onImageLoad={() => { if (fitOnLoadRef.current) { fitOnLoadRef.current = false; handleFitZoom() } }}
        />
      }
      textToolbar={
        <ExampleTextBar
          textView={textView}
          onToggleTextView={() => setTextViewOverride(textView === 'code' ? 'rich' : 'code')}
        />
      }
      text={
        <TextEditor
          readOnly
          content={content || ''}
          leftColumn={leftColumn || ''}
          rightColumn={rightColumn || ''}
          twoColumns={twoColumns}
          rightColumnName={rightColumnName}
          leftColumnName={leftColumnName}
          handleAutoSave={noop}
          handleColumnChange={noop}
          setActiveTextarea={noop}
          selectedFont={editorFontFamily(prefs.fontFamily)}
          columnWidth={50}
          textAlign={prefs.textAlign}
          textZoom={prefs.fontSize}
          setTextZoom={(update) => setPrefs((p) => ({ fontSize: typeof update === 'function' ? update(p.fontSize) : update }))}
          textView={textView}
          paraWindow={prefs.paraWindow}
          paraFunnel={prefs.paraFunnel}
        />
      }
    >
      {showDisplay && (
        <DisplaySettingsSheet viewOnly value={sheetValue} onChange={handleSheetChange} onReset={handleResetDisplay} onClose={() => setShowDisplay(false)} />
      )}
    </EditorShell>
  )
}
