import * as T from 'three'
import { roadPoint, heading, grade, bank, LENGTH } from './route.js'

function makeBannerTexture() {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 192
  const ctx = c.getContext('2d')

  // Dark carbon background
  ctx.fillStyle = '#0d1217'
  ctx.fillRect(0, 0, c.width, c.height)

  // Checkered flag bands on left & right ends
  const sq = 24
  for (let row = 0; row < c.height / sq; row++) {
    for (let col = 0; col < 6; col++) {
      const dark = (row + col) % 2 === 0
      ctx.fillStyle = dark ? '#11161c' : '#f4f6f8'
      ctx.fillRect(col * sq, row * sq, sq, sq)
      ctx.fillRect(c.width - (col + 1) * sq, row * sq, sq, sq)
    }
  }

  // Gold accent rails top & bottom
  ctx.fillStyle = '#ffbe38'
  ctx.fillRect(0, 0, c.width, 10)
  ctx.fillRect(0, c.height - 10, c.width, 10)

  // Crisp FINISH lettering
  ctx.fillStyle = '#ffffff'
  ctx.font = '700 104px Bahnschrift, "Segoe UI", Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('FINISH', c.width / 2, c.height / 2 + 4)

  const tex = new T.CanvasTexture(c)
  tex.anisotropy = 8
  tex.colorSpace = T.SRGBColorSpace
  return tex
}

function makeCheckeredRoadTexture() {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 128
  const ctx = c.getContext('2d')
  const cols = 16
  const rows = 4
  const w = c.width / cols
  const h = c.height / rows
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      ctx.fillStyle = (r + col) % 2 === 0 ? '#f6f7f8' : '#121519'
      ctx.fillRect(col * w, r * h, w, h)
    }
  }
  const tex = new T.CanvasTexture(c)
  tex.anisotropy = 8
  tex.colorSpace = T.SRGBColorSpace
  return tex
}

export class FinishGate {
  constructor(scene) {
    this.root = new T.Group()
    this.root.name = 'FinishGate'
    this.root.visible = false
    this.placedD = -1

    const pillarMat = new T.MeshStandardMaterial({ color: 0x1c2228, roughness: 0.45, metalness: 0.7 })
    const goldMat = new T.MeshBasicMaterial({ color: 0xffc645 })
    const bannerTex = makeBannerTexture()
    const bannerMat = new T.MeshBasicMaterial({ map: bannerTex, side: T.DoubleSide })

    // Twin side towers
    const pillarGeo = new T.BoxGeometry(0.45, 6.2, 0.55)
    for (const side of [-1, 1]) {
      const p = new T.Mesh(pillarGeo, pillarMat)
      p.position.set(side * 4.55, 3.1, 0)
      this.root.add(p)

      const beacon = new T.Mesh(new T.BoxGeometry(0.5, 0.35, 0.6), goldMat)
      beacon.position.set(side * 4.55, 6.35, 0)
      this.root.add(beacon)
    }

    // Overhead gantry banner
    const board = new T.Mesh(new T.BoxGeometry(9.6, 1.55, 0.38), [
      pillarMat, pillarMat, pillarMat, pillarMat, bannerMat, bannerMat,
    ])
    board.position.set(0, 5.45, 0)
    this.root.add(board)

    // Painted checkered finish line across asphalt
    const stripMat = new T.MeshBasicMaterial({
      map: makeCheckeredRoadTexture(),
      transparent: true,
      opacity: 0.92,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    })
    const strip = new T.Mesh(new T.PlaneGeometry(8.4, 2.2), stripMat)
    strip.rotation.x = -Math.PI / 2
    strip.position.set(0, 0.04, 0)
    this.root.add(strip)

    // 3D Victory Confetti particle burst
    this.confettiCount = 240
    this.confettiActive = false
    this.confettiAge = 0
    this.confettiVel = new Float32Array(this.confettiCount * 3)
    const pos = new Float32Array(this.confettiCount * 3)
    const col = new Float32Array(this.confettiCount * 3)
    const palette = [
      new T.Color(0xffbe38),
      new T.Color(0xffffff),
      new T.Color(0xff4238),
      new T.Color(0x38a6ff),
      new T.Color(0x47d17a),
    ]
    for (let i = 0; i < this.confettiCount; i++) {
      const c = palette[i % palette.length]
      col[i * 3] = c.r
      col[i * 3 + 1] = c.g
      col[i * 3 + 2] = c.b
    }
    const confettiGeo = new T.BufferGeometry()
    confettiGeo.setAttribute('position', new T.BufferAttribute(pos, 3))
    confettiGeo.setAttribute('color', new T.BufferAttribute(col, 3))
    const confettiMat = new T.PointsMaterial({
      size: 0.28,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    })
    this.confetti = new T.Points(confettiGeo, confettiMat)
    this.confetti.visible = false
    this.confetti.frustumCulled = false
    scene.add(this.root, this.confetti)
  }

  triggerCelebration(originPos) {
    this.confettiActive = true
    this.confettiAge = 0
    this.confetti.visible = true
    const pos = this.confetti.geometry.attributes.position.array
    for (let i = 0; i < this.confettiCount; i++) {
      const spreadX = (Math.random() - 0.5) * 6.5
      const spreadZ = (Math.random() - 0.5) * 4.5
      pos[i * 3] = originPos.x + spreadX
      pos[i * 3 + 1] = originPos.y + 1.5 + Math.random() * 2.5
      pos[i * 3 + 2] = originPos.z + spreadZ
      this.confettiVel[i * 3] = (Math.random() - 0.5) * 7.5
      this.confettiVel[i * 3 + 1] = 4.5 + Math.random() * 7.5
      this.confettiVel[i * 3 + 2] = (Math.random() - 0.5) * 7.5
    }
    this.confetti.geometry.attributes.position.needsUpdate = true
  }

  resetCelebration() {
    this.confettiActive = false
    this.confetti.visible = false
  }

  update(s, dt = 1 / 60) {
    const showGate = !s.freeRoam && s.finishDistance > 0 && s.finishDistance <= LENGTH && (s.pair || s.competing || s.racing)
    this.root.visible = Boolean(showGate)
    if (showGate && this.placedD !== s.finishDistance) {
      this.placedD = s.finishDistance
      const d = Math.min(LENGTH, s.finishDistance)
      this.root.position.copy(roadPoint(d, 0, 0))
      this.root.rotation.set(Math.atan(grade(d)), -heading(d), Math.atan(bank(d)), 'YXZ')
      this.root.updateMatrixWorld(true)
    }

    if (this.confettiActive) {
      const step = Math.min(0.05, Math.max(0.008, dt))
      this.confettiAge += step
      const pos = this.confetti.geometry.attributes.position.array
      for (let i = 0; i < this.confettiCount; i++) {
        this.confettiVel[i * 3 + 1] -= 5.4 * step // gentle floaty gravity
        this.confettiVel[i * 3] *= 0.985
        this.confettiVel[i * 3 + 2] *= 0.985
        pos[i * 3] += this.confettiVel[i * 3] * step
        pos[i * 3 + 1] += this.confettiVel[i * 3 + 1] * step
        pos[i * 3 + 2] += this.confettiVel[i * 3 + 2] * step
      }
      this.confetti.geometry.attributes.position.needsUpdate = true
      this.confetti.material.opacity = Math.max(0, 1 - Math.max(0, this.confettiAge - 4) * 0.35)
      if (this.confettiAge > 7) {
        this.confettiActive = false
        this.confetti.visible = false
      }
    }
  }
}

