// Screenshots for the README, from the demo data (no real accounts).
// usage: npm run dev, then npm run shots [baseUrl]  → docs/screenshots/*.png at 2x
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'

const base = process.argv[2] ?? 'http://localhost:5181'
const out = 'docs/screenshots'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
const shot = async (name, url, viewport, prepare) => {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2, colorScheme: 'dark' })
  await page.goto(`${base}/${url}`)
  await page.waitForSelector('.row, .pop-card')
  await page.evaluate(() => document.fonts.ready)
  const clip = prepare ? await prepare(page) : undefined
  await page.screenshot({ path: `${out}/${name}.png`, clip, fullPage: !!clip })
  await page.close()
}

// the header, tabs and the combined forecast chart
await shot('dashboard', '?demo', { width: 1180, height: 760 })

// the per-account list: scroll to the accounts and crop to them
await shot('accounts', '?demo', { width: 1180, height: 1600 }, async (page) => {
  const top = await page.evaluate(() => document.querySelector('.group').getBoundingClientRect().top + scrollY)
  const bottom = await page.evaluate(() => {
    const rows = document.querySelectorAll('.group .row')
    return rows[rows.length - 1].getBoundingClientRect().bottom + scrollY
  })
  return { x: 0, y: top - 8, width: 1180, height: bottom - top + 24 }
})

// the menu bar popover, at its real width
await shot('popover', '?demo#popover', { width: 340, height: 700 }, async (page) => {
  const box = await page.evaluate(() => {
    const r = document.querySelector('.pop').getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
  return box
})

await browser.close()
console.log(`wrote ${out}/dashboard.png, accounts.png, popover.png`)
