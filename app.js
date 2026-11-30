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
const AUTO_REFRESH_MS = 3 * 60 * 1000; // Sinkronisasi ulang setiap 3 menit

const fallbackKecList = (typeof kecamatanBandungList !== 'undefined' && Array.isArray(kecamatanBandungList))
  ? kecamatanBandungList
  : [];

// Kode Wilayah Resmi Kemendagri/BPS Tingkat Kelurahan (adm4) untuk 30 Kecamatan Kota Bandung
const BMKG_ADM4_MAP = {
  sukasari:       { adm4: '32.73.01.1002', kelurahan: 'Gegerkalong' },
  coblong:        { adm4: '32.73.02.1006', kelurahan: 'Dago' },
  babakanciparay: { adm4: '32.73.03.1002', kelurahan: 'Babakan Ciparay' },
  bojongloakaler: { adm4: '32.73.04.1004', kelurahan: 'Kopo' },
  andir:          { adm4: '32.73.05.1004', kelurahan: 'Garuda' },
  cicendo:        { adm4: '32.73.06.1002', kelurahan: 'Husen Sastranegara' },
  sukajadi:       { adm4: '32.73.07.1002', kelurahan: 'Pasteur' },
  cidadap:        { adm4: '32.73.08.1001', kelurahan: 'Ciumbuleuit' },
  bandungwetan:   { adm4: '32.73.09.1002', kelurahan: 'Citarum' },
  astanaanyar:    { adm4: '32.73.10.1001', kelurahan: 'Cibadak' },
  regol:          { adm4: '32.73.11.1002', kelurahan: 'Balonggede' },
  batununggal:    { adm4: '32.73.12.1004', kelurahan: 'Kacapiring' },
  lengkong:       { adm4: '32.73.13.1007', kelurahan: 'Turangga' },
  cibeunyingkidul:{ adm4: '32.73.14.1002', kelurahan: 'Cikutra' },
  bandungkulon:   { adm4: '32.73.15.1006', kelurahan: 'Cijerah' },
  kiaracondong:   { adm4: '32.73.16.1001', kelurahan: 'Babakansari' },
  bojongloakidul: { adm4: '32.73.17.1001', kelurahan: 'Cibaduyut' },
  cibeunyingkaler:{ adm4: '32.73.18.1001', kelurahan: 'Cigadung' },
  sumurbandung:   { adm4: '32.73.19.1002', kelurahan: 'Braga' },
  antapani:       { adm4: '32.73.20.1003', kelurahan: 'Antapani Tengah' },
  bandungkidul:   { adm4: '32.73.21.1001', kelurahan: 'Batununggal' },
  buahbatu:       { adm4: '32.73.22.1003', kelurahan: 'Margasari' },
  rancasari:      { adm4: '32.73.23.1001', kelurahan: 'Cipamokolan' },
  arcamanik:      { adm4: '32.73.24.1002', kelurahan: 'Cisaranten Endah' },
  cibiru:         { adm4: '32.73.25.1001', kelurahan: 'Cipadung' },
  ujungberung:    { adm4: '32.73.26.1001', kelurahan: 'Cigending' },
  gedebage:       { adm4: '32.73.27.1002', kelurahan: 'Cisaranten Kidul' },
  panyileukan:    { adm4: '32.73.28.1001', kelurahan: 'Cipadung Kidul' },
  cinambo:        { adm4: '32.73.29.1003', kelurahan: 'Pakemitan' },
  mandalajati:    { adm4: '32.73.30.1001', kelurahan: 'Jatihandap' }
};

function getAdm4Info(kec) {
  const norm = String(kec.id || kec.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return BMKG_ADM4_MAP[norm] || { adm4: '32.73.19.1002', kelurahan: kec.name };
}

// Jam digital WIB & pembaruan indikator real-time setiap detik
setInterval(() => {
  const now = new Date();
  const nowStr = now.toLocaleTimeString('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
  const clockEl = document.getElementById('live-clock');
  if (clockEl) clockEl.innerText = `${nowStr} WIB`;

  const updEl = document.getElementById('last-updated');
  if (updEl && lastFetchTimestamp > 0) {
    const remainingSec = Math.max(0, Math.ceil((AUTO_REFRESH_MS - (Date.now() - lastFetchTimestamp)) / 1000));
    const min = Math.floor(remainingSec / 60);
    const sec = String(remainingSec % 60).padStart(2, '0');
    updEl.innerText = `● ${activeProvider} Live ${lastSyncTimeText} (${min}:${sec})`;
  }
}, 1000);

// Animasi latar belakang bergerak di atas peta: awan lembut & garis angin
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

  // Segarkan otomatis jika pengguna kembali membuka tab browser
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

// Konversi waktu lokal BMKG ("YYYY-MM-DD HH:mm:ss") ke timestamp milidetik WIB (+07:00)
function parseBmkgLocalMs(localDateStr) {
  if (!localDateStr || typeof localDateStr !== 'string') return NaN;
  const iso = localDateStr.trim().replace(' ', 'T') + '+07:00';
  return Date.parse(iso);
}

function formatWibClock(ms) {
  if (!Number.isFinite(ms)) return '--:--';
  return new Date(ms).toLocaleTimeString('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit'
  }).replace('.', ':');
}

// Normalisasi array slot prakiraan resmi BMKG (data[0].cuaca) menjadi struktur terpadu
function normalizeBmkgPayload(kec, rawJson) {
  const admInfo = getAdm4Info(kec);
  const dataArr = rawJson && Array.isArray(rawJson.data) ? rawJson.data : [];
  const firstEntry = dataArr[0] || {};
  const nestedCuaca = Array.isArray(firstEntry.cuaca) ? firstEntry.cuaca : [];
  const slots = nestedCuaca.flat().filter(s => s && (s.local_datetime || s.utc_datetime));

  if (!slots.length) return null;

  const parsedSlots = slots.map(s => {
    const ms = s.local_datetime
      ? parseBmkgLocalMs(s.local_datetime)
      : Date.parse(s.utc_datetime ? s.utc_datetime.replace(' ', 'T') + 'Z' : s.datetime);
    return {
      ms,
      localLabel: formatWibClock(ms),
      t: typeof s.t === 'number' ? s.t : Number(s.t || 25),
      hu: typeof s.hu === 'number' ? s.hu : Number(s.hu || 70),
      ws: typeof s.ws === 'number' ? s.ws : Number(s.ws || 6),
      wd: s.wd || '',
      tp: typeof s.tp === 'number' ? s.tp : Number(s.tp || 0),
      tcc: typeof s.tcc === 'number' ? s.tcc : Number(s.tcc || 40),
      weather: typeof s.weather === 'number' ? s.weather : Number(s.weather || 1),
      weather_desc: s.weather_desc || 'Cerah Berawan',
      vs_text: s.vs_text || '> 10 km',
      analysis_date: s.analysis_date || ''
    };
  }).filter(s => Number.isFinite(s.ms)).sort((a, b) => a.ms - b.ms);

  if (!parsedSlots.length) return null;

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
  const nextSlot = parsedSlots[curIdx + 1] || activeSlot;

  // Interpolasi real-time suhu & kelembapan mengikuti menit berjalan di antara 2 slot 3-jaman BMKG
  let ratio = 0;
  if (nextSlot.ms > activeSlot.ms && nowMs >= activeSlot.ms && nowMs <= nextSlot.ms) {
    ratio = (nowMs - activeSlot.ms) / (nextSlot.ms - activeSlot.ms);
  }
  const liveTemp = Number((activeSlot.t + (nextSlot.t - activeSlot.t) * ratio).toFixed(1));
  const liveHumidity = Math.round(activeSlot.hu + (nextSlot.hu - activeSlot.hu) * ratio);
  const liveWind = Number((activeSlot.ws + (nextSlot.ws - activeSlot.ws) * ratio).toFixed(1));

  // Bangun seri grafik 12 jam ke depan (5 slot x 3 jam = 15 jam dari slot aktif)
  const upcomingSlots = parsedSlots.slice(curIdx, curIdx + 6);

  return {
    source: 'BMKG',
    adm4: admInfo.adm4,
    kelurahan: (firstEntry.lokasi && firstEntry.lokasi.desa) || admInfo.kelurahan,
    slotRange: `${activeSlot.localLabel}–${nextSlot.localLabel} WIB`,
    analysisDate: activeSlot.analysis_date,
    current: {
      temperature_2m: liveTemp,
      relative_humidity_2m: liveHumidity,
      precipitation: Number(activeSlot.tp.toFixed(1)),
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

function createInitialEstimate(kec) {
  const elev = kec.elevation || 700;
  const admInfo = getAdm4Info(kec);
  const baseTemp = Number((27.0 - ((elev - 666) * 0.015)).toFixed(1));
  const nowMs = Date.now();

  const upcomingSlots = Array.from({ length: 5 }, (_, i) => {
    const slotMs = nowMs + i * 3 * 3600000;
    const h = new Date(slotMs).getHours();
    const diurnal = Math.sin(((h - 6) / 24) * Math.PI * 2) * 2.4;
    return {
      ms: slotMs,
      localLabel: formatWibClock(slotMs),
      t: Number((baseTemp + diurnal).toFixed(1)),
      tcc: h >= 13 && h <= 17 ? 65 : 30,
      tp: 0,
      weather_desc: h >= 13 && h <= 17 ? 'Berawan' : 'Cerah Berawan'
    };
  });

  return {
    source: 'Estimasi',
    adm4: admInfo.adm4,
    kelurahan: admInfo.kelurahan,
    slotRange: 'Memuat BMKG...',
    current: {
      temperature_2m: baseTemp,
      relative_humidity_2m: elev > 760 ? 72 : 64,
      precipitation: 0,
      wind_speed_10m: 7.0,
      wind_dir: 'SW',
      cloud_cover: elev > 780 ? 55 : 30,
      bmkg_code: elev > 780 ? 3 : 1,
      bmkg_desc: elev > 780 ? 'Berawan' : 'Cerah Berawan',
      visibility: '> 10 km'
    },
    upcomingSlots
  };
}

// Fetch satu kecamatan dari API Publik BMKG dengan batas waktu 7 detik
async function fetchSingleBmkgKecamatan(kec) {
  const admInfo = getAdm4Info(kec);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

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
    return { kecId: kec.id, data: null };
  }
}

// Tarik data resmi BMKG untuk seluruh 30 kecamatan dalam batch terkontrol (6 per gelombang)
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

  // Jika sebagian besar berhasil dari BMKG, isi kecamatan yang gagal/timeout dari tetangga BMKG terdekat + koreksi elevasi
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
      const elevDiff = (kec.elevation || 700) - (nearest.kec.elevation || 700);
      const cloned = JSON.parse(JSON.stringify(nearest.data));
      const admInfo = getAdm4Info(kec);
      cloned.adm4 = admInfo.adm4;
      cloned.kelurahan = admInfo.kelurahan;
      cloned.current.temperature_2m = Number((cloned.current.temperature_2m - elevDiff * 0.0065).toFixed(1));
      weatherById[kec.id] = cloned;
    });
    return true;
  }

  // Cadangan terakhir hanya jika server api.bmkg.go.id sedang tidak dapat diakses sama sekali
  try {
    const lats = fallbackKecList.map(k => k.lat).join(',');
    const lngs = fallbackKecList.map(k => k.lng).join(',');
    const elevs = fallbackKecList.map(k => k.elevation || 700).join(',');
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lngs}&elevation=${elevs}&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,cloud_cover,wind_speed_10m&hourly=temperature_2m,cloud_cover,precipitation&timezone=Asia%2FJakarta&forecast_days=1&_t=${Date.now()}`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('Fallback gagal');
    const raw = await res.json();
    const list = Array.isArray(raw) ? raw : [raw];
    activeProvider = 'Open-Meteo';

    fallbackKecList.forEach((kec, idx) => {
      const item = list[idx];
      if (!item || !item.current) return;
      const cur = item.current;
      const rain = (cur.precipitation || 0) >= 0.4 ? Number(cur.precipitation.toFixed(1)) : 0;
      const cloud = cur.cloud_cover || 40;
      const code = rain > 0 ? 60 : (cloud > 55 ? 3 : 1);
      const desc = rain > 0 ? 'Hujan Ringan' : (cloud > 75 ? 'Berawan Tebal' : cloud > 45 ? 'Berawan' : 'Cerah Berawan');

      weatherById[kec.id] = {
        source: 'Open-Meteo (Cadangan)',
        adm4: getAdm4Info(kec).adm4,
        kelurahan: getAdm4Info(kec).kelurahan,
        slotRange: 'Aktual',
        current: {
          temperature_2m: cur.temperature_2m,
          relative_humidity_2m: cur.relative_humidity_2m,
          precipitation: rain,
          wind_speed_10m: cur.wind_speed_10m,
          wind_dir: '',
          cloud_cover: cloud,
          bmkg_code: code,
          bmkg_desc: desc,
          visibility: '> 10 km'
        },
        upcomingSlots: createInitialEstimate(kec).upcomingSlots
      };
    });
    return true;
  } catch (err) {
    return false;
  }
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
  if (c === 61 || c === 63 || c === 80 || d.includes('hujan')) return '🌧️';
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

  // Cek slot berikutnya dari BMKG untuk peringatan dini
  const nextSlot = Array.isArray(w.upcomingSlots) && w.upcomingSlots[1] ? w.upcomingSlots[1] : null;
  const nextNote = nextSlot
    ? ` Prakiraan BMKG pukul ${nextSlot.localLabel} WIB: ${nextSlot.weather_desc} (${nextSlot.t}°C).`
    : '';

  // 1. Siaga Genangan / Cuaca Ekstrem (Hujan Lebat, Hujan Petir, atau curah hujan >= 4 mm)
  if (code === 63 || code >= 95 || dLower.includes('lebat') || dLower.includes('petir') || rain >= 4.0 || (rain >= 2.0 && (kec.elevation || 700) < 690)) {
    return {
      level: 'SIAGA GENANGAN',
      code: 'alert',
      color: '#ef4444',
      pillBg: '#fee2e2',
      pillColor: '#b91c1c',
      advice: `BMKG memprakirakan ${desc} (${rain} mm) di wilayah ${kec.name} (${kec.elevation} mdpl). Waspadai potensi genangan dan angin kencang di sekitar ${kec.hotspot}.${nextNote}`
    };
  }

  // 2. Waspada Hujan (Hujan Ringan / Hujan Sedang / Hujan Lokal dari BMKG)
  if (code === 60 || code === 61 || code === 80 || dLower.includes('hujan') || rain > 0) {
    return {
      level: 'WASPADA HUJAN',
      code: 'rain',
      color: '#f59e0b',
      pillBg: '#fef3c7',
      pillColor: '#b45309',
      advice: `Berdasarkan data BMKG, wilayah ${kec.name} mengalami ${desc} (${rain} mm). Siapkan payung atau jas hujan saat melintasi ${kec.hotspot}.${nextNote}`
    };
  }

  // 3. Berawan / Berawan Tebal / Berkabut (kode BMKG 3, 4, 5, 10, 45)
  if (code === 3 || code === 4 || code === 5 || code === 10 || code === 45 || dLower.includes('berawan tebal') || dLower === 'berawan' || dLower.includes('kabut')) {
    return {
      level: 'BERAWAN / TEDUH',
      code: 'cloudy',
      color: '#0ea5e9',
      pillBg: '#e0f2fe',
      pillColor: '#0369a1',
      advice: `BMKG mencatat kondisi ${desc} (tutupan awan ${cloud}%) di ${kec.name} (${kec.elevation} mdpl), suhu ${cur.temperature_2m}°C tanpa hujan.${nextNote}`
    };
  }

  // 4. Cerah / Cerah Berawan (kode BMKG 0, 1, 2)
  return {
    level: 'CERAH / KONDUSIF',
    code: 'sunny',
    color: '#10b981',
    pillBg: '#d1fae5',
    pillColor: '#047857',
    advice: `BMKG mencatat kondisi ${desc} (tutupan awan ${cloud}%) di ${kec.name} (${kec.elevation} mdpl). Cuaca kondusif untuk aktivitas di sekitar ${kec.hotspot}.${nextNote}`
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
  lastFetchTimestamp = Date.now();
  lastSyncTimeText = new Date().toLocaleTimeString('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit'
  });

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