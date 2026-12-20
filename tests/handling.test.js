import test from 'node:test'
import assert from 'node:assert/strict'
import { Drive, TICK } from '../src/drive.js'
import { getHandling, setHandlingProfile, resetHandlingProfiles } from '../src/handling.js'

const { abs, max } = Math

function advance(s, seconds, inputs = {}) {
  for (let i = 0; i < Math.round(seconds / TICK); i++) s.tick(inputs)
}

test('Per-vehicle handling profiles are configurable and resettable', () => {
  resetHandlingProfiles()
  const stock = { ...getHandling(0) }
  assert.equal(stock.topSpeed, 305)
  assert.ok(stock.steeringSensitivity > 1)

  setHandlingProfile(0, { topSpeed: 320, acceleration: 1.25, grip: 1.15 })
  const tuned = getHandling(0)
  assert.equal(tuned.topSpeed, 320)
  assert.equal(tuned.acceleration, 1.25)
  assert.equal(tuned.grip, 1.15)

  // Verify tuned acceleration launches faster than stock
  const sTuned = new Drive()
  sTuned.trafficEnabled = false
  sTuned.reset(0)
  advance(sTuned, 2.5, { throttle: 1 })
  const tunedSpeed = sTuned.kmh

  resetHandlingProfiles()
  assert.equal(getHandling(0).topSpeed, 305)
  const sStock = new Drive()
  sStock.trafficEnabled = false
  sStock.reset(0)
  advance(sStock, 2.5, { throttle: 1 })
  assert.ok(tunedSpeed > sStock.kmh + 3, `Expected tuned (${tunedSpeed}) > stock (${sStock.kmh})`)
})

test('High-speed stability keeps vehicles composed at 220+ km/h', () => {
  resetHandlingProfiles()
  const s = new Drive()
  s.trafficEnabled = false
  s.assist = 'sport'
  s.wetness = 0
  s.select(1) // Falco R
  s.reset(98)
  s.vel = 64 // ~230 km/h
  s.rpm = s.setRatio(true)
  s.started = true
  // Brief steering perturbation then release
  advance(s, 0.15, { throttle: 0.7, turn: 0.35 })
  advance(s, 1.5, { throttle: 0.7, turn: 0 })
  assert.ok(abs(s.rot) < 0.45, `Yaw rate should settle cleanly at high speed, got ${s.rot}`)
  assert.ok(abs(s.slide) < 0.1, `Slide angle should damp out, got ${s.slide}`)
})

test('Stuck sideways vehicle automatically recovers after sustained throttle', () => {
  resetHandlingProfiles()
  const events = []
  const s = new Drive((type, data) => events.push({ type, data }))
  s.trafficEnabled = false
  s.reset(200)
  s.started = true
  s.l = 3.25 // nose pinned against right guardrail
  s.yaw = 1.45 // wedged sideways
  s.vel = 0
  s.sideVel = 0
  advance(s, 2.6, { throttle: 0.8 })
  assert.ok(events.some(e => e.type === 'recover'), 'Expected automatic recovery event when wedged sideways')
  assert.ok(abs(s.yaw) < 0.3, `Expected yaw to be straightened after recovery, got ${s.yaw}`)
})
