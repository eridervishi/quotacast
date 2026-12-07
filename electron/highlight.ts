// Keeps the menu bar icon highlighted while the popover is open, like other items' menus.
//
// macOS only draws that highlight while a native menu is open, and on macOS 27 neither Electron
// nor -[NSStatusBarButton highlight:] gets it for a window. So this adds a rounded box in the
// system's quaternary label color (white or black at ~10%, following the menu bar) inside the
// status bar button, through the Objective-C runtime, and removes it when the popover closes.
// The app has one status item, so its button is the one in our NSStatusBarWindow. Anything
// unexpected just leaves the icon as it is.
import koffi from 'koffi'

type Id = unknown
interface Rect { x: number; y: number; w: number; h: number }

function load() {
  const objc = koffi.load('/usr/lib/libobjc.A.dylib')
  const CGRect = koffi.struct('CGRect', { x: 'double', y: 'double', w: 'double', h: 'double' })
  const fn = (ret: string | koffi.IKoffiCType, args: (string | koffi.IKoffiCType)[]) => objc.func('objc_msgSend', ret, ['void*', 'void*', ...args])
  return {
    cls: objc.func('objc_getClass', 'void*', ['str']) as (name: string) => Id,
    sel: objc.func('sel_registerName', 'void*', ['str']) as (name: string) => Id,
    name: objc.func('object_getClassName', 'str', ['void*']) as (o: Id) => string,
    send: fn('void*', []) as (o: Id, s: Id) => Id,
    sendIdx: fn('void*', ['uint64']) as (o: Id, s: Id, i: number) => Id,
    sendObj: fn('void*', ['void*']) as (o: Id, s: Id, v: Id) => Id,
    sendNum: fn('void*', ['double']) as (o: Id, s: Id, v: number) => Id,
    sendInt: fn('void*', ['int64']) as (o: Id, s: Id, v: number) => Id,
    sendRect: fn('void*', [CGRect]) as (o: Id, s: Id, r: Rect) => Id,
    sendAdd: fn('void', ['void*', 'int64', 'void*']) as (o: Id, s: Id, v: Id, place: number, rel: Id) => void,
    count: fn('uint64', []) as (o: Id, s: Id) => number | bigint,
    rect: fn(CGRect, []) as (o: Id, s: Id) => Rect,
  }
}
type Api = ReturnType<typeof load>
let api: Api | null = null
let box: Id = null

function items(a: Api, list: Id): Id[] {
  if (!list) return []
  return Array.from({ length: Number(a.count(list, a.sel('count'))) }, (_, i) => a.sendIdx(list, a.sel('objectAtIndex:'), i))
}

function findButton(a: Api, view: Id, depth = 0): Id {
  if (!view || depth > 4) return null
  if (a.name(view).includes('StatusBarButton')) return view
  for (const v of items(a, a.send(view, a.sel('subviews')))) {
    const b = findButton(a, v, depth + 1)
    if (b) return b
  }
  return null
}

function trayButton(a: Api): Id {
  const app = a.send(a.cls('NSApplication'), a.sel('sharedApplication'))
  for (const w of items(a, a.send(app, a.sel('windows')))) {
    if (a.name(w).includes('StatusBar')) return findButton(a, a.send(w, a.sel('contentView')))
  }
  return null
}

function makeBox(a: Api): Id {
  const b = a.sendRect(a.send(a.cls('NSBox'), a.sel('alloc')), a.sel('initWithFrame:'), { x: 0, y: 0, w: 1, h: 1 })
  a.sendInt(b, a.sel('setBoxType:'), 4) // NSBoxCustom
  a.sendInt(b, a.sel('setTitlePosition:'), 0) // NSNoTitle
  a.sendNum(b, a.sel('setBorderWidth:'), 0)
  a.sendObj(b, a.sel('setFillColor:'), a.send(a.cls('NSColor'), a.sel('quaternaryLabelColor')))
  return b
}

export function highlightTray(on: boolean) {
  if (process.platform !== 'darwin') return
  try {
    const a = (api ??= load())
    if (!on) {
      if (box) a.send(box, a.sel('removeFromSuperview'))
      return
    }
    const button = trayButton(a)
    if (!button) return
    box ??= makeBox(a)
    const r = a.rect(button, a.sel('bounds'))
    // inset from the menu bar's edges like the system highlight
    const inset = Math.max(1, Math.round((r.h - 22) / 2))
    const h = r.h - inset * 2
    a.sendRect(box, a.sel('setFrame:'), { x: 0, y: inset, w: r.w, h })
    a.sendNum(box, a.sel('setCornerRadius:'), Math.round(h * 0.45))
    // below Electron's own view, which takes the clicks
    a.sendAdd(button, a.sel('addSubview:positioned:relativeTo:'), box, -1, null)
  } catch (e) {
    console.error('tray highlight failed', e)
  }
}
