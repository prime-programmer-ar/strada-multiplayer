import http from 'node:http'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const DIST_DIR = path.join(ROOT_DIR, 'dist')

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 6
const ROUTE_LENGTH = 24000
const RECONNECT_GRACE_MS = 45_000
const ROOM_IDLE_TTL_MS = 30 * 60_000
const EMPTY_ROOM_TTL_MS = 60_000
const CLEANUP_INTERVAL_MS = 10_000

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.car': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
}

export function getLanAddresses() {
  const interfaces = os.networkInterfaces()
  const candidates = []
  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue
      const addr = info.address
      // Prioritize typical home/office LAN ranges over virtual adapters
      const isPrivate =
        addr.startsWith('192.168.') ||
        addr.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(addr)
      const isVirtual = /vEthernet|VirtualBox|VMware|WSL|Hyper-V|Docker|Loopback/i.test(name)
      const score = (isPrivate ? 2 : 0) + (isVirtual ? -3 : 2)
      candidates.push({ name, address: addr, score })
    }
  }
  candidates.sort((a, b) => b.score - a.score)
  return candidates.map(c => c.address)
}

export function normalizeRoomCode(raw) {
  if (typeof raw !== 'string') return ''
  let text = raw.trim()
  // Allow pasting a full invitation URL
  const match = text.match(/[?#&](?:room|join)=([A-Za-z0-9_-]{4,16})/i)
  if (match) text = match[1]
  return text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
}

function clampInt(n, lo, hi, fallback) {
  const v = Number(n)
  if (!Number.isFinite(v)) return fallback
  return Math.max(lo, Math.min(hi, Math.round(v)))
}

function sanitizeName(raw, fallback) {
  if (typeof raw !== 'string') return fallback
  const clean = raw.trim().replace(/[^\w .\-()]/g, '').slice(0, 18)
  return clean || fallback
}

function sanitizeDesign(raw) {
  if (!Array.isArray(raw) || raw.length !== 3) return [0, 0, 0]
  return [
    clampInt(raw[0], 0, 2, 0),
    clampInt(raw[1], 0, 2, 0),
    clampInt(raw[2], 0, 3, 0),
  ]
}

export function validateTelemetry(data) {
  if (!data || typeof data !== 'object') return null
  const num = (v, lo, hi, def = 0) => {
    const n = Number(v)
    return Number.isFinite(n) && n >= lo && n <= hi ? n : def
  }
  if (!Number.isFinite(Number(data.d)) || Number(data.d) < 0 || Number(data.d) > ROUTE_LENGTH) {
    return null
  }
  const d = num(data.d, 0, ROUTE_LENGTH, 0)
  const l = num(data.l, -6, 6, 0)
  const speed = num(data.speed, -40, 140, 0)
  const sideVel = num(data.sideVel, -80, 80, 0)
  const yaw = num(data.yaw, -3.15, 3.15, 0)
  const rot = num(data.rot, -6, 6, 0)
  const steer = num(data.steer, -1.4, 1.4, 0)
  const pitch = num(data.pitch, -1, 1, 0)
  const roll = num(data.roll, -1, 1, 0)
  const heave = num(data.heave, -1, 1, 0)
  const brake = num(data.brake, 0, 1, 0)
  const hand = num(data.hand, 0, 1, 0)
  const frontWheel = num(data.frontWheel, -3.15, 3.15, 0)
  const rearWheel = num(data.rearWheel, -3.15, 3.15, 0)
  const rpm = clampInt(data.rpm, 0, 15000, 950)
  const driveLoad = num(data.driveLoad, 0, 1, 0)
  const slip = num(data.slip, 0, 1, 0)
  const bodyWear = num(data.bodyWear, 0, 1, 0)
  const tyres = clampInt(data.tyres, 0, 15, 0)
  const flags = clampInt(data.flags, 0, 31, 0)
  const carId = clampInt(data.carId, 0, 9, 0)
  const paint = clampInt(data.paint, 0, 7, 0)
  const design = sanitizeDesign(data.design)
  const life = clampInt(data.life, 0, 1e9, 0)
  const stamp = clampInt(data.stamp, 0, 9e15, Date.now())

  return {
    stamp, d, l, speed, sideVel, yaw, rot, steer, pitch, roll, heave,
    brake, hand, frontWheel, rearWheel, rpm, driveLoad, slip,
    bodyWear, tyres, flags, carId, paint, design, life,
  }
}

export function createMultiplayerServer(options = {}) {
  const port = options.port ?? Number(process.env.MP_PORT || 3001)
  const clientPort = options.clientPort ?? Number(process.env.PORT || 3000)
  const lanEnabled = options.lanEnabled ?? (process.env.LAN_ENABLED !== '0')
  const host = options.host ?? (lanEnabled ? '0.0.0.0' : '127.0.0.1')
  const defaultMaxPlayers = clampInt(options.maxPlayers ?? process.env.MAX_PLAYERS, 2, 8, 4)
  const serveDist = Boolean(options.serveDist)
  const reconnectGraceMs = options.reconnectGraceMs ?? RECONNECT_GRACE_MS
  const emptyRoomTtlMs = options.emptyRoomTtlMs ?? EMPTY_ROOM_TTL_MS
  const idleRoomTtlMs = options.idleRoomTtlMs ?? ROOM_IDLE_TTL_MS
  const logger = options.logger ?? console

  /** @type {Map<string, any>} */
  const rooms = new Map()
  /** @type {Map<import('ws').WebSocket, {roomCode: string, playerId: string}>} */
  const socketIndex = new Map()

  function generateCode() {
    for (let attempt = 0; attempt < 100; attempt++) {
      let code = ''
      const bytes = crypto.randomBytes(CODE_LENGTH)
      for (let i = 0; i < CODE_LENGTH; i++) {
        code += CODE_CHARS[bytes[i] % CODE_CHARS.length]
      }
      if (!rooms.has(code)) return code
    }
    throw new Error('Unable to allocate unique room code')
  }

  function send(ws, payload) {
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(payload))
    }
  }

  function publicPlayer(p) {
    return {
      id: p.id,
      seat: p.seat,
      name: p.name,
      carId: p.carId,
      paint: p.paint,
      design: p.design,
      ready: p.ready,
      host: p.host,
      ping: p.ping,
      connected: p.connected,
    }
  }

  function publicRoom(room) {
    const players = Array.from(room.players.values())
      .sort((a, b) => a.seat - b.seat)
      .map(publicPlayer)
    return {
      code: room.code,
      status: room.status,
      startTime: room.startTime,
      settings: { ...room.settings },
      results: room.results || [],
      players,
      serverTime: Date.now(),
    }
  }

  function broadcastRoom(room, payload, excludePlayerId = null) {
    const text = JSON.stringify(payload)
    for (const p of room.players.values()) {
      if (excludePlayerId && p.id === excludePlayerId) continue
      if (p.ws && p.ws.readyState === 1) {
        p.ws.send(text)
      }
    }
  }

  function broadcastRoomState(room) {
    broadcastRoom(room, { type: 'room_state', room: publicRoom(room) })
  }

  function allocateSeat(room) {
    const used = new Set()
    for (const p of room.players.values()) used.add(p.seat)
    for (let i = 0; i < room.settings.maxPlayers; i++) {
      if (!used.has(i)) return i
    }
    return -1
  }

  function promoteHostIfNeeded(room) {
    const currentHost = Array.from(room.players.values()).find(p => p.host && p.connected)
    if (currentHost) return
    const next = Array.from(room.players.values())
      .filter(p => p.connected)
      .sort((a, b) => a.seat - b.seat)[0]
    if (next) {
      for (const p of room.players.values()) p.host = false
      next.host = true
      next.ready = true
    }
  }

  function closeRoom(room, reason = 'closed_by_host') {
    if (!rooms.has(room.code)) return
    for (const p of room.players.values()) {
      if (p.disconnectTimer) clearTimeout(p.disconnectTimer)
      if (p.ws) {
        send(p.ws, { type: 'room_closed', reason })
        socketIndex.delete(p.ws)
      }
    }
    rooms.delete(room.code)
    logger.log?.(`[MP] Room ${room.code} closed (${reason})`)
  }

  function removePlayerFromRoom(room, playerId, reason = 'left') {
    const player = room.players.get(playerId)
    if (!player) return
    if (player.disconnectTimer) clearTimeout(player.disconnectTimer)
    if (player.ws) socketIndex.delete(player.ws)
    const wasHost = player.host
    room.players.delete(playerId)
    room.lastActivity = Date.now()
    if (room.players.size === 0) {
      room.emptySince = Date.now()
      return
    }
    if (wasHost) promoteHostIfNeeded(room)
    broadcastRoom(room, { type: 'player_left', playerId, reason })
    broadcastRoomState(room)
  }

  function handleMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 4096) return
    let msg
    try {
      msg = JSON.parse(raw)
    } catch {
      send(ws, { type: 'error', code: 'bad_json', message: 'Invalid message format.' })
      return
    }
    if (!msg || typeof msg.type !== 'string') return

    // Fast path: ping/pong
    if (msg.type === 'ping') {
      const ref = socketIndex.get(ws)
      if (ref) {
        const room = rooms.get(ref.roomCode)
        const player = room?.players.get(ref.playerId)
        if (player && Number.isFinite(Number(msg.rtt))) {
          player.ping = clampInt(msg.rtt, 0, 9999, player.ping)
        }
      }
      send(ws, { type: 'pong', t: msg.t, serverTime: Date.now() })
      return
    }

    // Fast path: real-time vehicle state telemetry
    if (msg.type === 'state') {
      const ref = socketIndex.get(ws)
      if (!ref) return
      const room = rooms.get(ref.roomCode)
      if (!room || room.status !== 'playing') return
      const player = room.players.get(ref.playerId)
      if (!player) return
      const telemetry = validateTelemetry(msg.data)
      if (!telemetry) return
      player.lastState = telemetry
      player.carId = telemetry.carId
      player.paint = telemetry.paint
      player.design = telemetry.design
      room.lastActivity = Date.now()
      broadcastRoom(room, {
        type: 'peer_state',
        playerId: player.id,
        seat: player.seat,
        name: player.name,
        serverTime: Date.now(),
        data: telemetry,
      }, player.id)
      return
    }

    if (msg.type === 'create_room') {
      // Leave any existing room on this socket first
      const prev = socketIndex.get(ws)
      if (prev) {
        const prevRoom = rooms.get(prev.roomCode)
        if (prevRoom) removePlayerFromRoom(prevRoom, prev.playerId, 'switched')
      }

      const code = generateCode()
      const maxPlayers = clampInt(msg.maxPlayers, 2, 8, defaultMaxPlayers)
      const sector = clampInt(msg.sector, 0, 5, 0)
      const weather = clampInt(msg.weather, 0, 3, 0)
      const sky = clampInt(msg.sky, 0, 2, 0)
      const traffic = Boolean(msg.traffic)
      const finishDistance = msg.finishDistance === 0 ? 0 : clampInt(msg.finishDistance, 4000, ROUTE_LENGTH, ROUTE_LENGTH)
      const playerId = crypto.randomBytes(8).toString('hex')
      const token = crypto.randomBytes(16).toString('hex')
      const player = {
        id: playerId,
        token,
        seat: 0,
        name: sanitizeName(msg.name, 'Driver 1'),
        carId: clampInt(msg.carId, 0, 9, 0),
        paint: clampInt(msg.paint, 0, 7, 0),
        design: sanitizeDesign(msg.design),
        ready: true,
        host: true,
        ping: 0,
        connected: true,
        ws,
        lastState: null,
        disconnectTimer: null,
      }
      const room = {
        code,
        status: 'lobby',
        startTime: 0,
        createdAt: Date.now(),
        lastActivity: Date.now(),
        emptySince: 0,
        results: [],
        settings: { maxPlayers, sector, weather, sky, traffic, finishDistance },
        players: new Map([[playerId, player]]),
      }
      rooms.set(code, room)
      socketIndex.set(ws, { roomCode: code, playerId })
      logger.log?.(`[MP] Room ${code} created by ${player.name} (max ${maxPlayers})`)
      send(ws, {
        type: 'room_joined',
        playerId,
        token,
        seat: 0,
        room: publicRoom(room),
      })
      return
    }

    if (msg.type === 'join_room') {
      const code = normalizeRoomCode(msg.code)
      if (!code || code.length < 4) {
        send(ws, { type: 'error', code: 'invalid_code', message: 'Enter a valid 6-character room code.' })
        return
      }
      const room = rooms.get(code)
      if (!room) {
        send(ws, { type: 'error', code: 'room_not_found', message: `Room "${code}" was not found or has closed.` })
        return
      }

      // Check reconnection with existing token
      if (typeof msg.token === 'string' && msg.token.length >= 16) {
        for (const existing of room.players.values()) {
          if (existing.token === msg.token) {
            if (existing.disconnectTimer) {
              clearTimeout(existing.disconnectTimer)
              existing.disconnectTimer = null
            }
            if (existing.ws && existing.ws !== ws) {
              socketIndex.delete(existing.ws)
              try { existing.ws.close(4000, 'Reconnected elsewhere') } catch { }
            }
            existing.ws = ws
            existing.connected = true
            room.emptySince = 0
            room.lastActivity = Date.now()
            socketIndex.set(ws, { roomCode: code, playerId: existing.id })
            send(ws, {
              type: 'room_joined',
              playerId: existing.id,
              token: existing.token,
              seat: existing.seat,
              reconnected: true,
              room: publicRoom(room),
            })
            broadcastRoomState(room)
            // Send latest snapshots of other players if game is already running
            if (room.status === 'playing') {
              for (const other of room.players.values()) {
                if (other.id !== existing.id && other.lastState) {
                  send(ws, {
                    type: 'peer_state',
                    playerId: other.id,
                    seat: other.seat,
                    name: other.name,
                    serverTime: Date.now(),
                    data: other.lastState,
                  })
                }
              }
            }
            return
          }
        }
      }

      if (room.players.size >= room.settings.maxPlayers) {
        send(ws, { type: 'error', code: 'room_full', message: `Room "${code}" is full (${room.settings.maxPlayers}/${room.settings.maxPlayers}).` })
        return
      }

      const seat = allocateSeat(room)
      if (seat < 0) {
        send(ws, { type: 'error', code: 'room_full', message: 'Room is full.' })
        return
      }

      const prev = socketIndex.get(ws)
      if (prev) {
        const prevRoom = rooms.get(prev.roomCode)
        if (prevRoom) removePlayerFromRoom(prevRoom, prev.playerId, 'switched')
      }

      const playerId = crypto.randomBytes(8).toString('hex')
      const token = crypto.randomBytes(16).toString('hex')
      const player = {
        id: playerId,
        token,
        seat,
        name: sanitizeName(msg.name, `Driver ${seat + 1}`),
        carId: clampInt(msg.carId, 0, 9, 0),
        paint: clampInt(msg.paint, 0, 7, 0),
        design: sanitizeDesign(msg.design),
        ready: false,
        host: false,
        ping: 0,
        connected: true,
        ws,
        lastState: null,
        disconnectTimer: null,
      }
      room.players.set(playerId, player)
      room.emptySince = 0
      room.lastActivity = Date.now()
      socketIndex.set(ws, { roomCode: code, playerId })
      logger.log?.(`[MP] ${player.name} joined room ${code} (seat ${seat + 1}/${room.settings.maxPlayers})`)

      send(ws, {
        type: 'room_joined',
        playerId,
        token,
        seat,
        room: publicRoom(room),
      })
      broadcastRoomState(room)

      // If joining a room already in progress, immediately provide peers' latest positions
      if (room.status === 'playing') {
        for (const other of room.players.values()) {
          if (other.id !== player.id && other.lastState) {
            send(ws, {
              type: 'peer_state',
              playerId: other.id,
              seat: other.seat,
              name: other.name,
              serverTime: Date.now(),
              data: other.lastState,
            })
          }
        }
      }
      return
    }

    // All remaining actions require an active room membership
    const ref = socketIndex.get(ws)
    if (!ref) {
      send(ws, { type: 'error', code: 'not_in_room', message: 'You are not in a room.' })
      return
    }
    const room = rooms.get(ref.roomCode)
    if (!room) return
    const player = room.players.get(ref.playerId)
    if (!player) return
    room.lastActivity = Date.now()

    if (msg.type === 'update_player') {
      if (msg.name !== undefined) player.name = sanitizeName(msg.name, player.name)
      if (msg.carId !== undefined) player.carId = clampInt(msg.carId, 0, 9, player.carId)
      if (msg.paint !== undefined) player.paint = clampInt(msg.paint, 0, 7, player.paint)
      if (msg.design !== undefined) player.design = sanitizeDesign(msg.design)
      if (msg.ready !== undefined && !player.host) player.ready = Boolean(msg.ready)
      broadcastRoomState(room)
      return
    }

    if (msg.type === 'update_settings') {
      if (!player.host) {
        send(ws, { type: 'error', code: 'forbidden', message: 'Only the host can change room settings.' })
        return
      }
      if (msg.sector !== undefined) room.settings.sector = clampInt(msg.sector, 0, 5, room.settings.sector)
      if (msg.weather !== undefined) room.settings.weather = clampInt(msg.weather, 0, 3, room.settings.weather)
      if (msg.sky !== undefined) room.settings.sky = clampInt(msg.sky, 0, 2, room.settings.sky)
      if (msg.traffic !== undefined) room.settings.traffic = Boolean(msg.traffic)
      if (msg.finishDistance !== undefined) {
        room.settings.finishDistance = msg.finishDistance === 0
          ? 0
          : clampInt(msg.finishDistance, 4000, ROUTE_LENGTH, ROUTE_LENGTH)
      }
      if (msg.maxPlayers !== undefined) {
        room.settings.maxPlayers = clampInt(msg.maxPlayers, Math.max(2, room.players.size), 8, room.settings.maxPlayers)
      }
      broadcastRoomState(room)
      return
    }

    if (msg.type === 'start_game') {
      if (!player.host) {
        send(ws, { type: 'error', code: 'forbidden', message: 'Only the host can start the drive.' })
        return
      }
      room.status = 'playing'
      room.results = []
      room.startTime = Date.now() + 3200
      logger.log?.(`[MP] Room ${room.code} started with ${room.players.size} player(s) (traffic=${room.settings.traffic}, finish=${room.settings.finishDistance || 'free-roam'})`)
      broadcastRoom(room, {
        type: 'game_start',
        startTime: room.startTime,
        serverTime: Date.now(),
        room: publicRoom(room),
      })
      return
    }

    if (msg.type === 'player_finished') {
      if (room.status !== 'playing' || !room.settings.finishDistance) return
      if (!room.results.some(r => r.playerId === player.id)) {
        const finishTime = Math.max(0, Number(msg.finishTime) || 0)
        const entry = {
          playerId: player.id,
          name: player.name,
          carId: player.carId,
          finishTime,
          place: room.results.length + 1,
        }
        room.results.push(entry)
        logger.log?.(`[MP] Room ${room.code}: #${entry.place} ${entry.name} finished in ${finishTime.toFixed(2)}s`)
        broadcastRoom(room, {
          type: 'race_results',
          results: room.results,
          winner: room.results[0],
          room: publicRoom(room),
        })
      }
      return
    }

    if (msg.type === 'return_lobby') {
      if (!player.host) {
        send(ws, { type: 'error', code: 'forbidden', message: 'Only the host can return to the lobby.' })
        return
      }
      room.status = 'lobby'
      room.startTime = 0
      room.results = []
      for (const p of room.players.values()) p.lastState = null
      broadcastRoom(room, { type: 'returned_lobby', room: publicRoom(room) })
      return
    }

    if (msg.type === 'leave_room') {
      removePlayerFromRoom(room, player.id, 'left')
      send(ws, { type: 'room_left' })
      return
    }

    if (msg.type === 'close_room') {
      if (!player.host) {
        send(ws, { type: 'error', code: 'forbidden', message: 'Only the host can close the room.' })
        return
      }
      closeRoom(room, 'closed_by_host')
      return
    }
  }

  function handleDisconnect(ws) {
    const ref = socketIndex.get(ws)
    if (!ref) return
    socketIndex.delete(ws)
    const room = rooms.get(ref.roomCode)
    if (!room) return
    const player = room.players.get(ref.playerId)
    if (!player || player.ws !== ws) return
    player.ws = null
    player.connected = false
    broadcastRoomState(room)

    const anyConnected = Array.from(room.players.values()).some(p => p.connected)
    if (!anyConnected) {
      room.emptySince = Date.now()
    } else if (player.host) {
      promoteHostIfNeeded(room)
      broadcastRoomState(room)
    }

    player.disconnectTimer = setTimeout(() => {
      if (!player.connected && rooms.has(room.code)) {
        removePlayerFromRoom(room, player.id, 'timeout')
      }
    }, reconnectGraceMs)
  }

  const httpServer = http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)

    if (url.pathname === '/api/server-info') {
      const lanIps = getLanAddresses()
      const primaryLan = lanIps[0] || null
      const info = {
        ok: true,
        version: '2.0.0',
        port,
        clientPort: serveDist ? port : clientPort,
        lanEnabled,
        lanIp: primaryLan,
        lanIps,
        localhostUrl: `http://localhost:${serveDist ? port : clientPort}`,
        lanUrl: lanEnabled && primaryLan ? `http://${primaryLan}:${serveDist ? port : clientPort}` : null,
        defaultMaxPlayers,
        activeRooms: rooms.size,
        connectedPlayers: socketIndex.size,
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      })
      res.end(JSON.stringify(info))
      return
    }

    if (url.pathname === '/api/asset') {
      const rel = (url.searchParams.get('p') || '').replace(/^\/+/, '')
      const roots = [DIST_DIR, path.join(ROOT_DIR, 'public')]
      for (const root of roots) {
        if (!fs.existsSync(root)) continue
        const filePath = path.normalize(path.join(root, rel))
        if (!filePath.startsWith(root)) continue
        if (fs.existsSync(filePath) && !fs.statSync(filePath).isDirectory()) {
          res.writeHead(200, { 'Content-Type': 'application/x-strada-asset', 'Cache-Control': 'public, max-age=3600' })
          fs.createReadStream(filePath).pipe(res)
          return
        }
      }
      res.writeHead(404)
      res.end('Not found')
      return
    }

    if (serveDist && fs.existsSync(DIST_DIR)) {
      const cleanPath = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '')
      let filePath = path.normalize(path.join(DIST_DIR, cleanPath))
      if (!filePath.startsWith(DIST_DIR)) {
        res.writeHead(403)
        res.end('Forbidden')
        return
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not found')
        return
      }
      const ext = path.extname(filePath).toLowerCase()
      const headers = { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' }
      if (ext === '.gz') headers['Content-Encoding'] = 'gzip'
      res.writeHead(200, headers)
      fs.createReadStream(filePath).pipe(res)
      return
    }

    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Strada Multiplayer Server is running. Connect via WebSocket at /ws or open http://localhost:3000')
  })

  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 8192 })

  wss.on('connection', ws => {
    ws.isAlive = true
    ws.on('pong', () => { ws.isAlive = true })
    ws.on('message', buf => handleMessage(ws, buf.toString('utf8')))
    ws.on('close', () => handleDisconnect(ws))
    ws.on('error', () => handleDisconnect(ws))
  })

  const cleanupTimer = setInterval(() => {
    const now = Date.now()
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate()
        continue
      }
      ws.isAlive = false
      try { ws.ping() } catch { }
    }
    for (const [code, room] of rooms) {
      const inactive = now - room.lastActivity > idleRoomTtlMs
      const emptyExpired = room.emptySince > 0 && (now - room.emptySince > emptyRoomTtlMs)
      if (inactive || emptyExpired) {
        closeRoom(room, inactive ? 'inactive' : 'empty')
        rooms.delete(code)
      }
    }
  }, CLEANUP_INTERVAL_MS)
  cleanupTimer.unref?.()

  return {
    httpServer,
    wss,
    rooms,
    start() {
      return new Promise((resolve, reject) => {
        httpServer.once('error', reject)
        httpServer.listen(port, host, () => {
          const addr = httpServer.address()
          const actualPort = typeof addr === 'object' && addr ? addr.port : port
          const lanIps = getLanAddresses()
          resolve({ port: actualPort, host, lanIps, lanEnabled })
        })
      })
    },
    stop() {
      clearInterval(cleanupTimer)
      for (const room of rooms.values()) {
        for (const p of room.players.values()) {
          if (p.disconnectTimer) clearTimeout(p.disconnectTimer)
        }
      }
      rooms.clear()
      for (const ws of wss.clients) {
        try { ws.terminate() } catch { }
      }
      return new Promise(resolve => {
        wss.close(() => httpServer.close(() => resolve()))
      })
    },
  }
}

// Run standalone when executed directly: `node server/multiplayer.js`
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const serveDist = process.argv.includes('--serve-dist')
  const portArgIndex = process.argv.indexOf('--port')
  const port = portArgIndex >= 0
    ? Number(process.argv[portArgIndex + 1])
    : (serveDist ? Number(process.env.PORT || 3000) : undefined)
  const server = createMultiplayerServer({ serveDist, port })
  server.start().then(({ port: actualPort, host, lanIps, lanEnabled }) => {
    const gamePort = serveDist ? actualPort : Number(process.env.PORT || 3000)
    console.log('')
    console.log('====================================================')
    console.log('  STRADA — Self-Hosted Multiplayer Server')
    console.log('====================================================')
    console.log(`  Listening on : ${host}:${actualPort}`)
    console.log(`  WebSocket    : ws://localhost:${actualPort}/ws`)
    console.log(`  Game (Local) : http://localhost:${gamePort}`)
    if (lanEnabled && lanIps.length) {
      console.log(`  Game (LAN)   : http://${lanIps[0]}:${gamePort}`)
      if (lanIps.length > 1) {
        console.log(`  Other LAN IPs: ${lanIps.slice(1).join(', ')}`)
      }
    } else if (!lanEnabled) {
      console.log('  LAN Mode     : Disabled (localhost only)')
    }
    console.log(`  Max Players  : ${process.env.MAX_PLAYERS || 4} per room (configurable 2-8)`)
    console.log('====================================================')
    console.log('')
  }).catch(err => {
    console.error('Failed to start Strada Multiplayer Server:', err.message)
    process.exit(1)
  })
}

