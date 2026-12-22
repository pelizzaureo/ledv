/* =====================================================================
   MAPA — Leaflet com renderizador Canvas (um único <canvas> para milhares
   de trechos). Camadas:
     uf      contornos das UFs (offline)             pane "base"   z 210
     munis   divisas municipais (offline, lazy)      pane "munis"  z 220
     tiles   CARTO / OSM (opcional, online)          tilePane      z 200
     halo    destaque da rodovia selecionada         pane "halo"   z 390
     roads   trechos clicáveis                       pane "roads"  z 400
     labels  cidades e placas                        pane "labels" z 600
   ===================================================================== */
(function (EQP) {
  'use strict';
  const U = EQP.util;

  const PALETTE = {
    dark: { done: '#22c55e', todo: '#6b7889', off: '#3a4452', halo: '#fbbf24', range: '#fb923c', rangeDel: '#f87171',
      ufFill: '#111a24', ufFillActive: '#16212e', ufLine: '#2b3848', ufLineActive: '#3d4e63', munLine: '#1f2b39', water: '#0a0f15' },
    light: { done: '#16a34a', todo: '#7c8798', off: '#c5ccd6', halo: '#f59e0b', range: '#ea580c', rangeDel: '#dc2626',
      ufFill: '#e7ebf0', ufFillActive: '#fbfcfd', ufLine: '#c3cbd5', ufLineActive: '#9aa6b5', munLine: '#e3e8ee', water: '#d7dfe8' },
  };
  const C = () => PALETTE[document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'];

  let map, rRoads, rHalo, rBase, rMunis;
  const segLayers = new Map();      // segId -> L.Polyline
  let ufGroup, munisGroup, haloGroup, tileLayer, labels;
  let selectedRoad = null, hoverSeg = null;
  let mode = 'view';                // view | paint | range
  let range = null;                 // { roadId, value, start, preview:Set }
  let painting = null;              // { value, lastPoint }
  let suppressClick = 0;
  let lastMouse = null;
  let overlay = null;               // { kind:'friend'|'group', count(id)->n, names(id)->[...], color }

  // escala da turma: quantos amigos já passaram no trecho (1, 2, 3-4, 5-7, 8+)
  const GROUP_STEPS = [1, 2, 3, 5, 8];
  const GROUP_COLORS = {
    dark: ['#fde68a', '#fbbf24', '#fb923c', '#f05a28', '#dc2626'],
    light: ['#f6c343', '#f59e0b', '#ea580c', '#c2410c', '#991b1b'],
  };
  function groupColor(n) {
    const pal = GROUP_COLORS[document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'];
    let i = 0; while (i < GROUP_STEPS.length - 1 && n >= GROUP_STEPS[i + 1]) i++;
    return pal[i];
  }
  const ovCount = (id) => (overlay ? overlay.count(id) : 0);
  const isVisibleSeg = (id, showOff) => showOff || EQP.Data.isSegMonitored(id) || EQP.Store.isMarked(id) || ovCount(id) > 0;

  /* ---------------------------------------------------------------- estilos */
  function baseWeight() {
    const z = map ? map.getZoom() : 7;
    return z < 6 ? 1.6 : z < 7 ? 2.2 : z < 8 ? 2.8 : z < 9.5 ? 3.4 : z < 11 ? 4.2 : 5.2;
  }
  function styleFor(seg) {
    const c = C();
    const mon = EQP.Data.isSegMonitored(seg.id);
    const n = overlay ? overlay.count(seg.id) : 0;
    const marked = overlay ? n > 0 : EQP.Store.isMarked(seg.id);
    let w = baseWeight();
    if (seg.origem === 'osm') w -= 0.5;
    let color = marked ? (overlay ? (overlay.kind === 'friend' ? overlay.color : groupColor(n)) : c.done) : mon ? c.todo : c.off;
    if (marked) w += 1;
    let opacity = 1;
    if (selectedRoad && !seg.rodovias.includes(selectedRoad)) opacity = 0.45;
    if (range && range.preview && range.preview.has(seg.id)) { color = range.value ? c.range : c.rangeDel; w += 1.5; opacity = 1; }
    if (seg.id === hoverSeg) w += 2.2;
    return { color, weight: w, opacity, lineCap: 'round', lineJoin: 'round', dashArray: (!mon && !marked) ? '1 6' : null };
  }
  function restyle(ids) {
    if (!map) return;
    const it = ids ? ids : segLayers.keys();
    for (const id of it) {
      const l = segLayers.get(id); const s = EQP.Data.seg(id);
      if (l && s) l.setStyle(styleFor(s));
    }
    // trechos marcados por cima dos demais
    if (ids) ids.forEach((id) => { const l = segLayers.get(id); if (l && l._map && (overlay ? ovCount(id) : EQP.Store.isMarked(id))) l.bringToFront(); });
  }

  /* ---------------------------------------------------------------- construção */
  function init() {
    map = L.map('map', {
      preferCanvas: true, zoomControl: false, minZoom: 4, maxZoom: 15,
      zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 90, worldCopyJump: false,
      attributionControl: true, boxZoom: false,
    });
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    L.control.zoom({ position: 'bottomleft', zoomInTitle: 'Aproximar', zoomOutTitle: 'Afastar' }).addTo(map);
    L.control.scale({ position: 'bottomleft', imperial: false, maxWidth: 120 }).addTo(map);

    [['base', 210], ['munis', 220], ['halo', 390], ['roads', 400], ['labels', 600]].forEach(([n, z]) => {
      map.createPane(n).style.zIndex = z;
    });
    map.getPane('labels').style.pointerEvents = 'none';
    rBase = L.canvas({ pane: 'base', padding: 0.4 });
    rMunis = L.canvas({ pane: 'munis', padding: 0.4 });
    rHalo = L.canvas({ pane: 'halo', padding: 0.4 });
    rRoads = L.canvas({ pane: 'roads', padding: 0.4, tolerance: 6 });

    ufGroup = L.layerGroup().addTo(map);
    munisGroup = L.layerGroup();
    haloGroup = L.layerGroup().addTo(map);
    labels = new LabelLayer().addTo(map);

    buildUFs();
    map.setView([-24.6, -51.4], 7);
    map.on('zoomend', onZoom);
    map.on('mousemove', (e) => { lastMouse = e.originalEvent; if (hoverSeg) moveTip(e.originalEvent); });
    map.on('click', () => { if (mode === 'view' && Date.now() > suppressClick) EQP.emit('map-blank-click'); });
    setupPaintPointer();
    applyBasemap();
    onZoom();
    return map;
  }

  function buildUFs() {
    ufGroup.clearLayers();
    if (!EQP.ufs) return;
    const c = C();
    const active = new Set(EQP.Data.activeStates().map((s) => s.uf));
    const tiles = EQP.Store.settings.basemap !== 'offline';
    Object.entries(EQP.ufs.ufs).forEach(([uf, d]) => {
      const rings = d.aneis.map((e) => U.decodePolyline(e, EQP.ufs.precisao));
      const on = active.has(uf);
      L.polygon(rings.map((r) => [r]), {
        renderer: rBase, interactive: false,
        color: on ? c.ufLineActive : c.ufLine, weight: on ? 1.4 : 1,
        fillColor: on ? c.ufFillActive : c.ufFill, fillOpacity: tiles ? 0 : 1,
      }).addTo(ufGroup);
      if (!tiles || !on) {
        L.marker(d.rotulo, {
          pane: 'labels', interactive: false, keyboard: false,
          icon: L.divIcon({ className: 'uf-label' + (on ? ' on' : ''), html: `<span>${uf}</span>`, iconSize: null }),
        }).addTo(ufGroup);
      }
    });
    [['PARAGUAI', -24.1, -55.9], ['ARGENTINA', -26.9, -54.6], ['OCEANO ATLÂNTICO', -26.4, -47.3]].forEach(([t, la, lo]) => {
      L.marker([la, lo], { pane: 'labels', interactive: false, icon: L.divIcon({ className: 'country-label', html: `<span>${t}</span>`, iconSize: null }) }).addTo(ufGroup);
    });
  }

  function buildBase() {
    // divisas municipais (carregadas sob demanda, depois do mapa pronto)
    munisGroup.clearLayers();
    const c = C();
    EQP.Data.activeStates().forEach((st) => {
      const b = EQP.bases[st.uf];
      if (!b) return;
      const lines = b.divisas.map((e) => U.decodePolyline(e, 4));
      L.polyline(lines, { renderer: rMunis, interactive: false, color: c.munLine, weight: 1 }).addTo(munisGroup);
    });
    buildLabels();
    onZoom();
  }

  function loadBases() {
    EQP.Data.activeStates().forEach((st) => {
      if (EQP.bases[st.uf]) return;
      EQP.loadScript(st.info.base).then(buildBase).catch((e) => console.warn(e.message));
    });
    buildBase();
  }

  function rebuild() {
    if (!map) return;
    rRoads._container && (rRoads._container.style.visibility = 'hidden');
    segLayers.forEach((l) => l.remove());
    segLayers.clear();
    const showOff = EQP.Store.settings.showUnmonitored;
    // ordem: não marcados primeiro, marcados por cima
    const top = (id) => (overlay ? ovCount(id) : (EQP.Store.isMarked(id) ? 1 : 0));
    const segs = [...EQP.Data.segs.values()].sort((a, b) => top(a.id) - top(b.id));
    for (const s of segs) {
      const l = L.polyline(s.latlngs, Object.assign({ renderer: rRoads, smoothFactor: 1.2, bubblingMouseEvents: false }, styleFor(s)));
      l._segId = s.id;
      l.on('mouseover', onSegOver).on('mouseout', onSegOut).on('click', onSegClick);
      if (isVisibleSeg(s.id, showOff)) l.addTo(map);
      segLayers.set(s.id, l);
    }
    rRoads._container && (rRoads._container.style.visibility = '');
    buildLabels();
    buildUFs();
    if (selectedRoad && !EQP.Data.road(selectedRoad)) clearSelection();
    else if (selectedRoad) drawHalo();
  }

  function refreshVisibility() {
    const showOff = EQP.Store.settings.showUnmonitored;
    segLayers.forEach((l, id) => {
      const vis = isVisibleSeg(id, showOff);
      if (vis && !l._map) l.addTo(map); else if (!vis && l._map) l.remove();
    });
    buildLabels();
  }

  /* ---------------------------------------------------------------- rótulos: cidades + placas
     Uma única camada DOM com anti-colisão: a cada movimento do mapa os rótulos
     são posicionados em ordem de prioridade e quem sobrepõe um já posto é
     omitido. Afastado: capitais, grandes cidades e placas federais. Ao
     aproximar: cidades menores e placas estaduais. */
  const measure = document.createElement('canvas').getContext('2d');
  const widths = new Map();
  function textW(t, font) {
    const k = font + '|' + t; let w = widths.get(k);
    if (w == null) { measure.font = font; w = Math.ceil(measure.measureText(t).width); widths.set(k, w); }
    return w;
  }
  // zoom mínimo por faixa de população (tier 0 = capitais / > 400 mil)
  const CITY_MINZ = [4.5, 6, 7, 7.8, 8.6, 9.2];
  function cityTier(c) {
    if (c.tier != null) return c.tier;
    const p = c.pop || 0;
    return c.capital || p >= 400000 ? 0 : p >= 150000 ? 1 : p >= 60000 ? 2 : p >= 25000 ? 3 : p >= 10000 ? 4 : 5;
  }

  const LabelLayer = L.Layer.extend({
    initialize() { this._items = []; },
    onAdd(m) {
      this._el = L.DomUtil.create('div', 'label-layer', m.getPane('labels'));
      this._el.addEventListener('click', (e) => {
        const t = e.target.closest('[data-road]');
        if (t && mode === 'view') EQP.emit('road-selected', { roadId: t.dataset.road, fit: false });
      });
      m.on('zoomstart', this._hide, this);
      m.on('moveend', this.update, this);
      this.update();
    },
    onRemove(m) { m.off('zoomstart', this._hide, this); m.off('moveend', this.update, this); this._el.remove(); },
    _hide() { if (this._el) this._el.style.visibility = 'hidden'; },
    setItems(items) { this._items = items.sort((a, b) => b.pri - a.pri); this.update(); },
    update() {
      if (!this._map || !this._el) return;
      const m = this._map, z = m.getZoom(), bounds = m.getBounds().pad(0.08);
      const CELL = 96, grid = new Map(), out = [], roadPts = new Map();
      const cells = (b, fn) => {
        for (let i = Math.floor(b[0] / CELL); i <= Math.floor(b[2] / CELL); i++)
          for (let j = Math.floor(b[1] / CELL); j <= Math.floor(b[3] / CELL); j++) if (fn(i * 100003 + j) === true) return true;
        return false;
      };
      const collides = (b) => cells(b, (k) => { const a = grid.get(k); return !!(a && a.some((r) => b[0] < r[2] && b[2] > r[0] && b[1] < r[3] && b[3] > r[1])); });
      const place = (b) => cells(b, (k) => { (grid.get(k) || grid.set(k, []).get(k)).push(b); });
      for (const it of this._items) {
        if (z < it.minZoom || !bounds.contains(it.ll)) continue;
        const p = m.latLngToLayerPoint(it.ll);
        const b = it.kind === 'city' ? [p.x - 6, p.y - 9, p.x + 10 + it.w, p.y + 9] : [p.x - it.w / 2 - 3, p.y - 10, p.x + it.w / 2 + 3, p.y + 10];
        if (it.kind === 'shield') {
          const prev = roadPts.get(it.road);
          if (prev && prev.some((q) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y) < 220)) continue;
        }
        if (collides(b)) continue;
        place(b);
        if (it.kind === 'shield') (roadPts.get(it.road) || roadPts.set(it.road, []).get(it.road)).push(p);
        out.push(`<div class="lb ${it.cls}" style="transform:translate(${Math.round(p.x)}px,${Math.round(p.y)}px)"${it.road ? ` data-road="${it.road}"` : ''}>${it.html}</div>`);
      }
      this._el.innerHTML = out.join('');
      this._el.style.visibility = '';
    },
  });

  function buildLabels() {
    if (!labels) return;
    const S = EQP.Store.settings, items = [];
    if (S.cities) {
      EQP.Data.activeStates().forEach((st) => {
        const pack = EQP.packs[st.uf];
        (pack && pack.cidades || []).forEach((c) => {
          const t = cityTier(c);
          const font = t <= 1 ? '750 13px Segoe UI' : t <= 3 ? '650 12px Segoe UI' : '600 11px Segoe UI';
          items.push({ kind: 'city', ll: L.latLng(c.lat, c.lon), minZoom: CITY_MINZ[t], pri: 100 - t * 15 + Math.min(9, Math.log10((c.pop || 0) + 1)),
            w: textW(c.nome, font), cls: `city t${t}`, html: `<i></i><span>${U.esc(c.nome)}</span>` });
        });
      });
    }
    if (S.shields) {
      const showOff = S.showUnmonitored;
      EQP.Data.roadList().forEach((r) => {
        if (!showOff && !EQP.Data.isMonitored(r.id)) return;
        const segs = r.segIds.map((id) => EQP.Data.seg(id)).filter(Boolean);
        if (!segs.length) return;
        const fed = r.tipo === 'federal';
        const [pre, num] = r.nome.split('-');
        const html = `<span class="shield ${fed ? 'br' : 'est'}" title="${U.esc(r.nome)}"><small>${U.esc(pre)}</small>${U.esc(num || '')}</span>`;
        const w = Math.max(22, textW(num || r.nome, '800 8.5px Segoe UI') + 8);
        const base = fed ? 5.5 : 8, step = fed ? 70 : 45;
        const total = segs.reduce((a, sg) => a + sg.km, 0);
        // posições candidatas: o meio da rodovia primeiro, depois a cada "step" km
        const marks = [{ at: total / 2, mz: base, pri: fed ? 82 : 52 }];
        for (let k = step / 2; k < total; k += step) if (Math.abs(k - total / 2) > step / 2) marks.push({ at: k, mz: base + (fed ? 1.5 : 1.5), pri: fed ? 70 : 40 });
        const off = EQP.Data.isMonitored(r.id) ? '' : ' off';
        marks.forEach((mk) => {
          let acc = 0;
          for (const sg of segs) {
            if (acc + sg.km >= mk.at) {
              const ll = sg.latlngs[Math.floor(sg.latlngs.length / 2)];
              items.push({ kind: 'shield', road: r.id, ll: L.latLng(ll[0], ll[1]), minZoom: mk.mz, pri: mk.pri, w, cls: 'shield-wrap' + off, html });
              break;
            }
            acc += sg.km;
          }
        });
      });
    }
    labels.setItems(items);
  }
  const buildShields = buildLabels;

  function onZoom() {
    const z = map.getZoom(), el = map.getContainer();
    el.classList.toggle('zge6', z >= 6);
    el.classList.toggle('zge7', z >= 7);
    el.classList.toggle('zge8', z >= 8);
    el.classList.toggle('zge9', z >= 9);
    el.classList.toggle('zge10', z >= 10);
    const S = EQP.Store.settings;
    toggleLayer(munisGroup, S.munis && z >= 7.5);
    restyle();
    if (selectedRoad) drawHalo();
  }
  function toggleLayer(g, on) { if (on && !map.hasLayer(g)) g.addTo(map); else if (!on && map.hasLayer(g)) map.removeLayer(g); }

  /* ---------------------------------------------------------------- mapa base online */
  function applyBasemap() {
    const bm = EQP.Store.settings.basemap;
    if (tileLayer) { map.removeLayer(tileLayer); tileLayer = null; }
    const light = document.documentElement.getAttribute('data-theme') === 'light';
    if (bm === 'carto') {
      tileLayer = L.tileLayer(`https://{s}.basemaps.cartocdn.com/${light ? 'light_all' : 'dark_all'}/{z}/{x}/{y}{r}.png`, {
        subdomains: 'abcd', maxZoom: 19, crossOrigin: true,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
      });
    } else if (bm === 'osm') {
      tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, crossOrigin: true,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      });
    }
    if (tileLayer) {
      tileLayer.on('tileerror', U.debounce(() => EQP.emit('toast', { kind: 'warn', title: 'Mapa online indisponível', text: 'Sem internet? O mapa offline continua funcionando.' }), 800));
      tileLayer.addTo(map);
    }
    map.getContainer().classList.toggle('has-tiles', !!tileLayer);
    buildUFs();
    updateAttribution();
  }
  function updateAttribution() {
    const a = map.attributionControl;
    const txt = ['Dados: DNIT/SNV · IBGE · &copy; OpenStreetMap', 'Dados: DNIT/SNV · IBGE'];
    txt.forEach((t) => a.removeAttribution(t));
    a.addAttribution([...EQP.Data.segs.values()].some((s) => s.origem === 'osm') ? txt[0] : txt[1]);
  }

  /* ---------------------------------------------------------------- dica (tooltip) */
  const tip = () => document.getElementById('tip');
  function tipHTML(seg) {
    const roads = EQP.Data.roadsOfSeg(seg.id);
    const main = roads.find((r) => r.id === selectedRoad) || roads[0];
    const others = roads.filter((r) => r !== main).map((r) => r.nome);
    const marked = overlay ? 0 : EQP.Store.markedAt(seg.id);
    const kmTxt = seg.origem === 'osm' ? `~km ${U.km(seg.kmInicio)}–${U.km(seg.kmFim)}` : `km ${seg.kmInicio}–${seg.kmFim}`;
    let hint = '';
    if (mode === 'paint') hint = `<div class="tip-hint">${marked ? 'Clique para desmarcar' : 'Clique ou arraste para marcar'}</div>`;
    if (mode === 'range') hint = `<div class="tip-hint">${range && range.start != null ? 'Clique no trecho final' : 'Clique no trecho inicial'}</div>`;
    return `<div class="tip-title"><b>${U.esc(main ? main.nome : '')}</b><span>${kmTxt}</span></div>
      <div class="tip-sub">${U.esc(seg.municipios.slice(0, 2).join(' · '))} · ${U.km(seg.km)} km</div>
      ${others.length ? `<div class="tip-sub">Coincide com ${U.esc(others.join(', '))}</div>` : ''}
      ${overlay ? overlayTip(seg) : `<div class="tip-status ${marked ? 'ok' : ''}">${marked ? '✓ Percorrido · ' + U.date(marked) : (EQP.Data.isSegMonitored(seg.id) ? 'Ainda não percorrido' : 'Rodovia não monitorada')}</div>`}${hint}`;
  }
  function overlayTip(seg) {
    const names = overlay.names(seg.id);
    if (overlay.kind === 'friend') return `<div class="tip-status ${names.length ? 'ok' : ''}">${names.length ? '✓ ' + U.esc(overlay.label) + ' passou aqui' + (names[0] ? ' · ' + U.esc(names[0]) : '') : U.esc(overlay.label) + ' ainda não passou aqui'}</div>`;
    return names.length
      ? `<div class="tip-status ok">Já passaram aqui (${names.length}): ${U.esc(names.slice(0, 6).join(', '))}${names.length > 6 ? '…' : ''}</div>`
      : '<div class="tip-status">Ninguém da turma passou aqui ainda</div>';
  }
  function setOverlay(o) {
    overlay = o || null;
    if (overlay && mode !== 'view') setMode('view');
    rebuild();
    EQP.emit('overlay-changed', overlay);
  }
  function showTip(seg, ev) { const t = tip(); t.innerHTML = tipHTML(seg); t.hidden = false; moveTip(ev); }
  function moveTip(ev) {
    const t = tip(); if (t.hidden || !ev) return;
    const pad = 16, w = t.offsetWidth, h = t.offsetHeight;
    let x = ev.clientX + pad, y = ev.clientY + pad;
    if (x + w > innerWidth - 8) x = ev.clientX - w - pad;
    if (y + h > innerHeight - 8) y = ev.clientY - h - pad;
    t.style.transform = `translate(${x}px, ${y}px)`;
  }
  function hideTip() { tip().hidden = true; }

  /* ---------------------------------------------------------------- eventos dos trechos */
  function onSegOver(e) {
    const id = e.target._segId;
    const prev = hoverSeg; hoverSeg = id;
    if (mode === 'range' && range && range.start != null) updateRangePreview(id);
    restyle(prev ? [prev, id] : [id]);
    showTip(EQP.Data.seg(id), e.originalEvent);
  }
  function onSegOut(e) {
    const id = e.target._segId;
    if (hoverSeg === id) { hoverSeg = null; restyle([id]); hideTip(); }
  }
  function onSegClick(e) {
    const seg = EQP.Data.seg(e.target._segId);
    if (!seg || Date.now() < suppressClick) return;
    if (mode === 'paint') return;   // tratado pelos eventos de ponteiro
    if (mode === 'range') { rangeClick(seg); return; }
    const roads = seg.rodovias;
    let rid = roads.includes(selectedRoad) ? selectedRoad : null;
    if (!rid) {
      const sorted = roads.map((r) => EQP.Data.road(r)).filter(Boolean)
        .sort((a, b) => (EQP.Data.isMonitored(b.id) - EQP.Data.isMonitored(a.id)));
      rid = sorted.length ? sorted[0].id : roads[0];
    }
    EQP.emit('road-selected', { roadId: rid, segId: seg.id, fit: false });
  }

  /* ---------------------------------------------------------------- seleção de rodovia */
  function selectRoad(roadId, { fit = false } = {}) {
    selectedRoad = roadId;
    drawHalo();
    restyle();
    if (fit) fitRoad(roadId);
  }
  function clearSelection() { selectedRoad = null; haloGroup.clearLayers(); restyle(); }
  function drawHalo() {
    haloGroup.clearLayers();
    const r = EQP.Data.road(selectedRoad); if (!r) return;
    const lines = r.segIds.map((id) => EQP.Data.seg(id).latlngs);
    L.polyline(lines, { renderer: rHalo, interactive: false, color: C().halo, weight: baseWeight() + 6, opacity: 0.3, lineCap: 'round', lineJoin: 'round' }).addTo(haloGroup);
  }
  function fitRoad(roadId) {
    const r = EQP.Data.road(roadId); if (!r) return;
    const b = L.latLngBounds([]);
    r.segIds.forEach((id) => EQP.Data.seg(id).latlngs.forEach((p) => b.extend(p)));
    if (b.isValid()) map.flyToBounds(b, Object.assign({ duration: 0.6, maxZoom: 10 }, padding()));
  }
  function padding() {
    const panel = document.getElementById('panel');
    const desktop = innerWidth > 860;
    const pw = desktop && panel && !panel.classList.contains('collapsed') ? panel.offsetWidth + 24 : 16;
    const ph = !desktop && panel ? Math.min(panel.offsetHeight, innerHeight * 0.45) + 16 : 16;
    return { paddingTopLeft: [24, 90], paddingBottomRight: [pw, ph + 70] };
  }
  function fitActive() {
    const ufs = EQP.Data.activeStates().map((s) => s.uf);
    map.fitBounds(EQP.Data.bounds(ufs), Object.assign({ animate: true }, padding()));
  }

  /* ---------------------------------------------------------------- modo "Já Passei Aqui" */
  function hitTest(cp) {
    const lp = map.containerPointToLayerPoint(cp);
    // entre os trechos sob o cursor, escolhe o mais próximo (monitorados têm prioridade)
    let best = null, bestScore = Infinity;
    for (const l of segLayers.values()) {
      if (!l._map || !l._pxBounds || !l._containsPoint(lp)) continue;
      const s = EQP.Data.seg(l._segId);
      const cl = l.closestLayerPoint(lp);
      const score = (cl ? cl.distance : 0) + (EQP.Data.isSegMonitored(s.id) ? 0 : 1000);
      if (score < bestScore) { bestScore = score; best = s; }
    }
    return best;
  }
  function paintSeg(seg) {
    if (!seg || EQP.Store.isMarked(seg.id) === painting.value) return;
    EQP.Actions.mark([seg.id], painting.value, { source: 'paint' });
  }
  function setupPaintPointer() {
    const el = map.getContainer();
    el.addEventListener('pointerdown', (e) => {
      if (mode !== 'paint' || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.target.closest && e.target.closest('.leaflet-control, .shield-wrap')) return;
      const cp = map.mouseEventToContainerPoint(e);
      const seg = hitTest(cp);
      if (!seg) return;   // fora das rodovias: deixa arrastar o mapa normalmente
      e.preventDefault(); e.stopPropagation();
      map.dragging.disable();
      painting = { value: !EQP.Store.isMarked(seg.id), lastPoint: cp };
      EQP.Store.beginGroup();
      paintSeg(seg);
      el.classList.add('painting');
    }, true);
    const move = (e) => {
      if (!painting) return;
      const cp = map.mouseEventToContainerPoint(e);
      // interpola o movimento para não "pular" trechos com o mouse rápido
      const a = painting.lastPoint, d = a.distanceTo(cp), steps = Math.max(1, Math.ceil(d / 6));
      for (let i = 1; i <= steps; i++) paintSeg(hitTest(a.add(cp.subtract(a).multiplyBy(i / steps))));
      painting.lastPoint = cp;
      if (hoverSeg) moveTip(e);
    };
    const up = () => {
      if (!painting) return;
      painting = null;
      EQP.Store.endGroup();
      map.dragging.enable();
      suppressClick = Date.now() + 350;
      el.classList.remove('painting');
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  }

  function setMode(m) {
    if (mode === 'range' && m !== 'range') { range = null; }
    mode = m;
    const el = map.getContainer();
    el.classList.toggle('paint-mode', m === 'paint');
    el.classList.toggle('range-mode', m === 'range');
    restyle();
    EQP.emit('mode-changed', m);
  }

  /* ---------------------------------------------------------------- adicionar/remover trecho (intervalo) */
  function startRange(roadId, value) {
    range = { roadId, value, start: null, preview: new Set() };
    if (selectedRoad !== roadId) selectRoad(roadId);
    setMode('range');
  }
  function cancelRange() { if (mode === 'range') { range = null; setMode('view'); } }
  function rangeClick(seg) {
    const r = EQP.Data.road(range.roadId);
    const idx = r.segIds.indexOf(seg.id);
    if (idx < 0) { EQP.emit('toast', { kind: 'warn', title: 'Trecho de outra rodovia', text: `Escolha um trecho da ${r.nome}.` }); return; }
    if (range.start == null) {
      range.start = idx; range.preview = new Set([seg.id]); restyle();
      EQP.emit('range-preview', range.preview);
      EQP.emit('range-progress', { step: 2, roadId: r.id });
      return;
    }
    const a = Math.min(range.start, idx), b = Math.max(range.start, idx);
    const ids = r.segIds.slice(a, b + 1);
    const value = range.value;
    range = null; setMode('view');
    EQP.Actions.mark(ids, value, { source: 'range' });
    EQP.emit('range-done', { roadId: r.id, ids, value });
  }
  function updateRangePreview(hoverId) {
    const r = EQP.Data.road(range.roadId);
    const idx = r.segIds.indexOf(hoverId);
    const prev = range.preview;
    range.preview = new Set(idx < 0 ? [r.segIds[range.start]] : r.segIds.slice(Math.min(range.start, idx), Math.max(range.start, idx) + 1));
    restyle([...new Set([...prev, ...range.preview])]);
    EQP.emit('range-preview', range.preview);
  }
  /** usado pela barra linear do painel */
  function rangePick(segId) { const s = EQP.Data.seg(segId); if (s && mode === 'range') rangeClick(s); }
  function rangeHover(segId) { if (mode === 'range' && range && range.start != null) updateRangePreview(segId); }

  function flyToSeg(segId) {
    const s = EQP.Data.seg(segId); if (!s) return;
    map.flyToBounds(L.latLngBounds(s.latlngs), Object.assign({ maxZoom: 11, duration: 0.5 }, padding()));
    const l = segLayers.get(segId);
    if (l) { hoverSeg = segId; restyle([segId]); setTimeout(() => { if (hoverSeg === segId) { hoverSeg = null; restyle([segId]); } }, 1600); }
  }

  function setTheme() {
    restyle(); buildUFs(); buildBase();
    if (selectedRoad) drawHalo();
    if (EQP.Store.settings.basemap === 'carto') applyBasemap();
  }

  EQP.Map = {
    init, rebuild, restyle, refreshVisibility, buildShields, buildLabels, loadBases, buildBase, applyBasemap, updateAttribution,
    selectRoad, clearSelection, fitRoad, fitActive, flyToSeg, setMode, startRange, cancelRange, rangePick, rangeHover,
    setTheme, onZoom, setOverlay, groupColor, GROUP_STEPS,
    get overlay() { return overlay; },
    get mode() { return mode; },
    get range() { return range; },
    get selected() { return selectedRoad; },
    get leaflet() { return map; },
    palette: C,
  };
})(window.EQP);
