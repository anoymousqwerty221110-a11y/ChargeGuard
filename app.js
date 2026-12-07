const $ = (id) => document.getElementById(id);
const LOCAL_KEY = 'chargeguard_standalone_v1';

const state = {
  chips: [],
  policy: { enabled: true, threshold: 100, delay: 5, taper: true, taperW: 15, taperS: 30 },
  history: [],
  savedWh: 0,
  mode: null,
  lastTel: 0,
  sim: {},
  tab: 'history',
  powerHistory: [],
  editingId: null,
};

function uid() { return Math.random().toString(36).slice(2, 10); }
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

const defaults = () => [
  { id: uid(), name: 'PCIe Dev Board / GPU Node A1', ch: 1, threshold: null, standbyW: 142, auto: true },
  { id: uid(), name: 'PCIe Dev Board / GPU Node A2', ch: 2, threshold: null, standbyW: 142, auto: true },
  { id: uid(), name: 'Cryo control board', ch: 3, threshold: 95, standbyW: 60, auto: true },
  { id: uid(), name: 'Accelerator test rig', ch: 4, threshold: null, standbyW: 200, auto: false },
];

const runtime = (c) => ({ ...c, on: false, pct: null, watts: 0, lowSince: 0, cutAt: 0, autoOffAt: 0 });

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 2500);
}

function log(msg, kind = 'info') {
  const colors = { tx: 'text-sky-400', rx: 'text-emerald-400', err: 'text-red-400', info: 'text-gray-500', warn: 'text-amber-400' };
  const prefix = { tx: '→', rx: '←', err: '!', info: '•', warn: '⚡' }[kind] || '•';
  const row = document.createElement('div');
  row.innerHTML = `<span class="text-gray-600">${new Date().toLocaleTimeString([], { hour12: false })}</span> <span class="${colors[kind] || 'text-gray-500'}">${prefix} ${esc(msg)}</span>`;
  const l = $('log');
  l.appendChild(row);
  while (l.children.length > 300) l.firstChild.remove();
  l.scrollTop = l.scrollHeight;
}

/* ================= Persistence (localStorage only) ================= */
function snapshot() {
  return {
    chips: state.chips.map(({ id, name, ch, threshold, standbyW, auto }) => ({ id, name, ch, threshold, standbyW, auto })),
    policy: state.policy,
    history: state.history.slice(0, 300),
    savedWh: state.savedWh,
  };
}

function apply(d) {
  if (!d) return false;
  if (Array.isArray(d.chips)) state.chips = d.chips.map(runtime);
  if (d.policy) state.policy = { ...state.policy, ...d.policy };
  if (Array.isArray(d.history)) state.history = d.history;
  if (typeof d.savedWh === 'number') state.savedWh = d.savedWh;
  return true;
}

function load() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (raw) apply(JSON.parse(raw));
    else state.chips = defaults().map(runtime);
  } catch {
    state.chips = defaults().map(runtime);
  }
}

function save() {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(snapshot()));
  } catch (e) {
    console.warn('Save failed', e);
  }
}

/* ================= Connection (Demo only for simplicity) ================= */
function setConn(mode, label) {
  state.mode = mode;
  const on = !!mode;
  $('connDot').className = 'dot ' + (on ? 'bg-emerald-500' : 'bg-gray-500');
  $('connText').textContent = on ? 'Simulated bench' : 'Disconnected';
  $('devStatus').innerHTML = on ? '<span class="text-emerald-400">Online</span>' : '<span class="text-gray-400">Offline</span>';
  $('devPort').textContent = label || '—';
  $('connectBtn').innerHTML = on
    ? '<i data-lucide="unplug"></i><span>Disconnect</span>'
    : '<i data-lucide="plug"></i><span>Connect controller</span>';
  $('connectBtn').className = 'btn w-full justify-center ' + (on ? 'btn-ghost' : 'btn-primary');
  lucide.createIcons();
  renderAll();
}

function connect() {
  if (state.mode) {
    // Disconnect
    state.chips.forEach(c => Object.assign(c, { on: false, watts: 0, pct: null, cutAt: 0, lowSince: 0 }));
    log('Disconnected');
    setConn(null);
    return;
  }

  // Always use demo mode for reliability
  state.sim = {};
  state.chips.forEach(c => {
    state.sim[c.ch] = { pct: 25 + Math.random() * 40, reportsPct: true };
  });
  setConn('demo', 'SIM-BENCH');
  log('Connected to simulated lab bench. Turn nodes on to start.');
  toast('Simulated bench connected');
}

/* ================= Simulation ================= */
function simTick() {
  state.chips.forEach(c => {
    const s = state.sim[c.ch] || (state.sim[c.ch] = { pct: 30, reportsPct: true });
    if (!c.on) {
      c.watts = 0;
      c.pct = s.reportsPct ? Math.round(s.pct) : null;
      return;
    }

    const isPCIe = c.name.includes('PCIe Dev Board');
    const isAccelerator = c.name.includes('Accelerator');

    if (s.pct < 100) {
      // Still charging
      const rate = s.pct < 80 ? 1.8 + Math.random() * 2.2 : 0.6 + Math.random() * 0.8;
      s.pct = Math.min(100, s.pct + rate);

      if (isPCIe) {
        c.watts = +(s.pct < 95 ? 360 + Math.random() * 50 : 140 + Math.random() * 5).toFixed(1);
      } else {
        const peak = 500 + c.ch * 60;
        c.watts = +(s.pct < 80 ? peak + Math.random() * 40 : peak * (100 - s.pct) / 25 + c.standbyW).toFixed(1);
      }
    } else {
      // Reached 100%
      if (isPCIe) {
        // PCIe nodes go to low idle power
        c.watts = +(140 + Math.random() * 5).toFixed(1);
      } else if (isAccelerator) {
        // Accelerator test rig keeps working even after 100%
        // It stays at high power with small fluctuations (continuous test load)
        c.watts = +(180 + Math.random() * 40).toFixed(1);   // keeps "alive"
        // Optional: slowly drift the percentage a little so it doesn't look frozen
        s.pct = 100;
      } else {
        // Other boards go to normal standby
        c.watts = +(c.standbyW * 0.9 + Math.random() * 6).toFixed(1);
      }
    }
    c.pct = Math.floor(s.pct);
  });
  state.lastTel = Date.now();
}
/* ================= Auto shut-off ================= */
const thr = (c) => c.threshold ?? state.policy.threshold;

function makeDecision(telemetry, policy, memory = {}) {
  const now = Date.now();
  const base = {
    deviceId: telemetry.deviceId,
    confidence: 1,
    timestamp: now,
    aiRecommendationId: null,
    remainingMs: 0,
    _memory: memory
  };
  if (policy.doNotCut === true) {
    memory.since = null;
    return { ...base, action: "KEEP", reason: "Auto shut-off is off for this device", source: "safety" };
  }
  if (!telemetry.isPowered) {
    memory.since = null;
    return { ...base, action: "KEEP", reason: "Device is already off", source: "policy" };
  }
  const useCharge = telemetry.stateOfCharge != null && policy.chargeThreshold != null;
  const triggered = useCharge
    ? telemetry.stateOfCharge >= policy.chargeThreshold
    : telemetry.powerW < policy.thresholdW;
  if (!triggered) {
    memory.since = null;
    return {
      ...base,
      action: "KEEP",
      reason: useCharge ? `Charge ${telemetry.stateOfCharge}% is under ${policy.chargeThreshold}%` : "Power is above the cut-off",
      source: "policy"
    };
  }
  if (!memory.since) memory.since = now;
  const delayMs = (Number(policy.delaySec) || 5) * 1000;
  const waited = now - memory.since;
  if (waited >= delayMs) {
    const reason = useCharge
      ? `Reached ${telemetry.stateOfCharge}% (cut-off ${policy.chargeThreshold}%)`
      : `Power below ${policy.thresholdW}W for ${Number(policy.delaySec) || 5}s`;
    return { ...base, action: "CUT", reason, source: "policy" };
  }
  const remainingMs = delayMs - waited;
  return { ...base, action: "WAIT", reason: `Cutting in ${Math.ceil(remainingMs / 1000)}s`, source: "policy", remainingMs };
}
window.makeDecision = makeDecision;

function advise(telemetry) {
  const charge = telemetry.stateOfCharge;
  const idle = charge != null && charge >= 95;
  return {
    recommendationId: "advice-" + telemetry.deviceId,
    suggestion: idle ? "IDLE" : "ACTIVE",
    confidence: idle ? 0.9 : 0.7,
    explanation: idle ? "Charge is high enough to call the device finished" : "Device is still working",
    suggestedAction: idle ? "CUT" : "KEEP",
    modelVersion: "rule-advisor-v0"
  };
}
window.advise = advise;

async function evaluate() {
  const now = Date.now();
  for (const c of state.chips) {
    if (!c.on) continue;
    const useCharge = c.pct != null;
    const telemetry = {
      deviceId: c.id,
      powerW: c.watts,
      isPowered: true,
      stateOfCharge: useCharge ? c.pct : null,
      timestamp: now,
      lastChangeAt: now,
      temperatureC: null,
      meta: { deviceType: c.name, ratedStandbyW: c.standbyW }
    };
    const decision = makeDecision(
      telemetry,
      {
        thresholdW: state.policy.taperW,
        chargeThreshold: useCharge ? thr(c) : null,
        delaySec: state.policy.delay,
        doNotCut: !state.policy.enabled || !c.auto
      },
      c._engineMem || (c._engineMem = {})
    );
    const advice = advise(telemetry);
    decision.adviceNote = `AI ${advice.suggestion} (${advice.confidence}) suggested ${advice.suggestedAction}`;

    if (decision.action === "WAIT") {
      if (!c.cutAt) log(`${c.name} — ${decision.reason}. ${decision.adviceNote}`, "warn");
      c.cutAt = now + decision.remainingMs;
    } else if (decision.action === "CUT") {
      const watts = c.watts;
      c.on = false;
      c.cutAt = 0;
      c.watts = 0;
      c._engineMem = {};
      recordCut(c, `${decision.reason}. ${decision.adviceNote}`, c.pct, watts);
    } else {
      c.cutAt = 0;
    }
  }
  render();
}

function recordCut(c, reason, pct, watts) {
  c.autoOffAt = Date.now();
  state.history.unshift({
    t: Date.now(),
    name: c.name,
    ch: c.ch,
    reason,
    pct,
    watts
  });
  if (state.history.length > 300) state.history.length = 300;
  log(`AUTO-OFF ${c.name} → Idle (Powered Off) — ${reason}`, 'warn');
  toast(`${c.name} → Idle (Powered Off)`);
  save();
  renderAll();
}

/* ================= Power chart ================= */
function pushPowerSample(totalW) {
  state.powerHistory.push(totalW);
  if (state.powerHistory.length > 60) state.powerHistory.shift();
  const el = $('chartWatts');
  if (el) el.textContent = Math.round(totalW);
  drawPowerChart();
}

function drawPowerChart() {
  const canvas = $('powerChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = 110 * dpr;
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = 110;
  ctx.clearRect(0, 0, W, H);

  const data = state.powerHistory;
  if (data.length < 2) {
    ctx.fillStyle = '#4b5563';
    ctx.font = '12px system-ui';
    ctx.fillText('Waiting for live data…', 12, H / 2);
    return;
  }

  const min = Math.min(...data) - 8;
  const max = Math.max(...data) + 8;
  const range = max - min || 1;

  // grid lines
  ctx.strokeStyle = '#1f2731';
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    const y = 8 + (H - 16) * i / 3;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  // line
  ctx.beginPath();
  ctx.strokeStyle = '#0ea5e9';
  ctx.lineWidth = 2;
  data.forEach((v, i) => {
    const x = (i / (data.length - 1)) * W;
    const y = H - 8 - ((v - min) / range) * (H - 16);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // fill
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fillStyle = 'rgba(14, 165, 233, 0.12)';
  ctx.fill();
}

/* ================= Render ================= */
function fmtDur(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm';
  return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
}

function chipStatus(c, now) {
  if (!state.mode) return { key: 'offline', label: 'Offline', color: 'text-gray-500', dot: 'bg-gray-600' };
  if (c.cutAt) return { key: 'cutting', label: `Cutting in ${Math.max(0, Math.ceil((c.cutAt - now) / 1000))}s`, color: 'text-amber-400', dot: 'bg-amber-500 pulse' };
  if (c.on) {
    const full = c.pct != null ? c.pct >= thr(c) : false;
    if (full) return { key: 'full', label: 'Full · idling', color: 'text-amber-400', dot: 'bg-amber-500' };
    return { key: 'charging', label: 'Charging', color: 'text-sky-400', dot: 'bg-sky-500 pulse' };
  }
  if (c.autoOffAt) return { key: 'auto', label: `Idle (Powered Off) · ${fmtDur(now - c.autoOffAt)} ago`, color: 'text-emerald-400', dot: 'bg-emerald-500' };
  return { key: 'off', label: 'Powered off', color: 'text-gray-400', dot: 'bg-gray-600' };
}

function render() {
  const now = Date.now();
  const charging = state.chips.filter(c => c.on).length;
  const draw = state.chips.reduce((a, c) => a + (c.on ? c.watts : 0), 0);

  $('sCharging').textContent = charging;
  $('sDraw').textContent = Math.round(draw).toLocaleString();
  $('sCuts').textContent = state.history.length;
  const kwh = state.savedWh >= 1000;
  $('sSaved').textContent = kwh ? (state.savedWh / 1000).toFixed(2) : Math.round(state.savedWh);
  $('sSavedUnit').textContent = kwh ? 'kWh' : 'Wh';
  $('devTel').textContent = state.lastTel ? fmtDur(now - state.lastTel) + ' ago' : '—';
  $('empty').classList.toggle('hidden', state.chips.length > 0);

  pushPowerSample(draw);

  $('grid').innerHTML = state.chips.map(c => {
    const st = chipStatus(c, now);
    const t = thr(c);
    const pct = c.pct;
    const barColor = st.key === 'cutting' || st.key === 'full' ? '#f59e0b' : c.on ? '#0ea5e9' : st.key === 'auto' ? '#22c55e' : '#4b5563';

    return `
    <div class="panel rounded-xl p-4 ${st.key === 'cutting' ? '!border-amber-700/60' : ''}">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <div class="rounded-lg border p-2.5 ${c.on ? 'border-sky-800 bg-sky-950/40 text-sky-300' : 'border-[#1f2731] bg-[#0b0f14] text-gray-400'}">
            <i data-lucide="cpu" class="w-5 h-5"></i>
          </div>
          <div class="min-w-0">
            <div class="truncate font-medium">${esc(c.name)}</div>
            <div class="flex items-center gap-1.5 text-[11px] ${st.color}">
              <span class="dot ${st.dot}"></span>${st.label}
            </div>
          </div>
        </div>
        <div class="flex items-center gap-1">
          <span class="font-mono text-[11px] text-gray-500">CH ${c.ch}</span>
          <button data-edit="${c.id}" class="text-gray-500 hover:text-gray-300 p-1" title="Edit">
            <i data-lucide="settings-2" class="w-4 h-4"></i>
          </button>
        </div>
      </div>

      <div class="mt-4">
        <div class="mb-1.5 flex items-baseline justify-between text-xs">
          <span class="text-gray-500">State of charge</span>
          <span class="font-mono ${c.on ? 'text-gray-200' : 'text-gray-500'}">${pct != null ? pct + '%' : '—'}</span>
        </div>
        <div class="bar">
          <div style="width:${pct != null ? pct : 0}%;background:${barColor}"></div>
        </div>
        <div class="mt-3 grid grid-cols-3 gap-2 text-[11px]">
          <div><div class="text-gray-500">Draw</div><div class="font-mono text-gray-200">${c.on ? c.watts.toFixed(0) : '0'} W</div></div>
          <div><div class="text-gray-500">Cut-off</div><div class="font-mono text-gray-200">${t}%</div></div>
          <div><div class="text-gray-500">Auto</div><div class="${c.auto && state.policy.enabled ? 'text-emerald-400' : 'text-gray-500'}">${c.auto ? (state.policy.enabled ? 'Armed' : 'Paused') : 'Off'}</div></div>
        </div>
      </div>

      <div class="mt-4 flex items-center justify-between border-t border-[#1f2731] pt-3">
        ${st.key === 'cutting'
          ? `<button data-cancel="${c.id}" class="btn btn-ghost !py-1 !px-2.5 !text-xs"><i data-lucide="pause"></i> Keep powered</button>`
          : `<span class="text-xs ${c.on ? 'text-gray-300' : 'text-gray-500'}">Power ${c.on ? 'on' : 'off'}</span>`}
        <button data-toggle="${c.id}" class="sw ${c.on ? 'on' : ''}" aria-label="Toggle power"></button>
      </div>
    </div>`;
  }).join('');

  lucide.createIcons();
}

function renderPolicy() {
  const p = state.policy;
  $('policyToggle').classList.toggle('on', p.enabled);
  $('pTaper').classList.toggle('on', p.taper);
  $('pThreshold').value = p.threshold;
  $('pDelay').value = p.delay;
  $('pTaperW').value = p.taperW;
  $('pTaperS').value = p.taperS;
  $('pTaperW').disabled = $('pTaperS').disabled = !p.taper;
  $('policyBody').style.opacity = p.enabled ? '1' : '0.5';

  const g = $('guardBadge');
  g.innerHTML = p.enabled
    ? '<span class="dot bg-emerald-500"></span><span class="text-emerald-400">Auto shut-off armed</span>'
    : '<span class="dot bg-amber-500"></span><span class="text-amber-400">Auto shut-off paused</span>';
}

function renderHistory() {
  const h = $('historyPane');
  if (!state.history.length) {
    h.innerHTML = `<div class="flex h-full flex-col items-center justify-center text-center text-xs text-gray-500 py-8">
      No automatic shut-offs yet.<br>They appear here when nodes finish charging.
    </div>`;
    return;
  }
  h.innerHTML = `<table class="w-full text-xs">
    <thead class="sticky top-0 bg-[#0d1218] text-left text-gray-500">
      <tr>
        <th class="py-1.5 font-medium">Time</th>
        <th class="font-medium">Node</th>
        <th class="font-medium">Reason</th>
        <th class="font-medium text-right">Draw</th>
      </tr>
    </thead>
    <tbody>
      ${state.history.map(e => `
        <tr class="border-t border-[#1a212a]">
          <td class="py-1.5 font-mono text-gray-400">${new Date(e.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
          <td class="text-gray-200">${esc(e.name)}</td>
          <td class="text-emerald-400">${esc(e.reason)}</td>
          <td class="text-right font-mono text-gray-400">${e.watts != null ? Math.round(e.watts) + ' W' : '—'}</td>
        </tr>`).join('')}
    </tbody>
  </table>`;
}

function renderAll() {
  renderPolicy();
  render();
  renderHistory();
}
const LOCK_FLAG = "chargeguard_locked";
const LOCK_PIN = "chargeguard_pin_hash";

function hashPin(pin) {
  let h = 0;
  for (let i = 0; i < pin.length; i++) h = (h * 31 + pin.charCodeAt(i)) >>> 0;
  return String(h);
}

function renderLock() {
  const b = $("lockBtn");
  if (!b) return;
  b.textContent = state.locked ? "Unlock" : "Lock";
}

function initLock() {
  state.locked = localStorage.getItem(LOCK_FLAG) === "1";
  state.pinHash = localStorage.getItem(LOCK_PIN) || "";
  renderLock();
}

function controlsLocked() {
  if (!state.locked) return false;
  toast("Controls are locked");
  return true;
}

$("lockBtn").onclick = () => {
  if (!state.locked) {
    if (!state.pinHash) {
      const pin = prompt("Choose a PIN. At least 4 characters.");
      if (!pin || pin.trim().length < 4) return;
      const again = prompt("Type the same PIN again.");
      if (again !== pin) {
        toast("PIN did not match");
        return;
      }
      state.pinHash = hashPin(pin.trim());
      localStorage.setItem(LOCK_PIN, state.pinHash);
    }
    state.locked = true;
    localStorage.setItem(LOCK_FLAG, "1");
    log("Controls locked");
    renderLock();
    return;
  }
  const pin = prompt("PIN to unlock");
  if (!pin || hashPin(pin.trim()) !== state.pinHash) {
    toast("Wrong PIN");
    return;
  }
  state.locked = false;
  localStorage.setItem(LOCK_FLAG, "0");
  log("Controls unlocked");
  renderLock();
};
/* ================= Events ================= */
$('connectBtn').onclick = connect;

$('grid').addEventListener('click', (e) => {
  if (state.locked && (e.target.closest('[data-toggle]') || e.target.closest('[data-cancel]') || e.target.closest('[data-edit]'))) {
    toast('Controls are locked');
    return;
  }

  const toggle = e.target.closest('[data-toggle]');
  if (toggle) {
    const c = state.chips.find(x => x.id === toggle.dataset.toggle);
    if (!c || !state.mode) {
      toast('Connect the simulated bench first');
      return;
    }
    c.on = !c.on;
    if (c.on) {
      c.autoOffAt = 0;
      const s = state.sim[c.ch];
      if (s && s.pct >= 99) s.pct = 20 + Math.random() * 30;
    } else {
      c.watts = 0;
      c.cutAt = 0;
      c.lowSince = 0;
    }
    renderAll();
    return;
  }

  const cancel = e.target.closest('[data-cancel]');
  if (cancel) {
    const c = state.chips.find(x => x.id === cancel.dataset.cancel);
    if (c) {
      c.auto = false;
      c.cutAt = 0;
      save();
      log(`Auto shut-off disabled for ${c.name}`);
      renderAll();
      toast('Auto shut-off paused for this node');
    }
    return;
  }

  const edit = e.target.closest('[data-edit]');
  if (edit) openModal(edit.dataset.edit);
});

/* Policy controls */
$('policyToggle').onclick = () => {
  if (controlsLocked()) return;
  state.policy.enabled = !state.policy.enabled;
  log(`Auto shut-off ${state.policy.enabled ? 'armed' : 'paused'}`);
  save();
  renderAll();
};
$('pTaper').onclick = () => {
  if (controlsLocked()) return;
  state.policy.taper = !state.policy.taper;
  save();
  renderPolicy();
};

['pThreshold', 'pDelay', 'pTaperW', 'pTaperS'].forEach(id => {
  $(id).onchange = () => {
    if (controlsLocked()) return;
    const map = { pThreshold: 'threshold', pDelay: 'delay', pTaperW: 'taperW', pTaperS: 'taperS' };
    const key = map[id];
    let val = Number($(id).value);
    if (!Number.isFinite(val)) return;
    if (key === 'threshold') val = Math.min(100, Math.max(50, val));
    if (key === 'delay') val = Math.min(600, Math.max(0, val));
    state.policy[key] = val;
    save();
    renderAll();
  };
});

/* Modal */
function openModal(id) {
  if (state.locked) {
    toast('Controls are locked');
    return;
  }
  state.editingId = id || null;
  const c = state.chips.find(x => x.id === id);
  $('modalTitle').textContent = c ? 'Configure node' : 'Add node';
  $('fName').value = c?.name || '';
  $('fCh').value = c?.ch ?? (Math.max(0, ...state.chips.map(x => x.ch)) + 1);
  $('fThreshold').value = c?.threshold ?? '';
  $('fStandby').value = c?.standbyW ?? 142;
  $('fAuto').checked = c?.auto ?? true;
  $('modal').classList.replace('hidden', 'flex');
  $('fName').focus();
}

function closeModal() {
  $('modal').classList.replace('flex', 'hidden');
  state.editingId = null;
}

$('modalClose').onclick = closeModal;
$('modal').onclick = (e) => { if (e.target === $('modal')) closeModal(); };

$('chipForm').onsubmit = (e) => {
  e.preventDefault();
  if (controlsLocked()) return;
  const tv = $('fThreshold').value.trim();
  const data = {
    name: $('fName').value.trim() || 'PCIe Dev Board / GPU Node',
    ch: Math.max(1, Math.min(32, Number($('fCh').value) || 1)),
    threshold: tv === '' ? null : Math.min(100, Math.max(50, Number(tv))),
    standbyW: Math.max(1, Number($('fStandby').value) || 142),
    auto: $('fAuto').checked,
  };

  if (state.editingId) {
    const c = state.chips.find(x => x.id === state.editingId);
    if (c) Object.assign(c, data);
  } else {
    state.chips.push(runtime({ id: uid(), ...data }));
  }
  save();
  closeModal();
  renderAll();
};

$('deleteChip').onclick = () => {
  if (controlsLocked()) return;
  if (!state.editingId || !confirm('Remove this node?')) return;
  state.chips = state.chips.filter(c => c.id !== state.editingId);
  save();
  closeModal();
  renderAll();
};

$('addChip').onclick = () => {
  if (controlsLocked()) return;
  openModal();
};
/* Policy controls */
$('policyToggle').onclick = () => {   if (controlsLocked()) return;
  state.policy.enabled = !state.policy.enabled;
  log(`Auto shut-off ${state.policy.enabled ? 'armed' : 'paused'}`);
  save();
  renderAll();
};
$('pTaper').onclick = () => {
  state.policy.taper = !state.policy.taper;
  save();
  renderPolicy();
};

['pThreshold', 'pDelay', 'pTaperW', 'pTaperS'].forEach(id => {
  $(id).onchange = () => {
    const map = { pThreshold: 'threshold', pDelay: 'delay', pTaperW: 'taperW', pTaperS: 'taperS' };
    const key = map[id];
    let val = Number($(id).value);
    if (!Number.isFinite(val)) return;
    if (key === 'threshold') val = Math.min(100, Math.max(50, val));
    if (key === 'delay') val = Math.min(600, Math.max(0, val));
    state.policy[key] = val;
    save();
    renderAll();
  };
});

/* Modal */
function openModal(id) {
  state.editingId = id || null;
  const c = state.chips.find(x => x.id === id);
  $('modalTitle').textContent = c ? 'Configure node' : 'Add node';
  $('fName').value = c?.name || '';
  $('fCh').value = c?.ch ?? (Math.max(0, ...state.chips.map(x => x.ch)) + 1);
  $('fThreshold').value = c?.threshold ?? '';
  $('fStandby').value = c?.standbyW ?? 142;
  $('fAuto').checked = c?.auto ?? true;
  $('modal').classList.replace('hidden', 'flex');
  $('fName').focus();
}

function closeModal() {
  $('modal').classList.replace('flex', 'hidden');
  state.editingId = null;
}

$('modalClose').onclick = closeModal;
$('modal').onclick = (e) => { if (e.target === $('modal')) closeModal(); };

$('chipForm').onsubmit = (e) => {
  e.preventDefault();
  const tv = $('fThreshold').value.trim();
  const data = {
    name: $('fName').value.trim() || 'PCIe Dev Board / GPU Node',
    ch: Math.max(1, Math.min(32, Number($('fCh').value) || 1)),
    threshold: tv === '' ? null : Math.min(100, Math.max(50, Number(tv))),
    standbyW: Math.max(1, Number($('fStandby').value) || 142),
    auto: $('fAuto').checked,
  };

  if (state.editingId) {
    const c = state.chips.find(x => x.id === state.editingId);
    if (c) Object.assign(c, data);
  } else {
    state.chips.push(runtime({ id: uid(), ...data }));
  }
  save();
  closeModal();
  renderAll();
};

$('deleteChip').onclick = () => {
  if (!state.editingId || !confirm('Remove this node?')) return;
  state.chips = state.chips.filter(c => c.id !== state.editingId);
  save();
  closeModal();
  renderAll();
};

$('addChip').onclick = () => openModal();

/* Tabs */
document.querySelectorAll('.tab').forEach(btn => {
  btn.onclick = () => {
    state.tab = btn.dataset.tab;
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b === btn));
    $('historyPane').classList.toggle('hidden', state.tab !== 'history');
    $('consolePane').classList.toggle('hidden', state.tab !== 'console');
  };
});

$('clearBtn').onclick = () => {   if (controlsLocked()) return;
  if (state.tab === 'history') {
    if (!state.history.length || !confirm('Clear shut-off history?')) return;
    state.history = [];
    save();
    renderHistory();
  } else {
    $('log').innerHTML = '';
  }
};

$('exportBtn').onclick = () => {
  if (!state.history.length) {
    toast('No history to export');
    return;
  }
  const rows = [['timestamp', 'node', 'channel', 'reason', 'charge_pct', 'draw_w']]
    .concat(state.history.map(e => [
      new Date(e.t).toISOString(),
      e.name,
      e.ch,
      e.reason,
      e.pct ?? '',
      e.watts ?? ''
    ]));
  const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `chargeguard-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
};

/* Main loop */
let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = (now - lastTick) / 3600000; // hours
  lastTick = now;

  if (state.mode === 'demo') simTick();

  // Energy saved calculation
  let added = 0;
  state.chips.forEach(c => {
    if (c.autoOffAt && !c.on) added += c.standbyW * dt;
  });
  if (added) {
    state.savedWh += added;
    save();
  }

  if (state.mode) evaluate();
  else render();
}, 1000);

/* Init */
load();
initLock();
setConn(null);
log('ChargeGuard ready. Click “Connect controller” to start the simulated bench.');
renderAll();
