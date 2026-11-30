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
const AUTO_REFRESH_MS = 3 * 60 * 1000; // Sinkronisasi otomatis setiap 3 menit

const fallbackKecList = (typeof kecamatanBandungList !== 'undefined' && Array.isArray(kecamatanBandungList))
  ? kecamatanBandungList
  : [];

// Jam digital WIB & indikator sinkronisasi real-time
setInterval(() => {
  const nowStr = new Date().toLocaleTimeString('id-ID', {
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
  const clockEl = document.getElementById('live-clock');
  if (clockEl) clockEl.innerText = `${nowStr} WIB`;

  const updEl = document.getElementById('last-updated');
  if (updEl && lastFetchTimestamp > 0) {
    const remainingSec = Math.max(0, Math.ceil((AUTO_REFRESH_MS - (Date.now() - lastFetchTimestamp)) / 1000));
    const min = Math.floor(remainingSec / 60);
    const sec = String(remainingSec % 60).padStart(2, '0');
    updEl.innerText = `● Live ${lastSyncTimeText} (${min}:${sec})`;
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
    weatherById[kec.id] = createFallbackWeather(kec);
  });
  updateCityHighlights();
  updateFilterCounts();
  filterQuickList();
  renderMapPolygons();

  // Tarik data live pertama kali & aktifkan pembaruan otomatis
  refreshAllData();
  setInterval(() => refreshAllData(), AUTO_REFRESH_MS);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastFetchTimestamp > 90 * 1000) {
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

function createFallbackWeather(kec) {
  const elev = kec.elevation || 700;
  const baseTemp = Number((27.2 - ((elev - 666) * 0.016)).toFixed(1));
  const now = new Date();
  const times = [];
  const temps = [];
  const probs = [];

  for (let i = 0; i < 48; i++) {
    const d = new Date(now.getTime() + (i - now.getHours()) * 3600000);
    const iso = d.toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' }).replace(' ', 'T').slice(0, 13) + ':00';
    times.push(iso);
    const h = d.getHours();
    const diurnal = Math.sin(((h - 6) / 24) * Math.PI * 2) * 2.8;
    temps.push(Number((baseTemp + diurnal).toFixed(1)));
    probs.push(h >= 13 && h <= 18 ? 45 : 15);
  }

  return {
    current: {
      time: times[now.getHours()] || '',
      temperature_2m: baseTemp,
      relative_humidity_2m: elev > 760 ? 72 : 64,
      precipitation: 0,
      rain: 0,
      showers: 0,
      cloud_cover: elev > 760 ? 58 : 28,
      weather_code: elev > 760 ? 2 : 1,
      wind_speed_10m: 6.5
    },
    hourly: {
      time: times,
      temperature_2m: temps,
      precipitation_probability: probs
    }
  };
}

// Cari indeks slot 15-menit terkini (WIB)
function getCurrent15MinIndex(timeArray) {
  if (!Array.isArray(timeArray) || !timeArray.length) return -1;
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    }).formatToParts(now);

    const getP = (type) => (parts.find(p => p.type === type) || {}).value || '00';
    const minuteFloored = String(Math.floor(Number(getP('minute')) / 15) * 15).padStart(2, '0');
    const target = `${getP('year')}-${getP('month')}-${getP('day')}T${getP('hour')}:${minuteFloored}`;
    return timeArray.findIndex(t => typeof t === 'string' && t.startsWith(target));
  } catch (e) {
    return -1;
  }
}

// Ambil data cuaca resolusi 15-menit + aktual dari Open-Meteo (tanpa cache)
async function fetchAllBandungWeather() {
  if (!fallbackKecList.length) return false;
  try {
    const lats = fallbackKecList.map(k => k.lat).join(',');
    const lngs = fallbackKecList.map(k => k.lng).join(',');
    const elevs = fallbackKecList.map(k => k.elevation || 700).join(',');

    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lngs}&elevation=${elevs}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,showers,weather_code,cloud_cover,wind_speed_10m&minutely_15=temperature_2m,precipitation,rain,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability&timezone=Asia%2FJakarta&forecast_days=2&_nocache=${Date.now()}`;

    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    const list = Array.isArray(raw) ? raw : [raw];

    fallbackKecList.forEach((kec, idx) => {
      const item = list[idx];
      if (item && item.current && item.hourly && Array.isArray(item.hourly.time)) {
        // Sinkronkan slot 15-menit terbaru jika tersedia agar update tiap 15 menit
        if (item.minutely_15 && Array.isArray(item.minutely_15.time)) {
          const mIdx = getCurrent15MinIndex(item.minutely_15.time);
          if (mIdx >= 0) {
            item.current.time = item.minutely_15.time[mIdx];
            if (typeof item.minutely_15.temperature_2m?.[mIdx] === 'number') {
              item.current.temperature_2m = item.minutely_15.temperature_2m[mIdx];
            }
            if (typeof item.minutely_15.precipitation?.[mIdx] === 'number') {
              item.current.precipitation = item.minutely_15.precipitation[mIdx];
            }
            if (typeof item.minutely_15.rain?.[mIdx] === 'number') {
              item.current.rain = item.minutely_15.rain[mIdx];
            }
            if (typeof item.minutely_15.weather_code?.[mIdx] === 'number') {
              item.current.weather_code = item.minutely_15.weather_code[mIdx];
            }
            if (typeof item.minutely_15.wind_speed_10m?.[mIdx] === 'number') {
              item.current.wind_speed_10m = item.minutely_15.wind_speed_10m[mIdx];
            }
          }
        }
        weatherById[kec.id] = item;
      } else {
        weatherById[kec.id] = createFallbackWeather(kec);
      }
    });
    return true;
  } catch (err) {
    fallbackKecList.forEach(kec => {
      weatherById[kec.id] = createFallbackWeather(kec);
    });
    return false;
  }
}

// Curah hujan terkalibrasi (menghilangkan bias gerimis semu 0.1-0.2 mm dari model global)
function getEffectiveRain(kec, current) {
  if (!current) return 0;
  const precip = typeof current.precipitation === 'number' ? current.precipitation : 0;
  const rain = typeof current.rain === 'number' ? current.rain : 0;
  const showers = typeof current.showers === 'number' ? current.showers : 0;
  const rawRain = Number(Math.max(precip, rain + showers).toFixed(1));
  const cloud = typeof current.cloud_cover === 'number' ? current.cloud_cover : 50;
  const humidity = typeof current.relative_humidity_2m === 'number' ? current.relative_humidity_2m : 70;
  const code = typeof current.weather_code === 'number' ? current.weather_code : 1;

  // Trace < 0.3 mm pada model global sering muncul walau langit cerah/berawan.
  // Anggap hujan nyata hanya jika >= 0.3 mm, ATAU embun tebal di dataran tinggi dengan awan >= 85% & kelembapan >= 88%.
  if (rawRain < 0.3) {
    const isRealHighlandDrizzle = rawRain >= 0.1 && cloud >= 85 && humidity >= 88 && (kec.elevation || 700) >= 780;
    if (!isRealHighlandDrizzle && code < 61) {
      return 0;
    }
  }
  return rawRain;
}

// Tutupan awan lokal terkalibrasi topografi Bandung (Utara/Pegunungan lebih berawan daripada Cekungan Selatan)
function getLocalCloudCover(kec, current) {
  const baseCloud = (current && typeof current.cloud_cover === 'number') ? current.cloud_cover : 45;
  const elev = kec.elevation || 700;
  // Penyesuaian orografis ringan (-12% di dataran rendah 666 mdpl hingga +14% di pegunungan > 880 mdpl)
  const topoDelta = Math.round(((elev - 725) / 15));
  return Math.max(5, Math.min(100, baseCloud + topoDelta));
}

function describeSky(kec, current) {
  if (!current) return '⛅ Berawan';
  const effRain = getEffectiveRain(kec, current);
  const code = typeof current.weather_code === 'number' ? current.weather_code : 1;
  const localCloud = getLocalCloudCover(kec, current);

  if (effRain === 0) {
    if (code >= 45 && code <= 48 && (kec.elevation || 700) >= 820) return '🌫️ Berkabut Tipis';
    if (localCloud <= 25) return '☀️ Cerah';
    if (localCloud <= 52) return '🌤️ Cerah Berawan';
    if (localCloud <= 78) return '⛅ Berawan';
    return '☁️ Mendung';
  }

  if (code >= 95) return '⛈️ Hujan Petir';
  if (effRain >= 2.0 || (code >= 61 && code <= 67)) return '🌧️ Hujan';
  return '🌦️ Gerimis';
}

function getCurrentHourIndex(timeArray) {
  if (!Array.isArray(timeArray) || !timeArray.length) return 0;
  try {
    const jakartaNow = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit'
    }).format(new Date()).replace(' ', 'T');

    const idx = timeArray.findIndex(t => typeof t === 'string' && t.startsWith(jakartaNow));
    return idx >= 0 ? idx : 0;
  } catch (e) {
    return 0;
  }
}

function getWeatherStatus(kec) {
  const w = weatherById[kec.id] || createFallbackWeather(kec);
  const cur = w.current || {};
  const effRain = getEffectiveRain(kec, cur);
  const localCloud = getLocalCloudCover(kec, cur);
  const skyText = describeSky(kec, cur);

  // Info prakiraan 4 jam ke depan sebagai catatan tambahan
  const hourlyTime = (w.hourly && Array.isArray(w.hourly.time)) ? w.hourly.time : [];
  const hourlyProb = (w.hourly && Array.isArray(w.hourly.precipitation_probability)) ? w.hourly.precipitation_probability : [];
  const startIdx = getCurrentHourIndex(hourlyTime);
  let maxUpcomingProb = 0;
  let peakHourLabel = '';

  for (let i = startIdx + 1; i <= Math.min(startIdx + 5, hourlyProb.length - 1); i++) {
    const p = hourlyProb[i] || 0;
    if (p > maxUpcomingProb) {
      maxUpcomingProb = p;
      const rawT = hourlyTime[i] || '';
      peakHourLabel = rawT.includes('T') ? rawT.split('T')[1] : rawT;
    }
  }

  const forecastNote = maxUpcomingProb >= 60 && peakHourLabel
    ? ` Potensi hujan diprakirakan sekitar pukul ${peakHourLabel} WIB (peluang ${maxUpcomingProb}%).`
    : '';

  // 1. Siaga Genangan
  if (effRain >= 4.0 || (effRain >= 1.5 && (kec.elevation || 700) < 690)) {
    return {
      level: 'SIAGA GENANGAN',
      code: 'alert',
      color: '#ef4444',
      pillBg: '#fee2e2',
      pillColor: '#b91c1c',
      advice: `Curah hujan tinggi (${effRain} mm) terpantau di ${kec.name} (${kec.elevation} mdpl). Waspadai genangan di sekitar ${kec.hotspot}.`
    };
  }

  // 2. Waspada Hujan (hanya jika hujan nyata terukur)
  if (effRain > 0) {
    return {
      level: 'WASPADA HUJAN',
      code: 'rain',
      color: '#f59e0b',
      pillBg: '#fef3c7',
      pillColor: '#b45309',
      advice: `Wilayah ${kec.name} saat ini terpantau ${skyText.toLowerCase()} (${effRain} mm). Siapkan payung/jas hujan bila melintasi ${kec.hotspot}.`
    };
  }

  // 3. Berawan / Mendung (tutupan awan lokal > 52%)
  if (localCloud > 52) {
    return {
      level: 'BERAWAN / TEDUH',
      code: 'cloudy',
      color: '#0ea5e9',
      pillBg: '#e0f2fe',
      pillColor: '#0369a1',
      advice: `Langit di ${kec.name} (${kec.elevation} mdpl) saat ini ${skyText.toLowerCase()} (awan ${localCloud}%) tanpa hujan.${forecastNote}`
    };
  }

  // 4. Cerah / Kondusif (tutupan awan lokal <= 52%)
  return {
    level: 'CERAH / KONDUSIF',
    code: 'sunny',
    color: '#10b981',
    pillBg: '#d1fae5',
    pillColor: '#047857',
    advice: `Cuaca di ${kec.name} (${kec.elevation} mdpl) saat ini ${skyText.toLowerCase()} (awan ${localCloud}%) dan kondusif di sekitar ${kec.hotspot}.${forecastNote}`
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
    const w = weatherById[kec.id] || createFallbackWeather(kec);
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
    const w = weatherById[kec.id] || createFallbackWeather(kec);
    const status = getWeatherStatus(kec);
    const isSel = kec.id === selectedKecId;
    const isFilteredOut = !matchesActiveFilter(status.code);
    const effRain = getEffectiveRain(kec, w.current);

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
      ${describeSky(kec, w.current)} • ${w.current.temperature_2m}°C<br>
      Hujan: ${effRain} mm • ${status.level}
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
  const w = weatherById[kec.id] || createFallbackWeather(kec);
  const status = getWeatherStatus(kec);
  const effRain = getEffectiveRain(kec, w.current);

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

  const obsTime = (w.current && typeof w.current.time === 'string' && w.current.time.includes('T'))
    ? ` • Slot ${w.current.time.split('T')[1]} WIB`
    : '';

  document.getElementById('panel-region-badge').innerText = `KOTA BANDUNG • WILAYAH ${String(kec.wilayah || '').toUpperCase()}`;
  document.getElementById('panel-elev').innerText = `${kec.elevation} mdpl`;
  document.getElementById('panel-title').innerText = `Kec. ${kec.name}`;
  document.getElementById('panel-sky').innerText = describeSky(kec, w.current);
  document.getElementById('panel-subtitle').innerText = `Titik Pantau: ${kec.hotspot}${obsTime}`;

  const statusEl = document.getElementById('status-level');
  statusEl.innerText = status.level;
  statusEl.style.background = status.pillBg;
  statusEl.style.color = status.pillColor;
  document.getElementById('status-advice').innerText = status.advice;

  document.getElementById('metric-temp').innerText = `${w.current.temperature_2m} °C`;
  document.getElementById('metric-rain').innerText = `${effRain} mm`;
  document.getElementById('metric-wind').innerText = `${w.current.wind_speed_10m} km/j`;
  document.getElementById('metric-humidity').innerText = `${w.current.relative_humidity_2m} %`;

  renderChart(kec.name, w.hourly);
}

function renderChart(name, hourly) {
  if (typeof Chart === 'undefined' || !hourly || !Array.isArray(hourly.time)) return;
  const canvasEl = document.getElementById('weatherChart');
  if (!canvasEl) return;
  const ctx = canvasEl.getContext('2d');
  if (chartInstance) chartInstance.destroy();

  const startIdx = getCurrentHourIndex(hourly.time);
  const endIdx = startIdx + 12;

  document.getElementById('chart-title').innerText = `PRAKIRAAN 12 JAM — ${String(name).toUpperCase()}`;
  const labels = hourly.time.slice(startIdx, endIdx).map(t => (typeof t === 'string' && t.includes('T')) ? t.split('T')[1] : t);

  chartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Suhu (°C)',
          data: (hourly.temperature_2m || []).slice(startIdx, endIdx),
          borderColor: '#059669',
          backgroundColor: 'rgba(16, 185, 129, 0.12)',
          yAxisID: 'y',
          borderWidth: 2,
          pointRadius: 2.2,
          fill: true,
          tension: 0.35
        },
        {
          label: 'Peluang Hujan (%)',
          data: (hourly.precipitation_probability || []).slice(startIdx, endIdx),
          borderColor: '#0284c7',
          yAxisID: 'y1',
          borderWidth: 2,
          borderDash: [4, 4],
          pointRadius: 2.2,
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
        }
      },
      scales: {
        x: {
          ticks: { color: '#64748b', font: { size: 9 }, maxRotation: 40, minRotation: 0, autoSkip: true, maxTicksLimit: 7 },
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
    const w = weatherById[kec.id] || createFallbackWeather(kec);
    const status = getWeatherStatus(kec);
    const effRain = getEffectiveRain(kec, w.current);
    const item = document.createElement('div');
    item.className = 'quick-item';
    item.innerHTML = `
      <div>
        <strong style="display:block; color:#0f172a;">${kec.name} <span style="font-weight:500; color:#64748b;">(${kec.wilayah})</span></strong>
        <span style="font-size:10.5px; color:#64748b;">${kec.elevation} mdpl • ${w.current.temperature_2m}°C • Hujan ${effRain} mm</span>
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
  if (updEl) updEl.innerText = 'Menyinkronkan data live...';
  if (btnEl) btnEl.innerText = '↻ Memuat...';

  const isLive = await fetchAllBandungWeather();
  lastFetchTimestamp = Date.now();
  lastSyncTimeText = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

  updateCityHighlights();
  updateFilterCounts();
  filterQuickList();
  selectKecamatan(selectedKecId, false);

  if (btnEl) btnEl.innerText = '↻ Perbarui';
  if (updEl) {
    updEl.innerText = isLive
      ? `● Live ${lastSyncTimeText} (3:00)`
      : `Mode Elevasi ${lastSyncTimeText}`;
  }
}

initMap();