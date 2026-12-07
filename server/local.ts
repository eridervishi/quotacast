import { join } from 'node:path'
import type { Plugin } from 'vite'
import { createCollector } from './collector'

/** Serves /api/local from the Vite dev server, keeping history in ./data. */
export function localCollector(): Plugin {
  return {
    name: 'local-quota-collector',
    configureServer(server) {
      const collector = createCollector(join(process.cwd(), 'data'))
      collector.start()
      server.httpServer?.on('close', () => collector.stop())
      server.middlewares.use('/api/usage', async (_req, res) => {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(await collector.usage()))
      })
      server.middlewares.use('/api/local', async (req, res) => {
        try {
          const snap = await collector.snapshot(req.url?.includes('refresh=1') ?? false)
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(snap))
        } catch (e) {
          res.statusCode = 500
          res.end(JSON.stringify({ error: String(e) }))
        }
      })
    },
  }
}
