import { contextBridge, ipcRenderer } from 'electron'

// Minimal bridge. The page draws the menu bar gauge from the stats the main process
// sends (a canvas is the simplest way to render it); the popover asks the main
// process to open the dashboard, resize itself, or quit.
contextBridge.exposeInMainWorld('quotaApp', {
  onDockStats: (cb: (rows: unknown) => void) => ipcRenderer.on('dock-stats', (_e, rows) => cb(rows)),
  getDockStats: () => ipcRenderer.invoke('dock-stats'),
  setTrayIcon: (dataUrl: string) => ipcRenderer.send('tray-icon', dataUrl),
  onSelectTab: (cb: (tab: string) => void) => ipcRenderer.on('select-tab', (_e, tab) => cb(tab)),
  openDashboard: (tab?: string) => ipcRenderer.send('open-dashboard', tab),
  resizePopover: (height: number) => ipcRenderer.send('popover-size', height),
  quit: () => ipcRenderer.send('quit'),
})
