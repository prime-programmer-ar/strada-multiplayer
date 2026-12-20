import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { paint, colours } from './motor.js'
import { designFor } from './livery.js'

const draco = new DRACOLoader()
draco.setDecoderPath('./draco/')
const gltfLoader = new GLTFLoader()
gltfLoader.setDRACOLoader(draco)

const templateCache = new Map()
const _box = new T.Box3()
const _size = new T.Vector3()
const _center = new T.Vector3()
const _invMat = new T.Matrix4()
const _localPt = new T.Vector3()
const _localNorm = new T.Vector3()
const _v = new T.Vector3()

export async function loadCustomGlb(url) {
  if (!templateCache.has(url)) {
    templateCache.set(
      url,
      new Promise((resolve, reject) => {
        gltfLoader.load(url, gltf => resolve(gltf.scene), undefined, reject)
      }).catch(err => {
        templateCache.delete(url)
        throw err
      })
    )
  }
  const tpl = await templateCache.get(url)
  return tpl.clone(true)
}

function collectPaintMaterials(root, pattern) {
  const found = []
  root.traverse(o => {
    if (!o.isMesh || !o.material) return
    const list = Array.isArray(o.material) ? o.material : [o.material]
    for (let i = 0; i < list.length; i++) {
      const m = list[i]
      if (!m) continue
      const cloned = m.clone()
      if (Array.isArray(o.material)) o.material[i] = cloned
      else o.material = cloned
      if (pattern && pattern.test(cloned.name || '')) {
        found.push(cloned)
      }
    }
  })
  return found
}

function enhancePbrMaterials(root, envMap, surfaceTag = 0.04) {
  const tagStr = surfaceTag.toFixed(3)
  const glassMaterials = []
  root.traverse(o => {
    if (!o.isMesh || !o.material) return
    const list = Array.isArray(o.material) ? o.material : [o.material]
    for (const m of list) {
      if (!m) continue
      if (envMap) {
        m.envMap = envMap
        m.envMapIntensity = m.metalness > 0.3 || m.clearcoat > 0.2 ? 1.85 : 1.15
      }
      for (const texKey of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
        if (m[texKey]) {
          m[texKey].anisotropy = 8
          m[texKey].needsUpdate = true
        }
      }
      const isGlass = ('transmission' in m && m.transmission > 0) || /glass|window|windscreen/i.test(m.name || '')
      if (isGlass) {
        if ('transmission' in m) m.transmission = 0
        m.transparent = true
        m.opacity = 0.36
        m.depthWrite = false
        m.color = new T.Color(0x101a22)
        m.roughness = 0.06
        m.metalness = 0.25
        if ('clearcoat' in m) m.clearcoat = 1.0
        m.blending = T.CustomBlending
        m.blendEquation = T.AddEquation
        m.blendSrc = T.SrcAlphaFactor
        m.blendDst = T.OneMinusSrcAlphaFactor
        m.blendEquationAlpha = T.AddEquation
        m.blendSrcAlpha = T.ZeroFactor
        m.blendDstAlpha = T.OneFactor
        glassMaterials.push(m)
      } else {
        m.customProgramCacheKey = () => 'strada-glb-tag-' + tagStr
        m.onBeforeCompile = shader => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <dithering_fragment>',
            `#include <dithering_fragment>\ngl_FragColor.a = ${tagStr};`
          )
        }
      }
      m.needsUpdate = true
    }
  })
  return glassMaterials
}

function buildSteeringPivot(shell, modelWrap) {
  shell.updateMatrixWorld(true)
  const matches = []
  modelWrap.traverse(o => {
    if (!o.isMesh) return
    const n = `${o.name || ''} ${o.parent?.name || ''}`
    if (/steering[\s_]?wheel/i.test(n)) matches.push(o)
  })
  if (!matches.length) return null
  const box = new T.Box3()
  for (const m of matches) {
    _box.setFromObject(m)
    if (!_box.isEmpty()) box.union(_box)
  }
  if (box.isEmpty()) return null
  const hub = new T.Vector3()
  box.getCenter(hub)
  const pivot = new T.Group()
  pivot.name = 'SteeringWheelPivot'
  pivot.position.copy(hub)
  shell.add(pivot)
  shell.updateMatrixWorld(true)
  for (const m of matches) pivot.attach(m)
  return { pivot, hub }
}

const WHEEL_NAME_RE = /wheel|tyre|tire|rim|alloy|disc|rotor|hub|spoke/i
const WHEEL_EXCLUDE_RE = /steer|caliper|arch|well|fender|liner|body|bumper|door|mirror|seat|dash|chassis|frame|spoiler|wing|exhaust|light|lamp/i

function buildWheelPivots(shell, modelWrap) {
  shell.updateMatrixWorld(true)
  const wheelMeshes = new Set()
  const clusters = [
    { key: 'FL', isFront: true, rideIdx: 0, meshes: [], box: new T.Box3() },
    { key: 'FR', isFront: true, rideIdx: 1, meshes: [], box: new T.Box3() },
    { key: 'RL', isFront: false, rideIdx: 2, meshes: [], box: new T.Box3() },
    { key: 'RR', isFront: false, rideIdx: 3, meshes: [], box: new T.Box3() },
  ]

  // Collect candidate meshes first (never mutate hierarchy while traversing)
  const allMeshes = []
  modelWrap.traverse(o => { if (o.isMesh && o.geometry) allMeshes.push(o) })

  for (const mesh of allMeshes) {
    const fullName = `${mesh.name || ''} ${mesh.parent?.name || ''} ${mesh.material?.name || ''}`
    if (WHEEL_EXCLUDE_RE.test(fullName)) continue

    _box.setFromObject(mesh)
    if (_box.isEmpty()) continue
    _box.getSize(_size)
    _box.getCenter(_center)

    // Skip giant combined meshes (e.g. a single mesh containing all 4 wheels or whole body)
    if (_size.x > 1.05 || _size.y > 0.98 || _size.z > 0.98) continue
    if (_center.y > 0.62 || _center.y < -0.05) continue
    if (Math.abs(_center.x) < 0.48 || Math.abs(_center.z) < 0.68) continue

    const nameMatch = WHEEL_NAME_RE.test(fullName)
    const compactRound = Math.abs(_size.y - _size.z) < 0.25 && _size.y > 0.25 && _size.x < _size.y * 0.85
    if (!nameMatch && !compactRound) continue

    const isFront = _center.z < 0
    const isRight = _center.x > 0
    const idx = (isFront ? 0 : 2) + (isRight ? 1 : 0)
    clusters[idx].meshes.push(mesh)
    clusters[idx].box.union(_box)
    wheelMeshes.add(mesh)
  }

  const pivots = []
  for (const c of clusters) {
    if (!c.meshes.length) continue
    const hub = new T.Vector3()
    c.box.getCenter(hub)

    const steerPivot = new T.Group()
    steerPivot.name = `WheelSteer_${c.key}`
    steerPivot.position.copy(hub)
    shell.add(steerPivot)

    const spinPivot = new T.Group()
    spinPivot.name = `WheelSpin_${c.key}`
    steerPivot.add(spinPivot)
    shell.updateMatrixWorld(true)

    for (const mesh of c.meshes) {
      spinPivot.attach(mesh)
    }
    pivots.push({
      key: c.key,
      isFront: c.isFront,
      rideIdx: c.rideIdx,
      baseY: hub.y,
      steerPivot,
      spinPivot,
    })
  }

  return { pivots, wheelMeshes }
}

export class CustomMotor extends T.Group {
  constructor(sceneRoot, carSpec, baseData, u, tint = carSpec.tint, surfaceTag = 0.04) {
    super()
    this.isCustom = true
    this.carSpec = carSpec
    this.data = {
      ...baseData,
      id: baseData.id,
      customId: carSpec.id,
      label: carSpec.name,
      lite: false,
      custom: true,
    }
    this.params = {
      paintRGB: { value: paint(tint) },
      coachFinish: { value: new T.Vector4(0, 0, 0, baseData.id) },
      brake: { value: 0 },
      lamps: { value: 0 },
      reverse: { value: 0 },
      playerPos: { value: new T.Vector3() },
      playerDir: { value: new T.Vector3(0, 0, -1) },
      odometer: { value: 0 },
      coatState: { value: new T.Vector4(0.85, 0.044, 0.044, 0.174) },
      sillState: { value: new T.Vector3(0.018, 0.018, 0) },
      surfaceTag: { value: surfaceTag },
    }

    this.shell = new T.Group()
    this.shell.name = carSpec.name
    this.add(this.shell)

    const modelWrap = new T.Group()
    modelWrap.add(sceneRoot)
    sceneRoot.updateMatrixWorld(true)

    const rawBox = new T.Box3().setFromObject(sceneRoot)
    const rawSize = new T.Vector3()
    rawBox.getSize(rawSize)

    if (rawSize.x > rawSize.z * 1.15) {
      sceneRoot.rotation.y += Math.PI / 2
    }
    if (carSpec.yawOffset) {
      sceneRoot.rotation.y += carSpec.yawOffset
    }
    modelWrap.updateMatrixWorld(true)

    const orientedBox = new T.Box3().setFromObject(modelWrap)
    const orientedSize = new T.Vector3()
    const orientedCenter = new T.Vector3()
    orientedBox.getSize(orientedSize)
    orientedBox.getCenter(orientedCenter)

    const targetLength = carSpec.targetLength || 4.55
    const longest = Math.max(orientedSize.z, 0.001)
    const scale = targetLength / longest
    modelWrap.scale.setScalar(scale)
    modelWrap.position.set(
      -orientedCenter.x * scale,
      -orientedBox.min.y * scale,
      -orientedCenter.z * scale
    )
    this.shell.add(modelWrap)

    this.paintMaterials = collectPaintMaterials(modelWrap, carSpec.paintPattern)
    this.glassMaterials = enhancePbrMaterials(modelWrap, u?.probe?.value, surfaceTag)

    // Build real 4-wheel rotating & steering pivots
    const { pivots, wheelMeshes } = buildWheelPivots(this.shell, modelWrap)
    this.wheelPivots = pivots
    this.customWheels = pivots

    // Build real steering wheel pivot & driver eye position inside the GLB cabin
    const steering = buildSteeringPivot(this.shell, modelWrap)
    this.steeringPivot = steering?.pivot || null
    const eyeArr = carSpec.cockpitEye
    if (eyeArr) {
      this.driverEye = new T.Vector3(eyeArr[0], eyeArr[1], eyeArr[2])
    } else if (steering?.hub) {
      this.driverEye = new T.Vector3(steering.hub.x, steering.hub.y + 0.16, steering.hub.z + 0.42)
    } else {
      this.driverEye = new T.Vector3(-0.35, 1.04, 0.16)
    }

    // Soft interior fill light for crisp real-cabin visibility in Cockpit view
    this.cabinLight = new T.PointLight(0xfff4e0, 0, 2.8)
    this.cabinLight.position.set(0, this.driverEye.y + 0.12, this.driverEye.z - 0.15)
    this.shell.add(this.cabinLight)
    this.insideView = false

    // Track deformable body meshes for real impact denting + clean repair
    this.bodyMeshes = []
    this.damagedMeshes = new Set()
    modelWrap.traverse(o => {
      if (o.isMesh && o.geometry?.attributes?.position && !wheelMeshes.has(o)) {
        this.bodyMeshes.push(o)
      }
    })

    // Provide 4 dummy rim pivots for ContactTrails wheel queries
    this.rims = []
    for (const z of [baseData.rear, baseData.front]) {
      for (const s of [-1, 1]) {
        const r = z > 0 ? baseData.radius : baseData.frontRadius
        const dummy = new T.Object3D()
        dummy.position.set(s * baseData.offset, r, z)
        dummy.userData.radius = r
        dummy.userData.rideOffset = 0
        dummy.userData.hubShift = 0
        this.rims.push(dummy)
        this.add(dummy)
      }
    }

    this.setPaint(tint)
  }

  applyImpact(hit) {
    if (!hit || !hit.point || !hit.normal || hit.deltaV < 1.2) return
    const strength = Math.min(0.24, Math.max(0.018, (hit.deltaV - 1.0) * 0.015))
    const radius = Math.min(1.05, 0.52 + hit.deltaV * 0.032)
    const radiusSq = radius * radius

    // Impact point & normal in shell local space (+X right, +Y up, +Z rear)
    const hitPt = new T.Vector3(hit.point[0], Math.max(0.32, hit.point[1]), hit.point[2])
    const hitNorm = new T.Vector3(hit.normal[0], hit.normal[1] || 0, hit.normal[2]).normalize()
    this.shell.updateMatrixWorld(true)
    const shellWorld = this.shell.matrixWorld
    const worldPt = hitPt.clone().applyMatrix4(shellWorld)
    const worldNorm = hitNorm.clone().transformDirection(shellWorld)

    for (const mesh of this.bodyMeshes) {
      const geo = mesh.geometry
      const posAttr = geo.attributes.position
      if (!posAttr || posAttr.count > 120000) continue

      _invMat.copy(mesh.matrixWorld).invert()
      _localPt.copy(worldPt).applyMatrix4(_invMat)
      _localNorm.copy(worldNorm).transformDirection(_invMat).normalize()

      // Quick bounding-sphere reject in local space
      if (!geo.boundingSphere) geo.computeBoundingSphere()
      const localScale = mesh.getWorldScale(_size)
      const invScale = 1 / Math.max(0.001, (localScale.x + localScale.y + localScale.z) / 3)
      const localRadius = radius * invScale
      const localRadiusSq = localRadius * localRadius
      if (geo.boundingSphere.center.distanceTo(_localPt) > geo.boundingSphere.radius + localRadius) {
        continue
      }

      // Clone geometry lazily on first dent so the shared GLB cache stays pristine
      if (!mesh.userData.origPos) {
        mesh.geometry = geo.clone()
        mesh.userData.origPos = new Float32Array(mesh.geometry.attributes.position.array)
      }
      const attr = mesh.geometry.attributes.position
      const arr = attr.array
      const localStrength = strength * invScale
      let touched = false

      for (let i = 0; i < attr.count; i++) {
        const idx = i * 3
        const dx = arr[idx] - _localPt.x
        const dy = arr[idx + 1] - _localPt.y
        const dz = arr[idx + 2] - _localPt.z
        const d2 = dx * dx + dy * dy + dz * dz
        if (d2 >= localRadiusSq) continue
        const falloff = 1 - Math.sqrt(d2) / localRadius
        const crush = falloff * falloff * localStrength
        // Push inward along opposite of outward contact normal + subtle buckle ripple
        const buckle = Math.sin(dx * 14 + dz * 14) * crush * 0.12
        arr[idx] -= _localNorm.x * crush + buckle
        arr[idx + 1] -= _localNorm.y * crush - crush * 0.08
        arr[idx + 2] -= _localNorm.z * crush + buckle
        touched = true
      }

      if (touched) {
        attr.needsUpdate = true
        mesh.geometry.computeVertexNormals()
        this.damagedMeshes.add(mesh)
      }
    }
  }

  repair() {
    for (const mesh of this.damagedMeshes) {
      if (!mesh.userData.origPos) continue
      const attr = mesh.geometry.attributes.position
      attr.array.set(mesh.userData.origPos)
      attr.needsUpdate = true
      mesh.geometry.computeVertexNormals()
    }
    this.damagedMeshes.clear()
  }

  setPaint(tint) {
    this.params.paintRGB.value.copy(paint(tint))
    this.partnerTint = undefined
    const hex = typeof tint === 'string' ? tint : colours[tint]?.[1]
    if (!hex || !this.paintMaterials.length) return
    const col = new T.Color(hex)
    for (const m of this.paintMaterials) {
      if (m.color) m.color.copy(col)
      if ('metalness' in m) m.metalness = Math.max(m.metalness ?? 0, 0.35)
      if ('roughness' in m) m.roughness = Math.min(m.roughness ?? 0.5, 0.28)
      if ('clearcoat' in m) m.clearcoat = Math.max(m.clearcoat ?? 0, 0.85)
    }
  }

  setDesign(order) {
    const [livery, clearcoat, rims] = designFor(order)
    this.params.coachFinish.value.set(livery, clearcoat, rims, this.data.id)
    for (const m of this.paintMaterials) {
      if ('roughness' in m) m.roughness = clearcoat === 1 ? 0.48 : 0.22
      if ('clearcoat' in m) m.clearcoat = clearcoat === 1 ? 0.15 : 0.92
    }
  }

  updateAero() {}

  poseTraffic(t, lamps, shutter = false) {
    if (t.remote && t.tint !== this.partnerTint) {
      this.setPaint(t.tint)
      this.partnerTint = t.tint
    }
    const rear = t.rearWheel == null ? (t.travel || 0) / this.data.radius : t.rearWheel
    const front = t.frontWheel == null ? (t.travel || 0) / this.data.frontRadius : t.frontWheel
    this.pose(
      rear, t.steer || 0, t.pitch || 0, t.roll || 0, t.heave || 0,
      t.brakeLight ?? t.brake ?? 0, lamps, t.reverseLight, front, t.visualRide ?? t.ride, shutter ? t : null
    )
  }

  setInsideView(isInside) {
    if (this.insideView === isInside) return
    this.insideView = isInside
    for (const m of this.glassMaterials) {
      m.opacity = isInside ? 0.08 : 0.36
      m.side = isInside ? T.FrontSide : T.DoubleSide
    }
    if (this.cabinLight) {
      this.cabinLight.intensity = isInside ? 1.4 : 0
    }
  }

  pose(rollRad, steer, pitch, roll, heave, brake, light, reverse = 0, frontRad = rollRad, ride = null) {
    this.params.brake.value = brake || 0
    this.params.lamps.value = light || 0
    this.params.reverse.value = reverse || 0
    this.shell.position.y = heave || 0
    this.shell.rotation.set(pitch || 0, 0, roll || 0)
    if (this.steeringPivot) {
      this.steeringPivot.rotation.z = -(steer || 0) * 6.5
    }
    for (const w of this.wheelPivots) {
      const travel = ride?.wheels?.[w.rideIdx]?.travel || 0
      w.steerPivot.position.y = w.baseY + travel
      w.steerPivot.rotation.y = w.isFront ? -(steer || 0) : 0
      w.spinPivot.rotation.x = w.isFront ? -(frontRad || 0) : -(rollRad || 0)
    }
  }
}
