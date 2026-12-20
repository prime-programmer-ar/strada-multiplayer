import { clamp, curve, LENGTH } from './route.js'
import { designFor } from './livery.js'

const { abs, round, sin, cos, min, max, exp, PI } = Math
const TAU = 2 * PI
const wrap = x => x - TAU * round(x / TAU)
const q = x => round(x * 1000) / 1000
const smoothFields = ['speed', 'sideVel', 'rot', 'steer', 'pitch', 'roll', 'heave']

function advance(p, dt) {
  const dx = cos(p.yaw) * p.speed - sin(p.yaw) * p.sideVel
  const dy = sin(p.yaw) * p.speed + cos(p.yaw) * p.sideVel
  const k = curve(p.d)
  const deltaD = dx * dt / max(0.75, 1 - k * p.l)
  p.d = clamp(p.d + deltaD, 0, LENGTH)
  p.l = clamp(p.l + dy * dt, -4.7, 4.7)
  p.yaw = wrap(p.yaw + p.rot * dt - k * deltaD)
}

function createRemoteCar(peerId, seat, name) {
  return {
    remote: true,
    peerId,
    seat,
    name: name || `Driver ${seat + 1}`,
    active: false,
    id: 0,
    tint: 0,
    design: designFor(),
    sign: 1,
    d: 0,
    l: seat % 2 === 0 ? -1.68 : 1.68,
    speed: 0,
    sideVel: 0,
    yaw: 0,
    rot: 0,
    delay: 0,
    steer: 0,
    brake: 0,
    brakeLight: 0,
    reverseLight: 0,
    travel: 0,
    frontWheel: 0,
    rearWheel: 0,
    roll: 0,
    pitch: 0,
    heave: 0,
    rpm: 950,
    driveLoad: 0,
    hand: 0,
    slip: 0,
    bodyWear: 0,
    tyres: 0,
    tyreDamage: [0, 0, 0, 0],
    engineDamage: 0,
    repairs: 0,
    time: 0,
    paused: false,
    wrecked: false,
    finished: false,
  }
}

export function gridSlot(baseD, seat) {
  const row = Math.floor(seat / 2)
  const lane = seat % 2 === 0 ? -1.68 : 1.68
  const d = clamp(baseD - row * 7.5, 0, LENGTH - 10)
  return { d, l: lane }
}

// Manages N remote player vehicles with client-side interpolation and
// velocity-based dead-reckoning for smooth 60-144 Hz rendering over 20 Hz updates.
export class MultiplayerWorld {
  constructor(seat, isHost) {
    this.seat = seat
    this.host = Boolean(isHost)
    this.life = 0
    this.safe = 1.05
    this.suspended = false
    this.entries = new Map()
  }

  get peers() {
    const out = []
    for (const entry of this.entries.values()) {
      out.push(entry.car)
    }
    return out
  }

  // Backwards-compatible single-peer accessor (returns closest or first active peer)
  get peer() {
    for (const entry of this.entries.values()) {
      if (entry.car.active) return entry.car
    }
    const first = this.entries.values().next().value
    return first ? first.car : createRemoteCar('none', 1, 'Driver')
  }

  get hasAnyTarget() {
    for (const entry of this.entries.values()) {
      if (entry.target) return true
    }
    return false
  }

  get solid() {
    return !this.suspended && this.safe <= 0
  }

  resetCar() {
    this.life++
    this.safe = 1.05
  }

  syncRoster(players, selfId) {
    const validIds = new Set()
    for (const p of players) {
      if (p.id === selfId) continue
      validIds.add(p.id)
      const existing = this.entries.get(p.id)
      if (existing) {
        existing.car.name = p.name
        existing.car.seat = p.seat
        if (!existing.target) {
          existing.car.id = p.carId
          existing.car.tint = p.paint
          existing.car.design = designFor(p.design)
        }
      } else {
        const car = createRemoteCar(p.id, p.seat, p.name)
        car.id = p.carId
        car.tint = p.paint
        car.design = designFor(p.design)
        this.entries.set(p.id, { car, target: null, age: Infinity, lastStamp: 0 })
      }
    }
    for (const id of this.entries.keys()) {
      if (!validIds.has(id)) {
        const entry = this.entries.get(id)
        if (entry) entry.car.active = false
        this.entries.delete(id)
      }
    }
  }

  removePeer(playerId) {
    const entry = this.entries.get(playerId)
    if (entry) {
      entry.car.active = false
      this.entries.delete(playerId)
    }
  }

  buildSnapshot(s, prefs, paused) {
    const id = s.carId
    const flags =
      (paused ? 1 : 0) |
      (s.wrecked ? 2 : 0) |
      (s.finished ? 4 : 0) |
      (s.reverseLight ? 8 : 0) |
      (this.safe > 0 ? 16 : 0)
    return {
      stamp: Date.now(),
      carId: id,
      paint: prefs.paints[id],
      design: prefs.designs[id],
      d: q(s.d),
      l: q(s.l),
      speed: q(s.vel),
      sideVel: q(s.sideVel),
      yaw: q(wrap(s.yaw)),
      rot: q(s.rot),
      steer: q(s.steer),
      pitch: q(s.pitch),
      roll: q(s.roll),
      heave: q(s.heave),
      brake: q(s.brakeLight || 0),
      hand: q(s.hand || 0),
      frontWheel: q(wrap(s.frontWheel)),
      rearWheel: q(wrap(s.rearWheel)),
      rpm: round(clamp(s.rpm || 0, 0, 15000)),
      driveLoad: q(clamp(s.driveLoad || 0, 0, 1)),
      slip: q(clamp(s.slip || 0, 0, 1)),
      bodyWear: q(clamp(s.bodyWear || 0, 0, 1)),
      tyres: s.ride?.burstMask || 0,
      flags,
      life: this.life,
    }
  }

  receivePeerState(playerId, seat, name, data, latencyMs = 30) {
    if (!data) return false
    let entry = this.entries.get(playerId)
    if (!entry) {
      entry = {
        car: createRemoteCar(playerId, seat, name),
        target: null,
        age: Infinity,
        lastStamp: 0,
      }
      this.entries.set(playerId, entry)
    }
    if (data.stamp && data.stamp < entry.lastStamp - 500) return false
    entry.lastStamp = data.stamp || Date.now()

    const age = clamp(latencyMs / 2000, 0, 0.25)
    const p = {
      ...data,
      design: designFor(data.design),
      paused: !!(data.flags & 1),
      wrecked: !!(data.flags & 2),
      finished: !!(data.flags & 4),
      reverseLight: data.flags & 8 ? 1 : 0,
      recovering: !!(data.flags & 16),
    }

    const was = entry.target
    const replace = !was || was.carId !== p.carId
    const reset = replace || was.life !== p.life
    const t = entry.car
    t.name = name || t.name
    t.seat = seat

    // Extrapolate target forward by estimated one-way latency
    if (!p.paused && !p.finished) {
      advance(p, min(0.18, age))
    }

    // Snap immediately on first packet, teleport/recovery, or large divergence
    if (reset || entry.age > 1.4 || abs(t.d - p.d) > 12 || abs(t.l - p.l) > 4.5 || p.paused || p.finished) {
      for (const key of [...smoothFields, 'd', 'l', 'yaw']) t[key] = p[key]
      if (reset) {
        t.repairs++
        t.engineDamage = 0
        t.tyreDamage.fill(0)
        t.time = 0
      }
    }

    entry.age = 0
    entry.target = p
    t.active = true
    t.id = p.carId
    t.tint = p.paint
    t.design = p.design
    t.frontWheel = p.frontWheel
    t.rearWheel = p.rearWheel
    t.brakeLight = t.brake = p.brake
    t.reverseLight = p.reverseLight
    t.rpm = p.rpm
    t.driveLoad = p.driveLoad
    t.hand = p.hand
    t.slip = p.slip
    t.paused = p.paused
    t.wrecked = p.wrecked
    t.finished = p.finished
    t.tyres = p.tyres
    t.bodyWear = p.bodyWear
    for (let i = 0; i < 4; i++) {
      t.tyreDamage[i] = p.tyres & (1 << i) ? 1 : 0
    }
    return true
  }

  step(s, dt) {
    if (!dt) return
    this.safe = max(0, this.safe - dt)
    for (const entry of this.entries.values()) {
      const t = entry.car
      const p = entry.target
      entry.age += dt
      if (!p) continue
      t.time += dt
      if (entry.age > 3.0) {
        t.active = false
        continue
      }
      if (entry.age > 0.65 || p.paused || p.finished) continue
      advance(t, dt)
      advance(p, dt)
      const a = 1 - exp(-dt * (entry.age < 0.14 ? 22 : 12))
      for (const key of smoothFields) t[key] += (p[key] - t[key]) * a
      t.d += (p.d - t.d) * a
      t.l += (p.l - t.l) * a
      t.yaw = wrap(t.yaw + wrap(p.yaw - t.yaw) * a)
      t.frontWheel += dt * t.speed / 0.343
      t.rearWheel += dt * t.speed / 0.351
    }
  }
}

