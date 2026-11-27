/* ==========================================================================
   HABITAT / BGA — Lógica Interactiva (Mapa Airbnb + Filtros + Comparador + Simuladores)
   ========================================================================== */

const fmtCOP = (v) => {
  if (v === null || v === undefined || isNaN(v)) return '$0';
  return '$' + Math.round(v).toLocaleString('es-CO');
};

const fmtM = (v) => {
  const m = v / 1000000;
  return '$' + (m >= 100 ? Math.round(m) : m.toFixed(1).replace('.', ',')) + 'M';
};

const fmtM2 = (v) => '$' + (v / 1000000).toFixed(2).replace('.', ',') + 'M/m²';

function calcPMT(principal, eaPct, years) {
  if (principal <= 0) return 0;
  const m = Math.pow(1 + eaPct / 100, 1 / 12) - 1;
  const n = years * 12;
  return principal * (m * Math.pow(1 + m, n)) / (Math.pow(1 + m, n) - 1);
}

function calcBalanceAfter(principal, eaPct, years, months) {
  if (principal <= 0) return 0;
  const c = calcPMT(principal, eaPct, years);
  const m = Math.pow(1 + eaPct / 100, 1 / 12) - 1;
  let bal = principal;
  for (let i = 0; i < months; i++) {
    bal = bal * (1 + m) - c;
  }
  return Math.max(0, bal);
}

function calcClosingSantander(price, loanPct, isVis) {
  const loan = price * (loanPct / 100);
  // Notaría compraventa: ~0.3% * 1.19 IVA, comprador paga 50% (VIS tiene descuento aprox 40%)
  const notariaVentaBase = price * 0.003 * 1.19 * 0.5;
  const notariaVenta = isVis ? notariaVentaBase * 0.65 : notariaVentaBase;
  // Notaría hipoteca: ~0.3% * 1.19 IVA, 100% comprador (VIS ~40% desc)
  const notariaHipBase = loan * 0.003 * 1.19;
  const notariaHip = loan > 0 ? (isVis ? notariaHipBase * 0.65 : notariaHipBase) : 0;
  // Boleta Fiscal Gobernación de Santander: 1.1% sobre compraventa (+ ~0.5% sobre hipoteca o tarifa especial)
  const boletaFiscal = price * 0.011;
  // Derechos ORIP: ~1.0% + 2% sistematización (VIS 50% descuento por ley)
  const oripBase = (price * 0.010 + loan * 0.004) * 1.02;
  const orip = isVis ? oripBase * 0.5 : oripBase;
  // Avalúo + Estudio de Títulos
  const avaluo = loan > 0 ? 520000 : 0;
  const estudioTitulos = loan > 0 ? 350000 : 0;
  const total = notariaVenta + notariaHip + boletaFiscal + orip + avaluo + estudioTitulos;
  return {
    loan,
    notariaVenta,
    notariaHip,
    boletaFiscal,
    orip,
    avaluo,
    estudioTitulos,
    total,
    pct: (total / price) * 100
  };
}

/* Calcula métricas financieras personalizadas del inmueble para tu perfil */
function computePropMetrics(p) {
  const priceM2 = p.price / p.area;
  const totalInvestment = p.price + (p.finishingCost || 0);
  const subsidy = p.isVis ? MACRO_2026.subsidio30Smmlv2027Est : 0;

  // Escenario FNA realista según precio y tipo
  let fnaRate = 9.5;
  let loanPct = 70;
  if (p.isVis) {
    fnaRate = 9.5;
    loanPct = Math.min(75, Math.round(((p.price - subsidy) * 0.80 / p.price) * 100));
  } else if (p.price <= 270000000) {
    fnaRate = 11.6;
    loanPct = 70;
  } else {
    fnaRate = 12.6;
    loanPct = 70;
  }

  const loanAmount = Math.max(0, Math.round(p.price * (loanPct / 100)));
  const cuotaFnaBase = calcPMT(loanAmount, fnaRate, 20);
  const seguros = loanAmount * 0.0009;
  const cuotaFna = cuotaFnaBase + seguros;
  const cuotaBanco = calcPMT(loanAmount, 15.0, 20) + seguros;

  // Renta neta mensual estimada (11 meses/12 - predial/12; en renta corta descontamos operador y servicios)
  let netRent = (p.rentEst * 11) / 12 - (p.predialAnual / 12);
  if (p.category === 'RENTA_CORTA') {
    netRent = p.rentEst * 0.80 - p.adminFee - 300000 - (p.predialAnual / 12);
  }
  const grossYield = ((p.rentEst * 12) / totalInvestment) * 100;
  const closing = calcClosingSantander(p.price, loanPct, p.isVis);
  const netYield = ((netRent * 12) / (totalInvestment + closing.total)) * 100;
  const cashFlow = netRent - cuotaFna;
  const cashRequired = Math.max(0, p.price - loanAmount - subsidy) + (p.finishingCost || 0) + closing.total;

  // Proyección de capital neto al vender en Año 5
  const bal5 = calcBalanceAfter(loanAmount, fnaRate, 20, 60);
  const val5 = (p.price + (p.finishingCost || 0)) * Math.pow(1 + p.appreciationEst / 100, 5);
  let flow5y = 0;
  for (let yr = 0; yr < 5; yr++) {
    flow5y += (netRent * Math.pow(1.06, yr) - cuotaFna) * 12;
  }
  const netEquity5y = val5 * 0.97 - bal5 + flow5y;
  const mult5y = cashRequired > 0 ? netEquity5y / cashRequired : 0;

  return {
    priceM2,
    totalInvestment,
    subsidy,
    fnaRate,
    loanPct,
    loanAmount,
    cuotaFna,
    cuotaBanco,
    netRent,
    grossYield,
    netYield,
    cashFlow,
    closing,
    cashRequired,
    netEquity5y,
    mult5y
  };
}

// ==========================================================================
// ESTADO GLOBAL
// ==========================================================================
const state = {
  activeSection: 'catalog',
  viewMode: 'split', // 'split' | 'map' | 'grid'
  quickChip: 'all',
  vibe: 'all',
  search: '',
  sort: 'featured',
  maxPrice: 750000000,
  maxM2: 9000000,
  minArea: 35,
  minYield: 0,
  beds: 'all',
  stratum: 'all',
  delivery: 'all',
  categories: new Set(['VIS_NUEVO', 'NO_VIS_NUEVO', 'NO_VIS_USADO', 'USADO_TRADICIONAL', 'USADO_REMODELAR', 'APARTAESTUDIO', 'CASA_CONJUNTO', 'CASA_MULTIFAMILIAR', 'RENTA_CORTA']),
  munis: new Set(['Bucaramanga', 'Floridablanca', 'Piedecuesta', 'Girón']),
  visOnly: false,
  parkingOnly: false,
  clubOnly: false,
  likedOnly: false,
  showPois: true,
  rateMode: 'vis',
  liked: new Set(JSON.parse(localStorage.getItem('habitat_bga_liked') || '[]')),
  compare: JSON.parse(localStorage.getItem('habitat_bga_cmp') || '[]')
};

const QUICK_CHIPS = [
  { id: 'all', label: 'Todo' },
  { id: 'vis', label: 'VIS con Subsidio' },
  { id: 'clubhouse', label: 'Club House & Parques' },
  { id: 'elena', label: 'Elena de las Casas' },
  { id: 'inacar', label: 'Alianza INACAR' },
  { id: 'muisca', label: 'Muisca' },
  { id: 'marval', label: 'Marval' },
  { id: 'apartaestudio', label: 'Apartaestudios' },
  { id: 'casas', label: 'Casas' },
  { id: 'remodelar', label: 'Remodelar / Alto Yield' },
  { id: 'Bucaramanga', label: 'Bucaramanga' },
  { id: 'Floridablanca', label: 'Floridablanca' },
  { id: 'Piedecuesta', label: 'Piedecuesta' },
  { id: 'Girón', label: 'Girón' }
];

// Enriquecer propiedades con métricas precalculadas
const ENRICHED = PROPERTIES.map((p) => ({ ...p, m: computePropMetrics(p) }));

// ==========================================================================
// LEAFLET MAP (ESTILO AIRBNB)
// ==========================================================================
let mapInstance = null;
let markersLayer = null;
let poisLayer = null;
let streetTileLayer = null;
let satTileLayer = null;
let isSatView = false;
const markerMap = new Map();

function initMap() {
  if (mapInstance || typeof L === 'undefined') return;
  const host = document.getElementById('airbnbMap');
  host.classList.add('osm-editorial');
  mapInstance = L.map('airbnbMap', {
    center: [7.098, -73.114],
    zoom: 12,
    zoomControl: true
  });

  streetTileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19
  }).addTo(mapInstance);

  satTileLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri',
    maxZoom: 19
  });

  if (typeof L.markerClusterGroup === 'function') {
    markersLayer = L.markerClusterGroup({
      maxClusterRadius: 42,
      disableClusteringAtZoom: 15,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      iconCreateFunction: (cluster) => {
        const children = cluster.getAllChildMarkers();
        const cnt = children.length;
        const avg = children.reduce((acc, mk) => acc + (mk.options.propPrice || 0), 0) / Math.max(1, cnt);
        return L.divIcon({
          className: 'airbnb-cluster-wrap',
          html: `<div class="airbnb-cluster-pill"><span class="cl-cnt">${cnt}</span><span>~${fmtM(avg)}</span></div>`,
          iconSize: [0, 0]
        });
      }
    }).addTo(mapInstance);
  } else {
    markersLayer = L.layerGroup().addTo(mapInstance);
  }
  poisLayer = L.layerGroup().addTo(mapInstance);

  renderPois();
}

function toggleMapBasemap() {
  if (!mapInstance) return;
  const host = document.getElementById('airbnbMap');
  const btn = document.getElementById('btnMapLayerToggle');
  isSatView = !isSatView;
  if (isSatView) {
    mapInstance.removeLayer(streetTileLayer);
    satTileLayer.addTo(mapInstance);
    host.classList.remove('osm-editorial');
    btn.textContent = 'Calles';
  } else {
    mapInstance.removeLayer(satTileLayer);
    streetTileLayer.addTo(mapInstance);
    host.classList.add('osm-editorial');
    btn.textContent = 'Satélite';
  }
}

function renderPois() {
  if (!poisLayer) return;
  poisLayer.clearLayers();
  if (!state.showPois) return;

  LANDMARKS.forEach((lm) => {
    const icon = L.divIcon({
      className: 'poi-marker-wrap',
      html: `<div class="poi-dot" title="${lm.name}">★</div>`,
      iconSize: [0, 0]
    });
    const mk = L.marker([lm.lat, lm.lng], { icon, zIndexOffset: -100 });
    mk.bindTooltip(lm.name, { direction: 'top', offset: [0, -12] });
    mk.bindPopup(`
      <div style="padding:11px 13px;">
        <div style="font-size:0.66rem;text-transform:uppercase;color:#1D4ED8;font-weight:700;margin-bottom:2px;">${lm.type}</div>
        <div style="font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:0.9rem;margin-bottom:4px;">${lm.name}</div>
        <div style="font-size:0.76rem;color:#555;">${lm.note}</div>
      </div>
    `);
    mk.addTo(poisLayer);
  });
}

function renderMapMarkers(list) {
  if (!mapInstance || !markersLayer) return;
  markersLayer.clearLayers();
  markerMap.clear();

  list.forEach((p) => {
    const toneClass = p.tagTone === 'green' || p.isVis
      ? (p.tagTone === 'terracotta' ? 'tone-terracotta' : 'tone-green')
      : (p.tagTone === 'terracotta' ? 'tone-terracotta' : '');

    const pillLabel = `${fmtM(p.price)}${p.isVis ? ' VIS' : ''}`;
    const icon = L.divIcon({
      className: 'airbnb-pill-wrap',
      html: `<div class="airbnb-pill ${toneClass}" data-id="${p.id}">${pillLabel}</div>`,
      iconSize: [0, 0]
    });

    const mk = L.marker([p.lat, p.lng], { icon, propPrice: p.price });
    mk.bindPopup(`
      <div class="map-pop-card">
        <img src="${p.image}" alt="${p.name}" onerror="this.style.background='#EAE8E1'" />
        <div class="map-pop-body">
          <div class="map-pop-sub">${p.neighborhood} · ${p.municipality} · ${p.builderOrSource}</div>
          <div class="map-pop-title">${p.name}</div>
          <div class="map-pop-price">${fmtCOP(p.price)} <span style="font-weight:400;font-size:0.74rem;color:#6B6A66;">(${fmtM2(p.m.priceM2)})</span></div>
          <div class="map-pop-stats">
            <span>${p.area} m² · ${p.beds}H/${p.baths}B</span>
            <span style="color:#006340;font-weight:700;">Yield ${p.m.grossYield.toFixed(1)}%</span>
          </div>
          <button class="map-pop-btn" onclick="window.openQuickView('${p.id}')">Ver análisis completo →</button>
        </div>
      </div>
    `, { maxWidth: 270, closeButton: true });

    mk.on('mouseover', () => highlightCard(p.id, true));
    mk.on('mouseout', () => highlightCard(p.id, false));
    mk.addTo(markersLayer);
    markerMap.set(p.id, mk);
  });
}

function fitMapToResults(list) {
  if (!mapInstance || !list.length) return;
  const bounds = L.latLngBounds(list.map((p) => [p.lat, p.lng]));
  mapInstance.fitBounds(bounds.pad(0.14), { maxZoom: 15 });
}

function highlightCard(id, on) {
  const el = document.querySelector(`.prop-card[data-id="${id}"]`);
  if (el) el.classList.toggle('highlighted', on);
}

function highlightMapPill(id, on) {
  const pill = document.querySelector(`.airbnb-pill[data-id="${id}"]`);
  if (pill) pill.classList.toggle('active', on);
  const mk = markerMap.get(id);
  if (mk) mk.setZIndexOffset(on ? 1000 : 0);
}

// ==========================================================================
// FILTRADO Y ORDENAMIENTO
// ==========================================================================
function getFilteredProperties() {
  return ENRICHED.filter((p) => {
    if (state.likedOnly && !state.liked.has(p.id)) return false;

    // Quick chip
    if (state.quickChip !== 'all') {
      if (['Bucaramanga', 'Floridablanca', 'Piedecuesta', 'Girón'].includes(state.quickChip)) {
        if (p.municipality !== state.quickChip) return false;
      } else if (state.quickChip === 'vis') {
        if (!p.isVis) return false;
      } else if (state.quickChip === 'casas') {
        if (!['CASA_CONJUNTO', 'CASA_MULTIFAMILIAR'].includes(p.category)) return false;
      } else if (state.quickChip === 'apartaestudio') {
        if (!['APARTAESTUDIO', 'RENTA_CORTA'].includes(p.category)) return false;
      } else if (!p.featuredVibe.includes(state.quickChip)) {
        return false;
      }
    }

    // Drawer vibe preset
    if (state.vibe !== 'all' && !p.featuredVibe.includes(state.vibe)) return false;

    // Ranges
    if (p.price > state.maxPrice) return false;
    if (p.m.priceM2 > state.maxM2) return false;
    if (p.area < state.minArea) return false;
    if (p.m.grossYield < state.minYield) return false;

    // Beds, Stratum, Delivery
    if (state.beds !== 'all') {
      if (state.beds === '1' && p.beds !== 1) return false;
      if (state.beds === '2' && p.beds !== 2) return false;
      if (state.beds === '3' && p.beds < 3) return false;
    }
    if (state.stratum !== 'all' && String(p.stratum) !== state.stratum) return false;
    if (state.delivery !== 'all') {
      const isPlan = /planos|construcción/i.test(p.condition);
      if (state.delivery === 'plan' && !isPlan) return false;
      if (state.delivery === 'ready' && isPlan) return false;
    }

    // Categories & Munis
    if (!state.categories.has(p.category)) return false;
    if (!state.munis.has(p.municipality)) return false;

    // Special checkboxes
    if (state.visOnly && !p.isVis) return false;
    if (state.parkingOnly && p.parking < 1) return false;
    if (state.clubOnly && !p.featuredVibe.includes('clubhouse')) return false;

    // Search
    if (state.search.trim()) {
      const q = state.search.toLowerCase();
      const hay = `${p.name} ${p.neighborhood} ${p.municipality} ${p.builderOrSource} ${p.specialTag} ${p.propertyType} ${p.amenities.join(' ')} ${p.summary}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  }).sort((a, b) => {
    switch (state.sort) {
      case 'price-asc': return a.price - b.price;
      case 'price-desc': return b.price - a.price;
      case 'm2-asc': return a.m.priceM2 - b.m.priceM2;
      case 'yield-desc': return b.m.grossYield - a.m.grossYield;
      case 'area-desc': return b.area - a.area;
      case 'appreciation-desc': return b.appreciationEst - a.appreciationEst;
      default: return 0;
    }
  });
}

function renderQuickChips() {
  const bar = document.getElementById('quickChipsBar');
  bar.innerHTML = QUICK_CHIPS.map((c) => {
    let count = ENRICHED.length;
    if (c.id !== 'all') {
      count = ENRICHED.filter((p) => {
        if (['Bucaramanga', 'Floridablanca', 'Piedecuesta', 'Girón'].includes(c.id)) return p.municipality === c.id;
        if (c.id === 'vis') return p.isVis;
        if (c.id === 'casas') return ['CASA_CONJUNTO', 'CASA_MULTIFAMILIAR'].includes(p.category);
        if (c.id === 'apartaestudio') return ['APARTAESTUDIO', 'RENTA_CORTA'].includes(p.category);
        return p.featuredVibe.includes(c.id);
      }).length;
    }
    return `<button class="brand-chip ${state.quickChip === c.id ? 'active' : ''}" data-chip="${c.id}">
      <span>${c.label}</span>
      <span class="brand-chip-count">${count}</span>
    </button>`;
  }).join('');

  bar.querySelectorAll('.brand-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.quickChip = btn.dataset.chip;
      state.likedOnly = false;
      document.getElementById('btnShowLiked').classList.remove('active');
      renderQuickChips();
      renderCatalog();
    });
  });
}

function updateActiveFiltersBadge() {
  let count = 0;
  if (state.vibe !== 'all') count++;
  if (state.maxPrice < 750000000) count++;
  if (state.maxM2 < 9000000) count++;
  if (state.minArea > 35) count++;
  if (state.minYield > 0) count++;
  if (state.beds !== 'all') count++;
  if (state.stratum !== 'all') count++;
  if (state.delivery !== 'all') count++;
  if (state.categories.size < 9) count++;
  if (state.munis.size < 4) count++;
  if (state.visOnly) count++;
  if (state.parkingOnly) count++;
  if (state.clubOnly) count++;

  const badge = document.getElementById('activeFiltersBadge');
  badge.textContent = count;
  badge.style.display = count > 0 ? 'inline-flex' : 'none';
}

function renderCatalog() {
  const list = getFilteredProperties();
  document.getElementById('resultsCountText').textContent = `${list.length} ${list.length === 1 ? 'opción' : 'opciones'}`;
  document.getElementById('countAll').textContent = ENRICHED.length;
  updateActiveFiltersBadge();

  const grid = document.getElementById('propertiesGrid');
  const empty = document.getElementById('emptyState');

  if (!list.length) {
    grid.innerHTML = '';
    empty.style.display = 'block';
  } else {
    empty.style.display = 'none';
    grid.innerHTML = list.map((p) => {
      const isLiked = state.liked.has(p.id);
      const isCmp = state.compare.includes(p.id);
      const badgeTone = p.tagTone || 'dark';
      const flowClass = p.m.cashFlow >= -250000 ? 'good' : (p.m.cashFlow < -900000 ? 'warn' : '');

      return `
        <article class="prop-card" data-id="${p.id}">
          <div class="prop-media">
            <img src="${p.image}" alt="${p.name}" loading="lazy" onerror="this.style.background='#EAE8E1'" />
            <div class="prop-badges-tl">
              <span class="p-badge ${p.isVis ? 'green' : 'light'}">${p.isVis ? 'VIS' : p.propertyType}</span>
              <span class="p-badge ${badgeTone}">${p.specialTag}</span>
            </div>
            <div class="prop-actions-tr">
              <button class="card-icon-btn ${isCmp ? 'active-cmp' : ''}" data-action="compare" data-id="${p.id}" title="Comparar cara a cara">VS</button>
              <button class="card-icon-btn ${isLiked ? 'active-like' : ''}" data-action="like" data-id="${p.id}" title="Guardar">♥</button>
            </div>
          </div>
          <div class="prop-body">
            <div class="prop-meta-top">
              <span class="prop-muni">${p.neighborhood} · ${p.municipality} · ${p.builderOrSource}</span>
              <span class="prop-stratum">E${p.stratum}</span>
            </div>
            <h3 class="prop-title">${p.name}</h3>
            <div class="prop-price-row">
              <span class="prop-price">${fmtCOP(p.price)}</span>
              <span class="prop-m2-price">${fmtM2(p.m.priceM2)}</span>
            </div>
            <div class="prop-specs-line">
              <span><strong>${p.area} m²</strong></span>
              <span>· ${p.beds} hab · ${p.baths} baños</span>
              <span>· ${p.parking > 0 ? p.parking + ' parq.' : 'Parq. comunal/n/a'}</span>
              <span>· ${p.condition}</span>
            </div>
            <div class="prop-metrics-bar">
              <div class="pm-cell">
                <span>Arriendo est.</span>
                <strong>${fmtM(p.rentEst)}/m</strong>
              </div>
              <div class="pm-cell">
                <span>Yield bruto</span>
                <strong class="${p.m.grossYield >= 7.2 ? 'good' : ''}">${p.m.grossYield.toFixed(1)}%</strong>
              </div>
              <div class="pm-cell">
                <span>Cuota FNA (${p.m.fnaRate}%)</span>
                <strong class="${flowClass}">${fmtM(p.m.cuotaFna)}/m</strong>
              </div>
            </div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('.prop-card').forEach((card) => {
      const id = card.dataset.id;
      card.addEventListener('mouseenter', () => highlightMapPill(id, true));
      card.addEventListener('mouseleave', () => highlightMapPill(id, false));
      card.addEventListener('click', (e) => {
        const btn = e.target.closest('.card-icon-btn');
        if (btn) {
          e.stopPropagation();
          if (btn.dataset.action === 'like') toggleLike(id);
          if (btn.dataset.action === 'compare') toggleCompare(id);
          return;
        }
        window.openQuickView(id);
      });
    });
  }

  renderMapMarkers(list);
}

// ==========================================================================
// QUICK VIEW (FICHA DETALLADA DEL INMUEBLE)
// ==========================================================================
window.openQuickView = function(id) {
  const p = ENRICHED.find((x) => x.id === id);
  if (!p) return;

  const isLiked = state.liked.has(p.id);
  const isCmp = state.compare.includes(p.id);
  const gmapsUrl = `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;

  const html = `
    <div class="qv-scroll">
      <div class="qv-grid">
        <div class="qv-visual">
          <div class="qv-img-box">
            <img src="${p.image}" alt="${p.name}" />
          </div>
          <div style="font-size:0.78rem;color:#6B6A66;">
            <strong>Dirección / Referencia:</strong> ${p.address} (${p.neighborhood}, ${p.municipality})<br/>
            <strong>Fuente / Constructora:</strong> ${p.builderOrSource} · <strong>Estado:</strong> ${p.condition}
          </div>
          <div>
            <span class="card-kicker" style="margin-bottom:6px;">Zonas Comunes &amp; Atributos</span>
            <div class="qv-amenities">
              ${p.amenities.map((a) => `<span class="qv-amen-tag">${a}</span>`).join('')}
            </div>
          </div>
          <div class="callout-green">
            <strong>Consejo estratégico:</strong> ${p.buyerTip}
          </div>
        </div>

        <div class="qv-copy">
          <div>
            <span class="card-kicker">${p.isVis ? 'VIVIENDA VIS · APLICA COMFENALCO' : p.propertyType.toUpperCase()} · ESTRATO ${p.stratum}</span>
            <h2 style="font-family:'Space Grotesk',sans-serif;font-size:1.35rem;margin-top:4px;">${p.name}</h2>
          </div>

          <div style="display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:8px;">
            <span class="qv-price-big">${fmtCOP(p.price)}</span>
            <span class="mono" style="font-size:0.84rem;color:#6B6A66;">${fmtM2(p.m.priceM2)} · ${p.area} m² · ${p.beds}H / ${p.baths}B</span>
          </div>

          <p style="font-size:0.84rem;color:#262626;">${p.summary}</p>

          <div class="qv-fin-grid">
            <div class="qv-fin-cell">
              <span>Subsidio Comfenalco</span>
              <strong style="color:${p.isVis ? '#006340' : '#6B6A66'}">${p.isVis ? fmtM(p.m.subsidy) : '$0'}</strong>
            </div>
            <div class="qv-fin-cell">
              <span>Acabados / Remod.</span>
              <strong>${fmtM(p.finishingCost)}</strong>
            </div>
            <div class="qv-fin-cell">
              <span>Escrituración Santander</span>
              <strong>${fmtM(p.m.closing.total)} (${p.m.closing.pct.toFixed(1)}%)</strong>
            </div>
            <div class="qv-fin-cell">
              <span>Cuota FNA (${p.m.fnaRate}% · 20a)</span>
              <strong style="color:#006340">${fmtCOP(p.m.cuotaFna)}</strong>
            </div>
            <div class="qv-fin-cell">
              <span>Cuota Banco (15%)</span>
              <strong style="color:#C8322B">${fmtCOP(p.m.cuotaBanco)}</strong>
            </div>
            <div class="qv-fin-cell">
              <span>Arriendo Bruto / Admin</span>
              <strong>${fmtM(p.rentEst)} / ${fmtCOP(p.adminFee)}</strong>
            </div>
            <div class="qv-fin-cell">
              <span>Yield Bruto / Neto</span>
              <strong style="color:#006340">${p.m.grossYield.toFixed(1)}% / ${p.m.netYield.toFixed(1)}%</strong>
            </div>
            <div class="qv-fin-cell">
              <span>Efectivo Propio Est.</span>
              <strong>${fmtM(p.m.cashRequired)}</strong>
            </div>
            <div class="qv-fin-cell">
              <span>Proy. Capital Año 5</span>
              <strong style="color:#006340">${fmtM(p.m.netEquity5y)} (${p.m.mult5y.toFixed(1)}x)</strong>
            </div>
          </div>

          <div class="qv-pros-cons">
            <div class="qv-box-pro">
              <h5 style="color:#006340;">Ventajas clave</h5>
              <ul>${p.pros.map((x) => `<li>${x}</li>`).join('')}</ul>
            </div>
            <div class="qv-box-con">
              <h5 style="color:#C8322B;">Riesgos / Puntos a vigilar</h5>
              <ul>${p.cons.map((x) => `<li>${x}</li>`).join('')}</ul>
            </div>
          </div>

          <div class="qv-actions">
            <button class="btn-green" id="qvLoadSimBtn">Cargar en Simulador →</button>
            <button class="btn-outline-dark" id="qvLikeBtn">${isLiked ? '♥ Guardado' : '♡ Guardar'}</button>
            <button class="btn-outline-dark" id="qvCmpBtn">${isCmp ? '✓ En Comparador' : '+ Comparar VS'}</button>
            <a href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" class="btn-outline-dark">Google Maps ↗</a>
            <a href="${p.url}" target="_blank" rel="noopener noreferrer" class="btn-solid-dark">Web / Portal ↗</a>
          </div>
        </div>
      </div>
    </div>
  `;

  document.getElementById('quickViewContent').innerHTML = html;
  document.getElementById('quickViewModal').style.display = 'flex';

  document.getElementById('qvLikeBtn').addEventListener('click', () => {
    toggleLike(p.id);
    window.openQuickView(p.id);
  });
  document.getElementById('qvCmpBtn').addEventListener('click', () => {
    toggleCompare(p.id);
    window.openQuickView(p.id);
  });
  document.getElementById('qvLoadSimBtn').addEventListener('click', () => {
    loadPropertyIntoSimulator(p);
    document.getElementById('quickViewModal').style.display = 'none';
    switchSection('simulator');
  });
};

// ==========================================================================
// GUARDADOS Y COMPARADOR CARA A CARA
// ==========================================================================
function toggleLike(id) {
  if (state.liked.has(id)) state.liked.delete(id);
  else state.liked.add(id);
  localStorage.setItem('habitat_bga_liked', JSON.stringify([...state.liked]));
  updateLikedBadge();
  renderCatalog();
}

function updateLikedBadge() {
  document.getElementById('likedCountBadge').textContent = state.liked.size;
}

function toggleCompare(id) {
  const idx = state.compare.indexOf(id);
  if (idx >= 0) {
    state.compare.splice(idx, 1);
  } else {
    if (state.compare.length >= 3) state.compare.shift();
    state.compare.push(id);
  }
  localStorage.setItem('habitat_bga_cmp', JSON.stringify(state.compare));
  renderCompareDock();
  renderCatalog();
}

function renderCompareDock() {
  const dock = document.getElementById('compareBar');
  const hasCompare = state.compare.length > 0;
  document.body.classList.toggle('has-compare', hasCompare);
  if (!hasCompare) {
    dock.style.display = 'none';
    return;
  }
  dock.style.display = 'block';
  document.getElementById('compareCount').textContent = state.compare.length;
  document.getElementById('compareThumbs').innerHTML = state.compare.map((id) => {
    const p = ENRICHED.find((x) => x.id === id);
    return p ? `<img class="cmp-thumb" src="${p.image}" title="${p.name}" />` : '';
  }).join('');
}

function openCompareModal() {
  const items = state.compare.map((id) => ENRICHED.find((x) => x.id === id)).filter(Boolean);
  if (!items.length) return;

  const minPrice = Math.min(...items.map((x) => x.price));
  const minM2 = Math.min(...items.map((x) => x.m.priceM2));
  const maxArea = Math.max(...items.map((x) => x.area));
  const maxYield = Math.max(...items.map((x) => x.m.grossYield));
  const minCuota = Math.min(...items.map((x) => x.m.cuotaFna));
  const maxMult = Math.max(...items.map((x) => x.m.mult5y));
  const minAdmin = Math.min(...items.map((x) => x.adminFee));

  const html = `
    <div style="overflow-x:auto;">
      <table class="cmp-table">
        <tr>
          <th>Inmueble</th>
          ${items.map((p) => `
            <td>
              <img class="cmp-head-img" src="${p.image}" alt="${p.name}" />
              <strong style="font-family:'Space Grotesk',sans-serif;font-size:0.9rem;display:block;">${p.name}</strong>
              <small style="color:#6B6A66;">${p.neighborhood} · ${p.municipality}</small>
            </td>
          `).join('')}
        </tr>
        <tr>
          <th>Precio Venta</th>
          ${items.map((p) => `<td class="mono ${p.price === minPrice ? 'win' : ''}">${fmtCOP(p.price)}</td>`).join('')}
        </tr>
        <tr>
          <th>Precio / m²</th>
          ${items.map((p) => `<td class="mono ${p.m.priceM2 === minM2 ? 'win' : ''}">${fmtM2(p.m.priceM2)}</td>`).join('')}
        </tr>
        <tr>
          <th>Área / Distribución</th>
          ${items.map((p) => `<td class="mono ${p.area === maxArea ? 'win' : ''}">${p.area} m² (${p.beds}H / ${p.baths}B)</td>`).join('')}
        </tr>
        <tr>
          <th>Tipo / Subsidio</th>
          ${items.map((p) => `<td>${p.isVis ? '<strong style="color:#006340">VIS (Comfenalco $57M)</strong>' : p.propertyType + ' (Sin subsidio)'}</td>`).join('')}
        </tr>
        <tr>
          <th>Acabados + Escrituración</th>
          ${items.map((p) => `<td class="mono">${fmtM(p.finishingCost)} + ${fmtM(p.m.closing.total)}</td>`).join('')}
        </tr>
        <tr>
          <th>Efectivo Propio Est.</th>
          ${items.map((p) => `<td class="mono">${fmtM(p.m.cashRequired)}</td>`).join('')}
        </tr>
        <tr>
          <th>Cuota FNA (+ Seguros)</th>
          ${items.map((p) => `<td class="mono ${p.m.cuotaFna === minCuota ? 'win' : ''}">${fmtCOP(p.m.cuotaFna)} (${p.m.fnaRate}%)</td>`).join('')}
        </tr>
        <tr>
          <th>Arriendo Bruto Est.</th>
          ${items.map((p) => `<td class="mono">${fmtCOP(p.rentEst)}/mes</td>`).join('')}
        </tr>
        <tr>
          <th>Administración</th>
          ${items.map((p) => `<td class="mono ${p.adminFee === minAdmin ? 'win' : ''}">${fmtCOP(p.adminFee)}/mes</td>`).join('')}
        </tr>
        <tr>
          <th>Yield Bruto / Neto</th>
          ${items.map((p) => `<td class="mono ${p.m.grossYield === maxYield ? 'win' : ''}">${p.m.grossYield.toFixed(1)}% / ${p.m.netYield.toFixed(1)}%</td>`).join('')}
        </tr>
        <tr>
          <th>Proyección Año 5 (Neto)</th>
          ${items.map((p) => `<td class="mono ${p.m.mult5y === maxMult ? 'win' : ''}">${fmtM(p.m.netEquity5y)} (${p.m.mult5y.toFixed(2)}x)</td>`).join('')}
        </tr>
        <tr>
          <th>Zonas Comunes</th>
          ${items.map((p) => `<td style="font-size:0.75rem;">${p.amenities.slice(0, 5).join(' · ')}</td>`).join('')}
        </tr>
      </table>
    </div>
  `;
  document.getElementById('compareTableWrap').innerHTML = html;
  document.getElementById('compareModal').style.display = 'flex';
}

function openExportModal() {
  const saved = ENRICHED.filter((p) => state.liked.has(p.id));
  const body = document.getElementById('exportModalBody');
  if (!saved.length) {
    body.innerHTML = `<p style="font-size:0.84rem;color:#6B6A66;">Aún no has guardado ninguna opción. Haz clic en el corazón (♥) de cualquier inmueble del catálogo para armar tu lista corta.</p>`;
  } else {
    body.innerHTML = saved.map((p) => `
      <div class="saved-row">
        <div>
          <strong>${p.name}</strong><br/>
          <small style="color:#6B6A66;">${p.neighborhood}, ${p.municipality} · ${fmtCOP(p.price)} (${fmtM2(p.m.priceM2)}) · Yield ${p.m.grossYield.toFixed(1)}%</small>
        </div>
        <button class="btn-outline-dark" style="padding:4px 9px;font-size:0.72rem;" onclick="window.openQuickView('${p.id}')">Ver</button>
      </div>
    `).join('');
  }
  document.getElementById('exportModal').style.display = 'flex';
}

function buildSavedText() {
  const saved = ENRICHED.filter((p) => state.liked.has(p.id));
  if (!saved.length) return 'No hay propiedades guardadas en HABITAT / BGA.';
  return 'HABITAT / BGA — LISTA CORTA DE INMUEBLES (NOV 2026)\n' + '='.repeat(55) + '\n\n' +
    saved.map((p, i) => `${i + 1}. ${p.name} (${p.neighborhood}, ${p.municipality})\n` +
      `   Precio: ${fmtCOP(p.price)} | ${p.area} m² (${fmtM2(p.m.priceM2)}) | Estrato ${p.stratum}\n` +
      `   Arriendo est.: ${fmtCOP(p.rentEst)} | Admin: ${fmtCOP(p.adminFee)} | Yield bruto: ${p.m.grossYield.toFixed(1)}%\n` +
      `   Cuota FNA (${p.m.fnaRate}%): ${fmtCOP(p.m.cuotaFna)} | Google Maps: https://maps.google.com/?q=${p.lat},${p.lng}\n` +
      `   Web: ${p.url}\n`).join('\n');
}

// ==========================================================================
// SECCIÓN 1B: MI TOP 6 (VEREDICTO PERSONAL: 3 VIS + 3 NO VIS)
// ==========================================================================
const TOP_6_PICKS = {
  vis: [
    {
      id: 'florida-central',
      rank: '#1 VIS · GANADORA EQUILIBRIO',
      role: 'Mejor relación ubicación céntrica / ticket bajo / rooftop',
      why: 'Al arrancar en $215M (muy por debajo del tope VIS de $262,6M), tu subsidio de Comfenalco (~$57M en 2027) cubre más del 25% gratis, te deja un crédito chiquito en FNA al 9,5% que se paga casi solo y ofrece terraza 360°, piscina y coworking en zona urbana consolidada de Floridablanca.'
    },
    {
      id: 'panoramik-marval',
      rank: '#2 VIS · MEJOR UBICACIÓN BGA',
      role: 'Rompe el mito de que toda VIS queda en sectores feos',
      why: 'Estar a pocas cuadras del C.C. Cacique con respaldo de Marval y amenidades club es un unicornio en VIS: te asegura máxima liquidez para arrendar a profesionales/jóvenes y fácil reventa en 5 años. Vigila el año de escrituración por estar cerca del tope SMMLV.'
    },
    {
      id: 'parque-oriente-aurora',
      rank: '#3 VIS · MEJOR $/M² Y ÁREA',
      role: '62,5 m² de Marval (o Alto Tramonti si tu bono INACAR es ≥ $8M)',
      why: 'Te entrega 62,5 m² construidos (15 a 20 m² más que la VIS promedio) a solo $4,06M/m² en el eje de mayor valorización futura (Mensulí + futura Circunvalar). Solo lo cambiaría por Alto Tramonti (INACAR) si tu empresa confirma un bono laboral grande que baje el neto.'
    }
  ],
  novis: [
    {
      id: 'compra-feo-uis',
      rank: '#1 NO VIS · NEGOCIO PURO SOLO',
      role: 'Única jugada No VIS que SE PAGA SOLA desde el Mes 1',
      why: 'Cazando un usado viejo 20% bajo mercado con Elena de las Casas ($165M en San Alonso / UIS o Barrio Álvarez) e invirtiendo $22M en piso SPC + cocina moderna + LED, creas +$30M de plusvalía instantánea, el arriendo paga la cuota FNA (9,5%) desde el día 1 y multiplicas tu capital ~3,1x en 5 años.'
    },
    {
      id: 'greengold-45',
      rank: '#2 NO VIS · SOLO PARA RENTAR / VIVIR',
      role: 'Tu vibra Club House (Green Deck + Infinity) a precio alcanzable solo',
      why: 'Tiene exactamente las amenidades que te enamoran (Green Deck con cascada, piscina infinity, coworking, cinema, planta total) a casi $2M/m² menos que Torre del Mayor (Smart Fit 27). El de 45 m² renta desde $1,7M–$1,8M (~8,1% bruto) y Elena de las Casas ya mueve inventario ahí dentro.'
    },
    {
      id: 'torres-del-bosque',
      rank: '#3 NO VIS · CO-INVERSIÓN CON PAPÁS',
      role: 'Calidad de vida AAA en El Bosque (o Green Gold 86 m² ya arrendado)',
      why: 'Si tus papás se suman en cuota inicial, entras directo a tu referente favorito: parque entre torres, doble acceso, piscina en terraza, OXXO/Terpel en portería, estrato 4 y admin económica ($250K–$425K). Alternativa directa en Bga: el Green Gold de 86 m² ($435M ya arrendado) en Elena de las Casas.'
    }
  ]
};

function renderTop6Section() {
  const buildCard = (pick, type) => {
    const p = ENRICHED.find((x) => x.id === pick.id);
    if (!p) return '';
    return `
      <article class="top6-card">
        <div class="top6-media">
          <img src="${p.image}" alt="${p.name}" loading="lazy" />
          <span class="top6-rank-badge ${type}">${pick.rank}</span>
        </div>
        <div class="top6-body">
          <span class="top6-role">${pick.role}</span>
          <h3>${p.name}</h3>
          <div class="top6-price-line">
            <strong>${fmtCOP(p.price)}</strong>
            <span>${p.area} m² · ${fmtM2(p.m.priceM2)}</span>
          </div>
          <p class="top6-why">${pick.why}</p>
          <div class="top6-kpis">
            <div><span>Arriendo</span><strong>${fmtM(p.rentEst)}/m</strong></div>
            <div><span>Yield Bruto</span><strong style="color:#006340">${p.m.grossYield.toFixed(1)}%</strong></div>
            <div><span>Proy. 5 años</span><strong style="color:#006340">${p.m.mult5y.toFixed(1)}x</strong></div>
          </div>
          <div class="top6-actions">
            <button class="btn-solid-dark" onclick="window.openQuickView('${p.id}')">Ver ficha</button>
            <button class="btn-outline-dark" onclick="window.focusOnMap('${p.id}')">Ver en mapa</button>
            <button class="btn-green" onclick="window.loadSimById('${p.id}')">Simular</button>
          </div>
        </div>
      </article>
    `;
  };

  const visGrid = document.getElementById('top3VisGrid');
  const novisGrid = document.getElementById('top3NoVisGrid');
  if (visGrid) visGrid.innerHTML = TOP_6_PICKS.vis.map((k) => buildCard(k, 'vis')).join('');
  if (novisGrid) novisGrid.innerHTML = TOP_6_PICKS.novis.map((k) => buildCard(k, 'novis')).join('');
}

window.focusOnMap = function(id) {
  const p = ENRICHED.find((x) => x.id === id);
  if (!p) return;
  switchSection('catalog');
  if (window.innerWidth <= 960) {
    setViewMode('map');
  } else if (state.viewMode === 'grid') {
    setViewMode('split');
  }
  setTimeout(() => {
    if (mapInstance) {
      mapInstance.invalidateSize();
      mapInstance.setView([p.lat, p.lng], 16, { animate: true });
      const mk = markerMap.get(id);
      if (mk) mk.openPopup();
    }
  }, 240);
};

window.loadSimById = function(id) {
  const p = ENRICHED.find((x) => x.id === id);
  if (!p) return;
  loadPropertyIntoSimulator(p);
  switchSection('simulator');
};

// ==========================================================================
// SECCIÓN 2: MACRO & TASAS DE INTERÉS
// ==========================================================================
function renderRatesSection() {
  const kpis = [
    { label: 'Tasa BanRep (Nov 2026)', val: '12,25%', sub: 'En pausa tras subir desde 9,25%' },
    { label: 'Inflación Anual (IPC)', val: '6,30%', sub: 'Proy. cierre 2026: ~6,9%' },
    { label: 'SMMLV 2026', val: '$1.750.905', sub: '2027 est. (+8,5%): ~$1,90M' },
    { label: 'Tope VIS AMB (150 SMMLV)', val: '$262,6M', sub: 'VIP 90 SMMLV: $157,6M' },
    { label: 'CDT Pibank (360 días)', val: '13,25% E.A.', sub: 'Cuenta a la vista: 11,0% E.A.' },
    { label: 'TRM Dólar (26/11/2026)', val: '$3.630,89', sub: 'UVT 2026: $52.374' }
  ];
  document.getElementById('macroKpiGrid').innerHTML = kpis.map((k) => `
    <div class="macro-kpi">
      <span>${k.label}</span>
      <strong>${k.val}</strong>
      <small>${k.sub}</small>
    </div>
  `).join('');

  renderRatesTable();
}

function renderRatesTable() {
  const mode = state.rateMode;
  const maxVal = 17.0;
  const rows = BANK_RATES.map((b) => {
    let val = b.visPesos;
    let display = `${b.visPesos.toFixed(2).replace('.', ',')}% E.A.`;
    let ltv = `Financia: ${b.maxLtvVis}`;
    if (mode === 'novis') {
      val = b.noVisPesos;
      display = `${b.noVisPesos.toFixed(2).replace('.', ',')}% E.A.`;
      ltv = `Financia: ${b.maxLtvNoVis}`;
    } else if (mode === 'uvr') {
      val = ((1 + MACRO_2026.ipcAnual / 100) * (1 + b.uvrSpread / 100) - 1) * 100;
      display = `UVR + ${b.uvrSpread.toFixed(2).replace('.', ',')}% (≈${val.toFixed(1)}% real)`;
      ltv = `IPC 6,3% + margen`;
    }
    const pct = Math.min(100, (val / maxVal) * 100);
    const barClass = val <= 11.7 ? 'green' : (val >= 14.4 ? 'terra' : '');
    return `
      <div class="rate-row ${b.highlight ? 'is-best' : ''}">
        <div class="rate-entity">
          <strong>${b.entity}</strong>
          <small>${b.badge} · ${b.notes}</small>
        </div>
        <div class="rate-bar-track">
          <div class="rate-bar-fill ${barClass}" style="width:${pct}%"></div>
        </div>
        <div class="rate-val" style="color:${val <= 11.7 ? '#006340' : (val >= 14.4 ? '#C8322B' : '#121212')}">${display}</div>
        <div class="rate-ltv">${ltv}</div>
      </div>
    `;
  }).join('');

  document.getElementById('ratesTableWrap').innerHTML = rows;
}

// ==========================================================================
// SECCIÓN 3: CALCULADORA GASTOS DE CIERRE SANTANDER
// ==========================================================================
let ccIsVis = false;

function renderClosingCalc() {
  const price = Number(document.getElementById('ccPrice').value) || 260000000;
  const loanPct = Number(document.getElementById('ccLoanPct').value) || 0;
  const res = calcClosingSantander(price, loanPct, ccIsVis);

  document.getElementById('ccLoanPctLabel').textContent = `${loanPct}% (${fmtM(res.loan)})`;
  document.getElementById('closingResultsBox').innerHTML = `
    <div class="cc-line"><span>Derechos Notariales Compraventa (50% comprador${ccIsVis ? ' · desc. VIS' : ''})</span><strong>${fmtCOP(res.notariaVenta)}</strong></div>
    <div class="cc-line"><span>Derechos Notariales Hipoteca (100% comprador)</span><strong>${fmtCOP(res.notariaHip)}</strong></div>
    <div class="cc-line"><span><strong>Boleta Fiscal — Impuesto Registro Santander (1,1%)</strong></span><strong>${fmtCOP(res.boletaFiscal)}</strong></div>
    <div class="cc-line"><span>Derechos de Registro ORIP (${ccIsVis ? 'con 50% descuento VIS' : 'tarifa plena + 2%'})</span><strong>${fmtCOP(res.orip)}</strong></div>
    <div class="cc-line"><span>Avalúo comercial + Estudio de títulos</span><strong>${fmtCOP(res.avaluo + res.estudioTitulos)}</strong></div>
    <div class="cc-total">
      <span>Total Gastos de Cierre (Parte Comprador · ${res.pct.toFixed(2)}%)</span>
      <strong>${fmtCOP(res.total)}</strong>
    </div>
    <p style="font-size:0.74rem;color:#6B6A66;margin-top:8px;">Nota: La Retención en la Fuente (1%) y el otro 50% de notaría compraventa los paga el <strong>vendedor</strong>. Solicita siempre preliquidación exacta en notaría y Secretaría de Hacienda de Santander.</p>
  `;
}

// ==========================================================================
// SECCIÓN 4: SIMULADOR EN VIVO + ANÁLISIS GRUPAL
// ==========================================================================
const SIM_PRESETS = {
  vis: {
    label: 'Escenario: VIS Negocio ($220M) + Subsidio Comfenalco ($57M) + Generación FNA 9,5%',
    price: 220000000, finishing: 20000000, subsidy: 56991930, loanPct: 60, rate: 9.5, years: 20, extraMonthly: 450000, annualCes: 3800000, rent: 1200000, appreciation: 7.0
  },
  remodel: {
    label: 'Escenario: "Compra Feo + Remodela" San Alonso ($165M + $22M remod.) + FNA 9,5%',
    price: 165000000, finishing: 22000000, subsidy: 0, loanPct: 80, rate: 9.5, years: 20, extraMonthly: 450000, annualCes: 3800000, rent: 1500000, appreciation: 6.5
  },
  greengold45: {
    label: 'Escenario: Edificio Green Gold Apartaestudio 45 m² ($260M) + Generación FNA 11,6%',
    price: 260000000, finishing: 0, subsidy: 0, loanPct: 65, rate: 11.6, years: 20, extraMonthly: 450000, annualCes: 3800000, rent: 1750000, appreciation: 7.2
  },
  bosque: {
    label: 'Escenario: Torres del Bosque 85 m² ($465M) en co-inversión con papás · FNA 12,6%',
    price: 465000000, finishing: 0, subsidy: 0, loanPct: 70, rate: 12.6, years: 15, extraMonthly: 600000, annualCes: 3800000, rent: 2150000, appreciation: 7.5
  }
};

function applySimValues(cfg, label) {
  document.getElementById('simPrice').value = cfg.price;
  document.getElementById('simFinishing').value = cfg.finishing;
  document.getElementById('simSubsidy').value = cfg.subsidy;
  document.getElementById('simLoanPct').value = cfg.loanPct;
  document.getElementById('simRate').value = cfg.rate;
  document.getElementById('simYears').value = cfg.years;
  document.getElementById('simExtraMonthly').value = cfg.extraMonthly;
  document.getElementById('simAnnualCes').value = cfg.annualCes;
  document.getElementById('simRent').value = cfg.rent;
  document.getElementById('simAppreciation').value = cfg.appreciation;
  if (label) document.getElementById('simLoadedLabel').textContent = label;
  runSimulator();
}

function loadPropertyIntoSimulator(p) {
  applySimValues({
    price: p.price,
    finishing: p.finishingCost || 0,
    subsidy: p.isVis ? MACRO_2026.subsidio30Smmlv2027Est : 0,
    loanPct: p.m.loanPct,
    rate: p.m.fnaRate,
    years: 20,
    extraMonthly: 450000,
    annualCes: 3800000,
    rent: p.rentEst,
    appreciation: p.appreciationEst
  }, `Inmueble cargado: ${p.name} (${p.neighborhood}, ${p.municipality})`);
  document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
}

function runSimulator() {
  const price = Number(document.getElementById('simPrice').value) || 0;
  const finishing = Number(document.getElementById('simFinishing').value) || 0;
  const subsidy = Number(document.getElementById('simSubsidy').value) || 0;
  const loanPct = Number(document.getElementById('simLoanPct').value) || 60;
  const rate = Number(document.getElementById('simRate').value) || 9.5;
  const years = Number(document.getElementById('simYears').value) || 20;
  const extraMonthly = Number(document.getElementById('simExtraMonthly').value) || 0;
  const annualCes = Number(document.getElementById('simAnnualCes').value) || 0;
  const rent = Number(document.getElementById('simRent').value) || 0;
  const appreciation = Number(document.getElementById('simAppreciation').value) || 6.5;

  document.getElementById('simLoanPctVal').textContent = `${loanPct}%`;

  const isVis = subsidy > 0;
  const loan = Math.max(0, price * (loanPct / 100));
  const closing = calcClosingSantander(price, loanPct, isVis);
  const cashNeeded = Math.max(0, price - loan - subsidy) + finishing + closing.total;

  const cuotaBase = calcPMT(loan, rate, years);
  const seg = loan * 0.0009;
  const cuotaTotal = cuotaBase + seg;
  const totalIntBase = cuotaBase * years * 12 - loan;

  // Simulación mes a mes con abonos a reducción de plazo
  const mRate = Math.pow(1 + rate / 100, 1 / 12) - 1;
  let bal = loan;
  let totIntFast = 0;
  let months = 0;
  let balAt60 = 0;
  while (bal > 1 && months < years * 12 + 12) {
    const interest = bal * mRate;
    totIntFast += interest;
    let pay = cuotaBase + extraMonthly;
    if (months % 12 === 11) pay += annualCes;
    if (bal + interest <= pay) {
      bal = 0;
    } else {
      bal = bal + interest - pay;
    }
    months++;
    if (months === 60) balAt60 = bal;
  }
  const intSaved = Math.max(0, totalIntBase - totIntFast);

  const netRentM1 = (rent * 11) / 12 - (price * 0.0045) / 12;
  const flowM1 = netRentM1 - cuotaTotal;
  const flowY5 = netRentM1 * Math.pow(1.06, 4) - cuotaTotal;
  const grossYield = price + finishing > 0 ? ((rent * 12) / (price + finishing)) * 100 : 0;

  // Retorno a 5 años (sin abonos extra para comparar retorno del activo, o mostrando saldo real)
  const bal60Std = calcBalanceAfter(loan, rate, years, 60);
  const val5y = (price + finishing) * Math.pow(1 + appreciation / 100, 5);
  let flowAccum5y = 0;
  for (let yr = 0; yr < 5; yr++) {
    flowAccum5y += (netRentM1 * Math.pow(1.06, yr) - cuotaTotal) * 12;
  }
  const netPocket5y = val5y * 0.97 - bal60Std + flowAccum5y;
  const mult5y = cashNeeded > 0 ? netPocket5y / cashNeeded : 0;
  const cdt5y = cashNeeded * Math.pow(1.10, 5);
  const minIncome = cuotaTotal / 0.40;

  document.getElementById('simOutputBox').innerHTML = `
    <div class="sim-kpi-grid">
      <div class="sim-kpi">
        <span>Crédito &amp; Cuota (+ Seguros)</span>
        <strong>${fmtCOP(cuotaTotal)}/mes</strong>
        <small>Préstamo: ${fmtM(loan)} · Ingreso mín (40%): ${fmtM(minIncome)}</small>
      </div>
      <div class="sim-kpi">
        <span>Efectivo Propio Total</span>
        <strong>${fmtCOP(cashNeeded)}</strong>
        <small>CI neta + acabados (${fmtM(finishing)}) + cierre (${fmtM(closing.total)})</small>
      </div>
      <div class="sim-kpi">
        <span>Plazo Real con Abonos</span>
        <strong class="good">${(months / 12).toFixed(1)} años (${months} meses)</strong>
        <small>Bajas de ${years} años a ${(months / 12).toFixed(1)} años</small>
      </div>
      <div class="sim-kpi">
        <span>Intereses Ahorrados</span>
        <strong class="good">${fmtCOP(intSaved)}</strong>
        <small>Pagas ${fmtM(totIntFast)} en vez de ${fmtM(totalIntBase)}</small>
      </div>
      <div class="sim-kpi">
        <span>Flujo de Caja (Mes 1 → Año 5)</span>
        <strong class="${flowM1 >= -250000 ? 'good' : 'warn'}">${fmtCOP(flowM1)} → ${fmtCOP(flowY5)}</strong>
        <small>Yield bruto: ${grossYield.toFixed(2)}% · Renta neta Mes 1: ${fmtCOP(netRentM1)}</small>
      </div>
      <div class="sim-kpi">
        <span>Si Vendes en Año 5 (Neto)</span>
        <strong class="good">${fmtCOP(netPocket5y)} (${mult5y.toFixed(2)}x)</strong>
        <small>vs. mismo efectivo en CDT (10% neto): ${fmtM(cdt5y)}</small>
      </div>
    </div>
    <div class="callout-green">
      <strong>Resumen del motor:</strong> ${
        netPocket5y > cdt5y
          ? `Esta jugada supera al CDT en <strong>+${fmtCOP(netPocket5y - cdt5y)}</strong> netos al año 5, y tus abonos a reducción de plazo destruyen <strong>${fmtCOP(intSaved)}</strong> en intereses.`
          : `Con estos parámetros el CDT rinde más al año 5. Prueba subir el subsidio, bajar la tasa al FNA (9,5%), comprar con mayor descuento o aumentar el arriendo (ej. amoblado).`
      }
    </div>
  `;
}

function renderGroupAnalytics() {
  // 1. Sector benchmarks
  const maxM2 = 7.8;
  document.getElementById('sectorBenchmarksChart').innerHTML = SECTOR_BENCHMARKS.map((s) => `
    <div class="bench-row">
      <div class="bench-head">
        <strong>${s.sector}</strong>
        <span class="mono" style="font-size:0.74rem;">Usado <strong style="color:#006340">$${s.usadoM2.toFixed(1)}M</strong> · Nuevo <strong>$${s.nuevoM2.toFixed(1)}M</strong></span>
      </div>
      <div class="bench-bars">
        <div class="bench-bar usado" style="width:${(s.usadoM2 / maxM2) * 100}%"></div>
        <div class="bench-bar nuevo" style="width:${(s.nuevoM2 / maxM2) * 100}%"></div>
      </div>
    </div>
  `).join('');

  // 2. Business strategies 5y
  const maxNet = 270000000;
  const wrap = document.getElementById('strategiesChart');
  wrap.innerHTML = BUSINESS_STRATEGIES.map((st, idx) => `
    <div class="strat-item" data-sidx="${idx}">
      <div class="strat-top">
        <strong>${st.title}</strong>
        <span class="strat-mult">${st.multiplier} (${st.cagr})</span>
      </div>
      <div class="strat-sub">${st.subtitle}</div>
      <div class="strat-bar-wrap">
        <div class="strat-bar-fill" style="width:${(st.netOut5y / maxNet) * 100}%;background:${st.color};"></div>
      </div>
      <div class="strat-foot">
        <span>Inversión propia: ${fmtM(st.cashIn)}</span>
        <span><strong>Bolsillo Año 5: ${fmtM(st.netOut5y)}</strong></span>
      </div>
    </div>
  `).join('');

  wrap.querySelectorAll('.strat-item').forEach((el) => {
    el.addEventListener('click', () => {
      const st = BUSINESS_STRATEGIES[Number(el.dataset.sidx)];
      if (st && st.preset) {
        applySimValues({
          price: st.preset.price,
          finishing: st.preset.finishing,
          subsidy: st.preset.subsidy,
          loanPct: 100 - st.preset.downPct,
          rate: st.preset.rate,
          years: st.preset.years,
          extraMonthly: st.preset.extraMonthly,
          annualCes: st.preset.annualCesantias,
          rent: st.preset.rent,
          appreciation: st.preset.appreciation
        }, `Estrategia cargada: ${st.title}`);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  });
}

// ==========================================================================
// NAVEGACIÓN Y EVENTOS
// ==========================================================================
function switchSection(sec) {
  state.activeSection = sec;
  document.querySelectorAll('.app-section').forEach((el) => el.classList.remove('active'));
  document.getElementById(`section-${sec}`).classList.add('active');
  document.querySelectorAll('#mainNavTabs .nav-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.section === sec);
  });
  if (sec === 'catalog' && mapInstance) {
    setTimeout(() => mapInstance.invalidateSize(), 120);
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function updateMobileMapFab() {
  const label = document.getElementById('mobileMapFabLabel');
  if (!label) return;
  label.textContent = state.viewMode === 'map' ? 'Ver listado' : 'Ver mapa completo';
}

function setViewMode(mode) {
  state.viewMode = mode;
  const layout = document.getElementById('explorerLayout');
  layout.classList.remove('mode-split', 'mode-map', 'mode-grid');
  layout.classList.add(`mode-${mode}`);
  document.getElementById('btnViewSplit').classList.toggle('active', mode === 'split');
  document.getElementById('btnViewMap').classList.toggle('active', mode === 'map');
  document.getElementById('btnViewGrid').classList.toggle('active', mode === 'grid');
  updateMobileMapFab();
  if (mode !== 'grid' && mapInstance) {
    setTimeout(() => {
      mapInstance.invalidateSize();
      fitMapToResults(getFilteredProperties());
    }, 120);
  }
}

function resetAllFilters() {
  state.quickChip = 'all';
  state.vibe = 'all';
  state.search = '';
  state.maxPrice = 750000000;
  state.maxM2 = 9000000;
  state.minArea = 35;
  state.minYield = 0;
  state.beds = 'all';
  state.stratum = 'all';
  state.delivery = 'all';
  state.categories = new Set(['VIS_NUEVO', 'NO_VIS_NUEVO', 'NO_VIS_USADO', 'USADO_TRADICIONAL', 'USADO_REMODELAR', 'APARTAESTUDIO', 'CASA_CONJUNTO', 'CASA_MULTIFAMILIAR', 'RENTA_CORTA']);
  state.munis = new Set(['Bucaramanga', 'Floridablanca', 'Piedecuesta', 'Girón']);
  state.visOnly = false;
  state.parkingOnly = false;
  state.clubOnly = false;
  state.likedOnly = false;

  document.getElementById('searchInput').value = '';
  const mobSearch = document.getElementById('mobileSearchInput');
  if (mobSearch) mobSearch.value = '';
  document.getElementById('priceMaxRange').value = 750000000;
  document.getElementById('priceRangeLabel').textContent = 'Hasta $750M COP';
  document.getElementById('m2MaxRange').value = 9000000;
  document.getElementById('m2RangeLabel').textContent = 'Hasta $9,0M / m²';
  document.getElementById('areaMinRange').value = 35;
  document.getElementById('areaRangeLabel').textContent = 'Desde 35 m²';
  document.getElementById('yieldMinRange').value = 0;
  document.getElementById('yieldRangeLabel').textContent = 'Desde 0,0% anual';
  document.querySelectorAll('#bedsFilterBar .pill-fbtn').forEach((b) => b.classList.toggle('active', b.dataset.beds === 'all'));
  document.querySelectorAll('#stratumFilterBar .pill-fbtn').forEach((b) => b.classList.toggle('active', b.dataset.stratum === 'all'));
  document.querySelectorAll('#deliveryFilterBar .pill-fbtn').forEach((b) => b.classList.toggle('active', b.dataset.delivery === 'all'));
  document.querySelectorAll('#categoryFilters input, #muniFilters input').forEach((i) => (i.checked = true));
  document.getElementById('filterVisOnly').checked = false;
  document.getElementById('filterParkingOnly').checked = false;
  document.getElementById('filterClubOnly').checked = false;
  document.querySelectorAll('#vibePresetsBar .vibe-option').forEach((b) => b.classList.toggle('active', b.dataset.vibe === 'all'));
  document.getElementById('btnShowLiked').classList.remove('active');

  renderQuickChips();
  renderCatalog();
  fitMapToResults(getFilteredProperties());
}

document.addEventListener('DOMContentLoaded', () => {
  initMap();
  renderQuickChips();
  renderCatalog();
  renderTop6Section();
  renderCompareDock();
  updateLikedBadge();
  renderRatesSection();
  renderClosingCalc();
  renderGroupAnalytics();
  runSimulator();

  const btnCmpVis = document.getElementById('btnCompareTop3Vis');
  if (btnCmpVis) {
    btnCmpVis.addEventListener('click', () => {
      state.compare = TOP_6_PICKS.vis.map((x) => x.id);
      localStorage.setItem('habitat_bga_cmp', JSON.stringify(state.compare));
      renderCompareDock();
      openCompareModal();
    });
  }
  const btnCmpNoVis = document.getElementById('btnCompareTop3NoVis');
  if (btnCmpNoVis) {
    btnCmpNoVis.addEventListener('click', () => {
      state.compare = TOP_6_PICKS.novis.map((x) => x.id);
      localStorage.setItem('habitat_bga_cmp', JSON.stringify(state.compare));
      renderCompareDock();
      openCompareModal();
    });
  }

  setTimeout(() => fitMapToResults(ENRICHED), 250);

  // Nav tabs
  document.querySelectorAll('#mainNavTabs .nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchSection(btn.dataset.section));
  });
  document.getElementById('btnLogoReset').addEventListener('click', (e) => {
    e.preventDefault();
    switchSection('catalog');
    resetAllFilters();
  });
  document.getElementById('btnGoSimulator').addEventListener('click', () => switchSection('simulator'));

  // View modes
  document.getElementById('btnViewSplit').addEventListener('click', () => setViewMode('split'));
  document.getElementById('btnViewMap').addEventListener('click', () => setViewMode('map'));
  document.getElementById('btnViewGrid').addEventListener('click', () => setViewMode('grid'));

  const mobileMapFab = document.getElementById('mobileMapFab');
  if (mobileMapFab) {
    mobileMapFab.addEventListener('click', () => {
      const next = state.viewMode === 'map' ? 'grid' : 'map';
      setViewMode(next);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    updateMobileMapFab();
  }

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (mapInstance && state.activeSection === 'catalog' && state.viewMode !== 'grid') {
        mapInstance.invalidateSize();
      }
    }, 180);
  });

  // Map zone buttons
  document.querySelectorAll('.map-zone-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.map-zone-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const z = btn.dataset.zone;
      if (!mapInstance) return;
      if (z === 'all') fitMapToResults(getFilteredProperties());
      if (z === 'bga') mapInstance.setView([7.118, -73.115], 14);
      if (z === 'florida') mapInstance.setView([7.068, -73.103], 14);
      if (z === 'piedecuesta') mapInstance.setView([6.995, -73.053], 14);
      if (z === 'giron') mapInstance.setView([7.062, -73.158], 14);
    });
  });
  document.getElementById('btnMapLayerToggle').addEventListener('click', toggleMapBasemap);
  document.getElementById('togglePois').addEventListener('change', (e) => {
    state.showPois = e.target.checked;
    renderPois();
  });
  document.getElementById('btnMapFit').addEventListener('click', () => fitMapToResults(getFilteredProperties()));

  // Search & Sort
  const syncSearch = (val, fromMobile) => {
    state.search = val;
    const deskEl = document.getElementById('searchInput');
    const mobEl = document.getElementById('mobileSearchInput');
    if (fromMobile && deskEl && deskEl.value !== val) deskEl.value = val;
    if (!fromMobile && mobEl && mobEl.value !== val) mobEl.value = val;
    if (state.activeSection !== 'catalog') switchSection('catalog');
    renderCatalog();
  };
  document.getElementById('searchInput').addEventListener('input', (e) => syncSearch(e.target.value, false));
  const mobSearchInput = document.getElementById('mobileSearchInput');
  if (mobSearchInput) {
    mobSearchInput.addEventListener('input', (e) => syncSearch(e.target.value, true));
  }
  document.getElementById('sortSelect').addEventListener('change', (e) => {
    state.sort = e.target.value;
    renderCatalog();
  });

  // Liked & Export
  document.getElementById('btnShowLiked').addEventListener('click', () => {
    if (state.activeSection !== 'catalog') switchSection('catalog');
    state.likedOnly = !state.likedOnly;
    document.getElementById('btnShowLiked').classList.toggle('active', state.likedOnly);
    renderCatalog();
  });
  document.getElementById('btnExportLiked').addEventListener('click', openExportModal);
  document.getElementById('btnCloseExportModal').addEventListener('click', () => (document.getElementById('exportModal').style.display = 'none'));
  document.getElementById('btnCopyClipboard').addEventListener('click', () => {
    navigator.clipboard.writeText(buildSavedText());
    document.getElementById('btnCopyClipboard').textContent = '¡Copiado!';
    setTimeout(() => (document.getElementById('btnCopyClipboard').textContent = 'Copiar resumen'), 1800);
  });
  document.getElementById('btnDownloadTxt').addEventListener('click', () => {
    const blob = new Blob([buildSavedText()], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'habitat-bga-seleccion-2026.txt';
    a.click();
  });

  // Drawer open/close
  const openDrawer = () => {
    document.getElementById('filterSidebar').classList.add('open');
    document.getElementById('filterDrawerBackdrop').classList.add('open');
  };
  const closeDrawer = () => {
    document.getElementById('filterSidebar').classList.remove('open');
    document.getElementById('filterDrawerBackdrop').classList.remove('open');
  };
  document.getElementById('btnToggleFilters').addEventListener('click', openDrawer);
  document.getElementById('btnCloseFilters').addEventListener('click', closeDrawer);
  document.getElementById('filterDrawerBackdrop').addEventListener('click', closeDrawer);

  // Drawer controls
  document.querySelectorAll('#vibePresetsBar .vibe-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#vibePresetsBar .vibe-option').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.vibe = btn.dataset.vibe;
      renderCatalog();
    });
  });

  document.getElementById('priceMaxRange').addEventListener('input', (e) => {
    state.maxPrice = Number(e.target.value);
    document.getElementById('priceRangeLabel').textContent = `Hasta ${fmtM(state.maxPrice)} COP`;
    renderCatalog();
  });
  document.getElementById('m2MaxRange').addEventListener('input', (e) => {
    state.maxM2 = Number(e.target.value);
    document.getElementById('m2RangeLabel').textContent = `Hasta ${(state.maxM2 / 1000000).toFixed(2).replace('.', ',')}M / m²`;
    renderCatalog();
  });
  document.getElementById('areaMinRange').addEventListener('input', (e) => {
    state.minArea = Number(e.target.value);
    document.getElementById('areaRangeLabel').textContent = `Desde ${state.minArea} m²`;
    renderCatalog();
  });
  document.getElementById('yieldMinRange').addEventListener('input', (e) => {
    state.minYield = Number(e.target.value);
    document.getElementById('yieldRangeLabel').textContent = `Desde ${state.minYield.toFixed(1).replace('.', ',')}% anual`;
    renderCatalog();
  });
  document.querySelectorAll('#bedsFilterBar .pill-fbtn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#bedsFilterBar .pill-fbtn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.beds = btn.dataset.beds;
      renderCatalog();
    });
  });
  document.querySelectorAll('#stratumFilterBar .pill-fbtn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#stratumFilterBar .pill-fbtn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.stratum = btn.dataset.stratum;
      renderCatalog();
    });
  });
  document.querySelectorAll('#deliveryFilterBar .pill-fbtn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#deliveryFilterBar .pill-fbtn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.delivery = btn.dataset.delivery;
      renderCatalog();
    });
  });

  document.querySelectorAll('#categoryFilters input').forEach((inp) => {
    inp.addEventListener('change', () => {
      if (inp.checked) state.categories.add(inp.value);
      else state.categories.delete(inp.value);
      renderCatalog();
    });
  });
  document.querySelectorAll('#muniFilters input').forEach((inp) => {
    inp.addEventListener('change', () => {
      if (inp.checked) state.munis.add(inp.value);
      else state.munis.delete(inp.value);
      renderCatalog();
    });
  });
  document.getElementById('filterVisOnly').addEventListener('change', (e) => { state.visOnly = e.target.checked; renderCatalog(); });
  document.getElementById('filterParkingOnly').addEventListener('change', (e) => { state.parkingOnly = e.target.checked; renderCatalog(); });
  document.getElementById('filterClubOnly').addEventListener('change', (e) => { state.clubOnly = e.target.checked; renderCatalog(); });
  document.getElementById('btnResetFilters').addEventListener('click', resetAllFilters);
  document.getElementById('btnEmptyReset').addEventListener('click', resetAllFilters);

  // Compare dock & modals
  document.getElementById('btnClearCompare').addEventListener('click', () => {
    state.compare = [];
    localStorage.setItem('habitat_bga_cmp', '[]');
    renderCompareDock();
    renderCatalog();
  });
  document.getElementById('btnOpenCompare').addEventListener('click', openCompareModal);
  document.getElementById('btnCloseCompareModal').addEventListener('click', () => (document.getElementById('compareModal').style.display = 'none'));
  document.getElementById('btnCloseQuickView').addEventListener('click', () => (document.getElementById('quickViewModal').style.display = 'none'));

  // Close overlays on backdrop click or ESC
  ['compareModal', 'quickViewModal', 'exportModal'].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener('click', (e) => {
      if (e.target === el) el.style.display = 'none';
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      ['compareModal', 'quickViewModal', 'exportModal'].forEach((id) => (document.getElementById(id).style.display = 'none'));
      closeDrawer();
    }
  });

  // Rates toggle
  document.querySelectorAll('#rateModeToggle .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#rateModeToggle .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.rateMode = btn.dataset.ratemode;
      renderRatesTable();
    });
  });

  // Closing calculator
  document.getElementById('ccPrice').addEventListener('input', renderClosingCalc);
  document.getElementById('ccLoanPct').addEventListener('input', renderClosingCalc);
  document.querySelectorAll('#ccVisToggle .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#ccVisToggle .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      ccIsVis = btn.dataset.vis === 'true';
      renderClosingCalc();
    });
  });

  // Simulator controls
  ['simPrice', 'simFinishing', 'simSubsidy', 'simLoanPct', 'simRate', 'simYears', 'simExtraMonthly', 'simAnnualCes', 'simRent', 'simAppreciation'].forEach((id) => {
    document.getElementById(id).addEventListener('input', runSimulator);
    document.getElementById(id).addEventListener('change', runSimulator);
  });
  document.querySelectorAll('.tiny-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('simRate').value = btn.dataset.rate;
      runSimulator();
    });
  });
  document.querySelectorAll('#simPresetsBar .preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#simPresetsBar .preset-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const p = SIM_PRESETS[btn.dataset.preset];
      if (p) applySimValues(p, p.label);
    });
  });
});
