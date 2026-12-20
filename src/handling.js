// Configurable per-vehicle handling profiles for Strada (8 cars).
// Edit these values (or override via setHandlingProfile) to tune each car's
// arcade-realistic driving feel without touching the core solver.
//
// Parameters:
// - topSpeed: Maximum speed in km/h
// - acceleration: Drive torque / launch response multiplier (1.0 = stock)
// - brakingForce: Service & handbrake deceleration multiplier (1.0 = stock)
// - steeringSensitivity: Turn-in and counter-steer responsiveness (1.0 = stock)
// - mass: Vehicle curb mass in kg
// - grip: Base tire grip multiplier (1.0 = stock)
// - driftBehavior: Controlled slide & counter-steer balance (0.5 = grippy, 1.0 = playful)
// - highSpeedStability: Extra yaw damping at highway/pass speeds (0.0..1.0)
// - suspensionStiffness: Spring resonance multiplier (1.0 = stock)
// - suspensionDamping: Body roll/pitch settling multiplier (1.0 = stock)
// - cameraSmoothness: Chase camera tracking smoothness (0.5..1.5)

export const DEFAULT_HANDLING = [
  {
    id: 0,
    name: 'Corsa 6S',
    topSpeed: 305,
    acceleration: 1.04,
    brakingForce: 1.02,
    steeringSensitivity: 1.18,
    mass: 1510,
    grip: 1.04,
    driftBehavior: 0.76,
    highSpeedStability: 0.45,
    suspensionStiffness: 1.05,
    suspensionDamping: 1.08,
    cameraSmoothness: 1.0,
  },
  {
    id: 1,
    name: 'Falco R',
    topSpeed: 335,
    acceleration: 1.05,
    brakingForce: 1.06,
    steeringSensitivity: 1.18,
    mass: 1430,
    grip: 1.05,
    driftBehavior: 0.68,
    highSpeedStability: 0.54,
    suspensionStiffness: 1.06,
    suspensionDamping: 1.12,
    cameraSmoothness: 1.05,
  },
  {
    id: 2,
    name: 'Strale 82',
    topSpeed: 278,
    acceleration: 1.04,
    brakingForce: 1.04,
    steeringSensitivity: 1.16,
    mass: 1150,
    grip: 1.04,
    driftBehavior: 0.90,
    highSpeedStability: 0.38,
    suspensionStiffness: 0.98,
    suspensionDamping: 1.06,
    cameraSmoothness: 0.95,
  },
  {
    id: 3,
    name: 'BMW M5 Competition',
    topSpeed: 305,
    acceleration: 1.08,
    brakingForce: 1.12,
    steeringSensitivity: 1.24,
    mass: 1865,
    grip: 1.10,
    driftBehavior: 0.86,
    highSpeedStability: 0.54,
    suspensionStiffness: 1.08,
    suspensionDamping: 1.12,
    cameraSmoothness: 1.0,
  },
  {
    id: 4,
    name: 'Mercedes-AMG GT R',
    topSpeed: 318,
    acceleration: 1.10,
    brakingForce: 1.15,
    steeringSensitivity: 1.26,
    mass: 1630,
    grip: 1.12,
    driftBehavior: 0.82,
    highSpeedStability: 0.58,
    suspensionStiffness: 1.10,
    suspensionDamping: 1.14,
    cameraSmoothness: 1.02,
  },
  {
    id: 5,
    name: 'Porsche 911 Carrera 4S',
    topSpeed: 306,
    acceleration: 1.10,
    brakingForce: 1.16,
    steeringSensitivity: 1.28,
    mass: 1565,
    grip: 1.15,
    driftBehavior: 0.74,
    highSpeedStability: 0.60,
    suspensionStiffness: 1.10,
    suspensionDamping: 1.14,
    cameraSmoothness: 1.0,
  },
  {
    id: 6,
    name: 'Classic Vintage Racer',
    topSpeed: 255,
    acceleration: 1.08,
    brakingForce: 1.08,
    steeringSensitivity: 1.22,
    mass: 1120,
    grip: 1.08,
    driftBehavior: 0.92,
    highSpeedStability: 0.44,
    suspensionStiffness: 1.00,
    suspensionDamping: 1.10,
    cameraSmoothness: 0.96,
  },
  {
    id: 7,
    name: 'Ferrari LaFerrari',
    topSpeed: 352,
    acceleration: 1.04,
    brakingForce: 1.22,
    steeringSensitivity: 1.30,
    mass: 1495,
    grip: 1.16,
    driftBehavior: 0.64,
    highSpeedStability: 0.72,
    suspensionStiffness: 1.18,
    suspensionDamping: 1.20,
    cameraSmoothness: 1.08,
  },
  {
    id: 8,
    name: 'Bugatti Chiron',
    topSpeed: 420,
    acceleration: 0.94,
    brakingForce: 1.26,
    steeringSensitivity: 1.24,
    mass: 1995,
    grip: 1.18,
    driftBehavior: 0.58,
    highSpeedStability: 0.80,
    suspensionStiffness: 1.20,
    suspensionDamping: 1.22,
    cameraSmoothness: 1.10,
  },
  {
    id: 9,
    name: 'Lamborghini Aventador SVJ',
    topSpeed: 350,
    acceleration: 1.04,
    brakingForce: 1.20,
    steeringSensitivity: 1.28,
    mass: 1525,
    grip: 1.15,
    driftBehavior: 0.68,
    highSpeedStability: 0.68,
    suspensionStiffness: 1.16,
    suspensionDamping: 1.18,
    cameraSmoothness: 1.06,
  },
]

export const handlingProfiles = DEFAULT_HANDLING.map(p => ({ ...p }))

export function getHandling(carId) {
  return handlingProfiles[carId] || handlingProfiles[0]
}

export function setHandlingProfile(carId, patch) {
  const profile = handlingProfiles[carId]
  if (!profile || !patch || typeof patch !== 'object') return profile
  for (const key of Object.keys(DEFAULT_HANDLING[0])) {
    if (key === 'id' || key === 'name') continue
    if (typeof patch[key] === 'number' && Number.isFinite(patch[key])) {
      profile[key] = patch[key]
    }
  }
  return profile
}

export function resetHandlingProfiles() {
  for (let i = 0; i < DEFAULT_HANDLING.length; i++) {
    Object.assign(handlingProfiles[i], DEFAULT_HANDLING[i])
  }
}
