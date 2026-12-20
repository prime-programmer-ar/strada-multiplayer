# STRADA · Passo Sera — Enhanced Multiplayer Edition

An enhanced, self-hosted multiplayer and tuned-handling edition of **[STRADA · Passo Sera](https://github.com/Leonxlnx/Strada)** (MIT License).

Drive 24 km (14.9 mi) of continuous mountain road from **Lago di Sera** to the lighthouse at **Punta Stella** — solo, against AI traffic, in a road race, in a time trial, or with **up to 8 friends** (4 by default) over **Localhost, LAN/Wi-Fi, or the Internet** using an independent, lightweight Node.js WebSocket server.

---

## What's New in This Edition

- **Tuned Arcade-Realistic Vehicle Handling (`src/handling.js`)**:
  - Configurable per-vehicle profiles for **Corsa 6S**, **Falco R**, and **Strale 82** (`topSpeed`, `acceleration`, `brakingForce`, `steeringSensitivity`, `mass`, `grip`, `driftBehavior`, `highSpeedStability`, `suspensionStiffness`, `suspensionDamping`, `cameraSmoothness`).
  - Improved turn-in responsiveness, high-speed stability, progressive handbrake drifting with controllable recovery, smoother chase camera tracking, and automatic recovery if a car gets wedged sideways against a guardrail.
- **Self-Hosted Multi-Player Room System (`server/multiplayer.js`, `src/multiplayer.js`, `src/multiplayer-world.js`)**:
  - No private host pass or external service required.
  - Full **Multiplayer** menu: **Create Room**, **Join Room**, **Solo Drive**, **Multiplayer Settings**, **Back to Main Menu**.
  - Unique 6-character room codes, QR codes, shareable invitation links, Copy Room Code & Copy Invite Link buttons.
  - Connected players roster with Host badge, vehicle selection, Ready status, connection status, and live **Ping (ms)** indicator.
  - Supports **4 players per room by default** (configurable from **2 to 8**).
  - Real-time 20 Hz vehicle synchronization with client-side interpolation, dead-reckoning, server-side validation, automatic reconnection, and inactive room cleanup.
- **One-Click Windows Launchers**:
  - `setup.bat`, `start-server.bat`, `start-game.bat`, and `start-all.bat`.

---

## Required Software

- **Windows 10 / 11** (also works on macOS / Linux via npm commands)
- **Node.js 22+** (tested on Node.js 24.x) — [Download from nodejs.org](https://nodejs.org/)
- A modern desktop browser with **WebGL 2** enabled (Google Chrome, Microsoft Edge, or Firefox)

---

## Project Setup & Installation

### Option A: Windows Batch Script (Easiest)
Double-click **`setup.bat`** in the project folder. It verifies Node.js and installs all required dependencies.

### Option B: Command Line (PowerShell / Terminal)
```powershell
npm install
```

---

## How to Start the Game & Multiplayer Server

### Easiest Way (One Click)
Double-click **`start-all.bat`**.

This automatically:
1. Checks Node.js and dependencies.
2. Starts the self-hosted multiplayer WebSocket server on port `3001`.
3. Starts the game frontend on **`http://localhost:3000`** (with LAN access enabled).
4. Displays both your **Localhost URL** and your **LAN/Wi-Fi URL**.

### Starting Individually
- **Multiplayer Server only**: Double-click `start-server.bat` (or run `npm run server`).
- **Game Frontend only**: Double-click `start-game.bat` (or run `npm run dev`).
- **Single-Port Production Mode** (serves built `dist/` + WebSockets together on port 3000):
  ```powershell
  npm run build
  npm run start:prod
  ```

---

## How to Play Multiplayer

### Creating a Room (Host)
1. Open **`http://localhost:3000`** in your browser.
2. Press **`Esc`** to open the Pause menu and click **Multiplayer**.
3. Click **Create Room**.
4. In the room lobby, you can:
   - View your **6-character Room Code** and QR code.
   - Click **Copy Room Code** or **Copy Invite Link** to share with friends.
   - Choose **My Vehicle** (`Corsa 6S`, `Falco R`, or `Strale 82`).
   - Choose **Start Location** (any of the 6 Passo Sera regions), **Weather**, **Lighting**, and **Max Players (2–8)**.
   - Watch connected players join, pick their cars, mark Ready, and check their ping.
   - Click **Start Game** to launch everyone into the shared world with a synchronized countdown.
   - Click **Close Room** (or **Leave / Close room** in Pause) when finished.

### Joining a Room (Friends)
1. Open the host's **Invite Link** directly (e.g. `http://192.168.1.25:3000/?room=ABC123`) **OR** open the game URL, press **`Esc`** -> **Multiplayer** -> **Join Room**.
2. Enter your **Driver Name**, enter the **Room Code** (or paste the full invite link), and pick your **Vehicle**.
3. Click **Join Room**, then click **Mark Ready** in the lobby.
4. Once the host clicks **Start Game**, everyone spawns on a staggered starting grid in the same world.
5. You can press **`Esc`** -> **Regroup** at any time to teleport behind another driver, or **Leave room** to return to solo drive.

---

## Playing Over LAN (Same Wi-Fi / Local Network)

1. Start the game with **`start-all.bat`**.
2. Note the **LAN URL** printed in the console (and shown inside **Multiplayer -> Lobby / Settings**), for example:
   ```
   http://192.168.1.42:3000
   ```
3. Friends on the **same Wi-Fi or Ethernet network** open that exact URL in their browser.
4. If Windows Defender Firewall prompts you when Node.js starts, allow access on **Private networks**.
   - If friends cannot reach your LAN URL, allow inbound TCP port `3000` on Private networks in Windows Defender Firewall.
5. Because Vite proxies `/ws` and `/api` from port `3000` to the multiplayer server on `3001`, friends **only need access to port `3000`**.

---

## Playing Over the Internet (Friends on Different Networks)

> **Security Note:** `localhost` is never accessible from other computers, and this project **never** automatically exposes your PC to the public internet. Choose one of the safe, free/low-cost options below when you want to play with remote friends.

### Option 1: Tailscale (Recommended — Private & Free)
- Install [Tailscale](https://tailscale.com/) (free personal plan) on your PC and your friends' PCs.
- Start the game with `start-all.bat`.
- Share your Tailscale IP URL (e.g. `http://100.x.y.z:3000`) — encrypted peer-to-peer VPN with no port forwarding and no public exposure.

### Option 2: Cloudflare Quick Tunnel (Free, No Account Required)
- Install `cloudflared` (`winget install Cloudflare.cloudflared`).
- Start the game with `start-all.bat` (or `npm run build && npm run start:prod`).
- In a separate terminal, run:
  ```powershell
  cloudflared tunnel --url http://localhost:3000
  ```
- Cloudflare prints a temporary `https://....trycloudflare.com` URL. Share that link with friends — both the game and WebSockets (`wss://`) work automatically through the single HTTPS tunnel. Press `Ctrl+C` when done to close the tunnel immediately.

### Option 3: Optional Cloud Deployment
- Deploy this repository to any Node.js host (e.g. Render, Railway, Fly.io, or a small VPS):
  - **Build command:** `npm ci && npm run build`
  - **Start command:** `node server/multiplayer.js --serve-dist --port $PORT`

---

## Adjusting Vehicle Handling

All configurable vehicle handling parameters live in **[`src/handling.js`](src/handling.js)**:

```js
export const DEFAULT_HANDLING = [
  {
    id: 0,
    name: 'Corsa 6S',
    topSpeed: 305,            // Top speed (km/h)
    acceleration: 1.04,       // Engine torque / launch multiplier
    brakingForce: 1.05,       // Braking deceleration multiplier
    steeringSensitivity: 1.14,// Turn-in & counter-steer crispness
    mass: 1510,               // Vehicle mass (kg)
    grip: 1.03,               // Base tire grip multiplier
    driftBehavior: 0.74,      // 0.5 = grippy, 1.0 = playful drift angle
    highSpeedStability: 0.42, // Extra yaw damping above 120 km/h
    suspensionStiffness: 1.02,// Spring stiffness multiplier
    suspensionDamping: 1.08,  // Body roll/pitch settling multiplier
    cameraSmoothness: 1.0,    // Chase camera tracking smoothness
  },
  // ... Falco R (id: 1) and Strale 82 (id: 2)
]
```

Save `src/handling.js` and reload the browser (Vite applies changes immediately in dev mode).

---

## Configuring Maximum Players Per Room

The default player limit is **4 players per room** (configurable from **2 to 8**):

1. **In-Game UI**: Open **Esc -> Multiplayer -> Multiplayer Settings -> Default Max Players**, or adjust **Max Players** directly inside the room lobby as host.
2. **Environment Variable**: Set `MAX_PLAYERS` before running the server, e.g.:
   ```powershell
   $env:MAX_PLAYERS=6; npm run server
   ```
   Or edit `set MAX_PLAYERS=4` inside `start-all.bat` / `start-server.bat`.

---

## Controls

| Key | Action |
| --- | --- |
| `W` / `↑` | Accelerate |
| `S` / `↓` | Brake / Reverse (hold at stop) |
| `A` `D` / `←` `→` | Steer |
| `Space` | Handbrake / Drift |
| `Z` / `X` | Shift down / up (in Paddles mode) |
| `C` | Cycle camera (Chase, Wide, Hood, Bumper, Cockpit) |
| `Q` / `E` / `B` | Look left / right / behind |
| `R` | Recover & repair car |
| `V` | Toggle cruise control (solo free drive) |
| `M` / `N` | Mute audio / Next music track |
| `H` / `F` | Toggle HUD / Fullscreen |
| `P` | Photo mode |
| `Esc` | Pause / Multiplayer menu |

---

## Running Tests

```powershell
# Run all unit & multiplayer server integration tests
npm test

# Run two-browser end-to-end multiplayer verification (requires Chrome or Edge)
npm run build
node tools/check-multiplayer.mjs
```

---

## Troubleshooting

- **"Multiplayer server is offline"**: Make sure `start-all.bat` or `start-server.bat` is running in the background.
- **Friends on Wi-Fi cannot connect to the LAN URL**:
  - Verify both devices are on the same Wi-Fi network (not Guest Wi-Fi with AP isolation).
  - Allow Node.js / TCP port `3000` in Windows Defender Firewall for **Private** networks.
- **Game fails to load binary assets (`.bin`) on Windows**:
  - Download managers such as IDM can intercept `.bin` requests with `HTTP 204`. This edition includes an automatic `/api/asset` fallback in `src/asset.js` so assets load cleanly without disabling your download manager.
- **Low FPS on integrated laptop GPUs**:
  - Open **Esc -> Settings -> Video** and keep **Adaptive resolution** ON, set **Graphics** to **Auto** or **Low**, and set **Frame limit** to **60 FPS** (or **30 FPS** on battery).
- **Port 3000 or 3001 already in use**:
  - Close any previous `start-all.bat` / Node terminals, or set custom ports: `$env:PORT=3010; $env:MP_PORT=3011; npm run server`.

---

## Credits & License

- Original game **STRADA · Passo Sera** by **Leonxlnx** and Strada contributors — released under the **[MIT License](LICENSE)**.
- Third-party notices: [Three.js](THREE-LICENSE.txt), [QR Code Generator](QR-LICENSE.txt), and `ws` (MIT).
