import { MultiplayerWorld, gridSlot } from './multiplayer-world.js'
import { scanCode } from './invite-qr.js'
import { sections, STAGE, LENGTH, clamp, timeStr, finishName } from './route.js'
import { weatherNames } from './climate.js'
import { lineup } from './motor.js'
import { icon } from './icons.js'

const MP_PREFS_KEY = 'strada-mp-prefs-v1'
const MP_SESSION_KEY = 'strada-mp-session-v1'
const SKY_NAMES = ['Journey', 'Afternoon', 'Sunset']
const FINISH_OPTIONS = [
  { d: 0, label: 'Free Roam (No Finish)' },
  { d: 4000, label: 'Bosco Verde (4 km)' },
  { d: 8000, label: 'San Luca (8 km)' },
  { d: 12000, label: 'Val di Rocca (12 km)' },
  { d: 16000, label: 'Passo delle Aquile (16 km)' },
  { d: 20000, label: 'Costa d’Oro (20 km)' },
  { d: 24000, label: 'Punta Stella (24 km)' },
]
function finishLabel(d) {
  return FINISH_OPTIONS.find(o => o.d === d)?.label || (d ? `${Math.round(d / 1000)} km` : 'Free Roam (No Finish)')
}
const $ = id => document.getElementById(id)

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function loadStore(area, key, fallback = null) {
  try {
    const raw = window[area].getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function saveStore(area, key, value) {
  try {
    if (value == null) window[area].removeItem(key)
    else window[area].setItem(key, JSON.stringify(value))
  } catch {}
}

export function normalizeCode(raw) {
  if (typeof raw !== 'string') return ''
  let text = raw.trim()
  const match = text.match(/[?#&](?:room|join)=([A-Za-z0-9_-]{4,16})/i)
  if (match) text = match[1]
  return text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
}

function formatCode(code) {
  if (!code) return ''
  if (code.length === 6) return code.slice(0, 3) + ' ' + code.slice(3)
  return code
}

function parseInboundRoom() {
  try {
    const search = new URLSearchParams(location.search)
    const fromQuery = normalizeCode(search.get('room') || search.get('join') || '')
    if (fromQuery) return fromQuery
    const hash = location.hash || ''
    const match = hash.match(/(?:room|join)=([A-Za-z0-9_-]{4,16})/i)
    if (match) return normalizeCode(match[1])
  } catch {}
  return ''
}

const row = (action, label, art, primary = false, right = '') =>
  '<button data-action="duo-' + action + '" class="row duplex' + (primary ? ' entry' : '') + '">' +
  (art ? icon(art) : '') + '<span>' + label + '</span>' +
  (right ? '<span class="end">' + right + '</span>' : '') + '</button>'

export class Multiplayer {
  constructor(app, staging = false) {
    this.app = app
    this.online = !staging && /^https?:$/.test(location.protocol)
    const savedPrefs = loadStore('localStorage', MP_PREFS_KEY, {}) || {}
    this.playerName = typeof savedPrefs.playerName === 'string' && savedPrefs.playerName.trim()
      ? savedPrefs.playerName.trim().slice(0, 18)
      : 'Driver'
    this.defaultMaxPlayers = clamp(Math.round(Number(savedPrefs.maxPlayers) || 4), 2, 8)
    this.customServerUrl = typeof savedPrefs.serverUrl === 'string' ? savedPrefs.serverUrl.trim() : ''

    this.view = 'hub' // 'hub' | 'join' | 'lobby' | 'settings'
    this.sector = 0
    this.joinCode = ''
    this.notice = ''
    this.noticeTone = 'info' // 'info' | 'error' | 'ok'
    this.busy = false
    this.locked = false
    this.showUrl = false

    // Network state
    this.ws = null
    this.connectionState = 'disconnected' // 'disconnected' | 'connecting' | 'connected' | 'reconnecting'
    this.pingMs = 0
    this.clockOffset = 0
    this.serverInfo = null
    this.room = null
    this.playerId = ''
    this.token = ''
    this.seat = 0
    this.startTime = 0
    this.pingTimer = null
    this.syncTimer = null
    this.reconnectTimer = null
    this.reconnectAttempts = 0
    this.manualClose = false
    this.wasPaused = false

    if (!this.online) return

    const inboundCode = parseInboundRoom()
    if (inboundCode) {
      this.joinCode = inboundCode
      this.inbound = true
      this.view = 'join'
      try { history.replaceState(null, '', location.pathname) } catch {}
    }

    const savedSession = loadStore('sessionStorage', MP_SESSION_KEY)
    if (savedSession && savedSession.code && savedSession.token && !inboundCode) {
      this.resumeSession = savedSession
    }
  }

  ready() {
    if (!this.online) return
    this.fetchServerInfo()
    if (this.inbound) {
      this.app.menu.show('lobby')
    } else if (this.resumeSession) {
      this.app.menu.show('lobby')
      this.joinRoom(this.resumeSession.code, this.resumeSession.token)
    }
  }

  savePrefs() {
    saveStore('localStorage', MP_PREFS_KEY, {
      playerName: this.playerName,
      maxPlayers: this.defaultMaxPlayers,
      serverUrl: this.customServerUrl,
    })
  }

  async fetchServerInfo() {
    if (!this.online) return null
    try {
      const base = this.httpBaseUrl()
      const res = await fetch(base + '/api/server-info', { cache: 'no-store' })
      if (!res.ok) return null
      this.serverInfo = await res.json()
      if (this.app.menu.page === 'lobby') this.refresh()
      return this.serverInfo
    } catch {
      return null
    }
  }

  httpBaseUrl() {
    if (this.customServerUrl) {
      return this.customServerUrl.replace(/^ws/i, 'http').replace(/\/ws\/?$/i, '').replace(/\/$/, '')
    }
    return location.origin
  }

  wsUrl() {
    if (this.customServerUrl) {
      let url = this.customServerUrl.trim().replace(/\/$/, '')
      if (/^https?:\/\//i.test(url)) url = url.replace(/^http/i, 'ws')
      if (!/\/ws$/i.test(url)) url += '/ws'
      return url
    }
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${proto}//${location.host}/ws`
  }

  get active() { return !!this.app.state.pair }
  get setup() { return this.room?.settings || null }
  get waiting() { return !!this.room && this.room.status === 'lobby' }
  get isHost() {
    return !!this.room?.players?.find(p => p.id === this.playerId && p.host)
  }
  get selfPlayer() {
    return this.room?.players?.find(p => p.id === this.playerId) || null
  }
  get startDelay() {
    if (!this.startTime) return 0
    return this.startTime - (Date.now() + this.clockOffset)
  }

  get invitation() {
    if (!this.room) return ''
    const isLocalhost = ['localhost', '127.0.0.1'].includes(location.hostname)
    const origin = isLocalhost && this.serverInfo?.lanUrl ? this.serverInfo.lanUrl : location.origin
    return `${origin}${location.pathname}?room=${this.room.code}`
  }

  get localInvitation() {
    if (!this.room) return ''
    return `${location.origin}${location.pathname}?room=${this.room.code}`
  }

  refresh() {
    if (this.app.menu.page === 'lobby') {
      const focusedId = document.activeElement?.id
      const selectionStart = document.activeElement?.selectionStart
      const selectionEnd = document.activeElement?.selectionEnd
      this.app.menu.build()
      if (focusedId && ['driveCode', 'mpName', 'mpServerUrl'].includes(focusedId)) {
        const el = $(focusedId)
        if (el) {
          el.focus()
          if (typeof selectionStart === 'number') {
            try { el.setSelectionRange(selectionStart, selectionEnd) } catch {}
          }
        }
      }
    }
  }

  setNotice(text, tone = 'info') {
    this.notice = text
    this.noticeTone = tone
    this.refresh()
  }

  clearTimers() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null }
    if (this.syncTimer) { clearInterval(this.syncTimer); this.syncTimer = null }
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null }
  }

  send(payload) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(payload))
      return true
    }
    return false
  }

  openSocket() {
    return new Promise((resolve, reject) => {
      if (this.ws && this.ws.readyState === 1) {
        resolve(this.ws)
        return
      }
      this.cleanupSocket(false)
      this.manualClose = false
      this.connectionState = this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting'
      this.refresh()

      let ws
      try {
        ws = new WebSocket(this.wsUrl())
      } catch {
        this.connectionState = 'disconnected'
        reject(new Error('Invalid multiplayer server URL.'))
        return
      }
      this.ws = ws
      let settled = false
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true
          try { ws.close() } catch {}
          this.connectionState = 'disconnected'
          reject(new Error('Could not connect to the multiplayer server. Make sure start-server.bat is running.'))
        }
      }, 6000)

      ws.addEventListener('open', () => {
        clearTimeout(timeout)
        settled = true
        this.connectionState = 'connected'
        this.reconnectAttempts = 0
        this.startHeartbeat()
        this.fetchServerInfo()
        resolve(ws)
      })

      ws.addEventListener('message', ev => this.onMessage(ev.data))

      ws.addEventListener('error', () => {
        if (!settled) {
          clearTimeout(timeout)
          settled = true
          this.connectionState = 'disconnected'
          reject(new Error('Multiplayer server is offline. Run start-all.bat or start-server.bat first.'))
        }
      })

      ws.addEventListener('close', () => {
        clearTimeout(timeout)
        if (this.ws !== ws) return
        this.ws = null
        if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null }
        if (this.syncTimer) { clearInterval(this.syncTimer); this.syncTimer = null }

        if (!this.manualClose && this.room && this.token) {
          this.connectionState = 'reconnecting'
          this.scheduleReconnect()
        } else {
          this.connectionState = 'disconnected'
        }
        this.refresh()
      })
    })
  }

  startHeartbeat() {
    if (this.pingTimer) clearInterval(this.pingTimer)
    const sendPing = () => {
      if (this.ws?.readyState === 1) {
        this.send({ type: 'ping', t: performance.now(), rtt: this.pingMs })
      }
    }
    sendPing()
    this.pingTimer = setInterval(sendPing, 2000)
  }

  startSyncLoop() {
    if (this.syncTimer) clearInterval(this.syncTimer)
    let lastSent = 0
    this.syncTimer = setInterval(() => {
      const s = this.app.state
      if (!s.pair || !this.room || this.room.status !== 'playing' || this.ws?.readyState !== 1) return
      const paused = !!this.app.menu.page || document.hidden
      const now = performance.now()
      const interval = paused ? 200 : 50 // 20 Hz driving, 5 Hz paused
      if (now - lastSent < interval - 5) return
      lastSent = now
      const snapshot = s.pair.buildSnapshot(s, this.app.prefs, paused)
      this.send({ type: 'state', data: snapshot })
    }, 25)
  }

  scheduleReconnect() {
    if (this.reconnectTimer || this.manualClose || !this.room || !this.token) return
    this.reconnectAttempts++
    if (this.reconnectAttempts > 8) {
      this.ended('Connection lost. Returned to solo drive.')
      return
    }
    const delay = Math.min(5000, 600 * Math.pow(1.5, this.reconnectAttempts - 1))
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null
      if (this.manualClose || !this.room || !this.token) return
      try {
        await this.openSocket()
        this.send({
          type: 'join_room',
          code: this.room.code,
          token: this.token,
          name: this.playerName,
          carId: this.app.state.carId,
          paint: this.app.prefs.paints[this.app.state.carId],
          design: this.app.prefs.designs[this.app.state.carId],
        })
      } catch {
        this.scheduleReconnect()
      }
    }, delay)
  }

  cleanupSocket(manual = true) {
    this.manualClose = manual
    this.clearTimers()
    if (this.ws) {
      try { this.ws.close() } catch {}
      this.ws = null
    }
  }

  onMessage(raw) {
    let msg
    try { msg = JSON.parse(raw) } catch { return }
    if (!msg || typeof msg.type !== 'string') return

    if (msg.type === 'pong') {
      const rtt = Math.max(0, Math.round(performance.now() - Number(msg.t || 0)))
      this.pingMs = this.pingMs ? Math.round(this.pingMs * 0.6 + rtt * 0.4) : rtt
      if (Number.isFinite(msg.serverTime)) {
        const estOffset = msg.serverTime - (Date.now() - rtt / 2)
        this.clockOffset = this.clockOffset ? this.clockOffset * 0.7 + estOffset * 0.3 : estOffset
      }
      const pingEl = $('mpPingVal')
      if (pingEl) pingEl.textContent = `${this.pingMs} ms`
      return
    }

    if (msg.type === 'peer_state') {
      const pair = this.app.state.pair
      if (pair) {
        pair.receivePeerState(msg.playerId, msg.seat, msg.name, msg.data, this.pingMs || 30)
      }
      return
    }

    if (msg.type === 'error') {
      this.busy = false
      if (this.resumeSession && ['room_not_found', 'room_full'].includes(msg.code)) {
        saveStore('sessionStorage', MP_SESSION_KEY, null)
        this.resumeSession = null
      }
      this.setNotice(msg.message || 'Multiplayer error.', 'error')
      return
    }

    if (msg.type === 'room_joined') {
      this.busy = false
      this.playerId = msg.playerId
      this.token = msg.token
      this.seat = msg.seat
      this.room = msg.room
      this.view = 'lobby'
      this.notice = msg.reconnected ? 'Reconnected to room.' : ''
      this.noticeTone = 'ok'
      saveStore('sessionStorage', MP_SESSION_KEY, { code: this.room.code, token: this.token })

      if (this.room.status === 'playing') {
        this.enterWorld(this.room.startTime)
      } else {
        this.refresh()
      }
      return
    }

    if (msg.type === 'room_state') {
      this.room = msg.room
      if (this.app.state.pair) {
        this.app.state.pair.host = this.isHost
        this.app.state.pair.syncRoster(this.room.players, this.playerId)
      }
      this.refresh()
      return
    }

    if (msg.type === 'game_start') {
      this.room = msg.room
      this.enterWorld(msg.startTime)
      return
    }

    if (msg.type === 'race_results') {
      if (msg.room) this.room = msg.room
      else if (this.room) this.room.results = msg.results || []
      const w = msg.winner
      if (w && !this.app.menu.page) {
        this.app.hud.toast(`Winner: ${w.name} (${timeStr(w.finishTime)})`, 4)
      }
      if (this.app.menu.page === 'duoFinish') this.app.menu.build()
      return
    }

    if (msg.type === 'returned_lobby') {
      this.room = msg.room
      const s = this.app.state
      s.pair = null
      this.locked = false
      this.startTime = 0
      this.view = 'lobby'
      this.app.menu.show('lobby')
      return
    }

    if (msg.type === 'player_left') {
      this.app.state.pair?.removePeer(msg.playerId)
      return
    }

    if (msg.type === 'room_closed') {
      const msgText = msg.reason === 'closed_by_host'
        ? 'Host closed the room.'
        : 'Room closed due to inactivity.'
      this.ended(msgText)
      return
    }

    if (msg.type === 'room_left') {
      this.ended('')
    }
  }

  async createRoom() {
    if (this.busy) return
    this.busy = true
    this.notice = ''
    this.refresh()
    try {
      await this.openSocket()
      const a = this.app, p = a.prefs, id = a.state.carId
      this.send({
        type: 'create_room',
        name: this.playerName,
        carId: id,
        paint: p.paints[id],
        design: p.designs[id],
        sector: this.sector,
        weather: p.weather,
        sky: p.sky,
        traffic: false,
        finishDistance: LENGTH,
        maxPlayers: this.defaultMaxPlayers,
      })
    } catch (err) {
      this.busy = false
      this.setNotice(err.message, 'error')
    }
  }

  async joinRoom(codeInput, resumeToken = '') {
    if (this.busy) return
    const code = normalizeCode(codeInput ?? $('driveCode')?.value ?? this.joinCode)
    if (!code || code.length < 4) {
      this.setNotice('Enter a valid 6-character room code or paste an invite link.', 'error')
      $('driveCode')?.focus()
      return
    }
    this.joinCode = code
    this.busy = true
    this.notice = ''
    this.refresh()
    try {
      await this.openSocket()
      const a = this.app, p = a.prefs, id = a.state.carId
      this.send({
        type: 'join_room',
        code,
        token: resumeToken || undefined,
        name: this.playerName,
        carId: id,
        paint: p.paints[id],
        design: p.designs[id],
      })
    } catch (err) {
      this.busy = false
      this.setNotice(err.message, 'error')
    }
  }

  enterWorld(startTime) {
    const a = this.app
    const s = a.state
    const settings = this.room.settings
    this.startTime = startTime || Date.now()
    const baseD = (settings.sector || 0) * STAGE
    const slot = gridSlot(baseD, this.seat)
    const world = new MultiplayerWorld(this.seat, this.isHost)
    world.syncRoster(this.room.players, this.playerId)
    s.pair = world
    if (!a.menu.page) a.clearInput()
    a.restart(slot.d, 'pair')
    s.l = slot.l
    s.freeRoam = settings.finishDistance === 0
    s.finishDistance = settings.finishDistance === 0 ? 0 : (settings.finishDistance || LENGTH)
    this.locked = this.startDelay > 0
    this.notice = ''
    this.startSyncLoop()
    this.tickGate()
    a.audio.cue('confirm')
  }

  tickGate() {
    const a = this.app, s = a.state
    if (!s.pair || !this.room) return
    s.pair.suspended = !!a.menu.page || document.hidden
    const delay = this.startDelay
    const value = delay > 0
      ? (delay > 3030 ? 'Ready' : String(Math.ceil(delay / 1000)))
      : (delay > -850 ? 'Go' : '')
    const flag = $('duoCount')
    if (flag) {
      if (flag.textContent !== value) {
        flag.textContent = value
        if (value) a.audio.cue(value === 'Go' ? 'confirm' : 'tap')
      }
      flag.hidden = !value
    }
    if (this.locked && delay <= 0) {
      this.locked = false
      a.step = 0
      a.last = 0
      a.invalidate()
    }
    if (!a.menu.page && this.wasPaused) s.pair.safe = Math.max(s.pair.safe, 0.68)
    this.wasPaused = !!a.menu.page
  }

  reportFinish(finishTime) {
    if (!this.room || !this.room.settings.finishDistance) return
    this.send({ type: 'player_finished', finishTime: finishTime || 0 })
  }

  finishMarkup() {
    const r = this.room
    const results = r?.results || []
    const winner = results[0]
    const goalLabel = finishLabel(r?.settings?.finishDistance ?? LENGTH)
    const banner = winner
      ? `<div class="mpWinnerBox"><span class="driveTag">Winner</span><strong>${escapeHtml(winner.name)}</strong><small>${escapeHtml(lineup[winner.carId]?.name || '')} · ${timeStr(winner.finishTime)}</small></div>`
      : `<p class="driveNote">Crossed ${escapeHtml(goalLabel)}. Waiting for results…</p>`
    const rowsHtml = results.map(res =>
      `<div class="mpPlayerRow${res.playerId === this.playerId ? ' self' : ''}">
        <div class="mpPlayerMain">
          <span class="mpPlayerName">#${res.place}  ${escapeHtml(res.name)}</span>
          <span class="mpPlayerCar">${escapeHtml(lineup[res.carId]?.name || '')}</span>
        </div>
        <div class="mpPlayerMeta">
          <span class="mpBadge ${res.place === 1 ? 'host' : 'ready'}">${timeStr(res.finishTime)}</span>
        </div>
      </div>`
    ).join('')
    const stillDriving = (r?.players || []).filter(p => p.connected && !results.some(x => x.playerId === p.id))
    const pendingHtml = stillDriving.map(p =>
      `<div class="mpPlayerRow">
        <div class="mpPlayerMain">
          <span class="mpPlayerName">${escapeHtml(p.name)}</span>
          <span class="mpPlayerCar">${escapeHtml(lineup[p.carId]?.name || '')}</span>
        </div>
        <div class="mpPlayerMeta"><span class="mpBadge wait">DRIVING</span></div>
      </div>`
    ).join('')
    return `${banner}<div class="mpPlayerList">${rowsHtml}${pendingHtml}</div>`
  }

  status() {
    const a = this.app, s = a.state
    if (!s.pair || !this.room) return ''
    const total = this.room.players.filter(p => p.connected).length
    const pingText = this.connectionState === 'reconnecting'
      ? 'Reconnecting…'
      : `${this.pingMs} ms`

    const finishDist = this.room.settings.finishDistance
    let modePart = 'Free Roam'
    if (finishDist > 0) {
      // Compute live race rank among active players
      let rank = 1
      for (const peer of s.pair.peers) {
        if (peer.active && peer.d > s.d) rank++
      }
      const rem = Math.max(0, finishDist - s.d)
      const remTxt = a.prefs.imperial
        ? (rem / 1609.344).toFixed(1) + ' mi'
        : (rem / 1000).toFixed(1) + ' km'
      modePart = `P${rank}/${total} · Finish ${remTxt}`
    }

    // Find closest active peer
    let nearest = null
    let bestGap = Infinity
    for (const peer of s.pair.peers) {
      if (!peer.active) continue
      const g = Math.abs(peer.d - s.d)
      if (g < bestGap) { bestGap = g; nearest = peer }
    }

    if (!nearest) {
      return `${modePart}  ·  ${total} online  ·  ${pingText}`
    }
    const d = Math.round((nearest.d - s.d) * (a.prefs.imperial ? 3.28084 : 1))
    const gap = Math.abs(d)
    const dist = gap > (a.prefs.imperial ? 1100 : 900)
      ? (gap / (a.prefs.imperial ? 5280 : 1000)).toFixed(1) + (a.prefs.imperial ? ' mi' : ' km')
      : gap + (a.prefs.imperial ? ' ft' : ' m')
    const rel = nearest.finished ? 'Finished'
      : nearest.paused ? 'Paused'
      : nearest.wrecked ? 'Recovering'
      : gap < 4 ? 'Alongside'
      : dist + (d > 0 ? ' ahead' : ' behind')
    return `${modePart}  ·  ${nearest.name} (${rel})  ·  ${pingText}`
  }

  checkpoint() {
    if (this.room && this.token) {
      saveStore('sessionStorage', MP_SESSION_KEY, { code: this.room.code, token: this.token })
    }
  }

  ended(reason = '') {
    const a = this.app, s = a.state
    const location = s.d
    this.cleanupSocket(true)
    this.room = null
    this.playerId = ''
    this.token = ''
    this.startTime = 0
    this.locked = false
    this.busy = false
    this.connectionState = 'disconnected'
    this.view = 'hub'
    saveStore('sessionStorage', MP_SESSION_KEY, null)

    if (s.pair) {
      s.pair = null
      a.restart(Math.min(location, LENGTH - 7), 'drive')
      if (reason) a.hud.toast(reason, 3.2)
    } else if (reason) {
      this.setNotice(reason, 'info')
    } else {
      this.refresh()
    }
  }

  disconnect(closeForAll = false) {
    if (this.ws?.readyState === 1 && this.room) {
      this.send({ type: closeForAll && this.isHost ? 'close_room' : 'leave_room' })
    }
    this.ended('')
  }

  closeWaiting() {
    // Keep lobby room alive if user hits Back? No—leaving lobby while waiting leaves cleanly
    // unless they are only navigating between subviews (join/settings -> hub).
    if (!this.room) {
      this.view = 'hub'
      this.notice = ''
    }
  }

  regroup() {
    const a = this.app, s = a.state
    if (!s.pair) return
    const target = s.pair.peers.find(p => p.active)
    if (!target) return
    const station = clamp(target.d - 11, 0, LENGTH - 5)
    const world = s.pair
    a.restart(station, 'pair')
    s.pair = world
    s.l = target.l >= 0 ? -1.73 : 1.73
    world.resetCar()
    this.locked = false
    a.hud.toast('Regrouped behind ' + target.name, 1.8)
  }

  async copyText(text, okMessage) {
    try {
      await navigator.clipboard.writeText(text)
      this.setNotice(okMessage, 'ok')
    } catch {
      this.showUrl = true
      this.setNotice('Select and copy the link below.', 'info')
      setTimeout(() => $('inviteUrl')?.select(), 30)
    }
  }

  async act(name, step = 1) {
    const a = this.app
    if (name === 'leave') { this.disconnect(false); return }
    if (name === 'closeRoom') { this.disconnect(true); return }
    if (name === 'regroup') { this.regroup(); return }

    // Hub navigation
    if (name === 'hubCreate') { await this.createRoom(); return }
    if (name === 'hubJoin') { this.view = 'join'; this.notice = ''; this.refresh(); return }
    if (name === 'hubSolo') {
      if (this.room) this.disconnect(false)
      a.menu.close()
      return
    }
    if (name === 'hubSettings') { this.view = 'settings'; this.notice = ''; this.fetchServerInfo(); this.refresh(); return }
    if (name === 'hubBack') { a.menu.back(); return }
    if (name === 'toHub') { this.view = 'hub'; this.notice = ''; this.refresh(); return }

    // Join action
    if (name === 'joinNow') {
      this.syncInputsFromDom()
      await this.joinRoom($('driveCode')?.value ?? this.joinCode)
      return
    }

    // Lobby actions
    if (name === 'copyCode' && this.room) {
      await this.copyText(this.room.code, `Room code ${this.room.code} copied!`)
      return
    }
    if (name === 'copyLink' && this.room) {
      await this.copyText(this.invitation, 'Invite link copied!')
      return
    }
    if (name === 'ready' && this.room && !this.isHost) {
      const nextReady = !this.selfPlayer?.ready
      this.send({ type: 'update_player', ready: nextReady })
      return
    }
    if (name === 'startGame' && this.room && this.isHost) {
      this.send({ type: 'start_game' })
      return
    }
    if (name === 'car') {
      this.syncInputsFromDom()
      this.busy = true
      this.refresh()
      try {
        const nextId = (a.state.carId + step + lineup.length) % lineup.length
        await a.select(nextId)
        if (this.room) {
          this.send({
            type: 'update_player',
            carId: nextId,
            paint: a.prefs.paints[nextId],
            design: a.prefs.designs[nextId],
          })
        }
      } catch {
        this.setNotice('Car unavailable. Try again.', 'error')
      } finally {
        this.busy = false
        this.refresh()
      }
      return
    }
    if (name === 'sector' && this.room && this.isHost) {
      const next = (this.room.settings.sector + step + sections.length) % sections.length
      this.sector = next
      const patch = { sector: next }
      const curFinish = this.room.settings.finishDistance
      if (curFinish > 0 && next * STAGE >= curFinish) {
        patch.finishDistance = LENGTH
      }
      this.send({ type: 'update_settings', ...patch })
      return
    }
    if (name === 'finish' && this.room && this.isHost) {
      const startD = (this.room.settings.sector || 0) * STAGE
      const valid = FINISH_OPTIONS.filter(o => o.d === 0 || o.d > startD)
      const idx = Math.max(0, valid.findIndex(o => o.d === this.room.settings.finishDistance))
      const next = valid[(idx + step + valid.length) % valid.length]
      this.send({ type: 'update_settings', finishDistance: next.d })
      return
    }
    if (name === 'traffic' && this.room && this.isHost) {
      this.send({ type: 'update_settings', traffic: !this.room.settings.traffic })
      return
    }
    if (name === 'returnLobby' && this.room && this.isHost) {
      this.send({ type: 'return_lobby' })
      return
    }
    if (name === 'weather' && this.room && this.isHost) {
      const next = (this.room.settings.weather + step + weatherNames.length) % weatherNames.length
      this.send({ type: 'update_settings', weather: next })
      return
    }
    if (name === 'sky' && this.room && this.isHost) {
      const next = (this.room.settings.sky + step + SKY_NAMES.length) % SKY_NAMES.length
      this.send({ type: 'update_settings', sky: next })
      return
    }
    if (name === 'maxPlayers') {
      if (this.room && this.isHost) {
        const minCap = Math.max(2, this.room.players.length)
        const next = clamp(this.room.settings.maxPlayers + step, minCap, 8)
        this.defaultMaxPlayers = next
        this.savePrefs()
        this.send({ type: 'update_settings', maxPlayers: next })
      } else {
        this.defaultMaxPlayers = clamp(this.defaultMaxPlayers + step, 2, 8)
        this.savePrefs()
        this.refresh()
      }
      return
    }
    if (name === 'saveSettings') {
      this.syncInputsFromDom()
      this.savePrefs()
      this.setNotice('Multiplayer settings saved.', 'ok')
      return
    }
  }

  syncInputsFromDom() {
    const codeEl = $('driveCode')
    if (codeEl) this.joinCode = normalizeCode(codeEl.value)
    const nameEl = $('mpName')
    if (nameEl) {
      const clean = nameEl.value.trim().slice(0, 18)
      if (clean) this.playerName = clean
    }
    const urlEl = $('mpServerUrl')
    if (urlEl) this.customServerUrl = urlEl.value.trim()
  }

  markup(adjust) {
    if (!this.online) {
      return '<div class="stack"><p class="driveNote">Open Strada via http://localhost:3000 to use multiplayer.</p></div>'
    }

    const noticeHtml = this.notice
      ? `<p class="driveMessage mpTone-${this.noticeTone}" role="status">${escapeHtml(this.notice)}</p>`
      : ''

    // 1. Active Room Lobby
    if (this.room) {
      const r = this.room
      const host = this.isHost
      const me = this.selfPlayer
      const location = sections[r.settings.sector]?.name || sections[0].name
      const connLabel = this.connectionState === 'connected'
        ? `Connected · <span id="mpPingVal">${this.pingMs} ms</span>`
        : this.connectionState === 'reconnecting'
        ? 'Reconnecting…'
        : 'Connecting…'

      const playersHtml = r.players.map(p => {
        const badges = [
          p.host ? '<span class="mpBadge host">HOST</span>' : '',
          p.id === this.playerId ? '<span class="mpBadge you">YOU</span>' : '',
          !p.connected ? '<span class="mpBadge offline">OFFLINE</span>'
            : p.ready ? '<span class="mpBadge ready">READY</span>'
            : '<span class="mpBadge wait">WAITING</span>',
        ].filter(Boolean).join('')
        const carName = lineup[p.carId]?.name || 'Corsa 6S'
        const pingStr = p.id === this.playerId ? `${this.pingMs} ms` : `${p.ping || 0} ms`
        return `<div class="mpPlayerRow${p.id === this.playerId ? ' self' : ''}">
          <div class="mpPlayerMain">
            <span class="mpPlayerName">${escapeHtml(p.name)}</span>
            <span class="mpPlayerCar">${escapeHtml(carName)}</span>
          </div>
          <div class="mpPlayerMeta">
            ${badges}
            <span class="mpPlayerPing">${pingStr}</span>
          </div>
        </div>`
      }).join('')

      const lanNote = this.serverInfo?.lanUrl
        ? `<p class="driveNote mpLanHint">LAN Address: <strong>${escapeHtml(this.serverInfo.lanUrl)}</strong></p>`
        : ''

      const carRow = adjust('duo-car', 'My Vehicle', lineup[this.app.state.carId].name, 'car')
      const trafficLabel = r.settings.traffic ? 'On' : 'Off'
      const finishText = finishLabel(r.settings.finishDistance)
      const hostControls = host
        ? adjust('duo-sector', 'Start Location', location, 'pin') +
          adjust('duo-finish', 'Race Finish', finishText, 'flag') +
          adjust('duo-traffic', 'Road Traffic', trafficLabel, 'road') +
          adjust('duo-weather', 'Weather', weatherNames[r.settings.weather], 'sun') +
          adjust('duo-sky', 'Lighting', SKY_NAMES[r.settings.sky], 'view') +
          adjust('duo-maxPlayers', 'Max Players', `${r.settings.maxPlayers}`, 'duo')
        : `<p class="driveNote">Start: <strong>${escapeHtml(location)}</strong> · Finish: <strong>${escapeHtml(finishText)}</strong> · Traffic: <strong>${trafficLabel}</strong> · ${escapeHtml(weatherNames[r.settings.weather])}</p>`

      const actionButtons = host
        ? row('startGame', 'Start Game', 'resume', true) +
          row('closeRoom', 'Close Room', 'close')
        : row('ready', me?.ready ? 'Status: Ready (Click to Cancel)' : 'Mark Ready', me?.ready ? 'check' : 'resume', true) +
          row('leave', 'Leave Room', 'close')

      return `<div class="stack lobbyBody">
        ${noticeHtml}
        <div class="mpStatusBar">
          <span class="mpDot ${this.connectionState}"></span>
          <span class="mpConnText">${connLabel}</span>
          <span class="mpCount">${r.players.length} / ${r.settings.maxPlayers} Drivers</span>
        </div>
        <div class="inviteBlock">
          ${scanCode(this.invitation)}
          <div>
            <span class="driveTag">Room Code</span>
            <strong class="roomCode">${formatCode(r.code)}</strong>
            <p class="driveNote">${escapeHtml(location)} · Share code or link with friends</p>
          </div>
        </div>
        ${lanNote}
        <div class="extraDuo">
          ${row('copyCode', 'Copy Room Code', 'duoCopy')}
          ${row('copyLink', 'Copy Invite Link', 'duoShare')}
        </div>
        ${this.showUrl ? '<input id="inviteUrl" readonly aria-label="Invitation link">' : ''}
        <span class="driveTag mpSectionLabel">Connected Players</span>
        <div class="mpPlayerList">${playersHtml}</div>
        ${carRow}
        ${hostControls}
        ${actionButtons}
      </div>`
    }

    // 2. Join Room View
    if (this.view === 'join') {
      const carRow = adjust('duo-car', 'My Vehicle', lineup[this.app.state.carId].name, 'car')
      return `<div class="stack lobbyBody">
        ${noticeHtml}
        <label for="mpName" class="driveTag">Driver Name</label>
        <input id="mpName" maxlength="18" autocomplete="off" placeholder="Your name" value="${escapeHtml(this.playerName)}">
        <label for="driveCode" class="driveTag">Room Code or Invite Link</label>
        <input id="driveCode" placeholder="ABC 123" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="160" enterkeyhint="go" value="${escapeHtml(formatCode(this.joinCode))}">
        ${carRow}
        ${this.busy ? '<p class="driveNote" role="status">Connecting to room…</p>' : row('joinNow', 'Join Room', 'duo', true)}
        ${row('toHub', 'Back', 'left')}
        <p class="driveNote">Enter a 6-character room code or paste a friend’s invite link to join their drive.</p>
      </div>`
    }

    // 3. Multiplayer Settings View
    if (this.view === 'settings') {
      const lanBox = this.serverInfo
        ? `<div class="mpInfoBox">
            <div><span>Localhost</span><b>${escapeHtml(this.serverInfo.localhostUrl)}</b></div>
            <div><span>LAN Address</span><b>${escapeHtml(this.serverInfo.lanUrl || 'Not detected / Localhost only')}</b></div>
            <div><span>Server Status</span><b>Online (${this.serverInfo.activeRooms} rooms)</b></div>
          </div>`
        : `<div class="mpInfoBox">
            <div><span>Server Status</span><b>Offline — run start-all.bat or start-server.bat</b></div>
          </div>`

      return `<div class="stack lobbyBody">
        ${noticeHtml}
        <label for="mpName" class="driveTag">Driver Name</label>
        <input id="mpName" maxlength="18" autocomplete="off" placeholder="Your name" value="${escapeHtml(this.playerName)}">
        ${adjust('duo-maxPlayers', 'Default Max Players', `${this.defaultMaxPlayers}`, 'duo')}
        <label for="mpServerUrl" class="driveTag">Custom Server URL (Optional)</label>
        <input id="mpServerUrl" maxlength="180" autocomplete="off" spellcheck="false" placeholder="Auto (same host /ws)" value="${escapeHtml(this.customServerUrl)}">
        ${lanBox}
        ${row('saveSettings', 'Save Settings', 'check', true)}
        ${row('toHub', 'Back', 'left')}
        <p class="driveNote">Leave Custom Server URL blank for localhost, LAN, or same-origin tunnels. Friends on the same Wi-Fi can open the LAN Address above.</p>
      </div>`
    }

    // 4. Main Multiplayer Hub Menu
    const statusChip = this.serverInfo
      ? `<p class="driveNote mpHubStatus">Server Online · LAN: <strong>${escapeHtml(this.serverInfo.lanUrl || this.serverInfo.localhostUrl)}</strong></p>`
      : `<p class="driveNote mpHubStatus">Self-hosted multiplayer ready. Run <code>start-all.bat</code> to start the local server.</p>`

    return `<div class="stack lobbyBody">
      ${noticeHtml}
      ${this.busy ? '<p class="driveNote" role="status">Creating room…</p>' : row('hubCreate', 'Create Room', 'duo', true)}
      ${row('hubJoin', 'Join Room', 'duoCopy')}
      ${row('hubSolo', 'Solo Drive', 'road')}
      ${row('hubSettings', 'Multiplayer Settings', 'tune')}
      ${row('hubBack', 'Back to Main Menu', 'left')}
      ${statusChip}
    </div>`
  }

  bind() {
    const codeInput = $('driveCode')
    if (codeInput) {
      codeInput.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); codeInput.blur() }
        if (e.key === 'Enter') { e.preventDefault(); this.act('joinNow') }
      })
      codeInput.addEventListener('input', () => {
        const clean = normalizeCode(codeInput.value)
        this.joinCode = clean
      })
    }
    const nameInput = $('mpName')
    if (nameInput) {
      nameInput.addEventListener('input', () => {
        const clean = nameInput.value.trim().slice(0, 18)
        if (clean) {
          this.playerName = clean
          this.savePrefs()
        }
      })
      nameInput.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); nameInput.blur() }
      })
    }
    const urlInput = $('mpServerUrl')
    if (urlInput) {
      urlInput.addEventListener('input', () => {
        this.customServerUrl = urlInput.value.trim()
      })
      urlInput.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); urlInput.blur() }
      })
    }
    const out = $('inviteUrl')
    if (out && this.room) out.value = this.invitation
  }
}

