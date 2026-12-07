// In the desktop app, draws the menu bar gauge from the per-provider totals the main
// process sends (see electron/summary.ts).
interface DockRow { provider: string; short: string; pct: number; blocked: boolean }
interface QuotaApp {
  onDockStats(cb: (rows: DockRow[]) => void): void
  getDockStats(): Promise<DockRow[] | null>
  setTrayIcon(dataUrl: string): void
}


function gauge(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, w: number, frac: number, on: string, off: string) {
  const a0 = Math.PI * 0.8, a1 = Math.PI * 2.2
  g.lineCap = 'round'
  g.lineWidth = w
  g.strokeStyle = off
  g.beginPath()
  g.arc(cx, cy, r, a0, a1)
  g.stroke()
  g.strokeStyle = on
  g.beginPath()
  g.arc(cx, cy, r, a0, a0 + (a1 - a0) * Math.max(0.02, Math.min(1, frac)))
  g.stroke()
  // needle
  const a = a0 + (a1 - a0) * Math.min(1, frac)
  g.lineWidth = w * 0.7
  g.beginPath()
  g.moveTo(cx, cy)
  g.lineTo(cx + Math.cos(a) * r * 0.62, cy + Math.sin(a) * r * 0.62)
  g.stroke()
  g.fillStyle = on
  g.beginPath()
  g.arc(cx, cy, w * 0.75, 0, Math.PI * 2)
  g.fill()
}

/** menu bar glyph: a gauge whose needle shows the share of quota left across providers */
function trayIcon(rows: DockRow[]) {
  const S = 36
  const c = document.createElement('canvas')
  c.width = c.height = S
  const g = c.getContext('2d')!
  const frac = rows.length ? rows.reduce((s, r) => s + r.pct, 0) / rows.length / 100 : 0.5
  // template image: only alpha matters, macOS tints it for the menu bar
  gauge(g, S / 2, S / 2 + 3, 13.5, 3.6, frac, 'rgba(0,0,0,1)', 'rgba(0,0,0,0.3)')
  return c.toDataURL('image/png')
}

export function installAppIcons() {
  const api = (window as unknown as { quotaApp?: QuotaApp }).quotaApp
  if (!api) return
  document.documentElement.dataset.shell = 'electron'
  const draw = (rows: DockRow[] | null) => {
    if (!rows) return
    api.setTrayIcon(trayIcon(rows))
  }
  api.onDockStats(draw)
  void api.getDockStats().then(draw)
}
