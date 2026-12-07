import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { localCollector } from './server/local'

export default defineConfig({
  plugins: [react(), localCollector()],
  // no CORS: other sites in your browser must not read /api/local or the local data files
  server: { port: 5181, strictPort: true, cors: false },
})
