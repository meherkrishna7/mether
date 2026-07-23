// --- PURGE LEFTOVER CACHES ---
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then(r => r.forEach(reg => reg.unregister()));
    caches.keys().then(keys => keys.forEach(key => caches.delete(key)));
}

// --- DOM & Core State ---
const DOM = {
    themeToggle: document.getElementById('theme-toggle'), soundToggle: document.getElementById('sound-toggle'), unitToggle: document.getElementById('unit-toggle'), unitLabel: document.getElementById('unit-label'),
    searchForm: document.getElementById('search-form'), cityInput: document.getElementById('city-input'), searchDropdown: document.getElementById('search-dropdown'), voiceBtn: document.getElementById('voice-search-btn'),
    locationBtn: document.getElementById('location-btn'), favBtn: document.getElementById('favorite-btn'), favList: document.getElementById('favorites-list'),
    skeleton: document.getElementById('skeleton-loader'), content: document.getElementById('weather-content'), toastContainer: document.getElementById('toast-container'),
    canvas: document.getElementById('weather-canvas'), ambient: document.getElementById('ambient-lighting')
};

let currentCity = null, debounceTimer, abortController = null;
let isMetric = JSON.parse(localStorage.getItem('mether_metric') ?? 'true');
let favorites = JSON.parse(localStorage.getItem('mether_favs')) || [];
let recentSearches = JSON.parse(localStorage.getItem('mether_recents')) || [];
const cache = new Map();
let currentWeatherData = null; 

// --- Initialization ---
window.addEventListener('DOMContentLoaded', () => {
    initTheme(); initUnits(); renderFavorites(); startClock();
    WeatherCanvas.init(); AudioEngine.init(); VoiceSearch.init();
    initMagneticButtons();
    
    // Parallax Depth Effect
    document.addEventListener('mousemove', (e) => {
        if(window.innerWidth < 900) return;
        const x = (e.clientX / window.innerWidth - 0.5) * 20, y = (e.clientY / window.innerHeight - 0.5) * 20;
        gsap.to('.parallax-layer', { x: (i, el) => x * parseFloat(el.dataset.speed || 1), y: (i, el) => y * parseFloat(el.dataset.speed || 1), ease: 'power2.out', duration: 1.5 });
    });

    getLocation(); 
});

// --- Micro-Interactions (GSAP Magnetic Buttons) ---
function initMagneticButtons() {
    document.querySelectorAll('.magnetic').forEach(btn => {
        btn.addEventListener('mousemove', (e) => {
            const rect = btn.getBoundingClientRect(), x = (e.clientX - rect.left - rect.width/2) * 0.4, y = (e.clientY - rect.top - rect.height/2) * 0.4;
            gsap.to(btn, { x, y, duration: 0.3, ease: 'power2.out' });
            if(btn.querySelector('i')) gsap.to(btn.querySelector('i'), { x: x*0.5, y: y*0.5, duration: 0.3, ease: 'power2.out' });
        });
        btn.addEventListener('mouseleave', () => {
            gsap.to(btn, { x: 0, y: 0, duration: 0.7, ease: 'elastic.out(1, 0.3)' });
            if(btn.querySelector('i')) gsap.to(btn.querySelector('i'), { x: 0, y: 0, duration: 0.7, ease: 'elastic.out(1, 0.3)' });
        });
    });
}

// --- Voice Search API ---
const VoiceSearch = {
    init() {
        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRec) { DOM.voiceBtn.style.display = 'none'; return; }
        const recognition = new SpeechRec(); recognition.continuous = false; recognition.interimResults = false;
        DOM.voiceBtn.addEventListener('click', () => { DOM.voiceBtn.classList.add('listening'); recognition.start(); });
        recognition.onresult = (e) => { DOM.cityInput.value = e.results[0][0].transcript; DOM.voiceBtn.classList.remove('listening'); DOM.cityInput.dispatchEvent(new Event('input')); };
        recognition.onerror = () => { DOM.voiceBtn.classList.remove('listening'); showToast("Voice recognition failed.", "error"); };
        recognition.onend = () => DOM.voiceBtn.classList.remove('listening');
    }
};

// --- Smart Tools ---
function initTheme() {
    if (localStorage.getItem('theme') === 'dark') document.body.classList.add('dark-mode');
    DOM.themeToggle.addEventListener('click', () => {
        document.body.classList.toggle('dark-mode');
        localStorage.setItem('theme', document.body.classList.contains('dark-mode') ? 'dark' : 'light');
    });
}

function initUnits() {
    DOM.unitLabel.textContent = isMetric ? '°C' : '°F';
    DOM.unitToggle.addEventListener('click', () => {
        isMetric = !isMetric;
        localStorage.setItem('mether_metric', JSON.stringify(isMetric));
        DOM.unitLabel.textContent = isMetric ? '°C' : '°F';
        if(currentWeatherData) updateDashboard(currentWeatherData, currentCity.name, true);
    });
}
function cToF(c) { return !isMetric ? (c * 9/5) + 32 : c; }
function kmToMph(kmh) { return !isMetric ? kmh * 0.621371 : kmh; }

function showToast(msg, type = 'success') {
    const t = document.createElement('div'); t.className = `toast ${type}`;
    t.innerHTML = `<i class="fa-solid ${type === 'error' ? 'fa-circle-exclamation' : 'fa-check-circle'} text-${type === 'error' ? 'poor' : 'good'}"></i> <span>${msg}</span>`;
    DOM.toastContainer.appendChild(t);
    setTimeout(() => { t.classList.add('fade-out'); t.addEventListener('animationend', () => t.remove()); }, 4000);
}

function startClock() { setInterval(() => { const el = document.getElementById('live-clock'); if (el) el.textContent = new Date().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit', second:'2-digit'}); }, 1000); }

// --- Web Audio Engine ---
const AudioEngine = {
    ctx: null, rainNode: null, gain: null, isMuted: true,
    init() {
        DOM.soundToggle.addEventListener('click', () => {
            this.isMuted = !this.isMuted;
            DOM.soundToggle.innerHTML = this.isMuted ? '<i class="fa-solid fa-volume-xmark"></i> <span>Audio</span>' : '<i class="fa-solid fa-volume-high text-accent"></i> <span>Audio</span>';
            if(!this.isMuted && !this.ctx) this.build();
            if(this.gain) gsap.to(this.gain.gain, { value: this.isMuted ? 0 : 0.15, duration: 1.5, ease: "power2.inOut" });
        });
    },
    build() {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        this.gain = this.ctx.createGain(); this.gain.gain.value = 0; this.gain.connect(this.ctx.destination);
        const bufferSize = this.ctx.sampleRate * 2, buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate), data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * 0.5; 
        this.rainNode = this.ctx.createBufferSource(); this.rainNode.buffer = buffer; this.rainNode.loop = true;
        const filter = this.ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 800; 
        this.rainNode.connect(filter); filter.connect(this.gain); this.rainNode.start();
    },
    setWeather(type) {
        if(!this.ctx) return;
        const targetVol = this.isMuted ? 0 : (type === 'rain' || type === 'thunder' ? 0.4 : (type === 'wind' ? 0.15 : 0));
        gsap.to(this.gain.gain, { value: targetVol, duration: 3, ease: "power2.inOut" });
    }
};

// --- High Performance 2D Canvas Engine ---
const WeatherCanvas = {
    ctx: null, w: 0, h: 0, particles: [], type: 'clear', flashTimer: 0, time: 0,
    init() {
        this.ctx = DOM.canvas.getContext('2d', { alpha: true, desynchronized: true });
        this.resize(); window.addEventListener('resize', () => this.resize());
        this.loop();
    },
    resize() { this.w = DOM.canvas.width = window.innerWidth; this.h = DOM.canvas.height = window.innerHeight; },
    setWeather(code, isDay) {
        if (code <= 1) this.type = isDay ? 'clear' : 'stars';
        else if (code <= 3) this.type = 'clouds';
        else if (code === 45 || code === 48) this.type = 'fog';
        else if (code >= 51 && code <= 67) this.type = 'rain';
        else if (code >= 71 && code <= 86) this.type = 'snow';
        else if (code >= 95) this.type = 'thunder';
        else this.type = 'clear';
        
        this.particles = [];
        const count = this.type === 'rain' ? 150 : (this.type === 'snow' ? 100 : (this.type === 'stars' ? 150 : (this.type === 'fog' ? 20 : (this.type === 'clear' ? 40 : 0))));
        for(let i=0; i<count; i++) this.particles.push({ x: Math.random() * this.w, y: Math.random() * this.h, s: Math.random() * 3 + 0.5, a: Math.random() * 0.5 + 0.1, offset: Math.random() * 100 });
    },
    loop() {
        requestAnimationFrame(() => this.loop());
        this.time += 0.01;
        this.ctx.clearRect(0, 0, this.w, this.h);
        
        const isDark = document.body.classList.contains('dark-mode');
        const pColor = isDark ? '255,255,255' : '15,23,42'; 
        
        if(this.type === 'thunder' && Math.random() < 0.008) this.flashTimer = 15;
        if(this.flashTimer > 0) { this.ctx.fillStyle = `rgba(255,255,255,${this.flashTimer/30})`; this.ctx.fillRect(0,0,this.w,this.h); this.flashTimer--; }

        this.particles.forEach(p => {
            if(this.type === 'rain' || this.type === 'thunder') {
                this.ctx.fillStyle = `rgba(${pColor},${p.a * 0.7})`; this.ctx.fillRect(p.x, p.y, 1.5, p.s * 10);
                p.y += p.s * 15; p.x += 1.5; 
                if(p.y > this.h) { p.y = -20; p.x = Math.random() * this.w - 100; }
            } else if(this.type === 'snow') {
                this.ctx.beginPath(); this.ctx.arc(p.x, p.y, p.s, 0, Math.PI*2);
                this.ctx.fillStyle = `rgba(${pColor},${p.a})`; this.ctx.fill();
                p.y += p.s * 1.5; p.x += Math.sin(this.time + p.offset) * 1.5; 
                if(p.y > this.h) { p.y = -10; p.x = Math.random() * this.w; }
            } else if(this.type === 'stars') {
                this.ctx.beginPath(); this.ctx.arc(p.x, p.y, p.s/2, 0, Math.PI*2);
                this.ctx.fillStyle = `rgba(255,255,255,${p.a * (Math.sin(this.time * 5 + p.offset)+1)/2})`; this.ctx.fill();
                p.x -= 0.05; if(p.x < 0) p.x = this.w;
            } else if(this.type === 'fog') {
                const grad = this.ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.s*50);
                grad.addColorStop(0, `rgba(${pColor},${p.a*0.1})`); grad.addColorStop(1, 'transparent');
                this.ctx.fillStyle = grad; this.ctx.beginPath(); this.ctx.arc(p.x, p.y, p.s*50, 0, Math.PI*2); this.ctx.fill();
                p.x += p.s * 0.2; if(p.x > this.w + 150) p.x = -150;
            } else if(this.type === 'clear') {
                this.ctx.beginPath(); this.ctx.arc(p.x, p.y, p.s/2, 0, Math.PI*2);
                this.ctx.fillStyle = `rgba(${pColor},${p.a * 0.4})`; this.ctx.fill();
                p.y -= 0.3; p.x += Math.sin(this.time + p.offset) * 0.5;
                if(p.y < 0) { p.y = this.h; p.x = Math.random() * this.w; }
            }
        });
    }
};

// --- Search & Autocomplete ---
DOM.cityInput.addEventListener('input', (e) => {
    clearTimeout(debounceTimer); const query = e.target.value.trim();
    if (!query) return renderRecentSearches();
    debounceTimer = setTimeout(async () => {
        try {
            const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${query}&count=5&language=en&format=json`);
            const data = await res.json(); renderDropdown(data.results || []);
        } catch (err) { }
    }, 300);
});

DOM.cityInput.addEventListener('focus', () => { if (!DOM.cityInput.value) renderRecentSearches(); });
document.addEventListener('click', (e) => { if (!e.target.closest('.search-wrapper')) DOM.searchDropdown.classList.add('hidden'); });

DOM.searchForm.addEventListener('submit', (e) => {
    e.preventDefault(); const city = DOM.cityInput.value.trim();
    if (!city) return showToast("Enter a city", "error");
    const firstItem = DOM.searchDropdown.querySelector('.dropdown-item');
    if (firstItem) firstItem.click(); else showToast("Location not found", "error");
});

function renderDropdown(results) {
    DOM.searchDropdown.innerHTML = '';
    if (results.length === 0) return DOM.searchDropdown.classList.add('hidden');
    results.forEach(loc => {
        const div = document.createElement('div'); div.className = 'dropdown-item';
        div.innerHTML = `<i class="fa-solid fa-location-dot"></i> <span>${loc.name}, ${loc.admin1 ? loc.admin1 + ', ' : ''}${loc.country_code}</span>`;
        div.addEventListener('click', () => {
            DOM.cityInput.value = ''; DOM.searchDropdown.classList.add('hidden');
            saveRecentSearch(loc); fetchWeather(loc.latitude, loc.longitude, `${loc.name}, ${loc.country_code}`);
        });
        DOM.searchDropdown.appendChild(div);
    });
    DOM.searchDropdown.classList.remove('hidden');
}

function renderRecentSearches() {
    if (recentSearches.length === 0) return;
    DOM.searchDropdown.innerHTML = `<div class="section-title" style="padding: 8px 12px;">Recent Searches</div>`;
    renderDropdown(recentSearches);
}

function saveRecentSearch(loc) {
    recentSearches = recentSearches.filter(s => s.name !== loc.name);
    recentSearches.unshift(loc); if (recentSearches.length > 5) recentSearches.pop();
    localStorage.setItem('mether_recents', JSON.stringify(recentSearches));
}

DOM.locationBtn.addEventListener('click', getLocation);
function getLocation() {
    DOM.content.classList.add('hidden'); DOM.skeleton.classList.remove('hidden');
    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
            (pos) => fetchWeather(pos.coords.latitude, pos.coords.longitude, "Current Location"),
            () => { showToast("Location denied. Defaulting to London.", "error"); fetchWeather(51.5074, -0.1278, "London, GB"); },
            { timeout: 10000, maximumAge: 0, enableHighAccuracy: true }
        );
    } else fetchWeather(51.5074, -0.1278, "London, GB");
}

// --- Bulletproof API Fetching ---
async function fetchWeather(lat, lon, locationName) {
    const cacheKey = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    if (cache.has(cacheKey) && (Date.now() - cache.get(cacheKey).time < 300000)) return updateDashboard(cache.get(cacheKey).data, locationName);
    
    if (!navigator.onLine) { DOM.skeleton.classList.add('hidden'); return showToast("You are offline.", "error"); }

    if (abortController) abortController.abort();
    abortController = new AbortController();
    
    DOM.content.classList.add('hidden'); DOM.skeleton.classList.remove('hidden');
    currentCity = { name: locationName, lat, lon };
    
    // FIXED: Moved advanced parameters entirely to `hourly` to guarantee 100% API stability
    const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,weather_code,is_day&hourly=temperature_2m,weather_code,visibility,surface_pressure,dew_point_2m,cloud_cover,wind_gusts_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max&timezone=auto`;
    const aqiUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi`;

    try {
        const weatherRes = await fetch(weatherUrl, { signal: abortController.signal });
        if (!weatherRes.ok) throw new Error("Weather API returned " + weatherRes.status);
        const weatherData = await weatherRes.json();
        
        // Separated AQI fetch so it doesn't crash the entire app if it fails globally
        let aqiValue = '--';
        try {
            const aqiRes = await fetch(aqiUrl, { signal: abortController.signal });
            if (aqiRes.ok) {
                const aqiData = await aqiRes.json();
                aqiValue = aqiData.current.us_aqi;
            }
        } catch (e) { console.warn("AQI unavailable here."); }
        
        const combinedData = { weather: weatherData, aqi: aqiValue };
        cache.set(cacheKey, { data: combinedData, time: Date.now() });
        updateDashboard(combinedData, locationName);

    } catch (err) { 
        if (err.name !== 'AbortError') { 
            console.error("Fetch Error:", err);
            showToast("Network Error: Could not load data.", "error"); 
            DOM.skeleton.classList.add('hidden'); 
        } 
    }
}

function updateDashboard(data, locationName, isUnitToggle = false) {
    currentWeatherData = data;
    const w = data.weather, cur = w.current, meta = getWeatherMeta(cur.weather_code, cur.is_day);
    const speedUnit = isMetric ? 'km/h' : 'mph';
    
    // Safely Extract Advanced Hourly Data matching current time
    const currentHourStr = cur.time.slice(0, 14) + "00";
    const hourIdx = Math.max(0, w.hourly.time.findIndex(t => t === currentHourStr));
    
    const visibilityKM = (w.hourly.visibility[hourIdx] || 0) / 1000;
    const pressureHpa = w.hourly.surface_pressure[hourIdx] || 0;
    const dewPoint = w.hourly.dew_point_2m[hourIdx] || 0;
    const cloudCover = w.hourly.cloud_cover[hourIdx] || 0;
    const windGusts = w.hourly.wind_gusts_10m[hourIdx] || 0;
    
    if(!isUnitToggle) {
        const isDark = document.body.classList.contains('dark-mode');
        const bgColors = {
            'bg-clear-day': 'linear-gradient(145deg, #38bdf8, #3b82f6)', 'bg-clear-night': 'linear-gradient(145deg, #0f172a, #1e293b, #020617)',
            'bg-cloudy': isDark ? 'linear-gradient(145deg, #334155, #1e293b)' : 'linear-gradient(145deg, #94a3b8, #cbd5e1)',
            'bg-rainy': isDark ? 'linear-gradient(145deg, #1e293b, #0f172a)' : 'linear-gradient(145deg, #64748b, #475569)',
            'bg-snowy': isDark ? 'linear-gradient(145deg, #334155, #0f172a)' : 'linear-gradient(145deg, #e2e8f0, #cbd5e1)',
            'bg-thunder': 'linear-gradient(145deg, #020617, #0f172a, #312e81)'
        };
        document.body.style.background = bgColors[meta.bgClass] || bgColors['bg-cloudy'];
        DOM.ambient.style.background = `radial-gradient(circle at 50% -20%, ${meta.ambient} 0%, transparent 65%)`;
        WeatherCanvas.setWeather(cur.weather_code, cur.is_day);
        AudioEngine.setWeather(meta.audioType);
        checkIfFavorite(locationName);

        document.getElementById('city-name').textContent = locationName;
        document.getElementById('date-time').textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
        
        const wIcon = document.getElementById('weather-icon');
        gsap.to(wIcon, { scale: 0, rotation: -45, opacity: 0, duration: 0.3, onComplete: () => {
            wIcon.className = `fa-solid ${meta.icon} main-icon float-anim text-accent`;
            gsap.to(wIcon, { scale: 1, rotation: 0, opacity: 1, duration: 0.7, ease: "elastic.out(1, 0.5)" });
        }});
        document.getElementById('description').textContent = meta.desc;
        
        document.getElementById('sunrise').textContent = new Date(w.daily.sunrise[0]).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
        document.getElementById('sunset').textContent = new Date(w.daily.sunset[0]).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
        
        const moon = getMoonPhase(new Date());
        document.getElementById('moon-phase').textContent = moon.name;
        document.getElementById('moon-icon').className = `fa-solid ${moon.icon} text-accent`;
    }

    animateValue('temperature', cToF(cur.temperature_2m));
    animateValue('feels-like', cToF(cur.apparent_temperature));
    animateValue('humidity-hero', cur.relative_humidity_2m);
    document.getElementById('wind-hero').textContent = `${Math.round(kmToMph(cur.wind_speed_10m))} ${speedUnit}`;
    
    generateSmartScores(cur.temperature_2m, cur.weather_code, cur.wind_speed_10m, data.aqi);

    const uvMax = w.daily.uv_index_max[0] || 0, uvBadge = getUVBadge(uvMax);
    animateValue('uv-index', uvMax);
    document.getElementById('uv-badge').textContent = uvBadge.text; document.getElementById('uv-badge').className = `badge ${uvBadge.class}`;
    
    const aqiBadge = getAQIBadge(data.aqi);
    animateValue('aqi', data.aqi === '--' ? 0 : data.aqi);
    document.getElementById('aqi-badge').textContent = aqiBadge.text; document.getElementById('aqi-badge').className = `badge ${aqiBadge.class}`;
    
    animateValue('visibility', visibilityKM);
    animateValue('pressure', pressureHpa);
    animateValue('dew-point', cToF(dewPoint));
    animateValue('cloud-cover', cloudCover);
    animateValue('wind-gusts', kmToMph(windGusts));

    renderHourly(w); renderDaily(w.daily);

    if(!isUnitToggle) {
        DOM.skeleton.classList.add('hidden');
        DOM.content.classList.remove('hidden');
        gsap.fromTo('.card-anim', 
            { opacity: 0, y: 50, scale: 0.97, rotationX: 5 }, 
            { opacity: 1, y: 0, scale: 1, rotationX: 0, duration: 1, stagger: 0.1, ease: 'expo.out' }
        );
    }
}

function animateValue(id, target) {
    const el = document.getElementById(id);
    if(el) gsap.to(el, { innerHTML: Math.round(target), duration: 1.5, snap: { innerHTML: 1 }, ease: 'power3.out' });
}

function renderHourly(w) {
    const currentHourStr = w.current.time.slice(0, 14) + "00", startIndex = w.hourly.time.findIndex(t => t === currentHourStr) || 0, container = document.getElementById('hourly-container');
    container.innerHTML = '';
    for (let i = startIndex; i < startIndex + 24; i += 2) {
        if (!w.hourly.time[i]) continue;
        const time = new Date(w.hourly.time[i]).toLocaleTimeString([], {hour: 'numeric'}), hMeta = getWeatherMeta(w.hourly.weather_code[i], 1), isActive = i === startIndex ? 'active' : '';
        const temp = Math.round(cToF(w.hourly.temperature_2m[i]));
        container.innerHTML += `<div class="hourly-item ${isActive}"><p class="h-time">${i === startIndex ? 'Now' : time}</p><i class="fa-solid ${hMeta.icon} h-icon"></i><p class="h-temp">${temp}°</p></div>`;
    }
}

function renderDaily(daily) {
    const container = document.getElementById('daily-container'); container.innerHTML = '';
    const weekMin = Math.min(...daily.temperature_2m_min), weekMax = Math.max(...daily.temperature_2m_max), range = weekMax - weekMin;
    for (let i = 0; i < 7; i++) {
        const date = new Date(daily.time[i]), dayName = i === 0 ? 'Today' : date.toLocaleDateString('en-US', { weekday: 'short' }), dMeta = getWeatherMeta(daily.weather_code[i], 1);
        const maxT = Math.round(cToF(daily.temperature_2m_max[i])), minT = Math.round(cToF(daily.temperature_2m_min[i])), rainChance = daily.precipitation_probability_max[i] || 0;
        const leftPercent = ((daily.temperature_2m_min[i] - weekMin) / range) * 100, widthPercent = ((daily.temperature_2m_max[i] - daily.temperature_2m_min[i]) / range) * 100;
        container.innerHTML += `<li class="daily-item"><span class="d-day">${dayName}</span><div class="d-icon-box"><i class="fa-solid ${dMeta.icon} d-icon"></i>${rainChance > 20 ? `<span class="d-rain has-rain">${rainChance}%</span>` : '<span class="d-rain"></span>'}</div><div class="temp-bar-container"><span class="t-min">${minT}°</span><div class="temp-bar-track"><div class="temp-bar-fill" style="left: ${leftPercent}%; width: ${Math.max(widthPercent, 8)}%;"></div></div><span class="t-max">${maxT}°</span></div></li>`;
    }
}

// --- Activity Algorithms ---
function generateSmartScores(tempC, code, windKmh, aqi) {
    let runScore = 100;
    if(tempC > 28 || tempC < 0) runScore -= 30; else if(tempC > 22 || tempC < 5) runScore -= 15;
    if(code >= 50) runScore -= 40; if(windKmh > 20) runScore -= 20; if(aqi !== '--' && aqi > 100) runScore -= 30;
    
    let driveScore = 100;
    if(code === 45 || code === 48) driveScore -= 50; 
    if(code >= 71) driveScore -= 60; 
    if(code >= 51 && code <= 67) driveScore -= 30; 
    
    const runEl = document.getElementById('rec-running');
    if(runScore > 80) { runEl.textContent = "Excellent"; runEl.className = "val text-high tag-good badge"; }
    else if(runScore > 50) { runEl.textContent = "Fair"; runEl.className = "val text-high tag-mod badge"; }
    else { runEl.textContent = "Poor"; runEl.className = "val text-high tag-poor badge"; }

    const drvEl = document.getElementById('rec-driving');
    if(driveScore > 80) { drvEl.textContent = "Clear"; drvEl.className = "val text-high tag-good badge"; }
    else if(driveScore > 50) { drvEl.textContent = "Caution"; drvEl.className = "val text-high tag-mod badge"; }
    else { drvEl.textContent = "Hazardous"; drvEl.className = "val text-high tag-poor badge"; }

    const umbEl = document.getElementById('rec-umbrella');
    if(code >= 50) { umbEl.textContent = "Required"; umbEl.className = "val text-high tag-poor badge"; }
    else { umbEl.textContent = "Not Needed"; umbEl.className = "val text-high tag-good badge"; }
}

function getMoonPhase(date) {
    const lp = 2551443, now = new Date(date).getTime(), newMoon = new Date(1970, 0, 7, 20, 35, 0).getTime();
    const phase = ((now - newMoon) / 1000) % lp, fraction = phase / lp;
    if(fraction < 0.05 || fraction > 0.95) return { name: "New Moon", icon: "fa-moon" };
    if(fraction < 0.2) return { name: "Waxing Crescent", icon: "fa-cloud-moon" };
    if(fraction < 0.3) return { name: "First Quarter", icon: "fa-circle-half-stroke" };
    if(fraction < 0.45) return { name: "Waxing Gibbous", icon: "fa-moon" };
    if(fraction < 0.55) return { name: "Full Moon", icon: "fa-circle" };
    if(fraction < 0.7) return { name: "Waning Gibbous", icon: "fa-moon" };
    if(fraction < 0.8) return { name: "Last Quarter", icon: "fa-circle-half-stroke" };
    return { name: "Waning Crescent", icon: "fa-cloud-moon" };
}

function getUVBadge(val) { if (val <= 2) return { text: 'Low', class: 'tag-good' }; if (val <= 5) return { text: 'Moderate', class: 'tag-mod' }; if (val <= 7) return { text: 'High', class: 'tag-mod' }; if (val <= 10) return { text: 'Very High', class: 'tag-poor' }; return { text: 'Extreme', class: 'tag-ext' }; }
function getAQIBadge(val) { if (val === '--') return { text: 'N/A', class: 'tag-mod' }; if (val <= 50) return { text: 'Good', class: 'tag-good' }; if (val <= 100) return { text: 'Moderate', class: 'tag-mod' }; if (val <= 150) return { text: 'Unhealthy', class: 'tag-mod' }; if (val <= 200) return { text: 'Poor', class: 'tag-poor' }; return { text: 'Very Poor', class: 'tag-ext' }; }

function getWeatherMeta(code, isDay = 1) {
    const codes = {
        0: { desc: 'Clear sky', icon: isDay ? 'fa-sun' : 'fa-moon', bgClass: isDay ? 'bg-clear-day' : 'bg-clear-night', ambient: isDay ? 'rgba(250, 204, 21, 0.4)' : 'rgba(56, 189, 248, 0.2)', audioType: 'clear' },
        1: { desc: 'Mainly clear', icon: isDay ? 'fa-sun' : 'fa-moon', bgClass: isDay ? 'bg-clear-day' : 'bg-clear-night', ambient: isDay ? 'rgba(250, 204, 21, 0.3)' : 'rgba(56, 189, 248, 0.2)', audioType: 'clear' },
        2: { desc: 'Partly cloudy', icon: isDay ? 'fa-cloud-sun' : 'fa-cloud-moon', bgClass: isDay ? 'bg-cloudy' : 'bg-cloudy-night', ambient: 'rgba(148, 163, 184, 0.2)', audioType: 'wind' },
        3: { desc: 'Overcast', icon: 'fa-cloud', bgClass: isDay ? 'bg-cloudy' : 'bg-cloudy-night', ambient: 'rgba(100, 116, 139, 0.3)', audioType: 'wind' },
        45: { desc: 'Fog', icon: 'fa-smog', bgClass: 'bg-cloudy', ambient: 'rgba(203, 213, 225, 0.4)', audioType: 'clear' },
        51: { desc: 'Light drizzle', icon: 'fa-cloud-rain', bgClass: 'bg-rainy', ambient: 'rgba(56, 189, 248, 0.3)', audioType: 'rain' },
        61: { desc: 'Slight rain', icon: 'fa-cloud-showers-heavy', bgClass: 'bg-rainy', ambient: 'rgba(59, 130, 246, 0.3)', audioType: 'rain' },
        63: { desc: 'Moderate rain', icon: 'fa-cloud-showers-heavy', bgClass: 'bg-rainy', ambient: 'rgba(29, 78, 216, 0.3)', audioType: 'rain' },
        71: { desc: 'Slight snow', icon: 'fa-snowflake', bgClass: 'bg-snowy', ambient: 'rgba(241, 245, 249, 0.4)', audioType: 'wind' },
        75: { desc: 'Heavy snow', icon: 'fa-snowflake', bgClass: 'bg-snowy', ambient: 'rgba(203, 213, 225, 0.5)', audioType: 'wind' },
        95: { desc: 'Thunderstorm', icon: 'fa-bolt', bgClass: 'bg-thunder', ambient: 'rgba(139, 92, 246, 0.4)', audioType: 'thunder' },
    };
    return codes[code] || { desc: 'Variable', icon: 'fa-cloud', bgClass: 'bg-cloudy', ambient: 'rgba(148, 163, 184, 0.2)', audioType: 'clear' };
}

DOM.favBtn.addEventListener('click', () => {
    if (!currentCity) return; const index = favorites.findIndex(f => f.name === currentCity.name);
    if (index === -1) { favorites.push(currentCity); DOM.favBtn.innerHTML = '<i class="fa-solid fa-heart text-poor"></i>'; showToast("Added to favorites"); } 
    else { favorites.splice(index, 1); DOM.favBtn.innerHTML = '<i class="fa-regular fa-heart"></i>'; showToast("Removed from favorites"); }
    localStorage.setItem('mether_favs', JSON.stringify(favorites)); renderFavorites();
    gsap.fromTo(DOM.favBtn, { scale: 0.8 }, { scale: 1, duration: 0.5, ease: "elastic.out(1, 0.5)" });
});

function renderFavorites() {
    DOM.favList.innerHTML = '';
    if(favorites.length === 0) return DOM.favList.innerHTML = '<li class="text-muted" style="font-size:0.95rem; font-weight:500;">No favorites yet</li>';
    favorites.forEach((fav, index) => {
        const li = document.createElement('li'); li.className = 'fav-item glass-inner'; li.innerHTML = `<span>${fav.name.split(',')[0]}</span> <button><i class="fa-solid fa-xmark"></i></button>`;
        li.addEventListener('click', (e) => { if(e.target.closest('button')) { favorites.splice(index, 1); localStorage.setItem('mether_favs', JSON.stringify(favorites)); renderFavorites(); checkIfFavorite(currentCity?.name); } else fetchWeather(fav.lat, fav.lon, fav.name); });
        DOM.favList.appendChild(li);
    });
}
function checkIfFavorite(cityName) { if(!cityName) return; const isFav = favorites.some(f => f.name === cityName); DOM.favBtn.innerHTML = isFav ? '<i class="fa-solid fa-heart text-poor"></i>' : '<i class="fa-regular fa-heart"></i>'; }