'use strict'
// אפליקציית שולחן העבודה של עורך הספרים: חלון שמריץ את העורך של האתר עצמו (אותו ממשק
// ואותן יכולות), עם אחסון קבוע משלו כך שהעותקים המקומיים, ה-Service Worker והטיוטות
// שורדים בין הפעלות. מסך הבית — מרכז העבודה המקומי (/library/books/offline-workspace).
const path = require('node:path')
const { app, BrowserWindow, Menu, dialog, session, shell } = require('electron')
const { resolveOrigin, workspaceUrl, classifyUrl, isSameOrigin, isNetworkFailure, chromeUserAgent } = require('./urls.cjs')

const PARTITION = 'persist:otzaria-book-editor'
let origin
try {
  origin = resolveOrigin(process.argv, process.env)
} catch (error) {
  dialog.showErrorBox('כתובת שגויה', error.message)
  app.exit(1)
}

// מופע יחיד: עותק שני מעביר את המיקוד לחלון הקיים. כך שתי הפעלות לא נלחמות על אותו אחסון.
if (!app.requestSingleInstanceLock()) app.quit()

const windows = new Set()
const offlinePage = path.join(__dirname, 'offline.html')

function openExternal(url) {
  if (classifyUrl(url, origin) === 'external') void shell.openExternal(url)
}

function createWindow(url = workspaceUrl(origin)) {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: 'עורך הספרים של אוצריא',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: '#ffffff',
    webPreferences: {
      partition: PARTITION,
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      additionalArguments: [`--otzaria-desktop-version=${app.getVersion()}`],
    },
  })
  windows.add(win)
  win.on('closed', () => windows.delete(win))
  win.once('ready-to-show', () => win.show())
  const contents = win.webContents

  contents.setWindowOpenHandler(({ url }) => {
    // עמודי האתר שנפתחים בלשונית חדשה (למשל עמוד מהרשימה) — בחלון נוסף של האפליקציה
    if (classifyUrl(url, origin) === 'app') {
      setImmediate(() => createWindow(url))
      return { action: 'deny' }
    }
    openExternal(url)
    return { action: 'deny' }
  })
  const guardNavigation = (event, url) => {
    if (classifyUrl(url, origin) === 'app') return
    event.preventDefault()
    openExternal(url)
  }
  contents.on('will-navigate', guardNavigation)
  // Redirects do not emit will-navigate; apply the same boundary to every main-frame hop.
  contents.on('will-redirect', (event, url, _inPlace, isMainFrame) => {
    if (isMainFrame) guardNavigation(event, url)
  })
  // beforeunload של העורך (טיוטה שעוד לא נשמרה במכשיר) — באפליקציה אין חלון של הדפדפן, אז שואלים כאן
  contents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['להישאר', 'לצאת בכל זאת'],
      defaultId: 0,
      cancelId: 0,
      title: 'יש שינויים שלא נשמרו',
      message: 'חלק מהשינויים האחרונים עוד לא נשמרו במכשיר. לצאת בכל זאת?',
    })
    if (choice === 1) event.preventDefault()
  })
  // גם ה-Service Worker לא הצליח (העמוד לא הוכן, או שזו ההפעלה הראשונה בלי רשת)
  contents.on('did-fail-load', (_event, code, _description, failedUrl, isMainFrame) => {
    if (!isMainFrame || !isNetworkFailure(code) || new URL(failedUrl).origin !== origin) return
    void win.loadFile(offlinePage, { query: { target: failedUrl, home: workspaceUrl(origin) } })
  })
  void win.loadURL(url)
  return win
}

function buildMenu() {
  const focused = () => BrowserWindow.getFocusedWindow()
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'קובץ',
      submenu: [
        { label: 'מרכז העבודה', accelerator: 'CmdOrCtrl+Shift+H', click: () => focused()?.loadURL(workspaceUrl(origin)) },
        { label: 'חלון חדש', accelerator: 'CmdOrCtrl+N', click: () => createWindow() },
        { label: 'פתיחת העמוד בדפדפן', click: () => { const url = focused()?.webContents.getURL(); if (url?.startsWith(origin)) void shell.openExternal(url) } },
        { type: 'separator' },
        process.platform === 'darwin' ? { role: 'close', label: 'סגירת חלון' } : { role: 'quit', label: 'יציאה' },
      ],
    },
    {
      label: 'עריכה',
      submenu: [
        { role: 'undo', label: 'ביטול' }, { role: 'redo', label: 'חזרה' }, { type: 'separator' },
        { role: 'cut', label: 'גזירה' }, { role: 'copy', label: 'העתקה' }, { role: 'paste', label: 'הדבקה' },
        { role: 'selectAll', label: 'בחירת הכל' },
      ],
    },
    {
      label: 'תצוגה',
      submenu: [
        { label: 'אחורה', accelerator: 'Alt+Left', click: () => focused()?.webContents.navigationHistory.goBack() },
        { label: 'קדימה', accelerator: 'Alt+Right', click: () => focused()?.webContents.navigationHistory.goForward() },
        { role: 'reload', label: 'רענון' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'גודל רגיל' }, { role: 'zoomIn', label: 'הגדלה' }, { role: 'zoomOut', label: 'הקטנה' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'מסך מלא' },
        { role: 'toggleDevTools', label: 'כלי מפתחים' },
      ],
    },
    {
      label: 'עזרה',
      submenu: [
        { label: 'על עריכה בלי רשת', click: () => void shell.openExternal(`${origin}/faq`) },
        { label: `גרסה ${app.getVersion()}`, enabled: false },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.on('second-instance', () => {
  const [win] = windows
  if (!win) return createWindow()
  if (win.isMinimized()) win.restore()
  win.focus()
})

app.whenReady().then(() => {
  const store = session.fromPartition(PARTITION)
  store.setUserAgent(chromeUserAgent(store.getUserAgent()))
  // הרשאות מינימליות: אחסון קבוע (כדי שהעותקים לא יפונו), לוח (העתקה בעורך) והתראות
  const allowed = new Set(['persistent-storage', 'clipboard-sanitized-write', 'clipboard-read', 'notifications', 'fullscreen'])
  store.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(allowed.has(permission) && isSameOrigin(details.requestingUrl || contents.getURL(), origin))
  })
  store.setPermissionCheckHandler((_contents, permission, requestingOrigin) => allowed.has(permission) && isSameOrigin(requestingOrigin, origin))
  buildMenu()
  createWindow()
  app.on('activate', () => { if (windows.size === 0) createWindow() })
})

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
