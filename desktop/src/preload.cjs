'use strict'
// מסמן לאתר שהוא רץ בתוך אפליקציית שולחן העבודה. בלי גישה ל-Node ובלי IPC — האתר
// רץ כרגיל, באותו קוד כמו בדפדפן.
const { contextBridge } = require('electron')

const versionArg = process.argv.find(arg => arg.startsWith('--otzaria-desktop-version='))
contextBridge.exposeInMainWorld('otzariaDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  version: versionArg ? versionArg.split('=')[1] : null,
}))
