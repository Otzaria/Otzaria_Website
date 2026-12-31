'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter, useParams } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import ImagePreviewModal from '@/components/ui/ImagePreviewModal'
import { useDialog } from '@/components/providers/DialogContext'
import { useLoading } from '@/components/providers/LoadingContext'
import Header from '@/components/layout/Header'
import { FOCUS_RING } from '@/components/ui/focusRing'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { hasBookLibraryAccess } from '@/lib/roles'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { libraryTitle } from '@/lib/pageTitle'
import { formatHebrewDate, formatTimeAgo } from './pageCardDates'
import ClaimQuotaBadge from '@/components/library/ClaimQuotaBadge'
import { canClaimAnotherPage, claimLimitMessage, claimRulesText, CLAIM_LIMIT_ERROR_CODE } from '@/lib/pageClaimPolicy'

const pageStatusConfig = {
  available: {
    label: 'זמין',
    color: 'text-neutral-700',
    bgColor: 'bg-neutral-100',
    borderColor: 'border-neutral-300',
  },
  'in-progress': {
    label: 'בטיפול',
    color: 'text-info-700',
    bgColor: 'bg-info-100',
    borderColor: 'border-info-300',
  },
  completed: {
    label: 'הושלם',
    color: 'text-success-700',
    bgColor: 'bg-success-100',
    borderColor: 'border-success-300',
  },
}

// מספר כרטיסי העמודים שנוספים בכל פעם. ספר של מאות עמודים צויר בעבר בבת אחת —
// מאות כרטיסים (עשרות אלפי צמתי DOM) לפני שהראשון הופיע; עכשיו כמו בקטלוג
// (/library/books): מנה ראשונה, והשאר נטען אוטומטית כשמתקרבים לסוף הרשימה.
const PAGE_BATCH = 60

// אחרי המנה הראשונה, שאר הכרטיסים מתווספים ברקע בזמן שה-main thread פנוי
// (requestIdleCallback), במנות קטנות כדי שאף משימה לא תהיה ארוכה. כך הטעינה
// הראשונה נשארת קלה, ובתוך זמן קצר כל עמודי הספר נמצאים ב-DOM — חיפוש בדף
// (Ctrl+F) ומקש End מגיעים לכל עמוד, כמו כשכל הכרטיסים צוירו בבת אחת.
const IDLE_BATCH = 20

// התמונות הממוזערות של השורה הראשונה הן ה-LCP של הדף: נטענות מיד ובעדיפות גבוהה
// במקום loading="lazy" (שמחכה ל-layout ומתחיל בעדיפות נמוכה)
const EAGER_THUMBNAILS = 4

function filterBookPages(pages, activeFilter, ownershipFilter, session) {
  return pages.filter(page => {
    const matchesStatus = activeFilter === 'all' || page.status === activeFilter;

    let matchesOwnership = true;
    if (ownershipFilter === 'mine') {
        if (!session?.user) return false;
        const userId = session.user._id || session.user.id;
        matchesOwnership = (
            page.claimedBy === session.user.name ||
            page.claimedById === userId
        );
    }

    return matchesStatus && matchesOwnership;
  })
}

export default function BookPage() {
  const { startLoading, stopLoading } = useLoading()
  const { data: session } = useSession()
  const router = useRouter()
  const params = useParams()
  const { showAlert, showConfirm, showMessage } = useDialog()
  
  const rawPath = Array.isArray(params.path) ? params.path.join('/') : params.path
  const bookPath = decodeURIComponent(rawPath)
  
  const [bookData, setBookData] = useState(null)
  useDocumentTitle(bookData?.name && libraryTitle(bookData.name))
  const [pages, setPages] = useState([])
  // מכסת העמודים ושחרור אוטומטי (pageClaimPolicy.js) — מגיע מ-/api/book/[id]
  const [claimPolicy, setClaimPolicy] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [viewMode, setViewMode] = useState('single') 
  const [previewImage, setPreviewImage] = useState(null)
  const [activeFilter, setActiveFilter] = useState('all')
  const [ownershipFilter, setOwnershipFilter] = useState('all')
  const [visibleCount, setVisibleCount] = useState(PAGE_BATCH)

  // כל שינוי סינון מתחיל מחדש מהמנה הראשונה — באותו עדכון (ב-handler), ולא ב-effect
  // שגורם ל-render נוסף עם הסינון החדש והכמות הישנה
  const changeActiveFilter = (value) => {
    if (value !== activeFilter) setVisibleCount(PAGE_BATCH)
    setActiveFilter(value)
  }
  const changeOwnershipFilter = (value) => {
    if (value !== ownershipFilter) setVisibleCount(PAGE_BATCH)
    setOwnershipFilter(value)
  }

  // observer חדש אחרי כל מנה: אם ה-sentinel עדיין בטווח (מסך גבוה), הקריאה
  // הראשונית של ה-observer מוסיפה מיד מנה נוספת
  const observerRef = useRef(null)
  const sentinelRef = useCallback((node) => {
    observerRef.current?.disconnect()
    observerRef.current = null
    if (!node) return
    const observer = new IntersectionObserver(
      (entries) => { if (entries[0].isIntersecting) setVisibleCount((count) => count + PAGE_BATCH) },
      { rootMargin: '600px' }
    )
    observer.observe(node)
    observerRef.current = observer
  // visibleCount בכוונה בתלויות — יוצר observer מחדש אחרי כל מנה
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleCount])

  const filteredPages = filterBookPages(pages, activeFilter, ownershipFilter, session)
  const filteredCount = filteredPages.length
  useEffect(() => {
    if (visibleCount >= filteredCount) return
    const grow = () => setVisibleCount((count) => count + IDLE_BATCH)
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(grow, { timeout: 2000 })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(grow, 100)
    return () => window.clearTimeout(id)
  }, [visibleCount, filteredCount])

  const loadBookData = useCallback(async () => {
    try {
      setLoading(true)
      const response = await fetch(`/api/book/${encodeURIComponent(bookPath)}`)
      const result = await response.json()
      
      if (result.success) {
        setBookData(result.book)
        setPages(result.pages || [])
        setClaimPolicy(result.claimPolicy || null)
      } else {
        setError(result.error || 'שגיאה בטעינת הספר')
      }
    } catch (err) {
      console.error('Error loading book:', err)
      setError('שגיאה בטעינת הספר')
    } finally {
      setLoading(false)
    }
  }, [bookPath])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- טעינה מהשרת; ה-setState העיקרי קורה אחרי await (setLoading(true) הסינכרוני הוא no-op בעליה)
    loadBookData()
  }, [loadBookData])


  const handleReleasePage = async (pageNumber) => {
    if (!session) return;
    
    const pageId = pages.find(p => p.number === pageNumber)?.id;

    showConfirm(
        'שחרור עמוד',
        'האם אתה בטוח שברצונך לשחרר את העמוד? תאבד 5 נקודות.',
        async () => {
            if (!pageId) {
                showAlert('שגיאה', 'שגיאה בזיהוי העמוד');
                return;
            }

            startLoading('משחרר עמוד ומעדכן נתונים...'); 

            try {
                const response = await fetch(`/api/book/release-page`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pageId: pageId })
                })

                const result = await response.json()
                
                stopLoading(); 

                if (result.success) {
                    await loadBookData() 
                    showAlert('בוצע', 'העמוד שוחרר בהצלחה');
                } else {
                    showAlert('שגיאה', result.error);
                }
            } catch (err) {
                console.error('Error releasing page:', err)
                stopLoading(); 
                showAlert('שגיאה', 'שגיאה בשחרור העמוד');
            }
        }
    );
  }

  const handleUncompletePage = async (pageNumber) => {
    if (!session) return;

    showConfirm(
        'ביטול סיום',
        'האם אתה בטוח שברצונך לבטל את הסימון "הושלם"?\nהעמוד יחזור לסטטוס "בטיפול" והנקודות שקיבלת ירדו.',
        async () => {
            try {
                const pageId = pages.find(p => p.number === pageNumber)?.id;
                if (!pageId) {
                    showAlert('שגיאה', 'שגיאה בזיהוי העמוד');
                    return;
                }

                const response = await fetch(`/api/book/uncomplete-page`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pageId: pageId })
                });

                const result = await response.json();

                if (result.success) {
                    setPages(prevPages => 
                        prevPages.map(page => 
                            page.number === pageNumber ? { ...page, ...result.page } : page
                        )
                    );
                    setMyActivePages(n => n + 1);
                    showAlert('בוצע', 'העמוד הוחזר לסטטוס בטיפול');
                } else if (result.code === CLAIM_LIMIT_ERROR_CODE) {
                    showClaimLimit(result);
                } else {
                    showAlert('שגיאה', result.error);
                }
            } catch (err) {
                console.error('Error uncompleting page:', err);
                showAlert('שגיאה', 'שגיאה בביטול הסימון');
            }
        }
    );
  };

  const setMyActivePages = (next) => {
    setClaimPolicy(prev => {
      if (!prev || typeof prev.myActivePages !== 'number') return prev
      const value = typeof next === 'function' ? next(prev.myActivePages) : next
      return typeof value === 'number' ? { ...prev, myActivePages: Math.max(0, value) } : prev
    })
  }

  const showClaimLimit = (result) => {
    if (typeof result?.activeClaims === 'number') setMyActivePages(result.activeClaims)
    showMessage('הגעת למכסת העמודים', result?.error || claimLimitMessage(), 'הבנתי')
  }

  const handleClaimPage = async (pageNumber) => {
    if (!session) {
      router.push(`/auth/login?callbackUrl=${encodeURIComponent(window.location.pathname)}`)
      return
    }

    // בדיקה מוקדמת בלבד, לחוויה; השרת הוא שאוכף את המכסה
    if (claimPolicy && !claimPolicy.exempt && !canClaimAnotherPage(claimPolicy.myActivePages)) {
      showClaimLimit(null)
      return
    }

    showConfirm(
        `עבודה על עמוד ${pageNumber}`,
        `האם אתה מעוניין לעבוד על עמוד זה?\nהעמוד יסומן כ"בטיפול" ויוצמד אליך.${claimPolicy && !claimPolicy.exempt ? `\n\n${claimRulesText()}` : ''}`,
        async () => {
            if (!session.user || (!session.user.id && !session.user._id)) {
                showAlert('שגיאה', 'שגיאת התחברות: חסר מזהה משתמש. נסה להתחבר מחדש.');
                return;
            }
            try {
                const userId = session.user._id || session.user.id;
                
                const response = await fetch(`/api/book/claim-page`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                    bookPath: bookPath,
                    pageNumber,
                    userId: userId, 
                    userName: session.user.name
                    })
                })
                
                const result = await response.json()
                
                if (result.success) {
                    setPages(prevPages => 
                    prevPages.map(page => 
                        page.number === pageNumber ? { 
                        ...page, 
                        status: 'in-progress', 
                        claimedBy: session.user.name, 
                        claimedById: userId,
                        claimedAt: new Date().toISOString()
                        } : page
                    )
                    )
                    if (typeof result.activeClaims === 'number') setMyActivePages(result.activeClaims)
                    showAlert('בהצלחה!', 'העמוד נתפס על ידך בהצלחה. כעת תוכל לערוך אותו.');
                } else {
                    if (result.code === CLAIM_LIMIT_ERROR_CODE) {
                        showClaimLimit(result);
                        return;
                    }
                    if (result.error === 'TERMS_NOT_ACCEPTED' || result.redirectUrl) {
                        router.push('/library/auth/approve-terms-on-edit');
                        return;
                    }
                    showAlert('שגיאה', result.error);
                }

            } catch (error) {
                console.error('Error claiming page:', error)
                showAlert('שגיאה', 'שגיאה בתפיסת העמוד');
            }
        }
    );
  }

  const handleMarkComplete = async (pageNumber) => {
    if (!session) return

    showConfirm(
        `סיום עבודה על עמוד ${pageNumber}`,
        'האם ברצונך להעלות את הטקסט שערכת למערכת?\nהטקסט יועלה כקובץ חדש, יישלח לאישור מנהל והעמוד יסומן כהושלם.',
        async () => {
            await uploadPageText(pageNumber)
        }
    );
  }
  
  const completePageWithoutUpload = async (pageNumber) => {
    try {
      const pageId = pages.find(p => p.number === pageNumber)?.id;
      if (!pageId || !bookData.id) {
          showAlert('שגיאה', 'שגיאה בזיהוי העמוד או הספר');
          return;
      }

      const response = await fetch(`/api/book/complete-page`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pageId: pageId,
          bookId: bookData.id
        })
      })
      
      const result = await response.json()
      
      if (result.success) {
        setPages(prevPages => 
          prevPages.map(page => 
            page.number === pageNumber ? { ...page, ...result.page } : page
          )
        )
        setMyActivePages(n => n - 1)
      } else {
        showAlert('שגיאה', result.error);
      }
    } catch (error) {
      console.error('Error completing page:', error)
      showAlert('שגיאה', 'שגיאה בסימון העמוד כהושלם');
    }
  }

  const uploadPageText = async (pageNumber) => {
    const performUpload = async (confirmOverwrite = false) => {
      try {
        const bookName = bookPath.replace(/[^a-zA-Z0-9א-ת]/g, '_')
        const fileName = `${bookName}_page_${pageNumber}.txt`
        
        const contentResponse = await fetch(`/api/page-content?bookPath=${encodeURIComponent(bookPath)}&pageNumber=${pageNumber}`)
        const contentResult = await contentResponse.json()
        
        if (!contentResult.success || !contentResult.data) {
          showAlert('שגיאה', 'לא נמצא תוכן לעמוד זה');
          return
        }

        const data = contentResult.data
        let textContent = ''
        
        if (data.twoColumns) {
          const rightName = data.rightColumnName || 'חלק 1'
          const leftName = data.leftColumnName || 'חלק 2'
          textContent = `${rightName}:\n${data.rightColumn}\n\n${leftName}:\n${data.leftColumn}`
        } else {
          textContent = data.content
        }

        if (!textContent.trim()) {
          showAlert('שגיאה', 'העמוד ריק, אין מה להעלות');
          return
        }

        const blob = new Blob([textContent], { type: 'text/plain' })
        const file = new File([blob], fileName, { type: 'text/plain' })

        const formData = new FormData()
        formData.append('file', file)
        formData.append('bookName', `${bookPath} - עמוד ${pageNumber}`)
        formData.append('userId', session.user._id)
        formData.append('userName', session.user.name)
        if (confirmOverwrite) {
          formData.append('confirmOverwrite', 'true')
        }

        const uploadResponse = await fetch('/api/upload-book', {
          method: 'POST',
          body: formData
        })

        const uploadResult = await uploadResponse.json()

        // אם נדרש אישור
        if (uploadResult.requiresConfirmation) {
          const confirmed = await showConfirm(
            'קובץ קיים',
            uploadResult.message
          )
          
          if (confirmed) {
            await performUpload(true)
          }
          return
        }

        if (uploadResult.success) {
          await completePageWithoutUpload(pageNumber)
          showAlert('הצלחה', 'הטקסט הועלה בהצלחה והעמוד סומן כהושלם!');
        } else {
          showAlert('שגיאה', uploadResult.error || 'שגיאה בהעלאת הטקסט');
        }
      } catch (error) {
        console.error('Error uploading text:', error)
        showAlert('שגיאה', 'שגיאה בהעלאת הטקסט');
      }
    }

    await performUpload()
  }

  if (loading) {
    return (
      <main id="main-content" className="min-h-screen flex items-center justify-center">
        <LoadingSpinner message="טוען את הספר..." size="lg" />
      </main>
    )
  }

  if (error || !bookData) {
    return (
      <main id="main-content" className="min-h-screen flex items-center justify-center">
        <div className="text-center glass-strong p-8 rounded-2xl max-w-md">
          <span className="material-symbols-outlined text-6xl text-danger-500 mb-4 block">
            error
          </span>
          <h2 className="text-2xl font-bold text-on-surface mb-2">שגיאה</h2>
          <p className="text-on-surface/70 mb-4">{error}</p>
          <Link 
            href="/library/dashboard"
            className="inline-flex items-center gap-2 px-6 py-3 bg-primary text-on-primary rounded-lg hover:bg-accent transition-colors"
          >
            <span className="material-symbols-outlined">arrow_forward</span>
            <span>חזרה לספרייה</span>
          </Link>
        </div>
      </main>
    )
  }

  const stats = {
    total: pages.length,
    available: pages.filter(p => p.status === 'available').length,
    inProgress: pages.filter(p => p.status === 'in-progress').length,
    completed: pages.filter(p => p.status === 'completed').length,
  }

  return (
  <div className="flex min-h-screen flex-col bg-background">
    {/* Global Header Component */}
    <Header />

    {/* יעד "דלג לתוכן". כותרת העמוד בתוך ה-<main> (כותרת הספר, לא banner נוסף), ודבוקה
        מתחת לכותרת הספרייה הדביקה (Header: h-16 = --site-header-height) ולא עליה */}
    <main id="main-content" className="flex flex-col flex-grow">
    <header className="glass-strong border-b border-surface-variant sticky top-(--site-header-height) z-(--z-below-header)">
      <div className="container mx-auto px-4 py-4 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link 
            href={bookData.isOwner ? '/library/dashboard/my-uploads' : '/library/books'} 
            className={`flex items-center gap-2 rounded text-on-surface hover:text-primary transition-colors ${FOCUS_RING}`}
          >
            <span className="material-symbols-outlined">arrow_forward</span>
            <span>{bookData.isOwner ? 'חזרה לספרים שלי' : 'חזרה לרשימת הספרים'}</span>
          </Link>
          <div className="w-px h-8 bg-surface-variant"></div>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-danger-100 flex items-center justify-center">
              <span className="material-symbols-outlined text-xl text-danger-600">
                picture_as_pdf
              </span>
            </div>
            <div>
              <h1 className="text-xl font-bold text-on-surface flex items-center gap-2">
                {bookData.name}
                {bookData.isOwner && (
                  <span className="material-symbols-outlined text-primary text-xl" title="ספר אישי">
                    lock_person
                  </span>
                )}
              </h1>
              <p className="text-sm text-on-surface/60">{stats.total} עמודים</p>
            </div>
          </div>
        </div>
      </div>
    </header>

    {/* Main Content Area */}
    <div className="container mx-auto px-4 py-8 flex-grow">
      <div className="max-w-7xl mx-auto">
        
        {/* Filters */}
        <div className={`grid gap-4 mb-8 ${bookData.isOwner ? 'grid-cols-3' : 'grid-cols-4'}`}>
          <button 
            onClick={() => changeActiveFilter('all')}
            className={`glass p-4 rounded-xl text-center border transition-all ${
              activeFilter === 'all' 
              ? 'border-primary ring-2 ring-primary/20 bg-primary/5' 
              : 'border-surface-variant/30 hover:border-primary/50'
            }`}
          >
            <p className="text-3xl font-bold text-on-surface">{stats.total}</p>
            <p className="text-sm text-on-surface/70">סה&quot;כ עמודים</p>
          </button>
          
          {!bookData.isOwner && (
            <button 
                onClick={() => changeActiveFilter('available')}
                className={`glass p-4 rounded-xl text-center border-2 transition-all ${
                activeFilter === 'available'
                    ? 'border-neutral-500 bg-neutral-50 ring-2 ring-neutral-200'
                    : 'border-neutral-300 hover:border-neutral-400'
                }`}
            >
                <p className="text-3xl font-bold text-neutral-700">{stats.available}</p>
                <p className="text-sm text-neutral-700">זמינים</p>
            </button>
          )}
          
          <button 
            onClick={() => changeActiveFilter('in-progress')}
            className={`glass p-4 rounded-xl text-center border-2 transition-all ${
              activeFilter === 'in-progress'
                ? 'border-info-500 bg-info-50 ring-2 ring-info-200'
                : 'border-info-300 hover:border-info-400'
            }`}
          >
            <p className="text-3xl font-bold text-info-700">{stats.inProgress}</p>
            <p className="text-sm text-info-700">בטיפול</p>
          </button>
          
          <button 
            onClick={() => changeActiveFilter('completed')}
            className={`glass p-4 rounded-xl text-center border-2 transition-all ${
              activeFilter === 'completed'
                ? 'border-success-500 bg-success-50 ring-2 ring-success-200'
                : 'border-success-300 hover:border-success-400'
            }`}
          >
            <p className="text-3xl font-bold text-success-700">{stats.completed}</p>
            <p className="text-sm text-success-700">הושלמו</p>
          </button>
        </div>

        {/* Pages Grid Container */}
        <div className="glass-strong rounded-2xl p-6 border border-surface-variant/30">
          <div className="flex items-center justify-between mb-6 flex-wrap gap-4">
            <div className="flex items-center gap-4">
                <h2 className="text-2xl font-bold text-on-surface">עמודי הספר</h2>
                
                {/* Ownership Filter Buttons */}
                <div className="flex bg-surface-variant/30 rounded-lg p-1">
                    <button 
                        onClick={() => changeOwnershipFilter('all')} 
                        className={`px-3 py-1.5 rounded-md text-sm font-medium transition-all ${
                            ownershipFilter === 'all' 
                            ? 'bg-white shadow-sm text-primary' 
                            : 'text-on-surface/60 hover:text-on-surface hover:bg-surface-variant'
                        }`}
                    >
                        כל העמודים
                    </button>
                    <button 
                        onClick={() => changeOwnershipFilter('mine')} 
                        className={`px-3 py-1.5 rounded-md text-sm font-medium transition-all ${
                            ownershipFilter === 'mine' 
                            ? 'bg-white shadow-sm text-primary' 
                            : 'text-on-surface/60 hover:text-on-surface hover:bg-surface-variant'
                        }`}
                    >
                        העמודים שלי
                    </button>
                </div>
            </div>
            
            <div className="flex gap-2 bg-surface rounded-lg p-1">
              <button onClick={() => setViewMode('single')} className={`p-2 rounded transition-colors ${viewMode === 'single' ? 'bg-primary text-on-primary' : 'text-on-surface/60 hover:text-on-surface hover:bg-surface-variant'}`} title="עמוד אחד">
                <span className="material-symbols-outlined">crop_portrait</span>
              </button>
              <button onClick={() => setViewMode('double')} className={`p-2 rounded transition-colors ${viewMode === 'double' ? 'bg-primary text-on-primary' : 'text-on-surface/60 hover:text-on-surface hover:bg-surface-variant'}`} title="שני עמודים">
                <span className="material-symbols-outlined">auto_stories</span>
              </button>
            </div>
          </div>
          
          {bookData.hasHiddenPages && !bookData.isOwner && !hasBookLibraryAccess(session?.user) && (
            <p className="mb-5 text-sm text-on-surface/60">חלק מהעמודים בספר הזה אינם מוצגים כרגע.</p>
          )}

          {session?.user && !bookData.isOwner && (
            <div className="mb-5">
              <ClaimQuotaBadge policy={claimPolicy} />
            </div>
          )}

          <div className={
            viewMode === 'single'
              ? 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4'
              : 'grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-4'
          }>
            {filteredPages
              .slice(0, visibleCount)
              .map((page, index) => (
              <div
                key={page.id || page.number}
                className="relative"
                style={{ contentVisibility: 'auto', containIntrinsicSize: '300px 400px' }}
              >
                  <PageCard
                    page={page}
                    eagerImage={index < EAGER_THUMBNAILS}
                    viewMode={viewMode}
                    onClaim={handleClaimPage}
                    onComplete={handleMarkComplete}
                    onRelease={handleReleasePage}
                    onUncomplete={handleUncompletePage}
                    onPreview={() => setPreviewImage(page.thumbnail)}
                    currentUser={session?.user}
                    isBookOwner={bookData.isOwner}
                    bookPath={bookPath}
                    isAdmin={hasBookLibraryAccess(session?.user)}
                  />
              </div>
            ))}
          </div>

          {visibleCount < filteredPages.length && (
            <div ref={sentinelRef} className="flex justify-center pt-6">
              <button
                onClick={() => setVisibleCount((count) => count + PAGE_BATCH)}
                className="px-6 py-2 bg-white border border-surface-variant text-primary rounded-lg hover:bg-surface-variant transition-colors font-medium"
              >
                טען עוד עמודים
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
    </main>

    <ImagePreviewModal isOpen={!!previewImage} onClose={() => setPreviewImage(null)} imageSrc={previewImage} altText="תצוגת עמוד" />
  </div>
  )
}

function PageCard({ page, eagerImage, viewMode, onClaim, onComplete, onRelease, onUncomplete, onPreview, currentUser, bookPath, isAdmin, isBookOwner }) {
  const status = pageStatusConfig[page.status]

  const editUrl = `/library/books/${encodeURIComponent(bookPath)}/${page.number}`;
  
  const isClaimedByMe = currentUser && (
    page.claimedBy === currentUser.name || 
    page.claimedById === (currentUser.id || currentUser._id)
  );

  const canEnterEditor = page.status === 'available' || isClaimedByMe || isAdmin;

  const showReleaseButton = page.status === 'in-progress' && isClaimedByMe && !isBookOwner;

  return (
    <div 
      className="group relative glass rounded-xl overflow-hidden border-2 border-surface-variant hover:border-primary/50 transition-all flex flex-col h-full"
    >
      <div 
        className="aspect-[3/4] bg-surface flex items-center justify-center relative overflow-hidden cursor-zoom-in"
        onClick={onPreview}
        title="לחץ להגדלה"
      >
        {page.thumbnail ? (
          <>
            <Image
              src={page.thumbnail}
              alt={`עמוד ${page.number}`}
              fill
              loading={eagerImage ? 'eager' : 'lazy'}
              fetchPriority={eagerImage ? 'high' : undefined}
              sizes={
                viewMode === 'double'
                  ? '(max-width: 640px) 45vw, (max-width: 1024px) 20vw, 10vw'
                  : '(max-width: 640px) 90vw, (max-width: 1024px) 30vw, 20vw'
              }
              className="object-cover"
            />
            <div className="absolute top-2 left-2 bg-black/70 text-white px-2 py-1 rounded text-xs font-bold z-10 pointer-events-none">{page.number}</div>
          </>
        ) : (
          <>
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="material-symbols-outlined text-6xl text-on-surface/20">description</span>
            </div>
            <div className="absolute top-2 left-2 bg-black/70 text-white px-2 py-1 rounded text-xs font-bold z-10 pointer-events-none">{page.number}</div>
          </>
        )}
        
        {showReleaseButton && (
          <button
            onClick={(e) => {
              e.stopPropagation()
              e.preventDefault()
              onRelease(page.number)
            }}
            className="absolute top-2 right-2 bg-danger-600 hover:bg-danger-700 active:bg-danger-800 text-white p-2 rounded-lg transition-all shadow-lg z-20 cursor-pointer hover:scale-110"
            title="שחרר עמוד"
            type="button"
          >
            <span className="material-symbols-outlined text-lg">close</span>
          </button>
        )}
        
        <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"></div>
      </div>

      <div className="p-3 flex flex-col flex-1">
        <div className="flex items-center justify-between mb-2">
          <span className="text-lg font-bold text-on-surface">עמוד {page.number}</span>
          {page.isHidden && (
            <span className="material-symbols-outlined text-lg text-on-surface/60" title="מוסתר — רק מנהלים רואים" role="img" aria-label="עמוד מוסתר">visibility_off</span>
          )}
          <span className={`px-2 py-0.5 rounded text-xs font-bold border ${status.bgColor} ${status.color} ${status.borderColor}`}>
            {status.label}
          </span>
        </div>

        {page.claimedBy && (
          <div className="mb-2">
            <p className="text-xs text-on-surface/60 truncate font-medium" title={isClaimedByMe ? 'משויך אליך' : `ע"י ${page.claimedBy}`}>
              {isClaimedByMe ? 'משויך אליך' : `ע"י ${page.claimedBy}`}
            </p>
            {page.claimedAt && (
              <p className="text-[10px] text-on-surface/50 leading-tight">
                {formatHebrewDate(page.claimedAt)}, {formatTimeAgo(page.claimedAt)}
              </p>
            )}
          </div>
        )}

        <div className="mt-auto grid gap-2">
          {canEnterEditor && (
            <Link
              href={editUrl}
              className={`flex items-center justify-center gap-2 w-full py-2 rounded-lg text-sm font-bold transition-colors ${
                page.status === 'available' 
                  ? 'bg-white border-2 border-primary text-primary hover:bg-primary/5' 
                  : 'bg-primary/10 text-primary hover:bg-primary/20'
              }`}
              title={page.status === 'available' ? 'היכנס לצפייה או עריכה (הדף ייתפס רק בשמירה)' : 'היכנס לדף'}
            >
              <span className="material-symbols-outlined text-lg">visibility</span>
              <span>{page.status === 'available' ? 'היכנס לדף' : 'צפייה / עריכה'}</span>
            </Link>
          )}

          {page.status === 'available' && (
            <button
              onClick={() => onClaim(page.number)}
              className="w-full py-2 bg-primary text-on-primary rounded-lg text-sm font-bold hover:bg-accent transition-colors flex items-center justify-center gap-2"
            >
              <span className="material-symbols-outlined text-lg">lock</span>
              <span>תפוס לעריכה</span>
            </button>
          )}

          {page.status === 'in-progress' && isClaimedByMe && (
            <button onClick={() => onComplete(page.number)} className="w-full py-2 bg-success-600 text-white rounded-lg text-sm font-bold hover:bg-success-700 transition-colors flex items-center justify-center gap-2">
              <span className="material-symbols-outlined text-lg">check</span>
              <span>סיים עריכה</span>
            </button>
          )}

          {page.status === 'completed' && (isClaimedByMe || isAdmin) && (
            <button 
              onClick={() => onUncomplete(page.number)}
              className="w-full py-2 bg-neutral-600 text-white rounded-lg text-sm font-bold hover:bg-neutral-700 transition-colors flex items-center justify-center gap-2"
              title="החזר לסטטוס בטיפול"
            >
              <span className="material-symbols-outlined text-lg">undo</span>
              <span>בטל סיום</span>
            </button>
          )}

        </div>
      </div>
    </div>
  )
}
