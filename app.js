// A.O.W.I v8.4.1 Pro — offline-first HUD
// - Relative paths only
// - Analyze always works with manual inputs
// - Optional digits-only OCR with Tesseract (if available)
// - Auto-filters trades where TP1 <= (spread + commission)

const $ = (q)=>document.querySelector(q);
const out = $("#out");
const logs = $("#logs");
const snap = $("#snapshot");
const state = $("#state");

function log(line){ logs.textContent = String(line); }
function appendLog(line){ logs.textContent = (logs.textContent ? logs.textContent + " • " : "") + String(line); }

// --- Config ---
const WINDOWS = [
  {t:"00:00", label:"Asia Early", side:"SHORT"},
  {t:"02:00", label:"Asia Mid", side:"SHORT"},
  {t:"04:00", label:"Asia Late", side:"SHORT"},
  {t:"06:00", label:"Pre-London", side:"LONG"},
  {t:"08:05", label:"London Open", side:"SHORT"},
  {t:"08:20", label:"London Open", side:"SHORT"},
  {t:"11:00", label:"London Mid", side:"SHORT"},
  {t:"12:50", label:"EU Lunch", side:"LONG"},
  {t:"14:00", label:"US Pre-data", side:"SHORT"},
  {t:"15:05", label:"US Data", side:"SHORT"},
  {t:"15:20", label:"US Data", side:"SHORT"},
  {t:"16:50", label:"London Close", side:"LONG"},
  {t:"18:00", label:"US Mid", side:"SHORT"},
  {t:"20:00", label:"US Late", side:"SHORT"},
  {t:"22:50", label:"Asia Pre-open", side:"LONG"},
  {t:"23:50", label:"Roll", side:"LONG"},
];

const POSTURES = {
  classic:      { entry:[0.25,0.85], tp:[0.05,0.65,1.25], stop:1.85 },
  classicPlus:  { entry:[0.25,0.85], tp:[0.05,0.65,1.25], stop:1.85 },
  conservative: { entry:[0.35,0.75], tp:[0.05,0.60,1.00], stop:2.00 },
  aggressive:   { entry:[0.15,0.95], tp:[0.08,0.75,1.35], stop:1.70 },
};

function round2(n){ return Math.round(n*100)/100; }
function fmt(n){ return Number.isFinite(n) ? round2(n).toFixed(2) : "—"; }

function computeLevels(anchor, atr, side, posture, costPts, bias){
  const cfg = POSTURES[posture] || POSTURES.classic;
  const dir = (side === "LONG") ? +1 : -1;

  // Entry range
  const lo = anchor + dir * (-cfg.entry[1]) * atr; // for LONG, below; for SHORT, above (we'll re-order later)
  const hi = anchor + dir * (-cfg.entry[0]) * atr;

  // Targets
  const tp1 = anchor + dir * cfg.tp[0] * atr;
  const tp2 = anchor + dir * cfg.tp[1] * atr;
  const tp3 = anchor + dir * cfg.tp[2] * atr;

  // Stop (opposite direction)
  const stop = anchor - dir * cfg.stop * atr;

  // Filter: TP1 must be beyond nearest entry by > cost
  const nearestEntry = (side==="LONG") ? hi : lo; // the closer of range to anchor in direction of trade
  if (Math.abs(tp1 - nearestEntry) <= costPts) return null;

  // Bias nudge: if bias contradicts direction, reduce quality flag
  let q = 70;
  if (bias==="Long" && side==="SHORT") q -= 15;
  if (bias==="Short" && side==="LONG") q -= 15;
  if (q < 25) q = 25;

  const entryLo = (side==="LONG") ? lo : anchor + cfg.entry[0]*atr; // for pretty ordered range
  const entryHi = (side==="LONG") ? hi : anchor + cfg.entry[1]*atr;

  return {
    entryLo: round2(entryLo),
    entryHi: round2(entryHi),
    tp1: round2(tp1),
    tp2: round2(tp2),
    tp3: round2(tp3),
    stop: round2(stop),
    quality: q,
  };
}

function renderTable(rows){
  const thead = `<thead><tr>
    <th>Time</th><th>Window</th><th>Action</th>
    <th>Entry</th><th>Targets</th><th>Stop</th>
  </tr></thead>`;
  const trs = rows.map(r=>`<tr>
    <td>${r.t}</td>
    <td>${r.label}</td>
    <td><span class="badge ${r.side==='LONG'?'green':'red'}">${r.side} • ${r.side==='LONG'?'BUY':'SELL'}</span></td>
    <td>${fmt(r.entryLo)} – ${fmt(r.entryHi)}</td>
    <td>TP1 ${fmt(r.tp1)} • TP2 ${fmt(r.tp2)} • TP3 ${fmt(r.tp3)}</td>
    <td class="${r.side==='LONG'?'red':'red'}">${fmt(r.stop)}</td>
  </tr>`).join("");
  out.innerHTML = `<table class="table">${thead}<tbody>${trs}</tbody></table>`;
}

function renderCards(rows){
  out.innerHTML = rows.map(r=>`<div class="card">
    <div class="header">
      <div class="title">${r.t} → ${r.label}</div>
      <div class="badge blue">Score ${r.quality} • P≈${Math.round(r.quality/2)}%</div>
    </div>
    <div class="row">
      <div class="kv"><div class="k">Direction</div><div class="v"><span class="badge ${r.side==='LONG'?'green':'red'}">${r.side} • ${r.side==='LONG'?'BUY':'SELL'}</span></div></div>
      <div class="kv"><div class="k">Entry</div><div class="v">${fmt(r.entryLo)} – ${fmt(r.entryHi)}</div></div>
      <div class="kv"><div class="k">TP1</div><div class="v">${fmt(r.tp1)}</div></div>
      <div class="kv"><div class="k">TP2</div><div class="v">${fmt(r.tp2)}</div></div>
      <div class="kv"><div class="k">TP3</div><div class="v">${fmt(r.tp3)}</div></div>
      <div class="kv"><div class="k">Stop</div><div class="v" style="color:var(--red)">${fmt(r.stop)}</div></div>
    </div>
  </div>`).join("");
}

// Parse screenshots using Tesseract (digits-only). Returns {price, atr, logs}
async function tryOCR(files){
  if (!window.Tesseract || !files || !files.length) return { logs:"No OCR.", price:null, atr:null };
  const opts = { 
    lang: 'eng',
    tessedit_char_whitelist: '0123456789.-',
  };
  let textAll = "";
  for (const f of files){
    const { data } = await Tesseract.recognize(f, 'eng', { 
      logger:()=>{},
    });
    textAll += " " + (data && data.text || "");
  }
  // Extract numbers
  const nums = (textAll.match(/-?\d+\.\d+|-?\d+/g) || []).map(parseFloat);
  let price=null, atr=null;
  // Heuristics: price ~ 1000..10000; ATR small 0.2..50
  for (const n of nums){
    if (!price && n>900 && n<10000) price = n;
    if (!atr && n>0.2 && n<50) atr = n;
    if (price && atr) break;
  }
  return { price, atr, logs:`OCR nums: ${nums.slice(0,20).join(", ")}` };
}

async function analyze(){
  try{
    const anchor = parseFloat($("#price").value);
    const atr = parseFloat($("#atr").value);
    const posture = $("#posture").value;
    const bias = $("#h1bias").value;
    const spread = parseFloat($("#spread").value||"0")||0;
    const commission = parseFloat($("#commission").value||"0")||0;
    const cost = spread + commission;

    // Optional OCR
    const files = $("#shots").files;
    if ((!Number.isFinite(anchor) || !Number.isFinite(atr)) && files && files.length){
      appendLog("Running OCR…");
      const o = await tryOCR(files);
      if (!Number.isFinite(anchor) && o.price) $("#price").value = o.price;
      if (!Number.isFinite(atr) && o.atr) $("#atr").value = o.atr;
      appendLog(o.logs);
    }

    const a = parseFloat($("#price").value);
    const v = parseFloat($("#atr").value);
    if (!Number.isFinite(a) || !Number.isFinite(v)){
      log("Enter Price & ATR (or add screenshots).");
      return;
    }

    // Build schedule
    const rows = [];
    for (const w of WINDOWS){
      const levels = computeLevels(a, v, w.side, posture, cost, $("#h1bias").value);
      if (!levels) continue;
      rows.push({ ...w, ...levels });
    }
    // sort by time
    rows.sort((r1,r2)=> r1.t.localeCompare(r2.t));

    // Render
    const view = $("#view").value;
    (view==="table") ? renderTable(rows) : renderCards(rows);

    snap.textContent = `Anchor=${a.toFixed(2)} ATR=${v.toFixed(2)} Posture=${posture} Windows=${rows.length}`;
    log("Done.");
  }catch(e){
    console.error(e);
    log("Error: " + (e && e.message ? e.message : String(e)));
  }
}

$("#analyze").addEventListener("click", analyze);
$("#clear").addEventListener("click", ()=>{
  $("#price").value = "";
  $("#atr").value = "";
  $("#shots").value = "";
  out.innerHTML = "";
  snap.textContent = "Cleared.";
  log("Ready.");
});

// mark offline/online
function setNet(){
  state.textContent = navigator.onLine ? "online" : "offline";
  state.className = "pill " + (navigator.onLine?"online":"offline");
}
window.addEventListener("online", setNet);
window.addEventListener("offline", setNet);
setNet();
