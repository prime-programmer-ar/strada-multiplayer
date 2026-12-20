import test from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { createMultiplayerServer, normalizeRoomCode, validateTelemetry } from '../server/multiplayer.js'
import { MultiplayerWorld, gridSlot } from '../src/multiplayer-world.js'

function connectClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const queue = []
    const waiters = []
    ws.on('message', raw => {
      const msg = JSON.parse(raw.toString('utf8'))
      const idx = waiters.findIndex(w => w.pred(msg))
      if (idx >= 0) {
        const w = waiters.splice(idx, 1)[0]
        clearTimeout(w.timer)
        w.resolve(msg)
      } else {
        queue.push(msg)
      }
    })
    ws.once('open', () => resolve({
      ws,
      send(obj) { ws.send(JSON.stringify(obj)) },
      waitFor(pred, timeoutMs = 3000) {
        const idx = queue.findIndex(pred)
        if (idx >= 0) return Promise.resolve(queue.splice(idx, 1)[0])
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('Timed out waiting for WS message')), timeoutMs)
          waiters.push({ pred, resolve: res, timer })
        })
      },
      close() {
        return new Promise(res => {
          if (ws.readyState === WebSocket.CLOSED) return res()
          ws.once('close', res)
          ws.close()
        })
      },
    }))
    ws.once('error', reject)
  })
}

test('Room code normalization and telemetry validation reject malformed payloads', () => {
  assert.equal(normalizeRoomCode('abc 123'), 'ABC123')
  assert.equal(normalizeRoomCode('http://192.168.1.10:3000/?room=K7M9P2'), 'K7M9P2')
  assert.equal(validateTelemetry(null), null)
  assert.equal(validateTelemetry({ d: -5 }), null)
  assert.equal(validateTelemetry({ d: 999999 }), null)
  assert.equal(validateTelemetry({ d: NaN }), null)
  const ok = validateTelemetry({ d: 120.5, l: 1.2, speed: 35, yaw: 0.1, carId: 1, paint: 2, design: [1, 0, 2] })
  assert.equal(ok.d, 120.5)
  assert.equal(ok.carId, 1)
  assert.deepEqual(ok.design, [1, 0, 2])
})

test('Full multiplayer lifecycle: create, join, maxPlayers, sync, reconnect, and cleanup', async () => {
  const srv = createMultiplayerServer({
    port: 0,
    lanEnabled: true,
    maxPlayers: 4,
    reconnectGraceMs: 5000,
    emptyRoomTtlMs: 300,
    logger: { log() {} },
  })
  const { port } = await srv.start()
  const baseHttp = `http://127.0.0.1:${port}`
  const wsUrl = `ws://127.0.0.1:${port}/ws`

  try {
    // 1. Check /api/server-info
    const infoRes = await fetch(`${baseHttp}/api/server-info`)
    assert.equal(infoRes.status, 200)
    const info = await infoRes.json()
    assert.equal(info.ok, true)
    assert.equal(info.defaultMaxPlayers, 4)

    // 2. Host creates room (configured to max 2 players for testing full-room rejection)
    const host = await connectClient(wsUrl)
    host.send({ type: 'create_room', name: 'Alex', carId: 1, paint: 2, sector: 1, maxPlayers: 2 })
    const created = await host.waitFor(m => m.type === 'room_joined')
    const roomCode = created.room.code
    assert.equal(roomCode.length, 6)
    assert.equal(created.seat, 0)
    assert.equal(created.room.players[0].host, true)
    assert.equal(created.room.settings.sector, 1)

    // 3. Invalid room code returns clear error
    const guest = await connectClient(wsUrl)
    guest.send({ type: 'join_room', code: 'ZZZZZZ', name: 'Sam' })
    const errMsg = await guest.waitFor(m => m.type === 'error')
    assert.equal(errMsg.code, 'room_not_found')

    // 4. Guest joins valid room
    guest.send({ type: 'join_room', code: roomCode, name: 'Sam', carId: 2, paint: 3 })
    const joined = await guest.waitFor(m => m.type === 'room_joined')
    assert.equal(joined.seat, 1)
    assert.equal(joined.room.players.length, 2)

    // 5. Third player is rejected when room is full (maxPlayers=2)
    const third = await connectClient(wsUrl)
    third.send({ type: 'join_room', code: roomCode, name: 'Jordan' })
    const fullErr = await third.waitFor(m => m.type === 'error')
    assert.equal(fullErr.code, 'room_full')
    await third.close()

    // 6. Non-host cannot start game
    guest.send({ type: 'start_game' })
    const forbidden = await guest.waitFor(m => m.type === 'error')
    assert.equal(forbidden.code, 'forbidden')

    // 7. Guest updates ready state, host enables traffic & 8km finish line, and starts game
    guest.send({ type: 'update_player', ready: true })
    const updatedState = await host.waitFor(m => m.type === 'room_state' && m.room.players[1]?.ready === true)
    assert.equal(updatedState.room.players[1].ready, true)

    host.send({ type: 'update_settings', traffic: true, finishDistance: 8000 })
    const settingsState = await guest.waitFor(m => m.type === 'room_state' && m.room.settings.traffic === true)
    assert.equal(settingsState.room.settings.finishDistance, 8000)

    host.send({ type: 'start_game' })
    const [hostStart, guestStart] = await Promise.all([
      host.waitFor(m => m.type === 'game_start'),
      guest.waitFor(m => m.type === 'game_start'),
    ])
    assert.equal(hostStart.room.status, 'playing')
    assert.equal(guestStart.room.status, 'playing')
    assert.equal(guestStart.room.settings.traffic, true)

    // 7b. Winner determination on finish line crossing
    guest.send({ type: 'player_finished', finishTime: 92.45 })
    const resultsMsg = await host.waitFor(m => m.type === 'race_results')
    assert.equal(resultsMsg.winner.name, 'Sam')
    assert.equal(resultsMsg.results[0].place, 1)

    // 8. Real-time vehicle telemetry sync
    host.send({
      type: 'state',
      data: { stamp: Date.now(), d: 4050.5, l: -1.6, speed: 42.3, sideVel: 0.2, yaw: 0.05, rot: 0.01, steer: 0.02, carId: 1, paint: 2, design: [0, 0, 0] },
    })
    const peerSync = await guest.waitFor(m => m.type === 'peer_state')
    assert.equal(peerSync.playerId, created.playerId)
    assert.equal(peerSync.data.d, 4050.5)
    assert.equal(peerSync.data.speed, 42.3)

    // 9. Ping / Pong latency check
    host.send({ type: 'ping', t: 1234.5, rtt: 15 })
    const pong = await host.waitFor(m => m.type === 'pong')
    assert.equal(pong.t, 1234.5)

    // 10. Guest disconnects and reconnects using session token, keeping seat 1
    await guest.close()
    const guestRe = await connectClient(wsUrl)
    guestRe.send({ type: 'join_room', code: roomCode, token: joined.token })
    const reJoined = await guestRe.waitFor(m => m.type === 'room_joined')
    assert.equal(reJoined.reconnected, true)
    assert.equal(reJoined.seat, 1)
    assert.equal(reJoined.playerId, joined.playerId)

    // 11. Host closes room -> guest receives room_closed and room is deleted
    host.send({ type: 'close_room' })
    const closedMsg = await guestRe.waitFor(m => m.type === 'room_closed')
    assert.equal(closedMsg.reason, 'closed_by_host')
    assert.equal(srv.rooms.size, 0)

    await host.close()
    await guestRe.close()
  } finally {
    await srv.stop()
  }
})

test('MultiplayerWorld interpolates multiple simultaneous remote cars cleanly', () => {
  const world = new MultiplayerWorld(0, true)
  const slot0 = gridSlot(4000, 0)
  const slot1 = gridSlot(4000, 1)
  const slot2 = gridSlot(4000, 2)
  assert.notEqual(slot0.l, slot1.l)
  assert.ok(slot2.d < slot0.d)

  world.receivePeerState('p2', 1, 'Sam', { stamp: Date.now(), d: 120, l: 1.6, speed: 30, sideVel: 0, yaw: 0, rot: 0, steer: 0, pitch: 0, roll: 0, heave: 0, brake: 0, hand: 0, frontWheel: 0, rearWheel: 0, rpm: 4500, driveLoad: 0.5, slip: 0, bodyWear: 0, tyres: 0, flags: 0, carId: 0, paint: 1, design: [0, 0, 0], life: 0 }, 20)
  world.receivePeerState('p3', 2, 'Mia', { stamp: Date.now(), d: 145, l: -1.6, speed: 35, sideVel: 0, yaw: 0, rot: 0, steer: 0, pitch: 0, roll: 0, heave: 0, brake: 0, hand: 0, frontWheel: 0, rearWheel: 0, rpm: 5200, driveLoad: 0.7, slip: 0, bodyWear: 0, tyres: 0, flags: 0, carId: 1, paint: 4, design: [1, 0, 1], life: 0 }, 25)

  assert.equal(world.peers.length, 2)
  const beforeP2 = world.peers[0].d
  const beforeP3 = world.peers[1].d
  for (let i = 0; i < 30; i++) world.step({}, 1 / 60)
  assert.ok(world.peers[0].d > beforeP2 + 10)
  assert.ok(world.peers[1].d > beforeP3 + 12)
})

