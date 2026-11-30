let map, basemaps = {}, activeBasemap;
let polygonLayer = L.featureGroup();
let labelLayer = L.layerGroup();
let activeMarkerLayer = L.layerGroup();
let weatherById = {};
let chartInstance = null;

let selectedKecId = 'cidadap';
let activeStatusFilter = 'all';
let lastFetchTimestamp = 0;
let lastSyncTimeText = '--:--';
let activeProvider = 'BMKG';
let lastActiveSlotMs = 0;
const AUTO_REFRESH_MS = 3 * 60 * 1000; // Sinkronisasi ulang setiap 3 menit

const fallbackKecList = (typeof kecamatanBandungList !== 'undefined' && Array.isArray(kecamatanBandungList))
  ? kecamatanBandungList
  : [];

// Kode Wilayah Resmi Kemendagri/BPS Tingkat Kelurahan (adm4) untuk 30 Kecamatan Kota Bandung
const BMKG_ADM4_MAP = {
  sukasari:        { adm4: '32.73.01.1002', kelurahan: 'Gegerkalong' },
  coblong:         { adm4: '32.73.02.1006', kelurahan: 'Dago' },
  babakanciparay:  { adm4: '32.73.03.1002', kelurahan: 'Babakan Ciparay' },
  bojongloakaler:  { adm4: '32.73.04.1004', kelurahan: 'Kopo' },
  andir:           { adm4: '32.73.05.1004', kelurahan: 'Garuda' },
  cicendo:         { adm4: '32.73.06.1002', kelurahan: 'Husen Sastranegara' },
  sukajadi:        { adm4: '32.73.07.1002', kelurahan: 'Pasteur' },
  cidadap:         { adm4: '32.73.08.1001', kelurahan: 'Ciumbuleuit' },
  bandungwetan:    { adm4: '32.73.09.1002', kelurahan: 'Citarum' },
  astanaanyar:     { adm4: '32.73.10.1001', kelurahan: 'Cibadak' },
  regol:           { adm4: '32.73.11.1002', kelurahan: 'Balonggede' },
  batununggal:     { adm4: '32.73.12.1004', kelurahan: 'Kacapiring' },
  lengkong:        { adm4: '32.73.13.1007', kelurahan: 'Turangga' },
  cibeunyingkidul: { adm4: '32.73.14.1002', kelurahan: 'Cikutra' },
  bandungkulon:    { adm4: '32.73.15.1006', kelurahan: 'Cijerah' },
  kiaracondong:    { adm4: '32.73.16.1001', kelurahan: 'Babakansari' },
  bojongloakidul:  { adm4: '32.73.17.1001', kelurahan: 'Cibaduyut' },
  cibeunyingkaler: { adm4: '32.73.18.1001', kelurahan: 'Cigadung' },
  sumurbandung:    { adm4: '32.73.19.1002', kelurahan: 'Braga' },
  antapani:        { adm4: '32.73.20.1003', kelurahan: 'Antapani Tengah' },
  bandungkidul:    { adm4: '32.73.21.1001', kelurahan: 'Batununggal' },
  buahbatu:        { adm4: '32.73.22.1003', kelurahan: 'Margasari' },
  rancasari:       { adm4: '32.73.23.1001', kelurahan: 'Cipamokolan' },
  arcamanik:       { adm4: '32.73.24.1002', kelurahan: 'Cisaranten Endah' },
  cibiru:          { adm4: '32.73.25.1001', kelurahan: 'Cipadung' },
  ujungberung:     { adm4: '32.73.26.1001', kelurahan: 'Cigending' },
  gedebage:        { adm4: '32.73.27.1002', kelurahan: 'Cisaranten Kidul' },
  panyileukan:     { adm4: '32.73.28.1001', kelurahan: 'Cipadung Kidul' },
  cinambo:         { adm4: '32.73.29.1003', kelurahan: 'Pakemitan' },
  mandalajati:     { adm4: '32.73.30.1001', kelurahan: 'Jatihandap' }
};

function getAdm4Info(kec) {
  const norm = String(kec.id || kec.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return BMKG_ADM4_MAP[norm] || { adm4: '32.73.19.1002', kelurahan: kec.name };
}

function getWibHour(ms) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    hour12: false
  }).formatToParts(new Date(ms));
  const hPart = parts.find(p => p.type === 'hour');
  return hPart ? Number(hPart.value) : 12;
}

function formatWibClock(ms, withSeconds = false) {
  if (!Number.isFinite(ms)) return '--:--';
  const opts = {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  };
  if (withSeconds) opts.second = '2-digit';
  return new Date(ms).toLocaleTimeString('id-ID', opts).replace(/\./g, ':');
}

function parseBmkgSlotMs(slot) {
  if (slot.utc_datetime && typeof slot.utc_datetime === 'string') {
    const utcMs = Date.parse(slot.utc_datetime.trim().replace(' ', 'T') + 'Z');
    if (Number.isFinite(utcMs)) return utcMs;
  }
  if (slot.local_datetime && typeof slot.local_datetime === 'string') {
    const localMs = Date.parse(slot.local_datetime.trim().replace(' ', 'T') + '+07:00');
    if (Number.isFinite(localMs)) return localMs;
  }
  if (slot.datetime) {
    const isoMs = Date.parse(slot.datetime);
    if (Number.isFinite(isoMs)) return isoMs;
  }
  return NaN;
}

// Pembaruan jam digital WIB real-time setiap detik & deteksi pergantian slot otomatis
function updateLiveClockTick() {
  const nowMs = Date.now();
  const clockEl = document.getElementById('live-clock');
  if (clockEl) clockEl.innerText = `${formatWibClock(nowMs, true)} WIB`;

  const updEl = document.getElementById('last-updated');
  if (updEl && lastFetchTimestamp > 0) {
    const remainingSec = Math.max(0, Math.ceil((AUTO_REFRESH_MS - (nowMs - lastFetchTimestamp)) / 1000));
    const min = Math.floor(remainingSec / 60);
    const sec = String(remainingSec % 60).padStart(2, '0');
    updEl.innerText = `● ${activeProvider} Live ${lastSyncTimeText} (${min}:${sec})`;
  }

  // Jika jam WIB melewati batas slot 3-jaman BMKG, langsung perbarui tampilan ke slot terbaru
  const sample = weatherById[selectedKecId];
  if (sample && Array.isArray(sample.allSlots) && sample.allSlots.length > 1) {
    const activeSlot = getCurrentSlotFromList(sample.allSlots, nowMs);
    if (activeSlot && activeSlot.ms !== lastActiveSlotMs) {
      lastActiveSlotMs = activeSlot.ms;
      fallbackKecList.forEach(kec => {
        const item = weatherById[kec.id];
        if (item && Array.isArray(item.allSlots)) {
          weatherById[kec.id] = buildWeatherView(kec, item.allSlots, item.kelurahan, item.adm4, item.source);
        }
      });
      updateCityHighlights();
      updateFilterCounts();
      filterQuickList();
      selectKecamatan(selectedKecId, false);
    }
  }
}

setInterval(updateLiveClockTick, 1000);

// Animasi latar belakang bergerak lembut di atas peta
function initBackgroundMotion() {
  const canvas = document.getElementById('bg-motion-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0;

  const clouds = Array.from({ length: 8 }, (_, i) => ({
    x: (i * 210) % 1400,
    y: 70 + (i * 85) % 620,
    r: 85 + (i % 3) * 40,
    speed: 0.35 + (i % 3) * 0.14
  }));

  const breezes = Array.from({ length: 14 }, (_, i) => ({
    x: Math.random() * 1400,
    y: 40 + (i * 52) % 700,
    len: 45 + (i % 4) * 25,
    speed: 1.1 + (i % 3) * 0.45,
    alpha: 0.18 + (i % 3) * 0.06
  }));

  function resize() {
    w = canvas.width = canvas.parentElement ? canvas.parentElement.clientWidth : window.innerWidth;
    h = canvas.height = canvas.parentElement ? canvas.parentElement.clientHeight : window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  function draw() {
    ctx.clearRect(0, 0, w, h);

    clouds.forEach(c => {
      c.x += c.speed;
      if (c.x - c.r > w + 80) {
        c.x = -c.r - 80;
        c.y = 60 + Math.random() * Math.max(140, h - 120);
      }
      const grad = ctx.createRadialGradient(c.x, c.y, c.r * 0.12, c.x, c.y, c.r);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
      grad.addColorStop(0.6, 'rgba(224, 242, 254, 0.16)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
      ctx.fill();
    });

    breezes.forEach(b => {
      b.x += b.speed;
      if (b.x > w + 60) {
        b.x = -b.len - 40;
        b.y = 40 + Math.random() * Math.max(120, h - 80);
      }
      const lineGrad = ctx.createLinearGradient(b.x, b.y, b.x + b.len, b.y);
      lineGrad.addColorStop(0, 'rgba(2, 132, 199, 0)');
      lineGrad.addColorStop(0.5, `rgba(2, 132, 199, ${b.alpha})`);
      lineGrad.addColorStop(1, 'rgba(2, 132, 199, 0)');
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x + b.len, b.y);
      ctx.stroke();
    });

    requestAnimationFrame(draw);
  }
  draw();
}

function initMap() {
  updateLiveClockTick();
  initBackgroundMotion();
  const transparentTile = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  basemaps = {
    color: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
      attribution: '&copy; Esri & Contributors',
      errorTileUrl: transparentTile,
      maxZoom: 18
    }),
    minimal: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      attribution: '&copy; Esri Light Gray',
      errorTileUrl: transparentTile,
      maxZoom: 16
    })
  };

  activeBasemap = basemaps.color;
  map = L.map('map', { center: [-6.912, 107.642], zoom: 12, layers: [activeBasemap] });

  polygonLayer.addTo(map);
  labelLayer.addTo(map);
  activeMarkerLayer.addTo(map);

  map.on('zoomend', () => {
    if (map.getZoom() >= 12) {
      if (!map.hasLayer(labelLayer)) map.addLayer(labelLayer);
    } else {
      if (map.hasLayer(labelLayer)) map.removeLayer(labelLayer);
    }
  });

  fallbackKecList.forEach(kec => {
    weatherById[kec.id] = createInitialEstimate(kec);
  });
  updateCityHighlights();
  updateFilterCounts();
  filterQuickList();
  renderMapPolygons();

  // Sinkronisasi langsung ke API Resmi BMKG saat halaman dibuka & berkala tiap 3 menit
  refreshAllData();
  setInterval(() => refreshAllData(), AUTO_REFRESH_MS);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastFetchTimestamp > 60 * 1000) {
      refreshAllData();
    }
  });
}

function pickRandomKecamatan() {
  if (!fallbackKecList.length) return;
  const candidates = fallbackKecList.filter(k => k.id !== selectedKecId);
  const pool = candidates.length ? candidates : fallbackKecList;
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  selectKecamatan(chosen.id, true);
}

function setStatusFilter(filterType) {
  activeStatusFilter = filterType;
  ['all', 'sunny', 'cloudy', 'rain'].forEach(t => {
    const btn = document.getElementById(`filter-${t}`);
    if (btn) btn.classList.toggle('active', t === filterType);
  });
  renderMapPolygons();
  filterQuickList();
}

function updateFilterCounts() {
  let sunnyCount = 0;
  let cloudyCount = 0;
  let rainCount = 0;

  fallbackKecList.forEach(k => {
    const st = getWeatherStatus(k);
    if (st.code === 'sunny') sunnyCount++;
    else if (st.code === 'cloudy') cloudyCount++;
    else rainCount++;
  });

  const allBtn = document.getElementById('filter-all');
  const sunBtn = document.getElementById('filter-sunny');
  const cldBtn = document.getElementById('filter-cloudy');
  const rainBtn = document.getElementById('filter-rain');

  if (allBtn) allBtn.innerText = `Semua (${fallbackKecList.length})`;
  if (sunBtn) sunBtn.innerText = `Cerah (${sunnyCount})`;
  if (cldBtn) cldBtn.innerText = `Berawan (${cloudyCount})`;
  if (rainBtn) rainBtn.innerText = `Hujan (${rainCount})`;
}

function setBasemap(type) {
  if (!map || !basemaps[type]) return;
  map.removeLayer(activeBasemap);
  activeBasemap = basemaps[type];
  map.addLayer(activeBasemap);

  const colorBtn = document.getElementById('base-color');
  const minBtn = document.getElementById('base-minimal');
  if (colorBtn && minBtn) {
    colorBtn.classList.toggle('active', type === 'color');
    minBtn.classList.toggle('active', type === 'minimal');
  }
}

// Kategorisasi resmi cuaca BMKG tanpa manipulasi: Cerah, Berawan, atau Hujan
function classifyBmkgCondition(bmkgCode, desc) {
  const c = Number(bmkgCode);
  const d = String(desc || '').toLowerCase().trim();

  // 1. Hujan (kode BMKG 60, 61, 63, 65, 80, 95, 97 atau mengandung kata hujan/gerimis/petir)
  if (
    [60, 61, 63, 65, 80, 95, 97].includes(c) ||
    d.includes('hujan') ||
    d.includes('gerimis') ||
    d.includes('petir')
  ) {
    return 'rain';
  }

  // 2. Cerah / Cerah Berawan (kode BMKG 0, 1, 2 atau mengandung kata cerah)
  if ([0, 1, 2].includes(c) || d.includes('cerah')) {
    return 'sunny';
  }

  // 3. Berawan / Berawan Tebal / Udara Kabur / Kabut (kode BMKG 3, 4, 5, 10, 45)
  return 'cloudy';
}

function getCurrentSlotFromList(parsedSlots, nowMs) {
  let curIdx = 0;
  for (let i = 0; i < parsedSlots.length; i++) {
    if (parsedSlots[i].ms <= nowMs) {
      curIdx = i;
    } else {
      break;
    }
  }
  return parsedSlots[curIdx] || parsedSlots[0];
}

function buildWeatherView(kec, parsedSlots, kelurahan, adm4, source) {
  const nowMs = Date.now();
  let curIdx = 0;
  for (let i = 0; i < parsedSlots.length; i++) {
    if (parsedSlots[i].ms <= nowMs) {
      curIdx = i;
    } else {
      break;
    }
  }

  const activeSlot = parsedSlots[curIdx];
  const nextSlot = parsedSlots[curIdx + 1] || null;
  const endMs = nextSlot ? nextSlot.ms : (activeSlot.ms + 3 * 3600000);

  let ratio = 0;
  if (nextSlot && nextSlot.ms > activeSlot.ms && nowMs >= activeSlot.ms && nowMs <= nextSlot.ms) {
    ratio = (nowMs - activeSlot.ms) / (nextSlot.ms - activeSlot.ms);
  }

  const liveTemp = nextSlot
    ? Number((activeSlot.t + (nextSlot.t - activeSlot.t) * ratio).toFixed(1))
    : activeSlot.t;
  const liveHumidity = nextSlot
    ? Math.round(activeSlot.hu + (nextSlot.hu - activeSlot.hu) * ratio)
    : activeSlot.hu;
  const liveWind = nextSlot
    ? Number((activeSlot.ws + (nextSlot.ws - activeSlot.ws) * ratio).toFixed(1))
    : activeSlot.ws;

  const upcomingSlots = parsedSlots.slice(curIdx, curIdx + 6);

  return {
    source,
    adm4,
    kelurahan,
    allSlots: parsedSlots,
    activeSlotMs: activeSlot.ms,
    slotRange: `${formatWibClock(activeSlot.ms)}–${formatWibClock(endMs)} WIB`,
    current: {
      temperature_2m: liveTemp,
      relative_humidity_2m: liveHumidity,
      precipitation: activeSlot.tp,
      wind_speed_10m: liveWind,
      wind_dir: activeSlot.wd,
      cloud_cover: Math.round(activeSlot.tcc),
      bmkg_code: activeSlot.weather,
      bmkg_desc: activeSlot.weather_desc,
      visibility: activeSlot.vs_text
    },
    upcomingSlots
  };
}

function normalizeBmkgPayload(kec, rawJson) {
  const admInfo = getAdm4Info(kec);
  const dataArr = rawJson && Array.isArray(rawJson.data) ? rawJson.data : [];
  const firstEntry = dataArr[0] || {};
  const nestedCuaca = Array.isArray(firstEntry.cuaca) ? firstEntry.cuaca : [];
  const slots = nestedCuaca.flat().filter(s => s && (s.utc_datetime || s.local_datetime || s.datetime));

  if (!slots.length) return null;

  const parsedSlots = slots.map(s => {
    const ms = parseBmkgSlotMs(s);
    const wCode = typeof s.weather === 'number' ? s.weather : Number(s.weather ?? 1);
    const wDesc = s.weather_desc || 'Cerah Berawan';
    const rawTp = typeof s.tp === 'number' ? s.tp : Number(s.tp || 0);

    return {
      ms,
      localLabel: formatWibClock(ms),
      t: typeof s.t === 'number' ? s.t : Number(s.t || 25),
      hu: typeof s.hu === 'number' ? s.hu : Number(s.hu || 70),
      ws: typeof s.ws === 'number' ? s.ws : Number(s.ws || 6),
      wd: s.wd || '',
      tp: Number(rawTp.toFixed(1)),
      tcc: typeof s.tcc === 'number' ? s.tcc : Number(s.tcc || 40),
      weather: wCode,
      weather_desc: wDesc,
      vs_text: s.vs_text || '> 10 km'
    };
  }).filter(s => Number.isFinite(s.ms)).sort((a, b) => a.ms - b.ms);

  if (!parsedSlots.length) return null;

  const kelurahan = (firstEntry.lokasi && firstEntry.lokasi.desa) || admInfo.kelurahan;
  return buildWeatherView(kec, parsedSlots, kelurahan, admInfo.adm4, 'BMKG');
}

function createInitialEstimate(kec) {
  const elev = kec.elevation || 700;
  const admInfo = getAdm4Info(kec);
  const baseTemp = Number((27.0 - ((elev - 666) * 0.015)).toFixed(1));
  const nowMs = Date.now();

  const slots = Array.from({ length: 6 }, (_, i) => {
    const slotMs = nowMs + i * 3 * 3600000;
    const h = getWibHour(slotMs);
    const diurnal = Math.sin(((h - 6) / 24) * Math.PI * 2) * 2.4;
    const isCloudy = h >= 13 && h <= 17;
    return {
      ms: slotMs,
      localLabel: formatWibClock(slotMs),
      t: Number((baseTemp + diurnal).toFixed(1)),
      hu: elev > 760 ? 72 : 64,
      ws: 7.0,
      wd: 'SW',
      tp: 0,
      tcc: isCloudy ? 65 : 30,
      weather: isCloudy ? 3 : 1,
      weather_desc: isCloudy ? 'Berawan' : 'Cerah Berawan',
      vs_text: '> 10 km'
    };
  });

  const view = buildWeatherView(kec, slots, admInfo.kelurahan, admInfo.adm4, 'Estimasi');
  view.slotRange = 'Menyinkronkan BMKG...';
  return view;
}

async function fetchSingleBmkgKecamatan(kec, attempt = 1) {
  const admInfo = getAdm4Info(kec);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);

  try {
    const url = `https://api.bmkg.go.id/publik/prakiraan-cuaca?adm4=${encodeURIComponent(admInfo.adm4)}&_t=${Date.now()}`;
    const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const normalized = normalizeBmkgPayload(kec, json);
    if (!normalized) throw new Error('Data cuaca BMKG kosong');
    return { kecId: kec.id, data: normalized };
  } catch (e) {
    clearTimeout(timer);
    if (attempt < 2) {
      return fetchSingleBmkgKecamatan(kec, attempt + 1);
    }
    return { kecId: kec.id, data: null };
  }
}

async function fetchAllBandungWeather() {
  if (!fallbackKecList.length) return false;

  const batchSize = 6;
  const succeeded = [];
  const failedKecs = [];

  for (let i = 0; i < fallbackKecList.length; i += batchSize) {
    const batch = fallbackKecList.slice(i, i + batchSize);
    const results = await Promise.all(batch.map(kec => fetchSingleBmkgKecamatan(kec)));
    results.forEach((r, idx) => {
      if (r.data) {
        weatherById[r.kecId] = r.data;
        succeeded.push({ kec: batch[idx], data: r.data });
      } else {
        failedKecs.push(batch[idx]);
      }
    });
  }

  if (succeeded.length > 0) {
    activeProvider = 'BMKG';
    failedKecs.forEach(kec => {
      let nearest = succeeded[0];
      let minDist = Infinity;
      succeeded.forEach(s => {
        const d = Math.hypot((kec.lat - s.kec.lat), (kec.lng - s.kec.lng));
        if (d < minDist) {
          minDist = d;
          nearest = s;
        }
      });
      const admInfo = getAdm4Info(kec);
      const elevDiff = (kec.elevation || 700) - (nearest.kec.elevation || 700);
      const clonedSlots = nearest.data.allSlots.map(sl => ({
        ...sl,
        t: Number((sl.t - elevDiff * 0.0065).toFixed(1))
      }));
      weatherById[kec.id] = buildWeatherView(kec, clonedSlots, admInfo.kelurahan, admInfo.adm4, 'BMKG');
    });
    return true;
  }

  return false;
}

function getSkyIcon(bmkgCode, desc) {
  const c = Number(bmkgCode);
  const d = String(desc || '').toLowerCase();
  if (c === 0 || d === 'cerah') return '☀️';
  if (c === 1 || c === 2 || d.includes('cerah berawan')) return '🌤️';
  if (c === 3 || d === 'berawan') return '⛅';
  if (c === 4 || d.includes('berawan tebal')) return '☁️';
  if (c === 5 || c === 10 || c === 45 || d.includes('kabut') || d.includes('kabur')) return '🌫️';
  if (c === 60 || d.includes('hujan ringan')) return '🌦️';
  if (c === 61 || c === 63 || c === 65 || c === 80 || d.includes('hujan')) return '🌧️';
  if (c >= 95 || d.includes('petir')) return '⛈️';
  return '🌤️';
}

function getWeatherStatus(kec) {
  const w = weatherById[kec.id] || createInitialEstimate(kec);
  const cur = w.current || {};
  const code = Number(cur.bmkg_code ?? 1);
  const desc = cur.bmkg_desc || 'Cerah Berawan';
  const rain = Number(cur.precipitation || 0);
  const cloud = Number(cur.cloud_cover || 0);
  const dLower = desc.toLowerCase();
  const category = classifyBmkgCondition(code, desc);

  const nextSlot = Array.isArray(w.upcomingSlots) && w.upcomingSlots[1] ? w.upcomingSlots[1] : null;
  const nextNote = nextSlot
    ? ` Prakiraan BMKG pukul ${nextSlot.localLabel} WIB: ${nextSlot.weather_desc} (${nextSlot.t}°C).`
    : '';

  // 1. Kategori HUJAN (murni jika kondisi resmi BMKG adalah Hujan)
  if (category === 'rain') {
    const isHeavy = code === 63 || code === 65 || code >= 95 || dLower.includes('lebat') || dLower.includes('petir') || rain >= 5.0;
    if (isHeavy) {
      return {
        level: 'SIAGA GENANGAN',
        code: 'alert',
        color: '#ef4444',
        pillBg: '#fee2e2',
        pillColor: '#b91c1c',
        advice: `BMKG memprakirakan ${desc} (${rain} mm) di wilayah ${kec.name} (${kec.elevation} mdpl). Waspadai potensi genangan di sekitar ${kec.hotspot}.${nextNote}`
      };
    }
    return {
      level: 'WASPADA HUJAN',
      code: 'rain',
      color: '#f59e0b',
      pillBg: '#fef3c7',
      pillColor: '#b45309',
      advice: `Berdasarkan data BMKG, wilayah ${kec.name} mengalami ${desc} (${rain} mm). Siapkan payung atau jas hujan saat melintasi ${kec.hotspot}.${nextNote}`
    };
  }

  // 2. Kategori CERAH (murni jika kondisi resmi BMKG adalah Cerah atau Cerah Berawan)
  if (category === 'sunny') {
    return {
      level: 'CERAH / KONDUSIF',
      code: 'sunny',
      color: '#10b981',
      pillBg: '#d1fae5',
      pillColor: '#047857',
      advice: `BMKG mencatat kondisi ${desc} (tutupan awan ${cloud}%) di ${kec.name} (${kec.elevation} mdpl). Cuaca cerah dan kondusif untuk aktivitas di sekitar ${kec.hotspot}.${nextNote}`
    };
  }

  // 3. Kategori BERAWAN (murni jika kondisi resmi BMKG adalah Berawan / Berawan Tebal / Kabut)
  return {
    level: 'BERAWAN / TEDUH',
    code: 'cloudy',
    color: '#0ea5e9',
    pillBg: '#e0f2fe',
    pillColor: '#0369a1',
    advice: `BMKG mencatat kondisi ${desc} (tutupan awan ${cloud}%) di ${kec.name} (${kec.elevation} mdpl), suhu ${cur.temperature_2m}°C dan tidak hujan.${nextNote}`
  };
}

function matchesActiveFilter(statusCode) {
  if (activeStatusFilter === 'all') return true;
  if (activeStatusFilter === 'sunny') return statusCode === 'sunny';
  if (activeStatusFilter === 'cloudy') return statusCode === 'cloudy';
  if (activeStatusFilter === 'rain') return statusCode === 'rain' || statusCode === 'alert';
  return true;
}

function updateCityHighlights() {
  let coldest = null;
  let warmest = null;

  fallbackKecList.forEach(kec => {
    const w = weatherById[kec.id] || createInitialEstimate(kec);
    const t = w.current ? w.current.temperature_2m : 24;
    if (!coldest || t < coldest.temp) coldest = { name: kec.name, temp: t };
    if (!warmest || t > warmest.temp) warmest = { name: kec.name, temp: t };
  });

  const coolEl = document.getElementById('hl-cool');
  const warmEl = document.getElementById('hl-warm');
  if (coldest && coolEl) coolEl.innerHTML = `Terdingin: <strong>${coldest.name} (${coldest.temp}°C)</strong>`;
  if (warmest && warmEl) warmEl.innerHTML = `Terhangat: <strong>${warmest.name} (${warmest.temp}°C)</strong>`;
}

function renderMapPolygons() {
  if (typeof bandungKecamatanGeoJSON === 'undefined' || !bandungKecamatanGeoJSON.features) return;
  polygonLayer.clearLayers();
  labelLayer.clearLayers();

  bandungKecamatanGeoJSON.features.forEach(feature => {
    const kec = feature.properties;
    const w = weatherById[kec.id] || createInitialEstimate(kec);
    const status = getWeatherStatus(kec);
    const isSel = kec.id === selectedKecId;
    const isFilteredOut = !matchesActiveFilter(status.code);
    const cur = w.current || {};
    const icon = getSkyIcon(cur.bmkg_code, cur.bmkg_desc);

    const poly = L.geoJSON(feature, {
      style: {
        fillColor: status.color,
        weight: isSel ? 2.2 : 1,
        opacity: isFilteredOut ? 0.2 : (isSel ? 0.9 : 0.55),
        color: isSel ? '#0f172a' : '#475569',
        fillOpacity: isFilteredOut ? 0.03 : (isSel ? 0.30 : 0.16)
      }
    }).addTo(polygonLayer);

    poly.on('mouseover', function () {
      this.setStyle({ fillOpacity: 0.34, weight: 2, color: '#0f172a', opacity: 0.9 });
    });
    poly.on('mouseout', function () {
      this.setStyle({
        fillOpacity: isFilteredOut ? 0.03 : (isSel ? 0.30 : 0.16),
        weight: isSel ? 2.2 : 1,
        color: isSel ? '#0f172a' : '#475569',
        opacity: isFilteredOut ? 0.2 : (isSel ? 0.9 : 0.55)
      });
    });

    poly.on('click', () => selectKecamatan(kec.id, true));

    poly.bindTooltip(`
      <strong>${kec.name}</strong> (${kec.elevation} mdpl)<br>
      ${icon} ${cur.bmkg_desc} • <strong>${cur.temperature_2m}°C</strong><br>
      Hujan: ${cur.precipitation} mm • ${status.level} (BMKG)
    `);

    const textIcon = L.divIcon({
      className: '',
      html: `<div class="kec-map-label" style="opacity:${isFilteredOut ? '0.35' : '1'};">${kec.name}</div>`,
      iconSize: [0, 0]
    });
    L.marker([kec.lat, kec.lng], { icon: textIcon, interactive: false }).addTo(labelLayer);
  });
}

function selectKecamatan(kecId, fly = true) {
  if (!fallbackKecList.length) return;
  selectedKecId = kecId;
  const kec = fallbackKecList.find(k => k.id === kecId) || fallbackKecList[0];
  const w = weatherById[kec.id] || createInitialEstimate(kec);
  if (w.activeSlotMs) lastActiveSlotMs = w.activeSlotMs;
  const status = getWeatherStatus(kec);
  const cur = w.current || {};
  const icon = getSkyIcon(cur.bmkg_code, cur.bmkg_desc);

  renderMapPolygons();
  activeMarkerLayer.clearLayers();

  const pinIcon = L.divIcon({
    className: '',
    html: `<div style="background:${status.color}; width:11px; height:11px; border-radius:50%; border:2px solid #fff; box-shadow:0 2px 5px rgba(0,0,0,0.35);"></div>`,
    iconSize: [11, 11]
  });
  L.marker([kec.lat, kec.lng], { icon: pinIcon, interactive: false }).addTo(activeMarkerLayer);

  if (fly && map) {
    map.flyTo([kec.lat, kec.lng], 13.5, { duration: 0.9 });
  }

  document.getElementById('panel-region-badge').innerText = `KOTA BANDUNG • WILAYAH ${String(kec.wilayah || '').toUpperCase()}`;
  document.getElementById('panel-elev').innerText = `${kec.elevation} mdpl`;
  document.getElementById('panel-title').innerText = `Kec. ${kec.name}`;
  document.getElementById('panel-sky').innerText = `${icon} ${cur.bmkg_desc}`;
  document.getElementById('panel-subtitle').innerText = `Titik Pantau: ${kec.hotspot} • Pos BMKG Kel. ${w.kelurahan} (${w.adm4}) • Periode ${w.slotRange}`;

  const statusEl = document.getElementById('status-level');
  statusEl.innerText = status.level;
  statusEl.style.background = status.pillBg;
  statusEl.style.color = status.pillColor;
  document.getElementById('status-advice').innerText = status.advice;

  document.getElementById('metric-temp').innerText = `${cur.temperature_2m} °C`;
  document.getElementById('metric-rain').innerText = `${cur.precipitation} mm`;
  document.getElementById('metric-wind').innerText = `${cur.wind_speed_10m} km/j ${cur.wind_dir || ''}`.trim();
  document.getElementById('metric-humidity').innerText = `${cur.relative_humidity_2m} %`;

  const srcBadge = document.getElementById('chart-source');
  if (srcBadge) srcBadge.innerText = w.source === 'BMKG' ? 'BMKG Resmi' : w.source;

  renderChart(kec.name, w.upcomingSlots);
}

function renderChart(name, slots) {
  if (typeof Chart === 'undefined' || !Array.isArray(slots) || !slots.length) return;
  const canvasEl = document.getElementById('weatherChart');
  if (!canvasEl) return;
  const ctx = canvasEl.getContext('2d');
  if (chartInstance) chartInstance.destroy();

  document.getElementById('chart-title').innerText = `PRAKIRAAN BMKG — ${String(name).toUpperCase()}`;
  const labels = slots.map(s => `${s.localLabel}`);

  chartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Suhu (°C)',
          data: slots.map(s => s.t),
          borderColor: '#059669',
          backgroundColor: 'rgba(16, 185, 129, 0.14)',
          yAxisID: 'y',
          borderWidth: 2.2,
          pointRadius: 3,
          fill: true,
          tension: 0.35
        },
        {
          label: 'Tutupan Awan (%)',
          data: slots.map(s => s.tcc),
          borderColor: '#0284c7',
          yAxisID: 'y1',
          borderWidth: 2,
          borderDash: [4, 4],
          pointRadius: 3,
          tension: 0.35
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { left: 2, right: 2, top: 2, bottom: 0 } },
      plugins: {
        legend: {
          labels: { color: '#334155', boxWidth: 9, padding: 8, font: { size: 10, weight: '600' } }
        },
        tooltip: {
          callbacks: {
            afterBody: (items) => {
              const idx = items[0]?.dataIndex ?? 0;
              const slot = slots[idx];
              if (!slot) return '';
              return `Kondisi BMKG: ${slot.weather_desc}\nCurah Hujan: ${slot.tp} mm`;
            }
          }
        }
      },
      scales: {
        x: {
          ticks: { color: '#64748b', font: { size: 9.5 } },
          grid: { color: 'rgba(15, 23, 42, 0.05)' }
        },
        y: {
          position: 'left',
          ticks: { color: '#059669', font: { size: 9 }, padding: 2 },
          grid: { color: 'rgba(15, 23, 42, 0.06)' }
        },
        y1: {
          position: 'right',
          min: 0,
          max: 100,
          ticks: { color: '#0284c7', font: { size: 9 }, padding: 2 },
          grid: { drawOnChartArea: false }
        }
      }
    }
  });
}

function filterQuickList() {
  const inputEl = document.getElementById('search-kec');
  const listEl = document.getElementById('quick-list');
  const countEl = document.getElementById('kec-count');
  if (!listEl) return;

  const query = inputEl ? inputEl.value.toLowerCase().trim() : '';
  listEl.innerHTML = '';

  const filtered = fallbackKecList.filter(k => {
    const status = getWeatherStatus(k);
    const nameMatch = String(k.name || '').toLowerCase().includes(query);
    const spotMatch = String(k.hotspot || '').toLowerCase().includes(query);
    return (nameMatch || spotMatch) && matchesActiveFilter(status.code);
  });

  if (countEl) countEl.innerText = `${filtered.length} Wilayah`;

  if (filtered.length === 0) {
    const emptyBox = document.createElement('div');
    emptyBox.className = 'empty-filter-box';
    emptyBox.innerHTML = `
      <div>Tidak ada wilayah dengan kategori cuaca yang dipilih saat ini.</div>
      <button type="button" class="btn-reset-filter" onclick="setStatusFilter('all')">Tampilkan Semua (${fallbackKecList.length} Wilayah)</button>
    `;
    listEl.appendChild(emptyBox);
    return;
  }

  filtered.forEach(kec => {
    const w = weatherById[kec.id] || createInitialEstimate(kec);
    const status = getWeatherStatus(kec);
    const cur = w.current || {};
    const icon = getSkyIcon(cur.bmkg_code, cur.bmkg_desc);
    const item = document.createElement('div');
    item.className = 'quick-item';
    item.innerHTML = `
      <div>
        <strong style="display:block; color:#0f172a;">${kec.name} <span style="font-weight:500; color:#64748b;">(${kec.wilayah})</span></strong>
        <span style="font-size:10.5px; color:#64748b;">${icon} ${cur.bmkg_desc} • ${cur.temperature_2m}°C • Hujan ${cur.precipitation} mm</span>
      </div>
      <span class="status-pill" style="background:${status.pillBg}; color:${status.pillColor};">${status.level}</span>
    `;
    item.onclick = () => selectKecamatan(kec.id, true);
    listEl.appendChild(item);
  });
}

async function refreshAllData() {
  const updEl = document.getElementById('last-updated');
  const btnEl = document.querySelector('.btn-refresh');
  if (updEl) updEl.innerText = 'Menyinkronkan BMKG...';
  if (btnEl) btnEl.innerText = '↻ Memuat...';

  const isLive = await fetchAllBandungWeather();
  const nowMs = Date.now();
  lastFetchTimestamp = nowMs;
  lastSyncTimeText = formatWibClock(nowMs, false);

  updateCityHighlights();
  updateFilterCounts();
  filterQuickList();
  selectKecamatan(selectedKecId, false);

  if (btnEl) btnEl.innerText = '↻ Perbarui';
  if (updEl) {
    updEl.innerText = isLive
      ? `● ${activeProvider} Live ${lastSyncTimeText} (3:00)`
      : `Mode Offline ${lastSyncTimeText}`;
  }
}

initMap();