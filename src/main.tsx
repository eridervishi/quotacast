import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { Popover } from './Popover'
import '@fontsource-variable/inter'
import './styles.css'
import { installAppIcons } from './appIcon'

// the desktop app loads the same page as its menu bar popover, with #popover
const popover = location.hash === '#popover'
if (popover) document.documentElement.dataset.shell = 'popover'
else installAppIcons()

createRoot(document.getElementById('root')!).render(<StrictMode>{popover ? <Popover /> : <App />}</StrictMode>)
