// Desktop shell: a menu bar app (no Dock icon) that keeps the collector running in the
// background, shows a gauge in the menu bar (click for a popover, right-click for a menu)
// and opens the dashboard in a window.
import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, shell, Tray } from 'electron'
import { createReadStream, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize, sep } from 'node:path'
import { createCollector, type Snapshot } from '../server/collector'
import { highlightTray } from './highlight'
import { events, summarize, type Summary } from './summary'

const DIST = join(__dirname, '..', 'dist')
const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json',
}
const POPOVER_W = 340

if (!app.requestSingleInstanceLock()) app.quit()

const collector = createCollector(app.getPath('userData'))
let win: BrowserWindow | null = null
let pop: BrowserWindow | null = null
let tray: Tray | null = null
let url = ''
let quitting = false
let latest: Summary | null = null
let prevSnap: Snapshot | null = null
let wakeTimer: ReturnType<typeof setTimeout> | null = null

/** the built dashboard plus /api/local, on a loopback port only this Mac can reach */
function serve(): Promise<string> {
  const server: Server = createServer(async (req, res) => {
    // only the app's own pages: a page elsewhere could reach 127.0.0.1 through DNS rebinding
    const port = (server.address() as AddressInfo).port
    let path: string
    try {
      if (req.headers.host !== `127.0.0.1:${port}`) throw new Error('host')
      path = decodeURIComponent((req.url ?? '/').split('?')[0])
    } catch {
      res.statusCode = 400
      res.end()
      return
    }
    if (path === '/api/usage') {
      try {
        const data = await collector.usage()
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(data))
      } catch (e) {
        res.statusCode = 500
        res.end(JSON.stringify({ error: String(e) }))
      }
      return
    }
    if (path === '/api/local') {
      try {
        const snap = await collector.snapshot(req.url?.includes('refresh=1') ?? false)
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(snap))
      } catch (e) {
        res.statusCode = 500
        res.end(JSON.stringify({ error: String(e) }))
      }
      return
    }
    const file = normalize(join(DIST, path === '/' ? 'index.html' : path))
    if (!file.startsWith(DIST + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
      res.statusCode = 404
      res.end()
      return
    }
    res.setHeader('Content-Type', MIME[extname(file)] ?? 'application/octet-stream')
    createReadStream(file).pipe(res)
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)))
}

const preload = join(__dirname, 'preload.cjs')

function createWindow(show: boolean) {
  win = new BrowserWindow({
    width: 1120,
    height: 900,
    minWidth: 760,
    minHeight: 500,
    show: false,
    title: 'Quotacast',
    backgroundColor: '#0b0d11',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 14 },
    // the page keeps drawing the menu bar gauge while the window is hidden
    webPreferences: { preload, backgroundThrottling: false },
  })
  win.loadURL(url)
  if (show) win.once('ready-to-show', () => win?.show())
  // closing hides the window; the app keeps collecting in the menu bar
  win.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    win?.hide()
  })
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/.test(target)) void shell.openExternal(target)
    return { action: 'deny' }
  })
}

function showWindow(tab?: string) {
  if (!win) createWindow(true)
  else {
    win.show()
    win.focus()
  }
  // a menu bar app isn't brought forward by showing a window alone
  app.focus({ steal: true })
  if (tab) win?.webContents.send('select-tab', tab)
}

function createPopover() {
  pop = new BrowserWindow({
    width: POPOVER_W,
    height: 360,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#12151b',
    webPreferences: { preload },
  })
  pop.loadURL(`${url}#popover`)
  pop.on('show', () => highlightTray(true))
  pop.on('hide', () => highlightTray(false))
  pop.on('blur', () => {
    pop?.hide()
    popHiddenAt = Date.now()
  })
}

// clicking the menu bar icon while the popover is open first blurs it (which hides it),
// then delivers the click; without this the same click would open it again
let popHiddenAt = 0

function togglePopover() {
  if (!pop || !tray) return
  if (pop.isVisible()) return pop.hide()
  if (Date.now() - popHiddenAt < 300) return
  const b = tray.getBounds()
  const area = screen.getDisplayNearestPoint({ x: b.x, y: b.y }).workArea
  const x = Math.min(Math.max(Math.round(b.x + b.width / 2 - POPOVER_W / 2), area.x + 8), area.x + area.width - POPOVER_W - 8)
  pop.setPosition(x, Math.round(b.y + b.height + 4))
  pop.show()
  pop.focus()
}

function contextMenu() {
  const s = latest
  const lines: Electron.MenuItemConstructorOptions[] = s
    ? s.accounts.map((a) => ({ label: a.line, enabled: false }))
    : [{ label: 'Loading…', enabled: false }]
  return Menu.buildFromTemplate([
    ...lines,
    { type: 'separator' },
    { label: 'Open Dashboard', click: () => showWindow() },
    { label: 'Refresh Now', click: () => void collector.snapshot(true) },
    { type: 'separator' },
    {
      label: 'Open at Login',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, openAsHidden: true }),
    },
    { label: 'Quit Quotacast', role: 'quit' },
  ])
}

function notify(snap: Snapshot) {
  const prev = prevSnap
  prevSnap = snap
  if (!prev || !Notification.isSupported()) return
  for (const e of events(prev, snap)) {
    const n = new Notification({ title: e.title, body: e.body, silent: false })
    n.on('click', () => showWindow(e.provider))
    n.show()
  }
}

/** poll again right when the next cooldown ends, instead of up to 5 minutes later */
function scheduleWake(snap: Snapshot) {
  if (wakeTimer) clearTimeout(wakeTimer)
  const next = Math.min(...snap.credentials.map((c) => (c.cooldownUntil && c.cooldownUntil > snap.now ? c.cooldownUntil : Infinity)))
  if (!Number.isFinite(next)) return
  const delay = next - Date.now() + 30_000
  // the regular 5-minute poll already covers anything further out than that
  if (delay < 5 * 60_000 && delay > 0) wakeTimer = setTimeout(() => void collector.snapshot(true), delay)
}

function update(snap: Snapshot) {
  latest = summarize(snap)
  tray?.setToolTip(latest.trayTitle || 'Quotacast')
  notify(snap)
  scheduleWake(snap)
  // the window's page draws the tray gauge on a canvas and sends it back as a PNG;
  // the popover reloads its data on the same signal
  win?.webContents.send('dock-stats', latest.dock)
  pop?.webContents.send('dock-stats', latest.dock)
}

// QUOTACAST_CAPTURE=<dir> writes the rendered icons, window and popover to PNGs, for checking them
const capture = process.env.QUOTACAST_CAPTURE
const save = (name: string, png: Buffer) => capture && writeFileSync(join(capture, name), png)

ipcMain.on('tray-icon', (_e, dataUrl: string) => {
  const img = nativeImage.createFromDataURL(dataUrl)
  const small = img.resize({ width: 18, height: 18 })
  small.addRepresentation({ scaleFactor: 2, width: 36, height: 36, dataURL: dataUrl })
  small.setTemplateImage(true)
  tray?.setImage(small)
  tray?.setTitle('')
  save('tray.png', img.toPNG())
  if (capture) setTimeout(() => void win?.webContents.capturePage().then((p) => save('window.png', p.toPNG())), 1500)
})
ipcMain.handle('dock-stats', () => latest?.dock ?? null)
ipcMain.on('open-dashboard', (_e, tab?: string) => {
  pop?.hide()
  showWindow(tab)
})
ipcMain.on('popover-size', (_e, h: number) => {
  if (pop && h > 0) pop.setSize(POPOVER_W, Math.min(Math.round(h), 760))
})
ipcMain.on('quit', () => app.quit())

app.on('second-instance', () => showWindow())
app.on('activate', () => showWindow())
app.on('before-quit', () => {
  quitting = true
  collector.stop()
})
app.on('window-all-closed', () => {
  // stay alive in the menu bar
})

// no Dock icon (the packaged app also sets LSUIElement, so it never flashes in the Dock)
app.dock?.hide()

app.whenReady().then(async () => {
  // `open Quotacast.app --args --open-at-login` turns on start at login without the menu
  if (process.argv.includes('--open-at-login')) app.setLoginItemSettings({ openAtLogin: true, openAsHidden: true })
  url = await serve()
  tray = new Tray(nativeImage.createEmpty())
  tray.setTitle('Quotacast')
  tray.setToolTip('Quotacast')
  tray.on('click', togglePopover)
  tray.on('right-click', () => tray?.popUpContextMenu(contextMenu()))
  collector.onUpdate(update)
  collector.start()
  // started at login: stay in the menu bar, the window opens from the popover
  createWindow(!app.getLoginItemSettings().wasOpenedAtLogin && !process.env.QUOTACAST_HIDDEN)
  createPopover()
  // after sleep the numbers are stale: poll right away
  powerMonitor.on('resume', () => setTimeout(() => void collector.snapshot(true), 5000))
  update(await collector.snapshot())
  if (capture) {
    setTimeout(() => {
      togglePopover()
      setTimeout(() => void pop?.webContents.capturePage().then((p) => save('popover.png', p.toPNG())), 1200)
    }, 4000)
  }
})
