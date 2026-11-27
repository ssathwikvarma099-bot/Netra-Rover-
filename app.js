(() => {
  "use strict";

  // =========================================================================
  // 1. CONSTANTS, SECTORS & WORLD GENERATION
  // =========================================================================
  const SECTORS = {
    "HOME-BASE": { x: 0, y: 0, label: "HOME-BASE" },
    "CRATER-ALPHA": { x: 210, y: -145, label: "CRATER-ALPHA" },
    "BASALT-RIDGE": { x: -240, y: -190, label: "BASALT-RIDGE" },
    "ICE-CORE-SITE": { x: 290, y: 210, label: "ICE-CORE-SITE" },
    "OUTPOST-WEST": { x: -310, y: 175, label: "OUTPOST-WEST" }
  };

  const ORIGIN_LAT = 18.4201;
  const ORIGIN_LON = 77.4508;
  const WORLD_RADIUS = 520; // meters

  // Deterministic PRNG for consistent planetary terrain
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const rand = mulberry32(42077);

  const craters = Array.from({ length: 12 }, () => {
    const angle = rand() * Math.PI * 2;
    const dist = 55 + rand() * 380;
    return {
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      r: 18 + rand() * 44,
      depth: 1.5 + rand() * 2.5
    };
  });

  const rocks = [];
  for (let i = 0; i < 48; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = 36 + rand() * 430;
    const x = Math.cos(angle) * dist;
    const y = Math.sin(angle) * dist;
    const r = 3.2 + rand() * 8.5;
    rocks.push({
      x,
      y,
      r,
      h: r * (0.65 + rand() * 0.65),
      hue: 16 + Math.floor(rand() * 18),
      pts: Array.from({ length: 7 }, (_, k) => {
        const a = (k / 7) * Math.PI * 2;
        const rad = r * (0.76 + rand() * 0.36);
        return { x: Math.cos(a) * rad, y: Math.sin(a) * rad };
      })
    });
  }

  const sampleSites = [
    { id: "SMP-01", x: 95, y: -62, mineral: "Olivine Basalt", collected: false },
    { id: "SMP-02", x: 218, y: -138, mineral: "Hydrated Silica", collected: false },
    { id: "SMP-03", x: -165, y: -130, mineral: "Hematite Spherule", collected: false },
    { id: "SMP-04", x: 275, y: 198, mineral: "Subsurface Water Ice", collected: false },
    { id: "SMP-05", x: -285, y: 160, mineral: "Carbonate Vein", collected: false }
  ];

  // Continuous terrain elevation heightfield (meters)
  function getTerrainElevation(wx, wy) {
    let h =
      Math.sin(wx * 0.025) * 1.1 +
      Math.cos(wy * 0.03) * 0.9 +
      Math.sin((wx + wy) * 0.012) * 1.4;
    for (let i = 0; i < craters.length; i++) {
      const c = craters[i];
      const dx = wx - c.x;
      const dy = wy - c.y;
      const d = Math.hypot(dx, dy);
      if (d < c.r * 1.25) {
        const norm = d / c.r;
        if (norm < 0.85) {
          h -= c.depth * (1 - (norm / 0.85) ** 2);
        } else {
          const rim = 1 - Math.abs(norm - 1.0) / 0.25;
          h += c.depth * 0.35 * Math.max(0, rim);
        }
      }
    }
    return h;
  }

  // =========================================================================
  // 2. ROVER & SYSTEM STATE
  // =========================================================================
  const state = {
    // Kinematics & Position
    x: 0,
    y: 0,
    heading: -Math.PI / 4, // Facing NE initially
    velocity: 0,
    lateralVel: 0,
    angularVel: 0,
    odometer: 0,
    pitchDeg: 0,
    rollDeg: 0,

    // Controls
    throttleCmd: 0, // -1..1
    steerCmd: 0,    // -1..1
    mastPan: 0,     // -135..135 deg
    mastTilt: -8,   // -45..60 deg
    throttleLimit: 1.0,
    driveMode: "ACKERMANN", // ACKERMANN | POINT_TURN | CRAB | AUTO
    eStop: false,

    // Subsystems
    headlights: true,
    lidarOn: true,
    lidarAngle: 0,
    armDeployed: false,
    armProgress: 0,
    drillSpin: 0,
    laserTimer: 0,
    camFilter: "RGB", // RGB | IR_THERMAL | NIGHT_VIS
    envMode: "DAY",   // DAY | NIGHT | DUST
    roverView: "iso", // iso | side | top

    // Suspension & 6 Wheels
    rockerL: 0,
    rockerR: 0,
    bogieL: 0,
    bogieR: 0,
    wheels: [
      { id: "FL", label: "FRONT-L", side: -1, axle: 1, steerDeg: 0, rot: 0, rpm: 0, temp: 28.4, load: 0 },
      { id: "FR", label: "FRONT-R", side: 1, axle: 1, steerDeg: 0, rot: 0, rpm: 0, temp: 28.7, load: 0 },
      { id: "ML", label: "MID-L", side: -1, axle: 0, steerDeg: 0, rot: 0, rpm: 0, temp: 27.9, load: 0 },
      { id: "MR", label: "MID-R", side: 1, axle: 0, steerDeg: 0, rot: 0, rpm: 0, temp: 28.1, load: 0 },
      { id: "RL", label: "REAR-L", side: -1, axle: -1, steerDeg: 0, rot: 0, rpm: 0, temp: 28.2, load: 0 },
      { id: "RR", label: "REAR-R", side: 1, axle: -1, steerDeg: 0, rot: 0, rpm: 0, temp: 28.5, load: 0 }
    ],

    // Power & Telemetry
    battery: 94.0,
    solarW: 182,
    motorDrawW: 28,
    coreTemp: 24.6,
    missionSeconds: 0,

    // Waypoint / Target Address
    waypoint: null, // { x, y, label }
    tracks: [],
    lastTrackX: 0,
    lastTrackY: 0,
    lidarHits: [],

    // Network Address Link
    address: "sim://netra-mk4.local:8080/telemetry",
    linkStatus: "ONLINE", // ONLINE | CONNECTING | OFFLINE
    latencyMs: 4,
    txRateHz: 60,
    ws: null,
    lastTxTime: 0,
    lastTelemetryLogTime: 0,

    // Input Tracking
    keys: new Set(),
    dpad: { up: false, down: false, left: false, right: false },
    stickDrive: { x: 0, y: 0, active: false },
    stickMast: { x: 0, y: 0, active: false },
    gamepadConnected: false
  };

  // =========================================================================
  // 3. DOM REFERENCES
  // =========================================================================
  const el = {
    roverAddressInput: document.getElementById("roverAddressInput"),
    addressPresetSelect: document.getElementById("addressPresetSelect"),
    btnConnect: document.getElementById("btnConnect"),
    btnPing: document.getElementById("btnPing"),
    btnCopyAddr: document.getElementById("btnCopyAddr"),
    connLed: document.getElementById("connLed"),
    netStatusText: document.getElementById("netStatusText"),
    netLatencyText: document.getElementById("netLatencyText"),
    netRateText: document.getElementById("netRateText"),
    missionClock: document.getElementById("missionClock"),
    btnRth: document.getElementById("btnRth"),
    btnEstop: document.getElementById("btnEstop"),

    roverModelCanvas: document.getElementById("roverModelCanvas"),
    terrainMapCanvas: document.getElementById("terrainMapCanvas"),
    mastCamCanvas: document.getElementById("mastCamCanvas"),
    imuHorizonCanvas: document.getElementById("imuHorizonCanvas"),

    hudDriveModeTag: document.getElementById("hudDriveModeTag"),
    hudArmTag: document.getElementById("hudArmTag"),
    hudLaserTag: document.getElementById("hudLaserTag"),
    hudPosTag: document.getElementById("hudPosTag"),
    hudGeoTag: document.getElementById("hudGeoTag"),
    hudWaypointTag: document.getElementById("hudWaypointTag"),
    hudCamFilterTag: document.getElementById("hudCamFilterTag"),
    hudMastAngles: document.getElementById("hudMastAngles"),

    wheelGrid: document.getElementById("wheelGrid"),
    wheelTotalPower: document.getElementById("wheelTotalPower"),
    coreTempText: document.getElementById("coreTempText"),
    barBattery: document.getElementById("barBattery"),
    valBattery: document.getElementById("valBattery"),
    barSolar: document.getElementById("barSolar"),
    valSolar: document.getElementById("valSolar"),
    barDraw: document.getElementById("barDraw"),
    valDraw: document.getElementById("valDraw"),

    imuHeadingText: document.getElementById("imuHeadingText"),
    valVelocity: document.getElementById("valVelocity"),
    valPitch: document.getElementById("valPitch"),
    valRoll: document.getElementById("valRoll"),
    valOdometer: document.getElementById("valOdometer"),

    targetAddressInput: document.getElementById("targetAddressInput"),
    sectorPresetSelect: document.getElementById("sectorPresetSelect"),
    btnNavigateAddress: document.getElementById("btnNavigateAddress"),
    btnClearWaypoint: document.getElementById("btnClearWaypoint"),

    btnEnvDay: document.getElementById("btnEnvDay"),
    btnEnvNight: document.getElementById("btnEnvNight"),
    btnEnvDust: document.getElementById("btnEnvDust"),

    gamepadBadge: document.getElementById("gamepadBadge"),
    throttleBadge: document.getElementById("throttleBadge"),
    throttleSlider: document.getElementById("throttleSlider"),
    throttleValueText: document.getElementById("throttleValueText"),

    driveStick: document.getElementById("driveStick"),
    driveStickKnob: document.getElementById("driveStickKnob"),
    driveStickReadout: document.getElementById("driveStickReadout"),
    mastStick: document.getElementById("mastStick"),
    mastStickKnob: document.getElementById("mastStickKnob"),
    btnCenterMast: document.getElementById("btnCenterMast"),

    btnHeadlights: document.getElementById("btnHeadlights"),
    btnLidar: document.getElementById("btnLidar"),
    btnArm: document.getElementById("btnArm"),
    btnLaser: document.getElementById("btnLaser"),
    btnCamFilter: document.getElementById("btnCamFilter"),
    btnCollectSample: document.getElementById("btnCollectSample"),
    btnDpadStop: document.getElementById("btnDpadStop"),

    packetLog: document.getElementById("packetLog"),
    samplesCountText: document.getElementById("samplesCountText"),
    cmdForm: document.getElementById("cmdForm"),
    cmdInput: document.getElementById("cmdInput")
  };

  // Build 6-wheel DOM cards once
  const wheelDom = {};
  state.wheels.forEach((w) => {
    const card = document.createElement("div");
    card.className = "wheel-card";
    card.innerHTML = `
      <div class="wheel-card-top">
        <span>${w.id} · ${w.label}</span>
        <span data-rpm>0 RPM</span>
      </div>
      <div class="wheel-card-meta">
        <span data-steer>STR 0°</span>
        <span data-temp>28.0°C</span>
      </div>
      <div class="wheel-bar"><div class="wheel-bar-fill" data-bar></div></div>
    `;
    el.wheelGrid.appendChild(card);
    wheelDom[w.id] = {
      rpm: card.querySelector("[data-rpm]"),
      steer: card.querySelector("[data-steer]"),
      temp: card.querySelector("[data-temp]"),
      bar: card.querySelector("[data-bar]")
    };
  });

  // =========================================================================
  // 4. LOGGING & WORKING NETWORK ADDRESS BRIDGE
  // =========================================================================
  function appendLog(type, msg) {
    const line = document.createElement("div");
    line.className = `log-line log-${type}`;
    const ts = new Date().toLocaleTimeString("en-US", { hour12: false });
    line.textContent = `[${ts}] ${msg}`;
    el.packetLog.appendChild(line);
    while (el.packetLog.children.length > 75) {
      el.packetLog.removeChild(el.packetLog.firstChild);
    }
    el.packetLog.scrollTop = el.packetLog.scrollHeight;
  }

  function setLinkUI(status, latency = state.latencyMs) {
    state.linkStatus = status;
    state.latencyMs = latency;
    el.connLed.className = "status-led " + (
      status === "ONLINE" ? "led-online" : status === "CONNECTING" ? "led-connecting" : "led-offline"
    );
    el.netStatusText.textContent = status;
    el.netStatusText.className = "mono " + (
      status === "ONLINE" ? "val-ok" : status === "CONNECTING" ? "val-warn" : "val-err"
    );
    el.netLatencyText.textContent = status === "ONLINE" ? `${Math.round(latency)} ms` : "--";
    el.netRateText.textContent = status === "ONLINE" ? `${state.txRateHz} Hz` : "0 Hz";
    el.btnConnect.textContent = status === "ONLINE" ? "RECONNECT" : "CONNECT";
  }

  function disconnectCurrentSocket() {
    if (state.ws) {
      try {
        state.ws.onopen = null;
        state.ws.onmessage = null;
        state.ws.onerror = null;
        state.ws.onclose = null;
        state.ws.close();
      } catch (_) {}
      state.ws = null;
    }
  }

  function connectToAddress(rawAddr) {
    const addr = rawAddr.trim();
    if (!addr) {
      appendLog("err", "ERR: Rover endpoint address cannot be empty.");
      return;
    }
    state.address = addr;
    disconnectCurrentSocket();

    if (addr.startsWith("sim://")) {
      setLinkUI("CONNECTING", 0);
      appendLog("sys", `HANDSHAKE -> ${addr} (Local Physics Telemetry Bus)`);
      setTimeout(() => {
        setLinkUI("ONLINE", 3 + Math.random() * 4);
        appendLog("rx", `LINK ESTABLISHED [${addr}] · PROTOCOL NETRA-SIM/v4.2`);
      }, 180);
      return;
    }

    if (addr.startsWith("ws://") || addr.startsWith("wss://")) {
      setLinkUI("CONNECTING", 0);
      appendLog("sys", `WS DIAL -> ${addr}`);
      try {
        const t0 = performance.now();
        const ws = new WebSocket(addr);
        state.ws = ws;
        ws.onopen = () => {
          const rtt = performance.now() - t0;
          setLinkUI("ONLINE", rtt);
          appendLog("rx", `WS CONNECTED [${addr}] (${Math.round(rtt)} ms)`);
          ws.send(JSON.stringify({ cmd: "HELLO", client: "NETRA-MK4-UI" }));
        };
        ws.onmessage = (evt) => {
          appendLog("rx", `RX <- ${String(evt.data).slice(0, 120)}`);
        };
        ws.onerror = () => {
          setLinkUI("OFFLINE", 0);
          appendLog("err", `WS UNREACHABLE: ${addr} (Check rover host/port or switch to sim://)`);
        };
        ws.onclose = () => {
          if (state.ws === ws) {
            setLinkUI("OFFLINE", 0);
            appendLog("warn", `WS CLOSED: ${addr}`);
          }
        };
      } catch (err) {
        setLinkUI("OFFLINE", 0);
        appendLog("err", `INVALID WS ADDRESS: ${err.message}`);
      }
      return;
    }

    if (addr.startsWith("http://") || addr.startsWith("https://")) {
      setLinkUI("CONNECTING", 0);
      appendLog("sys", `HTTP PROBE -> ${addr}`);
      const t0 = performance.now();
      fetch(addr, { method: "OPTIONS" })
        .then((res) => {
          const rtt = performance.now() - t0;
          setLinkUI("ONLINE", rtt);
          appendLog("rx", `HTTP READY [${res.status}] ${addr} (${Math.round(rtt)} ms)`);
        })
        .catch(() => {
          setLinkUI("OFFLINE", 0);
          appendLog("err", `HTTP TARGET UNREACHABLE: ${addr} (No local rover bridge running)`);
        });
      return;
    }

    setLinkUI("OFFLINE", 0);
    appendLog("err", `UNSUPPORTED PROTOCOL in "${addr}". Use sim://, ws://, wss://, or http://`);
  }

  function transmitCommandPacket(payload, forceLog = false) {
    if (state.linkStatus !== "ONLINE") return;
    const json = JSON.stringify(payload);

    if (state.address.startsWith("ws://") || state.address.startsWith("wss://")) {
      if (state.ws && state.ws.readyState === WebSocket.OPEN) {
        state.ws.send(json);
      }
    } else if (state.address.startsWith("http://") || state.address.startsWith("https://")) {
      if (forceLog) {
        fetch(state.address, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: json
        }).catch(() => {});
      }
    }

    if (forceLog) {
      appendLog("tx", `TX -> ${state.address} ${json}`);
    }
  }

  function pingAddress() {
    if (state.address.startsWith("sim://")) {
      const rtt = 2 + Math.random() * 5;
      setLinkUI("ONLINE", rtt);
      appendLog("rx", `PONG <- ${state.address} rtt=${rtt.toFixed(1)}ms seq=1 ttl=64`);
      return;
    }
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      const t0 = performance.now();
      state.ws.send(JSON.stringify({ cmd: "PING", ts: Date.now() }));
      appendLog("tx", `PING -> ${state.address}`);
      setLinkUI("ONLINE", performance.now() - t0 + 1);
      return;
    }
    if (state.address.startsWith("http://") || state.address.startsWith("https://")) {
      const t0 = performance.now();
      fetch(state.address, { method: "GET" })
        .then((r) => {
          const rtt = performance.now() - t0;
          setLinkUI("ONLINE", rtt);
          appendLog("rx", `HTTP PONG ${r.status} rtt=${Math.round(rtt)}ms`);
        })
        .catch(() => appendLog("err", `PING TIMEOUT -> ${state.address}`));
      return;
    }
    appendLog("warn", `Cannot PING while link is ${state.linkStatus}`);
  }

  // =========================================================================
  // 5. SPATIAL TARGET ADDRESS PARSER & AUTONOMOUS NAVIGATOR
  // =========================================================================
  function parseTargetAddress(rawText) {
    const txt = rawText.trim();
    if (!txt) return null;

    // 1) Named sector check
    const upper = txt.toUpperCase();
    for (const [key, sec] of Object.entries(SECTORS)) {
      if (upper.startsWith(key) || upper === key) {
        return { x: sec.x, y: sec.y, label: sec.label };
      }
    }

    // 2) Coordinate pair inside string e.g. "SECTOR (120, -80)" or "120, -80"
    const match = txt.match(/(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/);
    if (match) {
      let a = parseFloat(match[1]);
      let b = parseFloat(match[2]);
      // Detect Geo Lat/Lon near origin (e.g. 18.4250, 77.4580)
      if (Math.abs(a - ORIGIN_LAT) < 0.2 && Math.abs(b - ORIGIN_LON) < 0.2) {
        const wx = (b - ORIGIN_LON) * 42000;
        const wy = -(a - ORIGIN_LAT) * 42000;
        return {
          x: Math.max(-WORLD_RADIUS + 20, Math.min(WORLD_RADIUS - 20, wx)),
          y: Math.max(-WORLD_RADIUS + 20, Math.min(WORLD_RADIUS - 20, wy)),
          label: `${a.toFixed(4)}°, ${b.toFixed(4)}°`
        };
      }
      a = Math.max(-WORLD_RADIUS + 20, Math.min(WORLD_RADIUS - 20, a));
      b = Math.max(-WORLD_RADIUS + 20, Math.min(WORLD_RADIUS - 20, b));
      return { x: a, y: b, label: `(${a.toFixed(0)}, ${b.toFixed(0)})` };
    }
    return null;
  }

  function setWaypoint(wp, engageAuto = true) {
    state.waypoint = wp;
    if (wp) {
      el.targetAddressInput.value = `${wp.label}`;
      el.hudWaypointTag.textContent = `WP: ${wp.label}`;
      appendLog("sys", `WAYPOINT LOCKED -> ${wp.label} [${wp.x.toFixed(1)}m, ${wp.y.toFixed(1)}m]`);
      if (engageAuto) {
        setDriveMode("AUTO");
        if (state.eStop) toggleEstop(false);
      }
      transmitCommandPacket({ cmd: "SET_WAYPOINT", x: +wp.x.toFixed(1), y: +wp.y.toFixed(1), label: wp.label }, true);
    } else {
      el.hudWaypointTag.textContent = "WP: NONE";
    }
  }

  // =========================================================================
  // 6. SUBSYSTEM ACTIONS & CONTROLLER BINDINGS
  // =========================================================================
  function setDriveMode(mode) {
    state.driveMode = mode;
    el.hudDriveModeTag.textContent = `MODE: ${mode.replace("_", " ")}`;
    document.querySelectorAll(".mode-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === mode);
    });
    transmitCommandPacket({ cmd: "SET_MODE", mode }, true);
  }

  function toggleEstop(forceState) {
    state.eStop = typeof forceState === "boolean" ? forceState : !state.eStop;
    el.btnEstop.classList.toggle("estop-active", state.eStop);
    el.btnEstop.textContent = state.eStop ? "RELEASE E-STOP" : "E-STOP";
    if (state.eStop) {
      state.velocity = 0;
      state.angularVel = 0;
      if (state.driveMode === "AUTO") setDriveMode("ACKERMANN");
      appendLog("err", "EMERGENCY STOP ENGAGED — ALL WHEEL BRAKES LOCKED");
      transmitCommandPacket({ cmd: "ESTOP", active: true }, true);
    } else {
      appendLog("rx", "E-STOP RELEASED — DRIVE BUS ARMED");
      transmitCommandPacket({ cmd: "ESTOP", active: false }, true);
    }
  }

  function fireChemCamLaser() {
    state.laserTimer = 0.75;
    el.btnLaser.classList.add("laser-firing");
    el.hudLaserTag.textContent = "CHEMCAM: FIRING LIBS";
    appendLog("tx", `CHEMCAM LIBS PULSE -> PAN ${state.mastPan.toFixed(0)}° TILT ${state.mastTilt.toFixed(0)}°`);
    transmitCommandPacket({ cmd: "CHEMCAM_LASER", pan: +state.mastPan.toFixed(1), tilt: +state.mastTilt.toFixed(1) }, true);
  }

  function toggleSampleArm(force) {
    state.armDeployed = typeof force === "boolean" ? force : !state.armDeployed;
    el.btnArm.classList.toggle("active", state.armDeployed);
    el.hudArmTag.textContent = state.armDeployed ? "ARM: DEPLOYED" : "ARM: STOWED";
    transmitCommandPacket({ cmd: "ARM_DEPLOY", deployed: state.armDeployed }, true);
  }

  function collectNearbySample() {
    if (!state.armDeployed) toggleSampleArm(true);
    let nearest = null;
    let bestD = Infinity;
    for (const s of sampleSites) {
      if (s.collected) continue;
      const d = Math.hypot(s.x - state.x, s.y - state.y);
      if (d < bestD) {
        bestD = d;
        nearest = s;
      }
    }
    if (!nearest) {
      appendLog("rx", "ALL 5 MINERAL SAMPLES ALREADY SECURED IN CACHE.");
      return;
    }
    if (bestD > 26) {
      appendLog("warn", `NO SAMPLE IN ARM REACH. Nearest ${nearest.id} (${nearest.mineral}) is ${bestD.toFixed(1)}m away.`);
      return;
    }
    nearest.collected = true;
    state.drillSpin = 1.6;
    const count = sampleSites.filter((s) => s.collected).length;
    el.samplesCountText.textContent = `SAMPLES: ${count}/${sampleSites.length}`;
    appendLog("rx", `CORE EXTRACTED [${nearest.id}]: ${nearest.mineral} (${count}/${sampleSites.length})`);
    transmitCommandPacket({ cmd: "CORE_SAMPLE", id: nearest.id, mineral: nearest.mineral }, true);
  }

  function cycleCamFilter() {
    const order = ["RGB", "IR_THERMAL", "NIGHT_VIS"];
    const next = order[(order.indexOf(state.camFilter) + 1) % order.length];
    state.camFilter = next;
    el.hudCamFilterTag.textContent =
      next === "RGB" ? "OPTICAL RGB" : next === "IR_THERMAL" ? "IR THERMAL" : "NIGHT VISION";
    el.btnCamFilter.classList.toggle("active", next !== "RGB");
  }

  // Event Listeners — Address & Topbar
  el.addressPresetSelect.addEventListener("change", () => {
    el.roverAddressInput.value = el.addressPresetSelect.value;
    connectToAddress(el.roverAddressInput.value);
  });

  el.btnConnect.addEventListener("click", () => connectToAddress(el.roverAddressInput.value));
  el.btnPing.addEventListener("click", pingAddress);
  el.btnCopyAddr.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(el.roverAddressInput.value);
      el.btnCopyAddr.textContent = "COPIED";
      setTimeout(() => (el.btnCopyAddr.textContent = "COPY"), 1100);
    } catch (_) {
      appendLog("sys", `ADDRESS: ${el.roverAddressInput.value}`);
    }
  });

  el.btnEstop.addEventListener("click", () => toggleEstop());
  el.btnRth.addEventListener("click", () => {
    setWaypoint({ ...SECTORS["HOME-BASE"] }, true);
  });

  // Target Address Navigation
  el.sectorPresetSelect.addEventListener("change", () => {
    if (!el.sectorPresetSelect.value) return;
    el.targetAddressInput.value = el.sectorPresetSelect.value;
    const wp = parseTargetAddress(el.sectorPresetSelect.value);
    if (wp) setWaypoint(wp, true);
  });

  el.btnNavigateAddress.addEventListener("click", () => {
    const wp = parseTargetAddress(el.targetAddressInput.value);
    if (!wp) {
      appendLog("err", `INVALID TARGET ADDRESS "${el.targetAddressInput.value}". Try "150, -90" or "CRATER-ALPHA"`);
      return;
    }
    setWaypoint(wp, true);
  });

  el.btnClearWaypoint.addEventListener("click", () => {
    setWaypoint(null, false);
    if (state.driveMode === "AUTO") setDriveMode("ACKERMANN");
  });

  // View Switchers & Environment
  document.querySelectorAll("[data-rover-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.roverView = btn.dataset.roverView;
      document.querySelectorAll("[data-rover-view]").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  function setEnvMode(mode, activeBtn) {
    state.envMode = mode;
    [el.btnEnvDay, el.btnEnvNight, el.btnEnvDust].forEach((b) => b.classList.toggle("active", b === activeBtn));
  }
  el.btnEnvDay.addEventListener("click", () => setEnvMode("DAY", el.btnEnvDay));
  el.btnEnvNight.addEventListener("click", () => setEnvMode("NIGHT", el.btnEnvNight));
  el.btnEnvDust.addEventListener("click", () => setEnvMode("DUST", el.btnEnvDust));

  // Mode & Throttle
  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => setDriveMode(btn.dataset.mode));
  });

  el.throttleSlider.addEventListener("input", () => {
    state.throttleLimit = parseFloat(el.throttleSlider.value);
    el.throttleValueText.textContent = `${Math.round(state.throttleLimit * 100)}%`;
    el.throttleBadge.textContent = `GAIN: ${state.throttleLimit.toFixed(1)}x`;
  });

  // Subsystem buttons
  el.btnHeadlights.addEventListener("click", () => {
    state.headlights = !state.headlights;
    el.btnHeadlights.classList.toggle("active", state.headlights);
    transmitCommandPacket({ cmd: "LIGHTS", on: state.headlights }, true);
  });

  el.btnLidar.addEventListener("click", () => {
    state.lidarOn = !state.lidarOn;
    el.btnLidar.classList.toggle("active", state.lidarOn);
    if (!state.lidarOn) state.lidarHits = [];
    transmitCommandPacket({ cmd: "LIDAR", on: state.lidarOn }, true);
  });

  el.btnArm.addEventListener("click", () => toggleSampleArm());
  el.btnLaser.addEventListener("click", fireChemCamLaser);
  el.btnCamFilter.addEventListener("click", cycleCamFilter);
  el.btnCollectSample.addEventListener("click", collectNearbySample);
  el.btnCenterMast.addEventListener("click", () => {
    state.mastPan = 0;
    state.mastTilt = -8;
  });

  el.btnDpadStop.addEventListener("click", () => {
    state.velocity = 0;
    state.angularVel = 0;
    if (state.driveMode === "AUTO") setDriveMode("ACKERMANN");
  });

  // D-Pad Hold Events
  document.querySelectorAll("[data-dpad]").forEach((btn) => {
    const dir = btn.dataset.dpad;
    const setDir = (on) => {
      state.dpad[dir] = on;
      btn.classList.toggle("pressed", on);
    };
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      setDir(true);
    });
    window.addEventListener("pointerup", () => setDir(false));
    btn.addEventListener("pointerleave", () => setDir(false));
  });

  // Virtual Joystick Setup
  function setupJoystick(padEl, knobEl, stickObj, springReturn) {
    const maxR = 36;
    function updateFromPointer(clientX, clientY) {
      const rect = padEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
      stickObj.x = dx / maxR;
      stickObj.y = -dy / maxR; // Up is positive
    }

    padEl.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      padEl.setPointerCapture(e.pointerId);
      stickObj.active = true;
      updateFromPointer(e.clientX, e.clientY);
    });

    padEl.addEventListener("pointermove", (e) => {
      if (!stickObj.active) return;
      updateFromPointer(e.clientX, e.clientY);
    });

    const release = () => {
      stickObj.active = false;
      if (springReturn) {
        stickObj.x = 0;
        stickObj.y = 0;
        knobEl.style.transform = "translate(0px, 0px)";
      }
    };
    padEl.addEventListener("pointerup", release);
    padEl.addEventListener("pointercancel", release);
  }

  setupJoystick(el.driveStick, el.driveStickKnob, state.stickDrive, true);
  setupJoystick(el.mastStick, el.mastStickKnob, state.stickMast, true);

  // Map Click -> Drop Target Address Pin
  el.terrainMapCanvas.addEventListener("click", (e) => {
    const rect = el.terrainMapCanvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * el.terrainMapCanvas.width;
    const py = ((e.clientY - rect.top) / rect.height) * el.terrainMapCanvas.height;
    const scale = 0.68; // pixels per meter
    const wx = state.x + (px - el.terrainMapCanvas.width / 2) / scale;
    const wy = state.y + (py - el.terrainMapCanvas.height / 2) / scale;
    setWaypoint({ x: wx, y: wy, label: `PIN (${wx.toFixed(0)}, ${wy.toFixed(0)})` }, true);
  });

  // Keyboard Controls
  window.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

    const k = e.key.toLowerCase();
    state.keys.add(k);

    if (k === " ") {
      e.preventDefault();
      toggleEstop();
    } else if (k === "f") {
      el.btnHeadlights.click();
    } else if (k === "x") {
      el.btnLidar.click();
    } else if (k === "r") {
      toggleSampleArm();
    } else if (k === "c") {
      fireChemCamLaser();
    } else if (k === "v") {
      cycleCamFilter();
    } else if (k === "g") {
      collectNearbySample();
    } else if (k === "h") {
      el.btnRth.click();
    }
  });

  window.addEventListener("keyup", (e) => {
    state.keys.delete(e.key.toLowerCase());
  });

  // Command Console Form
  el.cmdForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = el.cmdInput.value.trim();
    if (!raw) return;
    el.cmdInput.value = "";
    appendLog("tx", `CMD -> ${raw}`);

    if (raw.startsWith("{")) {
      try {
        const obj = JSON.parse(raw);
        transmitCommandPacket(obj, false);
        if (obj.cmd === "STOP" || obj.cmd === "ESTOP") toggleEstop(true);
        if (obj.cmd === "LASER") fireChemCamLaser();
        if (obj.cmd === "RTH") el.btnRth.click();
        return;
      } catch (err) {
        appendLog("err", `JSON PARSE ERR: ${err.message}`);
        return;
      }
    }

    const upper = raw.toUpperCase();
    if (upper === "HELP") {
      appendLog("sys", "COMMANDS: GOTO x,y | MODE ACKERMANN/CRAB/POINT_TURN | LASER | ARM | DRILL | LIGHTS | PING | RTH | STOP");
    } else if (upper.startsWith("GOTO ")) {
      const wp = parseTargetAddress(raw.slice(5));
      if (wp) setWaypoint(wp, true);
      else appendLog("err", "GOTO failed: specify coordinates e.g. GOTO 120,-80");
    } else if (upper.startsWith("MODE ")) {
      const m = upper.slice(5).trim();
      if (["ACKERMANN", "POINT_TURN", "CRAB", "AUTO"].includes(m)) setDriveMode(m);
      else appendLog("err", "Unknown mode. Use ACKERMANN, POINT_TURN, CRAB, or AUTO.");
    } else if (upper === "LASER") {
      fireChemCamLaser();
    } else if (upper === "ARM") {
      toggleSampleArm();
    } else if (upper === "DRILL") {
      collectNearbySample();
    } else if (upper === "LIGHTS") {
      el.btnHeadlights.click();
    } else if (upper === "PING") {
      pingAddress();
    } else if (upper === "RTH") {
      el.btnRth.click();
    } else if (upper === "STOP") {
      toggleEstop(true);
    } else {
      appendLog("warn", `Unknown command "${raw}". Type HELP for commands.`);
    }
  });

  // =========================================================================
  // 7. PHYSICS, GAMEPAD & AUTOPILOT STEP (60Hz)
  // =========================================================================
  function pollGamepad() {
    if (!navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    for (const p of pads) {
      if (p && p.connected) {
        if (!state.gamepadConnected) {
          state.gamepadConnected = true;
          el.gamepadBadge.textContent = `PAD: ${p.id.slice(0, 14)}`;
        }
        const dead = (v) => (Math.abs(v) < 0.14 ? 0 : v);
        return {
          steer: dead(p.axes[0] || 0),
          throttle: dead(-(p.axes[1] || 0)),
          mastX: dead(p.axes[2] || 0),
          mastY: dead(-(p.axes[3] || 0)),
          laserBtn: p.buttons[0]?.pressed
        };
      }
    }
    if (state.gamepadConnected) {
      state.gamepadConnected = false;
      el.gamepadBadge.textContent = "KB READY · NO PAD";
    }
    return null;
  }

  function stepPhysics(dt) {
    state.missionSeconds += dt;
    if (state.laserTimer > 0) {
      state.laserTimer = Math.max(0, state.laserTimer - dt);
      if (state.laserTimer === 0) {
        el.btnLaser.classList.remove("laser-firing");
        el.hudLaserTag.textContent = "CHEMCAM: STANDBY";
      }
    }
    if (state.drillSpin > 0) state.drillSpin = Math.max(0, state.drillSpin - dt);

    // Smooth arm animation
    const armTarget = state.armDeployed ? 1 : 0;
    state.armProgress += (armTarget - state.armProgress) * Math.min(1, dt * 4.2);

    // Gather manual control inputs
    let thr = 0;
    let str = 0;
    let mastDx = 0;
    let mastDy = 0;

    if (state.keys.has("w") || state.keys.has("arrowup") || state.dpad.up) thr += 1;
    if (state.keys.has("s") || state.keys.has("arrowdown") || state.dpad.down) thr -= 1;
    if (state.keys.has("a") || state.keys.has("arrowleft") || state.dpad.left) str -= 1;
    if (state.keys.has("d") || state.keys.has("arrowright") || state.dpad.right) str += 1;

    if (state.keys.has("j")) mastDx -= 1;
    if (state.keys.has("l")) mastDx += 1;
    if (state.keys.has("i")) mastDy += 1;
    if (state.keys.has("k")) mastDy -= 1;

    if (state.stickDrive.active) {
      thr = state.stickDrive.y;
      str = state.stickDrive.x;
    }
    if (state.stickMast.active) {
      mastDx = state.stickMast.x;
      mastDy = state.stickMast.y;
    }

    const gp = pollGamepad();
    if (gp) {
      if (Math.abs(gp.throttle) > 0 || Math.abs(gp.steer) > 0) {
        thr = gp.throttle;
        str = gp.steer;
      }
      mastDx += gp.mastX;
      mastDy += gp.mastY;
      if (gp.laserBtn && state.laserTimer <= 0) fireChemCamLaser();
    }

    // Cancel AUTO mode if manual drive input given
    if ((Math.abs(thr) > 0.08 || Math.abs(str) > 0.08) && state.driveMode === "AUTO") {
      setDriveMode("ACKERMANN");
    }

    // Mast Pan & Tilt
    state.mastPan = Math.max(-135, Math.min(135, state.mastPan + mastDx * 95 * dt));
    state.mastTilt = Math.max(-45, Math.min(60, state.mastTilt + mastDy * 65 * dt));

    // Autonomous Waypoint Pilot
    if (state.driveMode === "AUTO" && state.waypoint && !state.eStop) {
      const dx = state.waypoint.x - state.x;
      const dy = state.waypoint.y - state.y;
      const dist = Math.hypot(dx, dy);

      if (dist < 4.5) {
        thr = 0;
        str = 0;
        appendLog("rx", `ARRIVED AT TARGET ADDRESS: ${state.waypoint.label}`);
        setWaypoint(null, false);
        setDriveMode("ACKERMANN");
      } else {
        // Obstacle avoidance repulsion vector
        let desiredX = dx / dist;
        let desiredY = dy / dist;
        for (const rock of rocks) {
          const rx = state.x - rock.x;
          const ry = state.y - rock.y;
          const rd = Math.hypot(rx, ry);
          const safe = rock.r + 16;
          if (rd < safe && rd > 0.1) {
            const push = ((safe - rd) / safe) * 1.9;
            desiredX += (rx / rd) * push;
            desiredY += (ry / rd) * push;
          }
        }
        const targetHdg = Math.atan2(desiredY, desiredX);
        let diff = targetHdg - state.heading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;

        str = Math.max(-1, Math.min(1, diff * 1.8));
        thr = Math.abs(diff) > 1.1 ? 0.25 : Math.min(1, dist / 24 + 0.35);
      }
    }

    if (state.eStop || state.linkStatus === "OFFLINE") {
      thr = 0;
      str = 0;
    }

    state.throttleCmd = Math.max(-1, Math.min(1, thr));
    state.steerCmd = Math.max(-1, Math.min(1, str));

    // Motion integration by Drive Mode
    const maxSpeed = 14.5 * state.throttleLimit; // visual m/s
    let targetVel = state.throttleCmd * maxSpeed;
    let targetAng = 0;
    let targetLat = 0;

    if (state.driveMode === "POINT_TURN") {
      targetVel = state.throttleCmd * maxSpeed * 0.4;
      targetAng = state.steerCmd * 1.75 * state.throttleLimit;
    } else if (state.driveMode === "CRAB") {
      targetVel = state.throttleCmd * maxSpeed * 0.85;
      targetLat = state.steerCmd * maxSpeed * 0.85;
    } else {
      // ACKERMANN & AUTO
      const turnDir = state.velocity >= -0.2 ? 1 : -1;
      const turnFactor = Math.abs(state.velocity) > 0.3 ? 1 : 0.45;
      targetAng = state.steerCmd * 1.35 * turnDir * turnFactor;
    }

    const accel = state.eStop ? 18 : 6.5;
    state.velocity += (targetVel - state.velocity) * Math.min(1, dt * accel);
    state.lateralVel += (targetLat - state.lateralVel) * Math.min(1, dt * accel);
    state.angularVel += (targetAng - state.angularVel) * Math.min(1, dt * 8.5);

    state.heading += state.angularVel * dt;
    const vx = Math.cos(state.heading) * state.velocity - Math.sin(state.heading) * state.lateralVel;
    const vy = Math.sin(state.heading) * state.velocity + Math.cos(state.heading) * state.lateralVel;

    let nextX = state.x + vx * dt;
    let nextY = state.y + vy * dt;

    // World boundary & boulder collision resolution
    const distFromOrigin = Math.hypot(nextX, nextY);
    if (distFromOrigin > WORLD_RADIUS - 12) {
      const sc = (WORLD_RADIUS - 12) / distFromOrigin;
      nextX *= sc;
      nextY *= sc;
      state.velocity *= 0.4;
    }

    for (const rock of rocks) {
      const dx = nextX - rock.x;
      const dy = nextY - rock.y;
      const d = Math.hypot(dx, dy);
      const minDist = rock.r + 5.5;
      if (d < minDist && d > 0.001) {
        nextX = rock.x + (dx / d) * minDist;
        nextY = rock.y + (dy / d) * minDist;
        state.velocity *= 0.35;
      }
    }

    const stepDist = Math.hypot(nextX - state.x, nextY - state.y);
    state.odometer += stepDist;
    state.x = nextX;
    state.y = nextY;

    // Tire Tracks
    if (Math.hypot(state.x - state.lastTrackX, state.y - state.lastTrackY) > 2.8) {
      const nx = -Math.sin(state.heading) * 3.8;
      const ny = Math.cos(state.heading) * 3.8;
      state.tracks.push({
        lx: state.x - nx, ly: state.y - ny,
        rx: state.x + nx, ry: state.y + ny
      });
      if (state.tracks.length > 520) state.tracks.shift();
      state.lastTrackX = state.x;
      state.lastTrackY = state.y;
    }

    // Terrain Pitch / Roll & Rocker-Bogie Articulation
    const cosH = Math.cos(state.heading);
    const sinH = Math.sin(state.heading);
    const sampleH = (fwd, side) =>
      getTerrainElevation(state.x + cosH * fwd - sinH * side, state.y + sinH * fwd + cosH * side);

    const hFL = sampleH(4.5, -3.5);
    const hML = sampleH(0.0, -3.5);
    const hRL = sampleH(-4.5, -3.5);
    const hFR = sampleH(4.5, 3.5);
    const hMR = sampleH(0.0, 3.5);
    const hRR = sampleH(-4.5, 3.5);

    const targetPitch = Math.atan2(((hFL + hFR) * 0.5 - (hRL + hRR) * 0.5), 9.0) * (180 / Math.PI) * 2.1;
    const targetRoll = Math.atan2(((hFL + hML + hRL) / 3 - (hFR + hMR + hRR) / 3), 7.0) * (180 / Math.PI) * 2.1;

    state.pitchDeg += (targetPitch - state.pitchDeg) * Math.min(1, dt * 8);
    state.rollDeg += (targetRoll - state.rollDeg) * Math.min(1, dt * 8);

    state.rockerL += ((hFL - (hML + hRL) * 0.5) * 0.08 - state.rockerL) * Math.min(1, dt * 10);
    state.rockerR += ((hFR - (hMR + hRR) * 0.5) * 0.08 - state.rockerR) * Math.min(1, dt * 10);
    state.bogieL += ((hML - hRL) * 0.1 - state.bogieL) * Math.min(1, dt * 10);
    state.bogieR += ((hMR - hRR) * 0.1 - state.bogieR) * Math.min(1, dt * 10);

    // 6-Wheel Individual Steering & RPMs
    const speedMag = Math.hypot(state.velocity, state.lateralVel);
    state.wheels.forEach((w) => {
      let targetSteer = 0;
      if (state.driveMode === "POINT_TURN") {
        targetSteer = w.axle === 1 ? -w.side * 42 : w.axle === -1 ? w.side * 42 : 0;
      } else if (state.driveMode === "CRAB") {
        targetSteer = Math.atan2(state.lateralVel, Math.abs(state.velocity) + 0.01) * (180 / Math.PI);
        if (Math.abs(state.steerCmd) > 0.05 && Math.abs(state.throttleCmd) < 0.05) {
          targetSteer = state.steerCmd * 78;
        }
      } else {
        targetSteer = w.axle === 1 ? state.steerCmd * 32 : w.axle === -1 ? -state.steerCmd * 26 : 0;
      }
      w.steerDeg += (targetSteer - w.steerDeg) * Math.min(1, dt * 12);

      let wheelSpeed = state.velocity;
      if (state.driveMode === "POINT_TURN") {
        wheelSpeed = state.angularVel * w.side * 3.8;
      } else if (state.driveMode === "CRAB") {
        wheelSpeed = Math.hypot(state.velocity, state.lateralVel) * (state.velocity >= -0.05 ? 1 : -1);
      } else {
        wheelSpeed += state.angularVel * w.side * 2.2;
      }
      w.rot += wheelSpeed * dt * 0.85;
      w.rpm = Math.round(wheelSpeed * 11.5);
      w.load = Math.min(100, Math.abs(w.rpm) * 0.58 + (Math.abs(state.pitchDeg) * 1.4));
      const targetTemp = 27.5 + w.load * 0.18;
      w.temp += (targetTemp - w.temp) * Math.min(1, dt * 0.6);
    });

    // LiDAR Sweep
    if (state.lidarOn) {
      state.lidarAngle = (state.lidarAngle + dt * 3.6) % (Math.PI * 2);
      const rayAngle = state.heading + state.lidarAngle;
      const rx = Math.cos(rayAngle);
      const ry = Math.sin(rayAngle);
      let hitDist = 115;
      for (const rock of rocks) {
        const ocx = rock.x - state.x;
        const ocy = rock.y - state.y;
        const proj = ocx * rx + ocy * ry;
        if (proj > 0 && proj < hitDist) {
          const perp = Math.abs(ocx * ry - ocy * rx);
          if (perp < rock.r) {
            hitDist = proj - rock.r * 0.6;
          }
        }
      }
      if (hitDist < 112) {
        state.lidarHits.push({
          x: state.x + rx * hitDist,
          y: state.y + ry * hitDist,
          life: 1.0
        });
        if (state.lidarHits.length > 140) state.lidarHits.shift();
      }
      state.lidarHits.forEach((h) => (h.life -= dt * 0.45));
      state.lidarHits = state.lidarHits.filter((h) => h.life > 0.05);
    }

    // Power Telemetry
    const activePower =
      18 +
      speedMag * 7.2 +
      Math.abs(state.angularVel) * 24 +
      (state.headlights ? 12 : 0) +
      (state.lidarOn ? 9 : 0) +
      (state.laserTimer > 0 ? 45 : 0);
    state.motorDrawW += (activePower - state.motorDrawW) * Math.min(1, dt * 5);

    const solarGain = state.envMode === "DAY" ? 184 : state.envMode === "DUST" ? 126 : 92; // MMRTG baseline 92W
    state.solarW += (solarGain - state.solarW) * Math.min(1, dt * 2);
    const netPower = state.solarW - state.motorDrawW;
    state.battery = Math.max(5, Math.min(100, state.battery + netPower * 0.00018 * dt));
    state.coreTemp = 23.8 + state.motorDrawW * 0.035;

    // Periodic Command Telemetry Transmission over Working Address
    const now = performance.now();
    if (now - state.lastTxTime > 220 && (Math.abs(state.throttleCmd) > 0.05 || Math.abs(state.steerCmd) > 0.05)) {
      state.lastTxTime = now;
      transmitCommandPacket({
        cmd: "DRIVE",
        v: +state.velocity.toFixed(2),
        steer: +state.steerCmd.toFixed(2),
        mode: state.driveMode
      }, false);
    }
    if (now - state.lastTelemetryLogTime > 2800 && Math.abs(state.velocity) > 0.4) {
      state.lastTelemetryLogTime = now;
      appendLog("tx", `TX -> ${state.address} {"cmd":"DRIVE","v":${state.velocity.toFixed(2)},"hdg":${Math.round(((state.heading * 180) / Math.PI + 360) % 360)}}`);
    }
  }

  // =========================================================================
  // 8. REALISTIC ARTICULATED ROVER CANVAS RENDERER
  // =========================================================================
  function drawRoverModel() {
    const canvas = el.roverModelCanvas;
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    // Subtle engineering blueprint grid
    ctx.strokeStyle = "rgba(30, 52, 82, 0.35)";
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 30) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y < H; y += 30) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    if (state.roverView === "side") {
      drawRoverSideProfile(ctx, W, H);
    } else if (state.roverView === "top") {
      drawRoverTopCAD(ctx, W, H);
    } else {
      drawRoverIsometric3D(ctx, W, H);
    }
  }

  function drawRoverIsometric3D(ctx, W, H) {
    const cx = W * 0.5;
    const cy = H * 0.62;
    const scale = 2.05;
    const pitchRad = (state.pitchDeg * Math.PI) / 180 * 0.55;
    const rollRad = (state.rollDeg * Math.PI) / 180 * 0.55;

    // 3D Isometric projection with live chassis pitch & roll
    function proj(lx, ly, lz, applyTilt = true) {
      let x = lx;
      let y = ly;
      let z = lz;
      if (applyTilt) {
        // Roll around X (forward axis)
        const y1 = y * Math.cos(rollRad) - z * Math.sin(rollRad);
        const z1 = y * Math.sin(rollRad) + z * Math.cos(rollRad);
        // Pitch around Y (lateral axis)
        const x2 = x * Math.cos(pitchRad) + z1 * Math.sin(pitchRad);
        const z2 = -x * Math.sin(pitchRad) + z1 * Math.cos(pitchRad);
        x = x2;
        y = y1;
        z = z2;
      }
      // Isometric view angle (~32 deg azimuth, ~24 deg elevation)
      const isoX = (x * 0.84 - y * 0.72) * scale;
      const isoY = (x * 0.32 + y * 0.42 - z * 0.92) * scale;
      return { x: cx + isoX, y: cy + isoY };
    }

    function poly3D(pts, fill, stroke, lineWidth = 1.2) {
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const s = proj(p[0], p[1], p[2]);
        if (idx === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.closePath();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
      }
    }

    function line3D(a, b, color, width = 3) {
      const p1 = proj(a[0], a[1], a[2]);
      const p2 = proj(b[0], b[1], b[2]);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }

    function drawWheel3D(wx, wy, wz, wheelObj) {
      const steer = (wheelObj.steerDeg * Math.PI) / 180;
      const r = 17;
      const width = 12;
      const cosS = Math.cos(steer);
      const sinS = Math.sin(steer);
      const segments = 14;

      // Draw outer and inner tire rings
      const outerPts = [];
      const innerPts = [];
      for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2 + wheelObj.rot;
        const lx = Math.cos(a) * r;
        const lz = Math.sin(a) * r;
        // Rotate by steering around Z, offset by lateral width
        const rxOut = lx * cosS - (width / 2) * sinS;
        const ryOut = lx * sinS + (width / 2) * cosS;
        const rxIn = lx * cosS - (-width / 2) * sinS;
        const ryIn = lx * sinS + (-width / 2) * cosS;
        outerPts.push(proj(wx + rxOut, wy + ryOut, wz + lz));
        innerPts.push(proj(wx + rxIn, wy + ryIn, wz + lz));
      }

      // Tire barrel
      ctx.fillStyle = "#18202c";
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 1;
      for (let i = 0; i < segments; i++) {
        const j = (i + 1) % segments;
        ctx.beginPath();
        ctx.moveTo(outerPts[i].x, outerPts[i].y);
        ctx.lineTo(outerPts[j].x, outerPts[j].y);
        ctx.lineTo(innerPts[j].x, innerPts[j].y);
        ctx.lineTo(innerPts[i].x, innerPts[i].y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Outer rim face
      ctx.beginPath();
      outerPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = "#0f172a";
      ctx.fill();
      ctx.strokeStyle = "#64748b";
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Machined titanium spokes (rotate live!)
      const hub = proj(wx - (width / 2) * sinS, wy + (width / 2) * cosS, wz);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + wheelObj.rot;
        const sx = Math.cos(a) * (r * 0.72);
        const sz = Math.sin(a) * (r * 0.72);
        const pt = proj(wx + sx * cosS - (width / 2) * sinS, wy + sx * sinS + (width / 2) * cosS, wz + sz);
        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(hub.x, hub.y);
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
      }

      // Anodized gold/cyan hub actuator cap
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath();
      ctx.arc(hub.x, hub.y, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Ground Shadow Ellipse
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.52)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + 42, 138, 56, -0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Far-side Wheels & Rocker-Bogie (Right Side: y = -46)
    const rLift = state.rockerR * 12;
    const bLiftR = state.bogieR * 10;
    const lLift = state.rockerL * 12;
    const bLiftL = state.bogieL * 10;

    // Far wheels (FR, MR, RR)
    drawWheel3D(54, -48, -2 + rLift, state.wheels[1]);
    drawWheel3D(0, -48, -2 - bLiftR, state.wheels[3]);
    drawWheel3D(-56, -48, -2 + bLiftR, state.wheels[5]);

    // Far Rocker-Bogie Titanium Struts
    line3D([22, -40, 26], [54, -46, 0 + rLift], "#94a3b8", 3.5); // Front rocker
    line3D([22, -40, 26], [-24, -42, 16], "#94a3b8", 3.5); // Rear rocker to bogie pivot
    line3D([-24, -42, 16], [0, -46, 0 - bLiftR], "#cbd5e1", 3); // Bogie mid
    line3D([-24, -42, 16], [-56, -46, 0 + bLiftR], "#cbd5e1", 3); // Bogie rear

    // Differential Linkage Bar on Chassis Top
    line3D([18, -36, 36], [18, 36, 36], "#64748b", 3);

    // Main Warm Electronics Box (WEB) Chassis
    // Bottom & Side Gold Kapton MLI Thermal Foil
    poly3D(
      [[-52, -32, 12], [48, -32, 12], [48, 32, 12], [-52, 32, 12]],
      "#1e293b", "#475569"
    );
    // Right/Back MLI Foil Wall
    poly3D(
      [[-52, -32, 12], [48, -32, 12], [48, -32, 34], [-52, -32, 34]],
      "#b45309", "#f59e0b"
    );
    // Left MLI Foil Wall (Visible Front-Left)
    poly3D(
      [[-52, 32, 12], [48, 32, 12], [48, 32, 34], [-52, 32, 34]],
      "#d97706", "#fbbf24"
    );
    // Front Nose Bulkhead with HazCam Lenses
    poly3D(
      [[48, -32, 12], [48, 32, 12], [48, 32, 34], [48, -32, 34]],
      "#334155", "#94a3b8"
    );
    // Rear Bulkhead
    poly3D(
      [[-52, -32, 12], [-52, 32, 12], [-52, 32, 34], [-52, -32, 34]],
      "#1e293b", "#64748b"
    );

    // Top Carbon-Fiber Deck + Photovoltaic Solar Wing Panels
    poly3D(
      [[-54, -36, 34], [50, -36, 34], [50, 36, 34], [-54, 36, 34]],
      "#0f172a", "#38bdf8", 1.4
    );
    // Left & Right Solar Wing Arrays
    poly3D(
      [[-42, -52, 33], [16, -52, 33], [16, -34, 34], [-42, -34, 34]],
      "#172554", "#3b82f6", 1
    );
    poly3D(
      [[-42, 34, 34], [16, 34, 34], [16, 52, 33], [-42, 52, 33]],
      "#1e3a8a", "#60a5fa", 1
    );

    // Front HazCam Stereo Eyes + Status Strip
    const hazL = proj(49, 14, 23);
    const hazR = proj(49, -14, 23);
    [hazL, hazR].forEach((p) => {
      ctx.fillStyle = "#00e5ff";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.8, 0, Math.PI * 2);
      ctx.fill();
    });

    // Rear MMRTG Nuclear Power Cylinder + Radiator Fins
    line3D([-52, 0, 26], [-72, 0, 34], "#475569", 10);
    for (let f = 0; f < 4; f++) {
      const fx = -56 - f * 4.5;
      const fz = 27 + f * 1.8;
      line3D([fx, -11, fz], [fx, 11, fz], "#94a3b8", 2.2);
    }

    // High-Gain Parabolic Dish Antenna (rotates slowly)
    const dishBase = proj(-36, -16, 35);
    const dishRim = proj(-36, -16, 52);
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(dishBase.x, dishBase.y);
    ctx.lineTo(dishRim.x, dishRim.y);
    ctx.stroke();
    ctx.fillStyle = "#e2e8f0";
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(dishRim.x, dishRim.y - 3, 14, 6, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Feed horn
    ctx.strokeStyle = "#64748b";
    ctx.beginPath();
    ctx.moveTo(dishRim.x, dishRim.y - 3);
    ctx.lineTo(dishRim.x + 5, dishRim.y - 13);
    ctx.stroke();

    // Articulated Remote Sensing Mast (Pan + Tilt!)
    const mastBase = [32, 16, 34];
    const mastTop = [32, 16, 76];
    line3D(mastBase, mastTop, "#e2e8f0", 4.5);

    const panRad = (state.mastPan * Math.PI) / 180;
    const tiltRad = (state.mastTilt * Math.PI) / 180;
    const camDirX = Math.cos(panRad) * Math.cos(tiltRad);
    const camDirY = Math.sin(panRad) * Math.cos(tiltRad);
    const camDirZ = Math.sin(tiltRad);

    const headCenter = proj(32, 16, 78);
    const headFront = proj(32 + camDirX * 14, 16 + camDirY * 14, 78 + camDirZ * 14);

    // Mast Head Housing
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 11;
    ctx.lineCap = "butt";
    ctx.beginPath();
    ctx.moveTo(headCenter.x, headCenter.y);
    ctx.lineTo(headFront.x, headFront.y);
    ctx.stroke();

    // Sapphire Stereo Lenses + ChemCam Eye
    ctx.fillStyle = "#0ea5e9";
    ctx.beginPath();
    ctx.arc(headFront.x, headFront.y, 4, 0, Math.PI * 2);
    ctx.fill();

    // Volumetric Headlight Cones from Mast
    if (state.headlights) {
      const beamEnd = proj(32 + camDirX * 115, 16 + camDirY * 115, Math.max(-10, 78 + camDirZ * 115 - 38));
      const grad = ctx.createLinearGradient(headFront.x, headFront.y, beamEnd.x, beamEnd.y);
      grad.addColorStop(0, "rgba(224, 247, 255, 0.34)");
      grad.addColorStop(1, "rgba(0, 229, 255, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(headFront.x, headFront.y);
      ctx.lineTo(beamEnd.x - 28, beamEnd.y + 12);
      ctx.lineTo(beamEnd.x + 28, beamEnd.y - 12);
      ctx.closePath();
      ctx.fill();
    }

    // ChemCam Laser Beam when firing!
    if (state.laserTimer > 0) {
      const targetPt = proj(32 + camDirX * 130, 16 + camDirY * 130, 10);
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(headFront.x, headFront.y);
      ctx.lineTo(targetPt.x, targetPt.y);
      ctx.stroke();
      ctx.strokeStyle = "#00e5ff";
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(targetPt.x, targetPt.y, 6 * state.laserTimer + 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5-DOF Robotic Sample Arm (extends forward as armProgress 0->1)
    const armExt = state.armProgress;
    const sh = [48, -6, 22];
    const elPt = [56 + armExt * 24, -6 + armExt * 8, 30 + armExt * 10];
    const wrPt = [52 + armExt * 46, -2 + armExt * 12, 16 - armExt * 12];
    line3D(sh, elPt, "#f59e0b", 4);
    line3D(elPt, wrPt, "#e2e8f0", 3.2);
    const drillPt = proj(wrPt[0], wrPt[1], wrPt[2]);
    ctx.fillStyle = state.drillSpin > 0 ? "#00e5ff" : "#94a3b8";
    ctx.beginPath();
    ctx.arc(drillPt.x, drillPt.y, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Near-side Rocker-Bogie & Wheels (Left Side: y = +46)
    line3D([22, 40, 26], [54, 46, 0 + lLift], "#cbd5e1", 3.8);
    line3D([22, 40, 26], [-24, 42, 16], "#cbd5e1", 3.8);
    line3D([-24, 42, 16], [0, 46, 0 - bLiftL], "#e2e8f0", 3.2);
    line3D([-24, 42, 16], [-56, 46, 0 + bLiftL], "#e2e8f0", 3.2);

    drawWheel3D(54, 48, -2 + lLift, state.wheels[0]);
    drawWheel3D(0, 48, -2 - bLiftL, state.wheels[2]);
    drawWheel3D(-56, 48, -2 + bLiftL, state.wheels[4]);
  }

  function drawRoverSideProfile(ctx, W, H) {
    const cx = W * 0.48;
    const gy = H * 0.76;

    // Live Terrain Ground Curve under wheels
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let px = 0; px <= W; px += 8) {
      const m = (px - cx) * 0.04;
      const elev = getTerrainElevation(
        state.x + Math.cos(state.heading) * m,
        state.y + Math.sin(state.heading) * m
      );
      const py = gy - elev * 6;
      if (px === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // Chassis Deck
    ctx.save();
    ctx.translate(cx, gy - 68);
    ctx.rotate((-state.pitchDeg * Math.PI) / 180 * 0.6);

    // Gold MLI Main Body
    ctx.fillStyle = "#b45309";
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 2;
    ctx.fillRect(-95, -24, 185, 44);
    ctx.strokeRect(-95, -24, 185, 44);

    // Top Deck
    ctx.fillStyle = "#0f172a";
    ctx.strokeStyle = "#38bdf8";
    ctx.fillRect(-102, -32, 200, 10);
    ctx.strokeRect(-102, -32, 200, 10);

    // MMRTG Rear
    ctx.fillStyle = "#475569";
    ctx.fillRect(-132, -20, 36, 20);

    // Mast & Head
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(54, -32);
    ctx.lineTo(54, -110);
    ctx.stroke();

    ctx.save();
    ctx.translate(54, -112);
    ctx.rotate((-state.mastTilt * Math.PI) / 180);
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(-12, -10, 34, 18);
    ctx.fillStyle = "#00e5ff";
    ctx.beginPath();
    ctx.arc(20, -1, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Sample Arm
    const ext = state.armProgress;
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(90, 0);
    ctx.lineTo(110 + ext * 35, -18 + ext * 10);
    ctx.lineTo(105 + ext * 70, 22 + ext * 16);
    ctx.stroke();

    ctx.restore();

    // Wheels & Rocker-Bogie
    const wxList = [cx - 98, cx, cx + 98];
    const wObjs = [state.wheels[4], state.wheels[2], state.wheels[0]];
    const wY = [
      gy - 22 - state.bogieL * 18,
      gy - 22 + state.bogieL * 18,
      gy - 22 - state.rockerL * 22
    ];

    // Struts
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(cx + 38, gy - 62);
    ctx.lineTo(wxList[2], wY[2]);
    ctx.moveTo(cx + 38, gy - 62);
    ctx.lineTo(cx - 48, gy - 48);
    ctx.lineTo(wxList[1], wY[1]);
    ctx.moveTo(cx - 48, gy - 48);
    ctx.lineTo(wxList[0], wY[0]);
    ctx.stroke();

    wxList.forEach((wx, idx) => {
      const wy = wY[idx];
      ctx.fillStyle = "#18202c";
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(wx, wy, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      for (let s = 0; s < 5; s++) {
        const a = (s / 5) * Math.PI * 2 + wObjs[idx].rot;
        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + Math.cos(a) * 20, wy + Math.sin(a) * 20);
        ctx.stroke();
      }
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath();
      ctx.arc(wx, wy, 6, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawRoverTopCAD(ctx, W, H) {
    const cx = W * 0.5;
    const cy = H * 0.52;

    ctx.save();
    ctx.translate(cx, cy);

    // Heading Forward Arrow
    ctx.strokeStyle = "rgba(0, 229, 255, 0.3)";
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(0, -145);
    ctx.lineTo(0, 145);
    ctx.stroke();
    ctx.setLineDash([]);

    // 6 Wheels with exact Steering Angles!
    const wheelCoords = [
      { w: state.wheels[0], x: -68, y: -82 },
      { w: state.wheels[1], x: 68, y: -82 },
      { w: state.wheels[2], x: -68, y: 0 },
      { w: state.wheels[3], x: 68, y: 0 },
      { w: state.wheels[4], x: -68, y: 82 },
      { w: state.wheels[5], x: 68, y: 82 }
    ];

    // Suspension axles
    ctx.strokeStyle = "#64748b";
    ctx.lineWidth = 4;
    wheelCoords.forEach((wc) => {
      ctx.beginPath();
      ctx.moveTo(wc.x > 0 ? 44 : -44, wc.y * 0.85);
      ctx.lineTo(wc.x, wc.y);
      ctx.stroke();

      ctx.save();
      ctx.translate(wc.x, wc.y);
      ctx.rotate((wc.w.steerDeg * Math.PI) / 180);
      ctx.fillStyle = "#1e293b";
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.fillRect(-11, -22, 22, 44);
      ctx.strokeRect(-11, -22, 22, 44);

      // Animated tread lines
      const off = ((wc.w.rot * 10) % 10 + 10) % 10;
      ctx.strokeStyle = "#64748b";
      ctx.lineWidth = 1.5;
      for (let ty = -18 + off; ty < 20; ty += 10) {
        ctx.beginPath();
        ctx.moveTo(-10, ty);
        ctx.lineTo(10, ty);
        ctx.stroke();
      }
      ctx.restore();
    });

    // Main Chassis Deck
    ctx.fillStyle = "#0f172a";
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 2;
    ctx.fillRect(-48, -90, 96, 178);
    ctx.strokeRect(-48, -90, 96, 178);

    // Solar Panels
    ctx.fillStyle = "#172554";
    ctx.strokeStyle = "#3b82f6";
    ctx.fillRect(-40, -30, 80, 90);
    ctx.strokeRect(-40, -30, 80, 90);

    // Mast Pan Indicator
    ctx.save();
    ctx.translate(-20, -64);
    ctx.rotate((state.mastPan * Math.PI) / 180);
    ctx.fillStyle = "rgba(0, 229, 255, 0.22)";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 56, -Math.PI / 2 - 0.32, -Math.PI / 2 + 0.32);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(-10, -8, 20, 14);
    ctx.restore();

    // Sample Arm Reach
    const ext = state.armProgress;
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(12, -90);
    ctx.lineTo(22 * ext, -96 - ext * 44);
    ctx.stroke();

    ctx.restore();
  }

  // =========================================================================
  // 9. TACTICAL TERRAIN & LIDAR MAP RENDERER
  // =========================================================================
  function drawTerrainMap() {
    const canvas = el.terrainMapCanvas;
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    const scale = 0.68; // px per meter

    // Sky/Ground Base by Environment Mode
    const bg =
      state.envMode === "NIGHT" ? "#04070d" : state.envMode === "DUST" ? "#1d140c" : "#12171f";
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(W / 2 - state.x * scale, H / 2 - state.y * scale);

    // World Coordinate Grid (every 50m)
    const minGX = Math.floor((state.x - W / (2 * scale)) / 50) * 50;
    const maxGX = Math.ceil((state.x + W / (2 * scale)) / 50) * 50;
    const minGY = Math.floor((state.y - H / (2 * scale)) / 50) * 50;
    const maxGY = Math.ceil((state.y + H / (2 * scale)) / 50) * 50;

    ctx.strokeStyle = state.envMode === "NIGHT" ? "rgba(0, 229, 255, 0.08)" : "rgba(148, 163, 184, 0.1)";
    ctx.lineWidth = 1;
    for (let gx = minGX; gx <= maxGX; gx += 50) {
      ctx.beginPath();
      ctx.moveTo(gx * scale, minGY * scale);
      ctx.lineTo(gx * scale, maxGY * scale);
      ctx.stroke();
    }
    for (let gy = minGY; gy <= maxGY; gy += 50) {
      ctx.beginPath();
      ctx.moveTo(minGX * scale, gy * scale);
      ctx.lineTo(maxGX * scale, gy * scale);
      ctx.stroke();
    }

    // World Boundary Ring
    ctx.strokeStyle = "rgba(239, 68, 68, 0.35)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, WORLD_RADIUS * scale, 0, Math.PI * 2);
    ctx.stroke();

    // Craters
    for (const c of craters) {
      const cx = c.x * scale;
      const cy = c.y * scale;
      const cr = c.r * scale;
      const grad = ctx.createRadialGradient(cx, cy, cr * 0.2, cx, cy, cr * 1.15);
      grad.addColorStop(0, "rgba(0, 0, 0, 0.45)");
      grad.addColorStop(0.85, "rgba(60, 48, 38, 0.16)");
      grad.addColorStop(1, "rgba(255, 255, 255, 0.04)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, cr * 1.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Home Base Pad at (0,0)
    ctx.strokeStyle = "#10b981";
    ctx.fillStyle = "rgba(16, 185, 129, 0.12)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 18 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#34d399";
    ctx.font = "bold 9px monospace";
    ctx.fillText("HOME BASE", -24, -16);

    // Persistent Wheel Tracks
    ctx.strokeStyle = state.envMode === "NIGHT" ? "rgba(56, 189, 248, 0.18)" : "rgba(180, 130, 90, 0.25)";
    ctx.lineWidth = 2;
    if (state.tracks.length > 1) {
      ctx.beginPath();
      for (let i = 0; i < state.tracks.length; i++) {
        const t = state.tracks[i];
        if (i === 0) ctx.moveTo(t.lx * scale, t.ly * scale);
        else ctx.lineTo(t.lx * scale, t.ly * scale);
      }
      ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < state.tracks.length; i++) {
        const t = state.tracks[i];
        if (i === 0) ctx.moveTo(t.rx * scale, t.ry * scale);
        else ctx.lineTo(t.rx * scale, t.ry * scale);
      }
      ctx.stroke();
    }

    // Mineral Sample Sites
    for (const s of sampleSites) {
      const sx = s.x * scale;
      const sy = s.y * scale;
      ctx.strokeStyle = s.collected ? "#475569" : "#00e5ff";
      ctx.fillStyle = s.collected ? "rgba(71, 85, 105, 0.3)" : "rgba(0, 229, 255, 0.2)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sx, sy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = s.collected ? "#64748b" : "#a5f3fc";
      ctx.font = "9px monospace";
      ctx.fillText(s.id, sx + 8, sy + 3);
    }

    // Rocks / Boulders
    for (const r of rocks) {
      ctx.fillStyle = state.envMode === "NIGHT" ? "#1e293b" : `hsl(${r.hue}, 24%, 28%)`;
      ctx.strokeStyle = "rgba(148, 163, 184, 0.28)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      r.pts.forEach((pt, idx) => {
        const px = (r.x + pt.x) * scale;
        const py = (r.y + pt.y) * scale;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // LiDAR Sweep Cone & Obstacle Returns
    if (state.lidarOn) {
      const rx = state.x * scale;
      const ry = state.y * scale;
      const ang = state.heading + state.lidarAngle;
      const rad = 115 * scale;
      const grad = ctx.createRadialGradient(rx, ry, 2, rx, ry, rad);
      grad.addColorStop(0, "rgba(0, 229, 255, 0.26)");
      grad.addColorStop(1, "rgba(0, 229, 255, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.arc(rx, ry, rad, ang - 0.35, ang);
      ctx.closePath();
      ctx.fill();

      for (const hit of state.lidarHits) {
        ctx.fillStyle = `rgba(0, 229, 255, ${hit.life.toFixed(2)})`;
        ctx.fillRect(hit.x * scale - 1.5, hit.y * scale - 1.5, 3, 3);
      }
    }

    // Active Waypoint Line & Beacon
    if (state.waypoint) {
      const wx = state.waypoint.x * scale;
      const wy = state.waypoint.y * scale;
      ctx.strokeStyle = "rgba(245, 158, 11, 0.65)";
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(state.x * scale, state.y * scale);
      ctx.lineTo(wx, wy);
      ctx.stroke();
      ctx.setLineDash([]);

      const pulse = 7 + Math.sin(performance.now() * 0.008) * 3;
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(wx, wy, pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#fbbf24";
      ctx.font = "bold 10px monospace";
      ctx.fillText(state.waypoint.label, wx + 10, wy - 6);
    }

    // Rover Icon & Headlight Cones on Map
    ctx.save();
    ctx.translate(state.x * scale, state.y * scale);
    ctx.rotate(state.heading);

    if (state.headlights) {
      const beam = ctx.createLinearGradient(6, 0, 90, 0);
      beam.addColorStop(0, "rgba(224, 247, 255, 0.42)");
      beam.addColorStop(1, "rgba(0, 229, 255, 0)");
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(6, -3);
      ctx.lineTo(95, -28);
      ctx.lineTo(95, 28);
      ctx.lineTo(6, 3);
      ctx.closePath();
      ctx.fill();
    }

    // Mast Camera View Cone
    const mastRad = (state.mastPan * Math.PI) / 180;
    ctx.save();
    ctx.rotate(mastRad);
    ctx.fillStyle = "rgba(16, 185, 129, 0.14)";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 48, -0.35, 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Mini Rover Silhouette
    ctx.fillStyle = "#f59e0b";
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.2;
    ctx.fillRect(-7, -5, 14, 10);
    ctx.strokeRect(-7, -5, 14, 10);
    ctx.fillStyle = "#00e5ff";
    ctx.fillRect(5, -3, 3, 6);

    ctx.restore();
    ctx.restore();
  }

  // =========================================================================
  // 10. LIVE MASTCAM-Z FPV PERSPECTIVE RENDERER
  // =========================================================================
  function drawMastCamFPV() {
    const canvas = el.mastCamCanvas;
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const camYaw = state.heading + (state.mastPan * Math.PI) / 180;
    const horizonY = H * 0.46 + (state.mastTilt + state.pitchDeg) * 1.9;

    // Sky & Ground Gradient based on Camera Filter & Env Mode
    let skyTop = "#0d1b2a";
    let skyBot = "#4a3324";
    let groundTop = "#5c3b28";
    let groundBot = "#211510";

    if (state.envMode === "NIGHT") {
      skyTop = "#02040a";
      skyBot = "#0a1324";
      groundTop = "#101824";
      groundBot = "#05070c";
    } else if (state.envMode === "DUST") {
      skyTop = "#3b2314";
      skyBot = "#7c4a26";
      groundTop = "#693e20";
      groundBot = "#2e1a0d";
    }

    if (state.camFilter === "IR_THERMAL") {
      skyTop = "#090424";
      skyBot = "#1e1b6e";
      groundTop = "#7c1d6f";
      groundBot = "#f97316";
    } else if (state.camFilter === "NIGHT_VIS") {
      skyTop = "#021208";
      skyBot = "#073618";
      groundTop = "#0b4d22";
      groundBot = "#031a0b";
    }

    ctx.save();
    ctx.translate(W / 2, horizonY);
    ctx.rotate((-state.rollDeg * Math.PI) / 180 * 0.45);
    ctx.translate(-W / 2, -horizonY);

    const skyGrad = ctx.createLinearGradient(0, -40, 0, horizonY);
    skyGrad.addColorStop(0, skyTop);
    skyGrad.addColorStop(1, skyBot);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-40, -60, W + 80, horizonY + 60);

    const gndGrad = ctx.createLinearGradient(0, horizonY, 0, H + 60);
    gndGrad.addColorStop(0, groundTop);
    gndGrad.addColorStop(1, groundBot);
    ctx.fillStyle = gndGrad;
    ctx.fillRect(-40, horizonY, W + 80, H - horizonY + 80);

    // Distant Ridge Mountain Silhouette
    ctx.fillStyle = state.camFilter === "NIGHT_VIS" ? "#093c1b" : "rgba(25, 20, 18, 0.55)";
    ctx.beginPath();
    ctx.moveTo(-40, horizonY + 5);
    for (let sx = -40; sx <= W + 40; sx += 18) {
      const worldAng = camYaw + ((sx - W / 2) / W) * 1.15;
      const ridgeH = Math.sin(worldAng * 5) * 9 + Math.cos(worldAng * 11) * 5 + 10;
      ctx.lineTo(sx, horizonY - ridgeH);
    }
    ctx.lineTo(W + 40, horizonY + 5);
    ctx.closePath();
    ctx.fill();

    // Project 3D Rocks & Sample Sites into Camera View
    const fov = 1.05;
    const drawables = [];

    for (const r of rocks) {
      const dx = r.x - state.x;
      const dy = r.y - state.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 220 || dist < 3) continue;
      let ang = Math.atan2(dy, dx) - camYaw;
      while (ang > Math.PI) ang -= Math.PI * 2;
      while (ang < -Math.PI) ang += Math.PI * 2;
      if (Math.abs(ang) < fov * 0.72) {
        drawables.push({ type: "rock", dist, ang, r });
      }
    }

    for (const s of sampleSites) {
      if (s.collected) continue;
      const dx = s.x - state.x;
      const dy = s.y - state.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 220 || dist < 3) continue;
      let ang = Math.atan2(dy, dx) - camYaw;
      while (ang > Math.PI) ang -= Math.PI * 2;
      while (ang < -Math.PI) ang += Math.PI * 2;
      if (Math.abs(ang) < fov * 0.72) {
        drawables.push({ type: "sample", dist, ang, s });
      }
    }

    drawables.sort((a, b) => b.dist - a.dist);

    for (const item of drawables) {
      const sx = W / 2 + (item.ang / (fov * 0.5)) * (W * 0.5);
      const sy = horizonY + (155 / (item.dist + 4));
      if (item.type === "rock") {
        const size = Math.max(4, (item.r * 58) / (item.dist + 3));
        ctx.fillStyle =
          state.camFilter === "IR_THERMAL" ? "#facc15"
          : state.camFilter === "NIGHT_VIS" ? "#22c55e"
          : "#3f2e24";
        ctx.beginPath();
        ctx.ellipse(sx, sy, size * 1.15, size * 0.72, 0, Math.PI, 0);
        ctx.lineTo(sx + size, sy + 3);
        ctx.lineTo(sx - size, sy + 3);
        ctx.closePath();
        ctx.fill();
      } else {
        const size = Math.max(3, 45 / (item.dist + 3));
        ctx.fillStyle = "#00e5ff";
        ctx.beginPath();
        ctx.arc(sx, sy - size, size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Target Waypoint HUD Diamond if in FPV view
    if (state.waypoint) {
      const dx = state.waypoint.x - state.x;
      const dy = state.waypoint.y - state.y;
      const dist = Math.hypot(dx, dy);
      let ang = Math.atan2(dy, dx) - camYaw;
      while (ang > Math.PI) ang -= Math.PI * 2;
      while (ang < -Math.PI) ang += Math.PI * 2;
      if (Math.abs(ang) < fov * 0.65) {
        const sx = W / 2 + (ang / (fov * 0.5)) * (W * 0.5);
        const sy = horizonY + 12;
        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(sx, sy - 9);
        ctx.lineTo(sx + 8, sy);
        ctx.lineTo(sx, sy + 9);
        ctx.lineTo(sx - 8, sy);
        ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = "#fbbf24";
        ctx.font = "9px monospace";
        ctx.fillText(`${dist.toFixed(0)}m`, sx - 10, sy - 12);
      }
    }

    ctx.restore();

    // ChemCam Laser Flash on FPV
    if (state.laserTimer > 0) {
      ctx.strokeStyle = "rgba(239, 68, 68, 0.85)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(W * 0.5, H);
      ctx.lineTo(W * 0.5, H * 0.5);
      ctx.stroke();
      ctx.fillStyle = "rgba(0, 229, 255, 0.7)";
      ctx.beginPath();
      ctx.arc(W * 0.5, H * 0.5, 9 * state.laserTimer, 0, Math.PI * 2);
      ctx.fill();
    }

    // Center Optical Reticle
    ctx.strokeStyle = "rgba(0, 229, 255, 0.6)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, 16, 0, Math.PI * 2);
    ctx.moveTo(W / 2 - 26, H / 2);
    ctx.lineTo(W / 2 - 10, H / 2);
    ctx.moveTo(W / 2 + 10, H / 2);
    ctx.lineTo(W / 2 + 26, H / 2);
    ctx.moveTo(W / 2, H / 2 - 26);
    ctx.lineTo(W / 2, H / 2 - 10);
    ctx.moveTo(W / 2, H / 2 + 10);
    ctx.lineTo(W / 2, H / 2 + 26);
    ctx.stroke();
  }

  // =========================================================================
  // 11. IMU ARTIFICIAL HORIZON & DOM HUD SYNC
  // =========================================================================
  function drawImuHorizon() {
    const canvas = el.imuHorizonCanvas;
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    const cx = W / 2;
    const cy = H / 2;
    const r = Math.min(cx, cy) - 4;

    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    ctx.translate(cx, cy);
    ctx.rotate((-state.rollDeg * Math.PI) / 180);
    const pitchPx = state.pitchDeg * 1.8;

    ctx.fillStyle = "#0b2545";
    ctx.fillRect(-W, -H + pitchPx, W * 2, H);
    ctx.fillStyle = "#4a2e1b";
    ctx.fillRect(-W, pitchPx, W * 2, H);

    ctx.strokeStyle = "#00e5ff";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-W, pitchPx);
    ctx.lineTo(W, pitchPx);
    ctx.stroke();

    ctx.restore();

    // Fixed Aircraft/Rover Datum
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 18, cy);
    ctx.lineTo(cx - 6, cy);
    ctx.lineTo(cx, cy + 5);
    ctx.lineTo(cx + 6, cy);
    ctx.lineTo(cx + 18, cy);
    ctx.stroke();
  }

  function updateHudDOM() {
    // Mission clock
    const secs = Math.floor(state.missionSeconds);
    const hh = String(Math.floor(secs / 3600)).padStart(2, "0");
    const mm = String(Math.floor((secs % 3600) / 60)).padStart(2, "0");
    const ss = String(secs % 60).padStart(2, "0");
    el.missionClock.textContent = `SOL 042 · ${hh}:${mm}:${ss}`;

    // Position & Geo
    el.hudPosTag.textContent = `POS: (${state.x.toFixed(1)}, ${state.y.toFixed(1)}) m`;
    const lat = ORIGIN_LAT - state.y / 42000;
    const lon = ORIGIN_LON + state.x / 42000;
    el.hudGeoTag.textContent = `LAT ${lat.toFixed(4)}°N · LON ${lon.toFixed(4)}°E`;
    el.hudMastAngles.textContent = `PAN ${Math.round(state.mastPan)}° · TILT ${Math.round(state.mastTilt)}°`;

    // IMU & Velocity
    const hdg = Math.round(((state.heading * 180) / Math.PI + 360) % 360);
    el.imuHeadingText.textContent = `HDG ${String(hdg).padStart(3, "0")}°`;
    el.valVelocity.textContent = `${Math.hypot(state.velocity, state.lateralVel).toFixed(2)} m/s`;
    el.valPitch.textContent = `${state.pitchDeg.toFixed(1)}°`;
    el.valRoll.textContent = `${state.rollDeg.toFixed(1)}°`;
    el.valOdometer.textContent = `${state.odometer.toFixed(1)} m`;

    // Stick readout
    el.driveStickReadout.textContent = `THR ${state.throttleCmd.toFixed(2)} · STR ${state.steerCmd.toFixed(2)}`;

    // Wheels
    state.wheels.forEach((w) => {
      const dom = wheelDom[w.id];
      dom.rpm.textContent = `${w.rpm} RPM`;
      dom.steer.textContent = `STR ${Math.round(w.steerDeg)}°`;
      dom.temp.textContent = `${w.temp.toFixed(1)}°C`;
      dom.bar.style.width = `${Math.round(w.load)}%`;
    });

    // Power
    el.wheelTotalPower.textContent = `LOAD: ${Math.round(state.motorDrawW)} W`;
    el.coreTempText.textContent = `CORE: ${state.coreTemp.toFixed(1)}°C`;
    el.barBattery.style.width = `${state.battery.toFixed(1)}%`;
    el.valBattery.textContent = `${state.battery.toFixed(1)}%`;
    el.barSolar.style.width = `${Math.min(100, (state.solarW / 220) * 100).toFixed(0)}%`;
    el.valSolar.textContent = `${Math.round(state.solarW)} W`;
    el.barDraw.style.width = `${Math.min(100, (state.motorDrawW / 240) * 100).toFixed(0)}%`;
    el.valDraw.textContent = `${Math.round(state.motorDrawW)} W`;
  }

  // =========================================================================
  // 12. MAIN ANIMATION LOOP & BOOTSTRAP
  // =========================================================================
  let lastFrame = performance.now();
  let hudTick = 0;

  function frame(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;

    stepPhysics(dt);
    drawRoverModel();
    drawTerrainMap();
    drawMastCamFPV();
    drawImuHorizon();

    hudTick += dt;
    if (hudTick >= 0.08) {
      hudTick = 0;
      updateHudDOM();
    }

    requestAnimationFrame(frame);
  }

  // Boot sequence
  appendLog("sys", "N.E.T.R.A. MK-IV MISSION CONTROL INITIALIZED.");
  appendLog("rx", `CONNECTED TO ${state.address} · 6WD ROCKER-BOGIE ONLINE`);
  appendLog("sys", "TIP: Use WASD/Joysticks to drive, click map or enter Target Address to Auto-Navigate.");
  requestAnimationFrame(frame);
})();
