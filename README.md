# N.E.T.R.A. MK-IV — Autonomous Rover Mission Control

**N.E.T.R.A.** (*Networked Exploration & Telemetry Rover Architecture*) is a standalone, zero-dependency **HTML5 / CSS3 / Vanilla JavaScript** planetary rover simulator and real-time mission control interface. It combines a realistic 6-wheel rocker-bogie rover visualization, live first-person MastCam-Z optical feed, LiDAR terrain mapping, dual working address systems (network endpoint bridge + spatial coordinate navigation), and multi-modal rover controllers.

---

## Key Features

### 1. Realistic Articulated Rover Design (`3D ISO` / `SIDE` / `TOP CAD`)
- **Rocker-Bogie 6WD Suspension**: Left and right rocker arms and bogie linkages flex dynamically in real time as wheels traverse terrain craters and ridges.
- **6 Independently Steered & Driven Wheels (`FL`, `FR`, `ML`, `MR`, `RL`, `RR`)**: Animated spoke/tread rotation, steering angle geometry, live RPM, motor temperature, and torque load bars.
- **Aerospace Hardware Details**: Gold Kapton MLI thermal blankets, carbon-fiber deck, photovoltaic solar wings, rear MMRTG power unit with radiator fins, rotating high-gain parabolic dish antenna, 5-DOF deployable robotic sample arm, and an articulated pan/tilt MastCam-Z + ChemCam LIBS laser.

### 2. Dual Working Address System
- **Rover Network Endpoint Address Bar**:
  - `sim://netra-mk4.local:8080/telemetry` — Built-in 60 Hz physics & telemetry simulation bus.
  - `ws://` / `wss://` — Live WebSocket client that dials real hardware (e.g., ESP32 / Raspberry Pi rover), streams JSON drive/actuator frames, and measures RTT latency.
  - `http://` / `https://` — REST command bridge using `fetch` (`POST` JSON payloads and `GET`/`OPTIONS` health ping).
  - Includes preset selector, `CONNECT`, `PING`, `COPY`, live status LED, and a live TX/RX packet inspector console.
- **Spatial Target Address Navigation**:
  - Enter named sector addresses (`HOME-BASE`, `CRATER-ALPHA`, `BASALT-RIDGE`, `ICE-CORE-SITE`, `OUTPOST-WEST`), Cartesian coordinates (`180, -120`), or GPS-style lat/lon coordinates (`18.4250, 77.4580`).
  - Click anywhere on the Tactical Terrain Map to drop a waypoint pin and engage **Auto Pilot** with obstacle avoidance.

### 3. Complete Multi-Input Rover Controller
- **Virtual Dual Thumbsticks**: Mouse and touch-friendly spring-centered Drive/Steer joystick and Mast Pan/Tilt joystick.
- **Tactile D-Pad + Throttle Limiter**: Adjustable gain from `20%` crawl to `200%` boost.
- **Steering Geometry Modes**:
  - `ACKERMANN` — Front and rear counter-steering for smooth turns.
  - `POINT TURN` — Opposite wheel vectoring for 360° in-place rotation.
  - `CRAB STEER` — All wheels turn in parallel for lateral/diagonal strafing.
  - `AUTO PILOT` — Autonomous pathing to the active target address.
- **Full Keyboard & Gamepad API Support**:
  - `W A S D` / Arrow Keys — Drive & Steer
  - `I J K L` — Mast Camera Tilt & Pan
  - `F` — Headlights | `X` — LiDAR Sweep | `R` — Sample Arm | `C` — ChemCam Laser | `V` — Camera Filter (`RGB` / `IR Thermal` / `Night Vision`) | `G` — Core Drill Sample | `H` — Return to Home | `Space` — Emergency Stop (`E-STOP`)
  - Automatically detects connected USB / Bluetooth Gamepads via `navigator.getGamepads()`.

---

## Project Structure

```text
netra-rover/
├── index.html   # Mission Control layout, canvases, address bars, and controller UI
├── styles.css   # Aerospace dark-mode telemetry styling and responsive grid
├── app.js       # 6WD kinematics, 3D/side/top rover renderer, FPV cam, LiDAR, addressing & controllers
└── README.md    # Documentation and hardware integration guide
```

---

## Quick Start

### Option 1: Open Directly
Open `index.html` in any modern desktop or mobile browser (Chrome, Firefox, Safari, Edge).

### Option 2: Run via Local HTTP Server (Recommended)
```bash
cd netra-rover
python3 -m http.server 8080
```
Then open `http://localhost:8080` in your browser.

---

## Hardware JSON Command Protocol

When connected to a `ws://` or `http://` rover address, N.E.T.R.A. transmits standard JSON packets such as:

```json
{ "cmd": "DRIVE", "v": 6.45, "steer": -0.32, "mode": "ACKERMANN" }
{ "cmd": "SET_WAYPOINT", "x": 210.0, "y": -145.0, "label": "CRATER-ALPHA" }
{ "cmd": "CHEMCAM_LASER", "pan": 18.0, "tilt": -8.0 }
{ "cmd": "CORE_SAMPLE", "id": "SMP-01", "mineral": "Olivine Basalt" }
{ "cmd": "ESTOP", "active": true }
```

You can also enter commands directly in the bottom-right **Address Command Link** console (type `HELP` to list all supported text and JSON commands).
