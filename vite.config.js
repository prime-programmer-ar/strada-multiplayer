import { defineConfig } from 'vite'

const mpPort = Number(process.env.MP_PORT || 3001)
const clientPort = Number(process.env.PORT || 3000)

export default defineConfig({
  server: {
    port: clientPort,
    strictPort: false,
    host: process.env.LAN_HOST === '0' ? '127.0.0.1' : '0.0.0.0',
    proxy: {
      '/ws': {
        target: `ws://127.0.0.1:${mpPort}`,
        ws: true,
        changeOrigin: true,
      },
      '/api/server-info': {
        target: `http://127.0.0.1:${mpPort}`,
        changeOrigin: true,
      },
      '/api/rooms': {
        target: `http://127.0.0.1:${mpPort}`,
        changeOrigin: true,
      },
      '/api/asset': {
        target: `http://127.0.0.1:${mpPort}`,
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: clientPort,
    host: process.env.LAN_HOST === '0' ? '127.0.0.1' : '0.0.0.0',
  },
})

