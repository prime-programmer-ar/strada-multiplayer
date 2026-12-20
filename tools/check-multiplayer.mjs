import { chromium } from 'playwright'
import { createMultiplayerServer } from '../server/multiplayer.js'

async function main() {
  const server = createMultiplayerServer({
    port: 0,
    serveDist: true,
    lanEnabled: true,
    maxPlayers: 4,
    logger: { log() {} },
  })
  const { port, lanIps } = await server.start()
  const baseUrl = `http://127.0.0.1:${port}`
  console.log(`[E2E] Server started at ${baseUrl} (LAN: ${lanIps[0] || 'n/a'})`)

  let browser
  for (const channel of ['chrome', 'msedge', undefined]) {
    try {
      browser = await chromium.launch({
        ...(channel ? { channel } : {}),
        headless: true,
        args: [
          '--enable-gpu',
          '--use-angle=d3d11',
          '--disable-backgrounding-occluded-windows',
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          '--mute-audio',
        ],
      })
      break
    } catch {}
  }
  if (!browser) throw new Error('No Chromium/Chrome/Edge executable found for Playwright')

  try {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const hostPage = await hostCtx.newPage()
    const guestPage = await guestCtx.newPage()

    const errors = []
    hostPage.on('pageerror', e => errors.push(`Host pageerror: ${e.message}`))
    guestPage.on('pageerror', e => errors.push(`Guest pageerror: ${e.message}`))

    // 1. Load game on Host
    await hostPage.goto(`${baseUrl}/?diagnostics=1`, { waitUntil: 'domcontentloaded' })
    await hostPage.waitForFunction(() => window.ready === true, null, { timeout: 60000 })
    console.log('[E2E] Host game loaded cleanly')

    // 2. Open Pause -> Multiplayer -> Create Room
    await hostPage.keyboard.press('Escape')
    await hostPage.waitForSelector('button[data-action="lobby"]', { timeout: 5000 })
    await hostPage.click('button[data-action="lobby"]')
    await hostPage.waitForSelector('button[data-action="duo-hubCreate"]', { timeout: 5000 })

    // Verify all 5 hub menu buttons exist
    for (const action of ['duo-hubCreate', 'duo-hubJoin', 'duo-hubSolo', 'duo-hubSettings', 'duo-hubBack']) {
      const exists = await hostPage.$(`button[data-action="${action}"]`)
      if (!exists) throw new Error(`Missing Multiplayer Hub button: ${action}`)
    }
    console.log('[E2E] Multiplayer hub menu verified (all 5 actions present)')

    // Create Room
    await hostPage.click('button[data-action="duo-hubCreate"]')
    await hostPage.waitForSelector('.roomCode', { timeout: 8000 })
    const rawCode = await hostPage.textContent('.roomCode')
    const roomCode = rawCode.replace(/\s+/g, '')
    console.log(`[E2E] Host created room: ${roomCode}`)

    // 3. Guest opens invite URL directly
    await guestPage.goto(`${baseUrl}/?diagnostics=1&room=${roomCode}`, { waitUntil: 'domcontentloaded' })
    await guestPage.waitForFunction(() => window.ready === true, null, { timeout: 60000 })
    await guestPage.waitForSelector('button[data-action="duo-joinNow"]', { timeout: 8000 })

    // Guest sets name and joins
    await guestPage.fill('#mpName', 'Friend1')
    await guestPage.click('button[data-action="duo-joinNow"]')
    await guestPage.waitForSelector('.mpPlayerList', { timeout: 8000 })
    console.log('[E2E] Guest joined room via invite link')

    // Guest toggles Ready
    await guestPage.click('button[data-action="duo-ready"]')
    await hostPage.waitForFunction(
      () => document.querySelectorAll('.mpPlayerRow').length === 2,
      null,
      { timeout: 8000 }
    )
    console.log('[E2E] Both players visible in lobby roster')

    // 4. Host starts game
    await hostPage.click('button[data-action="duo-startGame"]')
    await Promise.all([
      hostPage.waitForFunction(() => !!window.state?.pair, null, { timeout: 10000 }),
      guestPage.waitForFunction(() => !!window.state?.pair, null, { timeout: 10000 }),
    ])
    console.log('[E2E] Both browsers entered the shared multiplayer 3D world')

    // 5. Wait for countdown and verify real-time vehicle sync
    await hostPage.waitForFunction(() => !window.app.duo.locked, null, { timeout: 10000 })
    await hostPage.evaluate(() => {
      // Simulate host driving forward cleanly
      window.state.started = true
      window.state.vel = 35
      window.state.d = 140
    })

    // Verify guest receives host's updated distance > 100 m
    await guestPage.waitForFunction(() => {
      const peers = window.state?.pair?.peers || []
      return peers.some(p => p.active && p.d > 100)
    }, null, { timeout: 8000 })
    const syncedPeer = await guestPage.evaluate(() => {
      const p = window.state.pair.peers[0]
      return { name: p.name, d: Math.round(p.d), speed: Math.round(p.speed), active: p.active }
    })
    console.log('[E2E] Real-time vehicle sync verified on Guest:', syncedPeer)

    if (errors.length) {
      throw new Error('Runtime page errors:\n' + errors.join('\n'))
    }
    console.log('[E2E] ALL MULTIPLAYER BROWSER CHECKS PASSED!')
  } finally {
    await browser.close()
    await server.stop()
  }
}

main().catch(err => {
  console.error('[E2E] FAILED:', err)
  process.exit(1)
})
