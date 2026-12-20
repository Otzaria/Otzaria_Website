import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
function desktop() {
  const windows = []
  const external = []
  class Window extends EventEmitter {
    constructor() { super(); this.webContents = new EventEmitter(); this.webContents.setWindowOpenHandler = () => {}; windows.push(this) }
    loadURL() {}
  }
  const app = Object.assign(new EventEmitter(), { requestSingleInstanceLock: () => true, whenReady: () => ({ then: callback => callback() }), getVersion: () => '1' })
  const electron = { app, BrowserWindow: Window, Menu: { buildFromTemplate: x => x, setApplicationMenu() {} }, dialog: {},
    session: { fromPartition: () => ({ setUserAgent() {}, getUserAgent: () => '', setPermissionRequestHandler() {}, setPermissionCheckHandler() {} }) },
    shell: { openExternal: url => { external.push(url); return Promise.resolve() } } }
  vm.runInNewContext(readFileSync(new URL('../src/main.cjs', import.meta.url), 'utf8'), {
    require: name => name === 'electron' ? electron : name === './urls.cjs' ? require('../src/urls.cjs') : require(name),
    __dirname: path.resolve('desktop/src'), process: { argv: [], env: {}, platform: 'linux' }, setImmediate, URL,
  })
  return { contents: windows[0].webContents, external }
}
test('HTTP redirects obey the same navigation boundary as clicked links', () => {
  const { contents, external } = desktop()
  let prevented = 0
  const event = { preventDefault: () => prevented++ }
  contents.emit('will-redirect', event, 'https://untrusted.example/', false, true)
  assert.equal(prevented, 1)
  assert.deepEqual(external, ['https://untrusted.example/'])
  contents.emit('will-redirect', event, 'https://otzaria.org/library/books/x/1', false, true)
  contents.emit('will-redirect', event, 'https://accounts.google.com/login', false, true)
  assert.equal(prevented, 1)
  contents.emit('will-navigate', event, 'blob:https://otzaria.org/id')
  assert.equal(prevented, 2)
  assert.equal(external.length, 1)
})
