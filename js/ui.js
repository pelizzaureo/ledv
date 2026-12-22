/* =====================================================================
   INTERFACE — painel lateral, telas (Dashboard, Estatísticas, Conquistas,
   Meu Progresso, Exportar), toasts, modais e ações do usuário.
   Renderização sob demanda: só a tela visível é redesenhada.
   ===================================================================== */
(function (EQP) {
  'use strict';
  const U = EQP.util, $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const ic = U.icon;

  let stats = null, ach = null;
  let view = 'map';
  let roadFilter = { scope: 'monitored', kind: '', uf: '', limit: 60 };
  let panelRoad = null;          // rodovia aberta no painel (independe do destaque no mapa)
  let statsLimit = 100;
  let shareFmt = 'story';
  let statsSort = { key: 'pct', dir: -1 };
  const dirty = new Set(['dashboard', 'stats', 'achievements', 'progress', 'export', 'turma']);

  /* ================================================================ AÇÕES */
  const Actions = EQP.Actions = {
    mark(ids, value, { source } = {}) {
      const changed = EQP.Store.setMarks(ids, value);
      if (value && changed.length) {
        // ao marcar trecho de rodovia não monitorada, ela passa a ser monitorada
        const auto = new Set();
        changed.forEach((id) => {
          if (EQP.Data.isSegMonitored(id)) return;
          EQP.Data.roadsOfSeg(id).forEach((r) => auto.add(r));
        });
        auto.forEach((r) => EQP.Data.setMonitored(r.id, true));
        if (auto.size) {
          EQP.Map.refreshVisibility();
          toast({ kind: 'info', title: 'Rodovia adicionada ao monitoramento', text: [...auto].map((r) => r.nome).join(', ') + ' agora conta na sua cobertura.' });
        }
      }
      return changed;
    },
    markRoad(roadId, value) {
      const r = EQP.Data.road(roadId); if (!r) return;
      const ch = Actions.mark(r.segIds, value, { source: 'road' });
      if (ch.length) toast({ kind: value ? 'ok' : 'info', title: value ? `${r.nome} marcada como completa` : `${r.nome} limpa`, text: `${ch.length} trecho(s) ${value ? 'marcados' : 'desmarcados'}.`, undo: true });
    },
  };

  /* ================================================================ REFRESH */
  const refresh = U.rafThrottle(() => {
    stats = EQP.Stats.compute();
    ach = EQP.Stats.evaluate(stats);
    renderHud();
    renderPanel();
    dirty.add('dashboard'); dirty.add('stats'); dirty.add('achievements'); dirty.add('progress'); dirty.add('export'); dirty.add('turma');
    renderView(view);
  });

  function renderView(v) {
    if (!stats) return;
    if (!dirty.has(v)) return;
    dirty.delete(v);
    ({ dashboard: renderDashboard, stats: renderStats, achievements: renderAchievements, progress: renderProgress, export: renderExport, turma: () => EQP.Turma && EQP.Turma.render() }[v] || (() => {}))();
  }

  /* ================================================================ HELPERS */
  function ringSVG(pct, size = 120, stroke = 12, cls = '') {
    const r = (size - stroke) / 2, c = 2 * Math.PI * r, off = c * (1 - U.clamp(pct, 0, 100) / 100);
    return `<svg class="ring ${cls}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-track" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-val" stroke-width="${stroke}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
  }
  function shield(nome, size = '') {
    const [pre, num] = nome.split('-');
    return `<span class="shield ${/^BR/.test(nome) ? 'br' : 'est'} ${size}"><small>${U.esc(pre)}</small>${U.esc(num || '')}</span>`;
  }
  const UF_ORDER = (uf) => ['PR', 'SC', 'RS'].indexOf(uf) + 1 || 9;
  function ufTag(road) { return EQP.Data.activeStates().length > 1 ? ` <span class="uf-mini">${road.estado}</span>` : ''; }
  function bar(pct, cls = '') { return `<span class="pbar ${cls}"><i style="width:${U.clamp(pct, 0, 100).toFixed(2)}%"></i></span>`; }
  function roadStat(id) { return stats.perRoad.find((p) => p.id === id); }

  /* ================================================================ TOASTS */
  function toast({ kind = 'info', title, text = '', undo = false, ms = 4200, html }) {
    const el = U.html(`<div class="toast ${kind}" role="status">
      <div class="toast-ic">${kind === 'ok' ? ic('check') : kind === 'warn' || kind === 'err' ? ic('info') : ic('info')}</div>
      <div class="toast-body"><b>${U.esc(title || '')}</b>${text ? `<span>${U.esc(text)}</span>` : ''}${html || ''}</div>
      ${undo ? `<button class="btn btn-ghost sm" data-undo>${ic('undo')}<span>Desfazer</span></button>` : ''}
      <button class="toast-x" aria-label="Fechar">${ic('x')}</button></div>`);
    const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 260); };
    el.querySelector('.toast-x').onclick = close;
    const ub = el.querySelector('[data-undo]'); if (ub) ub.onclick = () => { EQP.Store.undo(); close(); };
    $('#toasts').appendChild(el);
    setTimeout(close, ms);
  }
  function achToast(a) {
    const el = U.html(`<div class="ach-toast tier-${a.tier}" role="status">
      <div class="ach-toast-badge"><span>${a.icon}</span></div>
      <div class="ach-toast-body"><small>Conquista desbloqueada · ${EQP.Stats.TIERS[a.tier].label} · ${a.pts} G</small><b>${U.esc(a.title)}</b><span>${U.esc(a.desc)}</span></div></div>`);
    $('#toasts').appendChild(el);
    el.onclick = () => go('achievements');
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, 5600);
    const b = $('#achBadge'); b.hidden = false; b.textContent = '!';
  }
  function achToastMulti(list) {
    const order = ['bronze', 'prata', 'ouro', 'platina'];
    const top = list.slice().sort((a, b) => order.indexOf(b.tier) - order.indexOf(a.tier))[0];
    const pts = list.reduce((s, a) => s + a.pts, 0);
    const el = U.html(`<div class="ach-toast tier-${top.tier}" role="status">
      <div class="ach-toast-badge"><span>${list.slice(0, 3).map((a) => a.icon).join('')}</span></div>
      <div class="ach-toast-body"><small>${list.length} conquistas desbloqueadas · +${pts} G</small><b>${U.esc(top.title)} e mais ${list.length - 1}</b><span>${U.esc(list.slice(1, 4).map((a) => a.title).join(' · '))}${list.length > 4 ? '…' : ''}</span></div></div>`);
    el.querySelector('.ach-toast-badge').classList.add('multi');
    $('#toasts').appendChild(el);
    el.onclick = () => go('achievements');
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, 6500);
    const b = $('#achBadge'); b.hidden = false; b.textContent = '!';
  }
  // fila: conquistas aparecem uma de cada vez; muitas de uma vez viram um único aviso
  const achQueue = []; let achTimer = null, achBusy = false;
  function pumpAch() {
    achTimer = null;
    if (achBusy || !achQueue.length) return;
    achBusy = true;
    if (achQueue.length > 3) achToastMulti(achQueue.splice(0));
    else achToast(achQueue.shift());
    setTimeout(() => { achBusy = false; pumpAch(); }, 2400);
  }
  EQP.on('achievement', (a) => { achQueue.push(a); if (!achTimer) achTimer = setTimeout(pumpAch, 250); });
  EQP.on('toast', (t) => toast(t));

  /* ================================================================ MODAL */
  function modal(html, { onMount, wide } = {}) {
    const bd = $('#modal'), box = $('#modalBox');
    box.className = 'modal card' + (wide ? ' wide' : '');
    box.innerHTML = html;
    bd.hidden = false;
    const close = () => { bd.hidden = true; box.innerHTML = ''; };
    bd.onclick = (e) => { if (e.target === bd) close(); };
    $$('[data-close]', box).forEach((b) => (b.onclick = close));
    if (onMount) onMount(box, close);
    const f = box.querySelector('input, button:not([data-close])'); if (f) setTimeout(() => f.focus(), 30);
    return close;
  }
  function confirmBox({ title, text, ok = 'Confirmar', danger = false }) {
    return new Promise((resolve) => {
      modal(`<h3>${U.esc(title)}</h3><p class="muted">${text}</p>
        <div class="row gap end"><button class="btn btn-ghost" data-close>Cancelar</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="mOk">${U.esc(ok)}</button></div>`,
      { onMount: (box, close) => { $('#mOk', box).onclick = () => { close(); resolve(true); }; $$('[data-close]', box).forEach((b) => b.addEventListener('click', () => resolve(false))); } });
    });
  }

  /* ================================================================ HUD */
  function renderHud() {
    $('#hudRing').innerHTML = ringSVG(stats.pct, 52, 7) + `<b>${U.pct(stats.pct, 0)}</b>`;
    $('#hudKm').textContent = U.km(stats.done);
    $('#hudTotal').textContent = U.km(stats.total);
    $('#hudSub').textContent = `Cobertura ${U.pct(stats.pct)} · ${stats.roadsCompleted}/${stats.roadsCount} rodovias completas`;
    const sts = EQP.Data.activeStates();
    $('#brandSub').textContent = sts.length ? sts.map((s) => s.nome).join(' · ') + ` · ${U.km(stats.total)} km monitorados` : 'Nenhum estado ativo';
  }

  /* ================================================================ PAINEL */
  function renderPanel() {
    const body = $('#panelBody');
    const rid = panelRoad;
    if (rid && EQP.Data.road(rid)) renderRoadDetail(body, rid);
    else renderRoadList(body);
  }

  function renderRoadList(body) {
    const q = '';
    const list = stats.perRoad
      .filter((p) => (roadFilter.scope === 'all' || p.monitored))
      .filter((p) => !roadFilter.kind || p.road.tipo === roadFilter.kind)
      .filter((p) => !roadFilter.uf || p.road.estado === roadFilter.uf)
      .sort((a, b) => (a.road.tipo !== b.road.tipo ? (a.road.tipo === 'federal' ? -1 : 1)
        : (a.road.nome.split('-')[0].localeCompare(b.road.nome.split('-')[0]) || parseInt(a.road.nome.split('-')[1], 10) - parseInt(b.road.nome.split('-')[1], 10) || UF_ORDER(a.road.estado) - UF_ORDER(b.road.estado))));
    const hint = stats.trechos === 0 ? `<div class="hint-card">
        <div class="hint-ic">${ic('brush')}</div>
        <div><b>Comece por aqui</b><span>Ative <em>Já Passei Aqui</em> e clique ou arraste sobre as estradas por onde você já passou. Elas ficam verdes e a cobertura é calculada na hora.</span></div></div>` : '';
    const hasOsm = stats.perRoad.some((p) => p.road.origem === 'osm');
    body.innerHTML = `
      <div class="panel-head"><h2>Rodovias</h2><span class="muted small">${list.length} de ${stats.perRoad.length}</span></div>
      ${hint}
      <div class="chips">
        <button class="chip ${roadFilter.scope === 'monitored' ? 'on' : ''}" data-scope="monitored">Monitoradas</button>
        <button class="chip ${roadFilter.scope === 'all' ? 'on' : ''}" data-scope="all">Todas</button>
        <span class="chip-sep"></span>
        <button class="chip ${roadFilter.kind === 'federal' ? 'on' : ''}" data-kind="federal">Federais</button>
        <button class="chip ${roadFilter.kind === 'estadual' ? 'on' : ''}" data-kind="estadual">Estaduais</button>
        ${EQP.Data.activeStates().length > 1 ? `<span class="chip-sep"></span>${EQP.Data.activeStates().map((st) => `<button class="chip ${roadFilter.uf === st.uf ? 'on' : ''}" data-uf="${st.uf}">${st.uf}</button>`).join('')}` : ''}
      </div>
      <ul class="road-list">${list.slice(0, roadFilter.limit).map((p) => `
        <li><button class="road-item ${p.complete ? 'complete' : ''} ${p.monitored ? '' : 'off'}" data-road="${p.id}">
          ${shield(p.road.nome)}
          <span class="ri-main"><span class="ri-top"><b>${U.esc(p.road.nome)}${ufTag(p.road)}</b><span class="ri-pct">${p.complete ? '✓ ' : ''}${U.pct(p.pct, 0)}</span></span>
          <span class="ri-desc">${U.esc(p.road.descricao)}</span>
          ${bar(p.pct)}<span class="ri-km">${U.km(p.done)} / ${U.km(p.total)} km${p.monitored ? '' : ' · não monitorada'}</span></span>
        </button></li>`).join('')}</ul>
      ${list.length > roadFilter.limit ? `<button class="btn btn-ghost more-btn" id="moreRoads">Mostrar mais ${Math.min(60, list.length - roadFilter.limit)} de ${list.length - roadFilter.limit} restantes</button>` : ''}
      ${false && !hasOsm ? `<button class="hint-card link" data-goto="export"><div class="hint-ic">${ic('globe')}</div><div><b>Incluir rodovias estaduais</b><span>Baixe PR-445, PR-317, PR-323 e outras do OpenStreetMap (uma vez, depois funciona offline).</span></div></button>` : ''}`;
    $$('[data-scope]', body).forEach((b) => (b.onclick = () => { roadFilter.scope = b.dataset.scope; renderPanel(); }));
    $$('[data-kind]', body).forEach((b) => (b.onclick = () => { roadFilter.kind = roadFilter.kind === b.dataset.kind ? '' : b.dataset.kind; roadFilter.limit = 60; renderPanel(); }));
    $$('[data-uf]', body).forEach((b) => (b.onclick = () => { roadFilter.uf = roadFilter.uf === b.dataset.uf ? '' : b.dataset.uf; roadFilter.limit = 60; renderPanel(); }));
    const more = $('#moreRoads', body); if (more) more.onclick = () => { roadFilter.limit += 60; renderPanel(); };
    $$('[data-road]', body).forEach((b) => (b.onclick = () => selectRoad(b.dataset.road, { fit: true })));
    bindGoto(body);
  }

  function renderRoadDetail(body, rid) {
    const r = EQP.Data.road(rid), p = roadStat(rid);
    const st = EQP.Data.states.get(r.estado);
    const fonte = r.origem === 'osm' ? 'OpenStreetMap (traçado e km aproximados)' : 'DNIT · SNV (km oficiais)';
    const marks = EQP.Store.marks();
    const segs = r.segIds.map((id) => EQP.Data.seg(id));
    const rangeOn = EQP.Map.mode === 'range';
    body.innerHTML = `
      <div class="panel-head"><button class="link-btn" id="backList">${ic('chev-left')}<span>Rodovias</span></button>
        <span class="row gap-sm">
          <button class="icon-btn sm ${EQP.Map.selected === rid ? 'on' : ''}" id="hlRoadBtn" title="${EQP.Map.selected === rid ? 'Tirar destaque do mapa' : 'Destacar no mapa'}">${ic(EQP.Map.selected === rid ? 'eye' : 'eye-off')}</button>
          <button class="icon-btn sm" id="fitRoadBtn" title="Enquadrar rodovia">${ic('fit')}</button>
          <button class="icon-btn sm" id="closeRoadBtn" title="Fechar e limpar seleção (Esc)">${ic('x')}</button>
        </span></div>
      <div class="rd-hero">
        ${shield(r.nome, 'lg')}
        <div class="rd-title"><h2>${U.esc(r.nome)}</h2>
          <span class="muted small">${U.esc(r.apelido || r.descricao)}</span>
          <span class="tag">${U.esc(st ? st.nome : r.estado)} · ${r.tipo === 'federal' ? 'Federal' : 'Estadual'}</span></div>
      </div>
      <div class="rd-stats">
        <div class="rd-ring">${ringSVG(p.pct, 96, 10, p.complete ? 'gold' : '')}<b>${U.pct(p.pct, 0)}</b></div>
        <dl>
          <div><dt>Estado</dt><dd>${U.esc(st ? st.nome : r.estado)}</dd></div>
          <div><dt>Extensão</dt><dd>${U.km(p.total)} km</dd></div>
          <div><dt>Percorrido</dt><dd class="ok">${U.km(p.done)} km</dd></div>
          <div><dt>Cobertura</dt><dd>${U.pct(p.pct)}</dd></div>
        </dl>
      </div>
      ${p.complete ? `<div class="done-banner">🏁 Rodovia completa em ${U.date(p.last)}</div>` : ''}
      <div class="strip-wrap">
        <div class="strip-legend"><span>${U.esc(r.descricao.split('→')[0] || '')}</span><span>${U.esc((r.descricao.split('→')[1] || '').trim())}</span></div>
        <div class="strip ${rangeOn ? 'range' : ''}" id="strip">${segs.map((s) => `<i data-id="${s.id}" class="${marks[s.id] ? 'done' : ''}" style="flex-grow:${Math.max(1, s.km)}"></i>`).join('')}</div>
        <p class="muted tiny">Clique ou arraste na barra para marcar trechos. Cada bloco é um trecho de ~10 km.</p>
      </div>
      <div class="rd-actions">
        <button class="btn btn-primary" id="markAllBtn" ${p.complete ? 'disabled' : ''}>${ic('flag')}<span>Marcar Rodovia Completa</span></button>
        <button class="btn btn-ghost" id="addRangeBtn">${ic('plus')}<span>Adicionar Trecho</span></button>
        <button class="btn btn-ghost" id="remRangeBtn" ${p.nMarked ? '' : 'disabled'}>${ic('minus')}<span>Remover Trecho</span></button>
        <button class="btn btn-danger-ghost" id="clearBtn" ${p.nMarked ? '' : 'disabled'}>${ic('trash')}<span>Limpar Rodovia</span></button>
      </div>
      <label class="switch-row"><span><b>Monitorar esta rodovia</b><small>Entra no total monitorado e na cobertura geral</small></span>
        <input type="checkbox" class="switch" id="monSwitch" ${p.monitored ? 'checked' : ''}></label>
      <details class="seg-details" ${segs.length <= 12 ? 'open' : ''}>
        <summary>Trechos (${p.nMarked}/${segs.length} marcados)${ic('chev-down')}</summary>
        <ul class="seg-list">${segs.map((s) => {
          const others = s.rodovias.filter((x) => x !== rid).map((x) => (EQP.Data.road(x) || {}).nome).filter(Boolean);
          const kmTxt = s.origem === 'osm' ? `~km ${U.km(s.kmInicio)}–${U.km(s.kmFim)}` : (s.dono === rid ? `km ${s.kmInicio}–${s.kmFim}` : `${(EQP.Data.road(s.dono) || {}).nome || ''} km ${s.kmInicio}–${s.kmFim}`);
          return `<li class="${marks[s.id] ? 'done' : ''}" data-seg="${s.id}">
            <input type="checkbox" ${marks[s.id] ? 'checked' : ''} aria-label="Percorrido">
            <span class="sl-main"><b>${U.esc(kmTxt)}</b><small>${U.esc(s.municipios.slice(0, 2).join(' · '))}${others.length ? ' · coincide com ' + U.esc(others.join(', ')) : ''}</small></span>
            <span class="sl-km">${U.km(s.km)} km</span></li>`;
        }).join('')}</ul>
      </details>
      <p class="muted tiny src">Fonte: ${fonte}</p>`;

    $('#backList', body).onclick = closeRoad;
    $('#closeRoadBtn', body).onclick = closeRoad;
    $('#fitRoadBtn', body).onclick = () => { EQP.Map.selectRoad(rid); EQP.Map.fitRoad(rid); renderPanel(); };
    $('#hlRoadBtn', body).onclick = () => { if (EQP.Map.selected === rid) EQP.Map.clearSelection(); else EQP.Map.selectRoad(rid); renderPanel(); };
    $('#markAllBtn', body).onclick = () => Actions.markRoad(rid, true);
    $('#addRangeBtn', body).onclick = () => startRange(rid, true);
    $('#remRangeBtn', body).onclick = () => startRange(rid, false);
    $('#clearBtn', body).onclick = async () => {
      if (await confirmBox({ title: `Limpar ${r.nome}?`, text: `Todos os ${p.nMarked} trechos marcados desta rodovia serão desmarcados. Você pode desfazer logo em seguida.`, ok: 'Limpar rodovia', danger: true })) Actions.markRoad(rid, false);
    };
    $('#monSwitch', body).onchange = (e) => { EQP.Data.setMonitored(rid, e.target.checked); EQP.Map.refreshVisibility(); EQP.Map.restyle(); refresh(); };
    $$('.seg-list li', body).forEach((li) => {
      const id = li.dataset.seg;
      li.querySelector('input').onchange = (e) => Actions.mark([id], e.target.checked);
      li.onclick = (e) => { if (e.target.tagName !== 'INPUT') EQP.Map.flyToSeg(id); };
    });
    bindStrip($('#strip', body), rid);
  }

  /** barra linear: clique/arraste para marcar (ou escolher intervalo) */
  function bindStrip(el, rid) {
    let paint = null;
    const segOf = (e) => { const t = document.elementFromPoint(e.clientX, e.clientY); return t && t.parentElement === el ? t.dataset.id : null; };
    el.addEventListener('pointerdown', (e) => {
      const id = segOf(e); if (!id) return;
      e.preventDefault();
      if (EQP.Map.mode === 'range') { EQP.Map.rangePick(id); return; }
      paint = { value: !EQP.Store.isMarked(id) };
      EQP.Store.beginGroup();
      Actions.mark([id], paint.value);
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      const id = segOf(e);
      if (id) {
        const s = EQP.Data.seg(id);
        const t = $('#tip'); t.hidden = false;
        t.innerHTML = `<div class="tip-title"><b>${s.origem === 'osm' ? '~' : ''}km ${U.km(s.kmInicio)}–${U.km(s.kmFim)}</b></div><div class="tip-sub">${U.esc(s.municipios.join(' · '))} · ${U.km(s.km)} km</div><div class="tip-status ${EQP.Store.isMarked(id) ? 'ok' : ''}">${EQP.Store.isMarked(id) ? '✓ Percorrido' : 'Não percorrido'}</div>`;
        t.style.transform = `translate(${Math.min(e.clientX + 14, innerWidth - t.offsetWidth - 8)}px, ${e.clientY - t.offsetHeight - 14}px)`;
        EQP.Map.rangeHover(id);
      }
      if (paint && id && EQP.Store.isMarked(id) !== paint.value) Actions.mark([id], paint.value);
    });
    const end = () => { if (paint) { paint = null; EQP.Store.endGroup(); } };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => { $('#tip').hidden = true; });
  }

  function selectRoad(rid, { fit = false } = {}) {
    if (EQP.Map.mode === 'range' && EQP.Map.range && EQP.Map.range.roadId !== rid) EQP.Map.cancelRange();
    panelRoad = rid;
    EQP.Map.selectRoad(rid, { fit });
    renderPanel();
    expandPanel();
  }
  /** fecha a rodovia: tira o destaque do mapa e volta o painel para a lista */
  function closeRoad() {
    if (EQP.Map.mode === 'range') { EQP.Map.cancelRange(); hideBanner(); }
    panelRoad = null;
    EQP.Map.clearSelection();
    renderPanel();
  }

  function startRange(rid, value) {
    const r = EQP.Data.road(rid);
    if (EQP.Map.mode === 'paint') setPaint(false);
    EQP.Map.startRange(rid, value);
    showBanner('range', value ? `Adicionar trecho · ${r.nome}` : `Remover trecho · ${r.nome}`, 'Clique no trecho inicial (no mapa ou na barra).');
    renderPanel();
  }
  EQP.on('range-preview', (set) => { $$('#strip i').forEach((c) => c.classList.toggle('pv', set.has(c.dataset.id))); });
  EQP.on('range-progress', () => { $('#modeHint').textContent = 'Agora clique no trecho final. Esc cancela.'; });
  EQP.on('range-done', ({ roadId, ids, value }) => {
    hideBanner();
    EQP.Map.clearSelection();      // mapa limpo para ver o resultado; o painel continua na rodovia
    const km = ids.reduce((s, id) => s + EQP.Data.seg(id).km, 0);
    toast({ kind: 'ok', title: value ? 'Trecho adicionado' : 'Trecho removido', text: `${(EQP.Data.road(roadId) || {}).nome}: ${ids.length} trecho(s), ${U.km(km)} km.`, undo: true });
    renderPanel();
  });

  /* ================================================================ MODO "JÁ PASSEI AQUI" */
  function setPaint(on) {
    if (on && EQP.Map.overlay) {
      EQP.Map.setOverlay(null);
      toast({ kind: 'info', title: 'De volta ao seu mapa', text: 'Para marcar, o LEDV mostra as suas rotas.' });
    }
    if (on) {
      EQP.Map.cancelRange();
      EQP.Map.clearSelection();
      EQP.Map.setMode('paint');
      showBanner('paint', 'Já Passei Aqui', 'Clique ou arraste sobre as rodovias para marcar. Em um trecho verde, desmarca. Arraste fora das rodovias para mover o mapa.');
    } else {
      if (EQP.Map.mode === 'paint') EQP.Map.setMode('view');
      hideBanner();
    }
    $('#paintBtn').classList.toggle('active', on);
    $('#paintBtn').setAttribute('aria-pressed', on);
    $('#paintBtn span').textContent = on ? 'Concluir' : 'Já Passei Aqui';
  }
  function showBanner(kind, title, hint) {
    const b = $('#modeBanner');
    b.hidden = false; b.dataset.kind = kind;
    $('#modeTitle').textContent = title; $('#modeHint').textContent = hint;
    $('#undoBtn').hidden = kind !== 'paint';
    $('#modeDoneBtn span').textContent = 'Cancelar';
    $('#modeDoneBtn').hidden = kind === 'paint';   // no modo pintura o botão principal vira "Concluir"
    $('#modeBanner .mode-icon').innerHTML = kind === 'paint' ? ic('brush') : kind === 'overlay' ? ic('users') : ic('range');
    $('#undoBtn').disabled = !EQP.Store.canUndo();
  }
  function hideBanner() { $('#modeBanner').hidden = true; }

  /* sobreposição: mapa de um amigo ou da turma inteira */
  let legendHTML = null;
  function onOverlay(o) {
    const lg = $('.hud-legend');
    if (legendHTML === null) legendHTML = lg.innerHTML;
    if (!o) {
      if ($('#modeBanner').dataset.kind === 'overlay') hideBanner();
      lg.innerHTML = legendHTML; lg.classList.remove('ov');
      return;
    }
    if (EQP.Map.mode === 'paint') setPaint(false);
    if (o.kind === 'group') {
      showBanner('overlay', 'Mapa da turma', `${o.pilots} piloto${o.pilots === 1 ? '' : 's'} · quanto mais forte a cor, mais gente da turma passou ali.`);
      const steps = EQP.Map.GROUP_STEPS, lbl = ['1', '2', '3–4', '5–7', '8+'];
      lg.innerHTML = `<span class="lg-title">Passaram</span>${steps.map((n, i) => `<span><i class="lgd" style="background:${EQP.Map.groupColor(n)}"></i>${lbl[i]}</span>`).join('')}<span><i class="lgd lgd-todo"></i>Ninguém</span>`;
    } else {
      showBanner('overlay', `Rotas de ${o.label}`, `Em destaque, os trechos que ${o.label} já percorreu. Passe o mouse para ver a data.`);
      lg.innerHTML = `<span><i class="lgd" style="background:${o.color}"></i>${U.esc(o.label)} passou</span><span><i class="lgd lgd-todo"></i>Ainda não</span>`;
    }
    lg.classList.add('ov');
    $('#modeDoneBtn').hidden = false;
    $('#modeDoneBtn span').textContent = 'Voltar ao meu mapa';
  }

  /* ================================================================ DASHBOARD */
  function renderDashboard() {
    const s = stats;
    const lv = s.level;
    $('#dashScope').textContent = `Cobertura calculada por quilômetro · ${EQP.Data.activeStates().map((x) => x.nome).join(', ') || '—'}`;
    $('#dashHero').innerHTML = `
      <div class="hero-ring">${ringSVG(s.pct, 168, 16, s.pct >= 100 ? 'gold' : '')}<div class="hero-ring-txt"><b>${U.pct(s.pct)}</b><span>cobertura geral</span></div></div>
      <div class="hero-main">
        <span class="eyebrow">${U.esc(s.rank)} · Nível ${lv.n}</span>
        <h2><b>${U.km(s.done)}</b> km percorridos <span class="muted">de ${U.km(s.total)} km monitorados</span></h2>
        <div class="xp">${bar(lv.progress * 100, 'gold')}<span class="muted small">Faltam ${U.km(lv.toNext)} km para o nível ${lv.n + 1}</span></div>
        <div class="hero-mini">${s.perState.filter((p) => !p.inactive).map((p) => `<span class="pill">${p.uf} · ${U.pct(p.pct)}</span>`).join('')}</div>
      </div>`;
    const kpis = [
      ['route', 'Total monitorado', `${U.km(s.total)} km`, `${s.trechosTotal} trechos de ~10 km`],
      ['check', 'Total percorrido', `${U.km(s.done)} km`, `${U.pct(s.pct)} do monitorado`, 'ok'],
      ['flag', 'Total restante', `${U.km(s.remaining)} km`, s.remaining ? `≈ ${Math.ceil(s.remaining / 80)} h a 80 km/h` : 'Nada! 🎉'],
      ['chart', 'Cobertura geral', U.pct(s.pct), 'por quilômetro, não por rodovia'],
      ['list', 'Rodovias', `${s.roadsCount}`, `${s.roadsTouched} com algum trecho`],
      ['trophy', 'Rodovias completadas', `${s.roadsCompleted}`, s.roadsCount ? `${U.pct((s.roadsCompleted / s.roadsCount) * 100, 0)} das monitoradas` : '—'],
      ['pin', 'Trechos registrados', `${U.int(s.trechos)}`, `de ${U.int(s.trechosTotal)} disponíveis`],
    ];
    $('#kpiGrid').innerHTML = kpis.map(([i, l, v, sub, c]) => `<div class="kpi card ${c || ''}"><div class="kpi-ic">${ic(i)}</div><span class="kpi-l">${l}</span><b class="kpi-v">${v}</b><span class="kpi-s">${sub}</span></div>`).join('');

    const allRows = s.perRoad.filter((p) => p.monitored).sort((a, b) => b.pct - a.pct || b.done - a.done);
    const rows = allRows.slice(0, 25);
    $('#dashRoads').innerHTML = rows.length ? rows.map((p) => `
      <button class="bar-row" data-road="${p.id}" data-tip="${U.esc(`${p.road.nome}: ${U.km(p.done)} de ${U.km(p.total)} km (${U.pct(p.pct)}) · ${p.nMarked}/${p.nSegs} trechos`)}">
        <span class="br-name">${shield(p.road.nome, 'sm')}</span>
        <span class="br-bar">${bar(p.pct, p.complete ? 'gold' : '')}</span>
        <span class="br-val"><b>${U.pct(p.pct, 0)}</b> <small>${U.km(p.done)}/${U.km(p.total)} km</small></span></button>`).join('') +
        (allRows.length > rows.length ? `<a class="muted small more-link" href="#stats" data-goto="stats">+ ${allRows.length - rows.length} rodovias em Estatísticas →</a>` : '')
      : '<p class="muted">Nenhuma rodovia monitorada.</p>';
    $$('#dashRoads [data-road]').forEach((b) => (b.onclick = () => { go('map'); selectRoad(b.dataset.road, { fit: true }); }));
    bindGoto($('#dashRoads'));
    bindTips($('#dashRoads'));

    const act = EQP.Stats.activity(7);
    $('#dashActivity').innerHTML = act.length ? act.map((g) => `<div class="act">${g.road ? shield(g.road.nome, 'sm') : ''}<div><b>+${g.n} trecho${g.n > 1 ? 's' : ''} · ${U.km(g.km)} km</b><small>${U.relTime(g.t)} · ${U.date(g.t)}</small></div></div>`).join('')
      : `<p class="muted small">Nada por aqui ainda. Use <b>Já Passei Aqui</b> no mapa.</p>`;

    const next = ach.list.filter((a) => !a.unlockedAt).sort((a, b) => b.progress - a.progress).slice(0, 3);
    $('#dashNextAch').innerHTML = next.map((a) => `<div class="na"><span class="na-ic">${a.icon}</span><div><b>${U.esc(a.title)}</b><small>${U.esc(a.desc)}</small>${bar(a.progress * 100)}</div><span class="na-p">${Math.floor(a.progress * 100)}%</span></div>`).join('') || '<p class="muted small">Todas desbloqueadas! 👑</p>';
  }

  function bindTips(root) {
    $$('[data-tip]', root).forEach((el) => {
      el.addEventListener('mouseenter', () => { const t = $('#tip'); t.innerHTML = `<div class="tip-sub">${el.dataset.tip}</div>`; t.hidden = false; });
      el.addEventListener('mousemove', (e) => { const t = $('#tip'); t.style.transform = `translate(${Math.min(e.clientX + 14, innerWidth - t.offsetWidth - 8)}px, ${e.clientY + 16}px)`; });
      el.addEventListener('mouseleave', () => { $('#tip').hidden = true; });
    });
  }

  /* ================================================================ ESTATÍSTICAS */
  function renderStats() {
    const s = stats;
    $('#statsStates').innerHTML = `<div class="table-wrap"><table class="table">
      <thead><tr><th>Estado</th><th class="num">Rodovias</th><th class="num">Monitorado</th><th class="num">Percorrido</th><th>Cobertura</th><th></th></tr></thead>
      <tbody>${s.perState.map((p) => p.inactive
        ? `<tr class="inactive"><td><b>${p.uf}</b> <span class="muted">${U.esc(p.nome)}</span></td><td class="num muted">—</td><td class="num muted">—</td><td class="num muted">—</td><td><span class="muted small">não ativado</span></td><td class="num"><button class="btn btn-ghost sm" data-activate="${p.uf}">Ativar</button></td></tr>`
        : `<tr><td><b>${p.uf}</b> <span class="muted">${U.esc(p.nome)}</span></td><td class="num">${p.roadsDone}/${p.roads}</td><td class="num">${U.km(p.total)} km</td><td class="num">${U.km(p.done)} km</td><td class="cov">${bar(p.pct)}<b>${U.pct(p.pct)}</b></td><td></td></tr>`).join('')}</tbody></table></div>`;
    $$('[data-activate]').forEach((b) => (b.onclick = () => toggleState(b.dataset.activate, true)));

    const medals = ['🥇', '🥈', '🥉'];
    $('#statsRanking').innerHTML = s.ranking.length ? s.ranking.slice(0, 15).map((p, i) => `
      <li data-road="${p.id}"><span class="rk">${medals[i] || (i + 1) + 'º'}</span>${shield(p.road.nome, 'sm')}<span class="rk-main"><b>${U.esc(p.road.nome)}${ufTag(p.road)}</b>${bar(p.pct, p.complete ? 'gold' : '')}</span><span class="rk-v"><b>${U.pct(p.pct, 0)}</b><small>${U.km(p.done)} km</small></span></li>`).join('')
      : '<p class="muted small">Marque trechos para montar seu ranking.</p>';
    $$('#statsRanking [data-road]').forEach((li) => (li.onclick = () => { go('map'); selectRoad(li.dataset.road, { fit: true }); }));

    $('#statsCompleted').innerHTML = s.completed.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Nome</th><th class="num">Extensão</th><th class="num">Data de conclusão</th></tr></thead>
      <tbody>${s.completed.map((p) => `<tr><td>${shield(p.road.nome, 'sm')} <b>${U.esc(p.road.nome)}</b> <span class="muted small">${U.esc(p.road.estado)}</span></td><td class="num">${U.km(p.total)} km</td><td class="num">${U.date(p.last)}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">🏁<p class="muted small">Nenhuma rodovia completa ainda. A primeira rende a conquista <b>Linha de Chegada</b>.</p></div>';

    renderStatsTable();
  }
  function renderStatsTable() {
    const f = ($('#statsFilter').value || '').toLowerCase(), t = $('#statsType').value;
    const cols = [['nome', 'Rodovia'], ['tipo', 'Tipo'], ['estado', 'UF'], ['total', 'Extensão', 1], ['done', 'Percorrido', 1], ['pct', 'Cobertura', 1], ['monitored', 'Monitorada']];
    const key = statsSort.key, dir = statsSort.dir;
    const val = (p, k) => (k === 'nome' ? +p.road.nome.split('-')[1] + (p.road.tipo === 'federal' ? 0 : 1000) : k === 'tipo' ? p.road.tipo : k === 'estado' ? p.road.estado : k === 'monitored' ? +p.monitored : p[k]);
    const rows = stats.perRoad.filter((p) => (!t || p.road.tipo === t) && (!f || (p.road.nome + ' ' + p.road.descricao + ' ' + p.road.apelido).toLowerCase().includes(f)))
      .sort((a, b) => { const va = val(a, key), vb = val(b, key); return (va > vb ? 1 : va < vb ? -1 : 0) * dir; });
    $('#statsTable').innerHTML = `<thead><tr>${cols.map(([k, l, n]) => `<th class="${n ? 'num' : ''} sortable ${key === k ? (dir > 0 ? 'asc' : 'desc') : ''}" data-sort="${k}">${l}</th>`).join('')}<th></th></tr></thead>
      <tbody>${rows.slice(0, statsLimit).map((p) => `<tr>
        <td>${shield(p.road.nome, 'sm')} <b>${U.esc(p.road.nome)}</b><br><span class="muted tiny">${U.esc(p.road.descricao)}</span></td>
        <td>${p.road.tipo === 'federal' ? 'Federal' : 'Estadual'}</td><td>${p.road.estado}</td>
        <td class="num">${U.km(p.total)} km</td><td class="num">${U.km(p.done)} km</td>
        <td class="num cov">${bar(p.pct)}<b>${U.pct(p.pct)}</b></td>
        <td><input type="checkbox" class="switch sm" data-mon="${p.id}" ${p.monitored ? 'checked' : ''} aria-label="Monitorar ${U.esc(p.road.nome)}"></td>
        <td class="num"><button class="icon-btn sm" data-see="${p.id}" title="Ver no mapa">${ic('map')}</button></td></tr>`).join('')}</tbody>`;
    $('#statsMore').innerHTML = rows.length > statsLimit ? `<button class="btn btn-ghost more-btn" id="statsMoreBtn">Mostrar mais (${rows.length - statsLimit} restantes)</button>` : `<span class="muted small">${rows.length} rodovias</span>`;
    const smb = $('#statsMoreBtn'); if (smb) smb.onclick = () => { statsLimit += 200; renderStatsTable(); };
    $$('#statsTable [data-sort]').forEach((th) => (th.onclick = () => { const k = th.dataset.sort; statsSort = { key: k, dir: statsSort.key === k ? -statsSort.dir : (k === 'nome' || k === 'estado' || k === 'tipo' ? 1 : -1) }; renderStatsTable(); }));
    $$('#statsTable [data-mon]').forEach((c) => (c.onchange = () => { EQP.Data.setMonitored(c.dataset.mon, c.checked); EQP.Map.refreshVisibility(); EQP.Map.restyle(); refresh(); }));
    $$('#statsTable [data-see]').forEach((b) => (b.onclick = () => { go('map'); selectRoad(b.dataset.see, { fit: true }); }));
  }

  /* ================================================================ CONQUISTAS */
  function renderAchievements() {
    $('#achBadge').hidden = true;
    $('#achSummary').textContent = `${ach.unlocked} de ${ach.total} desbloqueadas · ${ach.points} de ${ach.maxPoints} G`;
    $('#achProgress').innerHTML = `<div class="ach-score"><span class="g">G</span><b>${ach.points}</b><small>/ ${ach.maxPoints}</small></div>
      <div class="ach-bar">${bar((ach.unlocked / ach.total) * 100, 'gold')}<span class="muted small">${Math.round((ach.unlocked / ach.total) * 100)}% das conquistas</span></div>
      <div class="tier-legend">${Object.entries(EQP.Stats.TIERS).map(([k, t]) => `<span class="tier-dot tier-${k}"><i></i>${t.label} · ${t.pts} G</span>`).join('')}</div>`;
    const groups = {};
    ach.list.forEach((a) => (groups[a.grp] = groups[a.grp] || []).push(a));
    $('#achGrid').innerHTML = Object.entries(groups).map(([g, list]) => `
      <h3 class="ach-group">${U.esc(g)}</h3>
      <div class="ach-cards">${list.sort((a, b) => (!!b.unlockedAt - !!a.unlockedAt) || b.progress - a.progress).map((a) => `
        <div class="ach card tier-${a.tier} ${a.unlockedAt ? 'unlocked' : 'locked'}">
          <div class="ach-badge"><span>${a.icon}</span>${a.unlockedAt ? '' : `<i class="lock">${ic('lock')}</i>`}</div>
          <div class="ach-body"><div class="ach-top"><b>${U.esc(a.title)}</b><span class="ach-pts">${a.pts} G</span></div>
            <span class="ach-desc">${U.esc(a.desc)}</span>
            ${a.unlockedAt ? `<span class="ach-date">✓ Desbloqueada em ${U.date(a.unlockedAt)}</span>` : `${bar(a.progress * 100)}<span class="ach-prog">${a.fmt ? a.fmt(Math.min(a.cur, a.target)) + ' / ' + a.fmt(a.target) : `${Math.min(a.cur, a.target)} / ${a.target}`}</span>`}
          </div></div>`).join('')}</div>`).join('') +
      `<p class="muted small center">Conquistas de novos estados aparecem automaticamente quando você os ativa em <a href="#export" data-goto="export">Exportar &amp; Dados</a>.</p>`;
    bindGoto($('#achGrid'));
  }

  /* ================================================================ MEU PROGRESSO */
  function renderProgress() {
    const s = stats, lv = s.level;
    const recent = ach.list.filter((a) => a.unlockedAt).sort((a, b) => b.unlockedAt - a.unlockedAt).slice(0, 6);
    $('#playerCard').innerHTML = `
      <div class="pc-top">
        <div class="pc-avatar">${ringSVG(lv.progress * 100, 104, 6, 'gold')}<svg class="pc-logo"><use href="#i-logo"/></svg><span class="pc-lvl">${lv.n}</span></div>
        <div><span class="eyebrow">Nível ${lv.n} · ${U.esc(s.rank)}</span><h2>🏆 Explorador Rodoviário</h2>
          <span class="muted small">Desde ${U.date(EQP.Store.state.criadoEm)} · faltam ${U.km(lv.toNext)} km para o nível ${lv.n + 1}</span></div>
      </div>
      <div class="pc-stats">
        <div><span>Cobertura Total</span><b>${U.pct(s.pct)}</b></div>
        <div><span>KM Percorridos</span><b>${U.km(s.done)}</b></div>
        <div><span>Rodovias Concluídas</span><b>${s.roadsCompleted}</b></div>
        <div><span>Estados Ativos</span><b>${s.statesActive}</b></div>
        <div><span>Conquistas</span><b>${ach.unlocked}<small>/${ach.total}</small></b></div>
        <div><span>Gamerscore</span><b>${ach.points} <small>G</small></b></div>
      </div>
      <div class="pc-badges"><span class="muted tiny">Últimas conquistas</span><div>${recent.length ? recent.map((a) => `<span class="mini-badge tier-${a.tier}" title="${U.esc(a.title)}">${a.icon}</span>`).join('') : '<span class="muted small">Nenhuma ainda — percorra 100 km para a primeira!</span>'}</div></div>`;
    drawPreview();
    $('#shareCardBtn').hidden = !(navigator.canShare && window.File);
  }
  function drawPreview() { EQP.Share.render($('#sharePreview'), shareFmt, { scale: 0.5 }); $('#sharePreview').dataset.fmt = shareFmt; }

  /* ================================================================ EXPORTAR & DADOS */
  function renderExport() {
    // estados
    $('#statesList').innerHTML = [...EQP.Data.states.values()].map((st) => {
      const p = stats.perState.find((x) => x.uf === st.uf) || {};
      return `<div class="state-row ${st.active ? 'on' : ''}">
        <span class="uf-chip">${st.uf}</span>
        <span class="sr-main"><b>${U.esc(st.nome)}</b><small>${st.active ? `${U.km(p.total)} km monitorados · ${U.pct(p.pct || 0)} percorrido` : 'Federais prontas (DNIT/SNV) · carregamento sob demanda'}</small></span>
        <input type="checkbox" class="switch" data-state="${st.uf}" ${st.active ? 'checked' : ''} aria-label="Ativar ${U.esc(st.nome)}"></div>`;
    }).join('');
    $$('#statesList [data-state]').forEach((c) => (c.onchange = () => toggleState(c.dataset.state, c.checked)));

    // fontes dos dados
    const act = EQP.Data.activeStates();
    $('#dataInfo').innerHTML = `<div class="data-grid">${act.map((st) => {
      const pk = EQP.packs[st.uf] || {};
      const rs = stats.perRoad.filter((p) => p.road.estado === st.uf);
      const fed = rs.filter((p) => p.road.tipo === 'federal'), est = rs.filter((p) => p.road.tipo !== 'federal');
      const km = (arr) => U.km(arr.reduce((a, p) => a + p.total, 0));
      return `<div class="data-card"><div class="osm-head"><span class="uf-chip">${st.uf}</span><b>${U.esc(st.nome)}</b></div>
        <div class="data-line"><span>Federais</span><b>${fed.length} rodovias · ${km(fed)} km</b></div>
        <div class="data-line"><span>Estaduais</span><b>${est.length} rodovias · ${km(est)} km</b></div>
        <div class="data-line"><span>Versão</span><b>${U.esc(pk.versao || '—')}</b></div></div>`;
    }).join('')}</div>
      <p class="muted small">Federais: traçado e quilometragem oficiais do DNIT (SNV), com o desenho das curvas ajustado ao OpenStreetMap. Estaduais: OpenStreetMap (© colaboradores do OSM, ODbL), km aproximados. Limites municipais: IBGE.</p>
      <p class="muted small">Para atualizar no futuro: abra <code>tools/coletar-dados-sul.html</code>, baixe os arquivos e rode <code>python tools/gerar_dados.py</code> (detalhes no README). Suas marcações são preservadas.</p>`;

    const kb = EQP.Store.usage() / 1024;
    $('#storageInfo').innerHTML = `Usando <b>${kb < 1024 ? U.km(kb) + ' KB' : (kb / 1024).toFixed(1).replace('.', ',') + ' MB'}</b> do armazenamento local deste navegador (limite típico: 5 MB). ` +
      `${U.int(Object.keys(EQP.Store.marks()).length)} trechos marcados · criado em ${U.date(EQP.Store.state.criadoEm)}. ` +
      `<br>Os dados ficam só neste navegador e neste computador: exporte backups de vez em quando.`;
  }

  async function toggleState(uf, on) {
    showLoading(on ? `Carregando ${EQP.Data.states.get(uf).nome}…` : '');
    try { await EQP.Data.setStateActive(uf, on); }
    catch (e) { toast({ kind: 'err', title: 'Falha ao carregar estado', text: e.message }); }
    hideLoading();
    if (on) toast({ kind: 'ok', title: `${EQP.Data.states.get(uf).nome} ativado`, text: 'Rodovias federais carregadas. As conquistas do estado já estão disponíveis.' });
  }

  /* ================================================================ BACKUP */
  function bindExport() {
    $('#exportBtn').onclick = () => {
      U.download(`ledv-backup-${U.stamp()}.json`, EQP.Store.exportJSON());
      toast({ kind: 'ok', title: 'Backup exportado', text: 'Guarde o arquivo em local seguro (ex.: OneDrive).' });
    };
    $('#importBtn').onclick = () => $('#importFile').click();
    $('#importFile').onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      const text = await f.text();
      let preview;
      try { preview = JSON.parse(text); if (!EQP.Store.backupApps.includes(preview.app)) throw new Error(); }
      catch (err) { toast({ kind: 'err', title: 'Arquivo inválido', text: 'Escolha um backup exportado por este app.' }); return; }
      const n = Object.keys(preview.dados.marks || {}).length;
      modal(`<h3>Importar backup</h3>
        <p class="muted">Arquivo de ${U.date(Date.parse(preview.exportadoEm))} com <b>${U.int(n)}</b> trechos marcados${preview.estaduaisOSM && Object.keys(preview.estaduaisOSM).length ? ' e rodovias estaduais importadas' : ''}.</p>
        <div class="choice"><button class="btn btn-ghost" id="mMerge"><b>Mesclar</b><small>Mantém o progresso atual e adiciona o do arquivo</small></button>
        <button class="btn btn-ghost" id="mReplace"><b>Substituir tudo</b><small>O progresso atual é trocado pelo do arquivo</small></button></div>
        <div class="row end"><button class="btn btn-ghost" data-close>Cancelar</button></div>`, {
        onMount: (box, close) => {
          const apply = (mode) => {
            try {
              const r = EQP.Store.importJSON(text, mode);
              close();
              EQP.Data.activeStates().forEach((s) => EQP.Data.reloadOsm(s.uf));
              EQP.Map.rebuild(); refresh();
              toast({ kind: 'ok', title: 'Backup restaurado', text: `${U.int(r.marks)} trechos no arquivo (${mode === 'merge' ? 'mesclado' : 'substituído'}).` });
            } catch (err) { toast({ kind: 'err', title: 'Falha ao importar', text: err.message }); }
          };
          $('#mMerge', box).onclick = () => apply('merge');
          $('#mReplace', box).onclick = () => apply('replace');
        },
      });
    };
    $('#resetBtn').onclick = () => {
      modal(`<h3>Resetar todos os dados?</h3>
        <p class="muted">Isso apaga <b>${U.int(Object.keys(EQP.Store.marks()).length)}</b> trechos marcados, conquistas e preferências de monitoramento deste navegador. Não dá para desfazer.</p>
        <label class="check"><input type="checkbox" id="mOsm"> Apagar também as rodovias estaduais importadas</label>
        <label class="small muted" for="mTxt">Digite <b>RESETAR</b> para confirmar:</label>
        <input id="mTxt" class="input" autocomplete="off" placeholder="RESETAR">
        <div class="row gap end"><button class="btn btn-ghost" data-close>Cancelar</button><button class="btn btn-danger" id="mGo" disabled>Resetar dados</button></div>`, {
        onMount: (box, close) => {
          const go2 = $('#mGo', box);
          $('#mTxt', box).oninput = (e) => { go2.disabled = e.target.value.trim().toUpperCase() !== 'RESETAR'; };
          go2.onclick = () => { EQP.Store.reset({ keepSettings: true, clearOsm: $('#mOsm', box).checked }); close(); location.reload(); };
        },
      });
    };
  }

  /* ================================================================ NAVEGAÇÃO */
  function go(v) {
    if (!document.getElementById('view-' + v)) v = 'map';
    view = v;
    $$('.view').forEach((s) => s.classList.toggle('active', s.dataset.view === v));
    $$('[data-view]').forEach((b) => { if (b.classList.contains('tab') || b.closest('.bottombar')) b.classList.toggle('active', b.dataset.view === v); });
    if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
    if (v === 'map') setTimeout(() => EQP.Map.leaflet.invalidateSize(), 30);
    else { if (EQP.Map.mode === 'paint') setPaint(false); }
    $('#tip').hidden = true;
    renderView(v);
  }
  function bindGoto(root) { $$('[data-goto]', root).forEach((b) => (b.onclick = (e) => { e.preventDefault(); go(b.dataset.goto); })); }

  function expandPanel() { $('#panel').classList.remove('collapsed'); $('#panel').classList.add('expanded'); }

  function showLoading(t) { if (!t) return; const l = $('#loading'); l.querySelector('span').textContent = t; l.classList.remove('hide'); }
  function hideLoading() { $('#loading').classList.add('hide'); }

  /* ================================================================ BUSCA */
  function bindSearch() {
    const inp = $('#roadSearch'), res = $('#searchResults');
    let items = [], sel = 0;
    const render = () => {
      const q = inp.value.trim().toLowerCase().replace(/\s+/g, '');
      if (!q) { res.hidden = true; return; }
      items = stats.perRoad.filter((p) => (p.road.nome + p.road.descricao + p.road.apelido).toLowerCase().replace(/\s+/g, '').includes(q)).slice(0, 8);
      sel = 0;
      res.innerHTML = items.length ? items.map((p, i) => `<button role="option" class="${i === sel ? 'sel' : ''}" data-road="${p.id}">${shield(p.road.nome, 'sm')}<span><b>${U.esc(p.road.nome)}${ufTag(p.road)}</b><small>${U.esc(p.road.descricao)}</small></span><em>${U.pct(p.pct, 0)}</em></button>`).join('') : '<div class="muted small pad">Nenhuma rodovia encontrada</div>';
      res.hidden = false;
      $$('[data-road]', res).forEach((b) => (b.onmousedown = (e) => { e.preventDefault(); pick(b.dataset.road); }));
    };
    const pick = (id) => { inp.value = ''; res.hidden = true; inp.blur(); go('map'); selectRoad(id, { fit: true }); };
    inp.addEventListener('input', render);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length); $$('button', res).forEach((b, i) => b.classList.toggle('sel', i === sel)); }
      if (e.key === 'Enter' && items[sel]) pick(items[sel].id);
      if (e.key === 'Escape') { inp.value = ''; res.hidden = true; inp.blur(); }
    });
    inp.addEventListener('blur', () => setTimeout(() => (res.hidden = true), 150));
  }

  /* ================================================================ CAMADAS & TEMA */
  function bindLayers() {
    const pop = $('#layersPop'), S = EQP.Store.settings;
    $('#layersBtn').onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; };
    document.addEventListener('click', (e) => { if (!pop.hidden && !pop.contains(e.target) && e.target !== $('#layersBtn')) pop.hidden = true; });
    $$('input[name=basemap]', pop).forEach((r) => { r.checked = r.value === S.basemap; r.onchange = () => { EQP.Store.set('basemap', r.value); EQP.Map.applyBasemap(); }; });
    [['optUnmonitored', 'showUnmonitored', () => { EQP.Map.refreshVisibility(); }], ['optShields', 'shields', () => EQP.Map.buildShields()],
      ['optCities', 'cities', () => EQP.Map.onZoom()], ['optMunis', 'munis', () => EQP.Map.onZoom()]].forEach(([id, key, fn]) => {
      const c = $('#' + id); c.checked = !!S[key]; c.onchange = () => { EQP.Store.set(key, c.checked); fn(); };
    });
    $('#fitBtn').onclick = () => EQP.Map.fitActive();
  }
  function applyTheme(t) {
    const real = t === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : t;
    document.documentElement.setAttribute('data-theme', real);
    $('#themeBtn').innerHTML = ic(real === 'dark' ? 'sun' : 'moon');
    $('meta[name=theme-color]').setAttribute('content', real === 'dark' ? '#0b1118' : '#f4f6f9');
  }

  /* ================================================================ INIT */
  function init() {
    applyTheme(EQP.Store.settings.theme);
    $('#themeBtn').onclick = () => {
      const cur = document.documentElement.getAttribute('data-theme');
      const nt = cur === 'dark' ? 'light' : 'dark';
      EQP.Store.set('theme', nt); applyTheme(nt); EQP.Map.setTheme(); dirty.add('progress'); renderView(view);
    };
    $$('.tab[data-view], .bottombar [data-view], .brand[data-view]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); go(b.dataset.view); }));
    bindGoto(document);
    window.addEventListener('hashchange', () => go(location.hash.slice(1)));
    $('#paintBtn').onclick = () => setPaint(EQP.Map.mode !== 'paint');
    $('#modeDoneBtn').onclick = () => { if (EQP.Map.overlay && $('#modeBanner').dataset.kind === 'overlay') { EQP.Map.setOverlay(null); return; } if (EQP.Map.mode === 'range') { EQP.Map.cancelRange(); hideBanner(); renderPanel(); } else setPaint(false); };
    $('#undoBtn').onclick = () => { const n = EQP.Store.undo(); if (!n) toast({ kind: 'info', title: 'Nada para desfazer' }); };
    const panel = $('#panel');
    if (EQP.Store.settings.panelCollapsed && innerWidth > 860) panel.classList.add('collapsed');
    $('#panelToggle').onclick = () => { panel.classList.toggle('collapsed'); EQP.Store.set('panelCollapsed', panel.classList.contains('collapsed')); };
    $('#panelGrip').onclick = () => panel.classList.toggle('expanded');
    $$('#fmtControl button').forEach((b) => (b.onclick = () => { shareFmt = b.dataset.fmt; $$('#fmtControl button').forEach((x) => x.classList.toggle('active', x === b)); drawPreview(); }));
    $('#downloadCardBtn').onclick = async () => { await EQP.Share.download(shareFmt); toast({ kind: 'ok', title: 'Card baixado', text: 'PNG pronto para WhatsApp, Instagram ou LinkedIn.' }); };
    $('#shareCardBtn').onclick = async () => { try { if (!(await EQP.Share.share(shareFmt))) await EQP.Share.download(shareFmt); } catch (e) { /* cancelado */ } };
    $('#statsFilter').oninput = () => { statsLimit = 100; renderStatsTable(); }; $('#statsType').onchange = () => { statsLimit = 100; renderStatsTable(); };
    bindExport(); bindSearch(); bindLayers();

    // atalhos
    document.addEventListener('keydown', (e) => {
      if (e.target.matches('input, textarea, select')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); EQP.Store.undo(); }
      if (e.key === 'Escape') {
        if (!$('#modal').hidden) { $('#modal').hidden = true; return; }
        if (EQP.Map.mode === 'range') { EQP.Map.cancelRange(); hideBanner(); renderPanel(); }
        else if (EQP.Map.mode === 'paint') setPaint(false);
        else if (EQP.Map.overlay) EQP.Map.setOverlay(null);
        else if (panelRoad || EQP.Map.selected) closeRoad();
      }
      if (e.key.toLowerCase() === 'j' && view === 'map' && !e.ctrlKey && !e.metaKey) setPaint(EQP.Map.mode !== 'paint');
    });

    // eventos de dados
    EQP.on('marks-changed', ({ ids }) => { EQP.Map.restyle(ids); refresh(); $('#undoBtn').disabled = !EQP.Store.canUndo(); });
    EQP.on('undo-changed', (n) => { $('#undoBtn').disabled = !n; });
    EQP.on('road-selected', ({ roadId, fit }) => selectRoad(roadId, { fit }));
    EQP.on('map-blank-click', () => {
      if (panelRoad || EQP.Map.selected) closeRoad();
      if (innerWidth <= 860) $('#panel').classList.remove('expanded');
    });
    EQP.on('data-changed', () => { EQP.Map.rebuild(); EQP.Map.loadBases(); EQP.Map.updateAttribution(); refresh(); });
    EQP.on('saving', () => { $('#savePill').classList.add('saving'); $('#savePill span').textContent = 'Salvando…'; });
    EQP.on('saved', () => { $('#savePill').classList.remove('saving', 'err'); $('#savePill span').textContent = 'Salvo'; });
    EQP.on('save-error', () => { $('#savePill').classList.add('err'); $('#savePill span').textContent = 'Erro ao salvar'; toast({ kind: 'err', title: 'Não foi possível salvar', text: 'O armazenamento do navegador está cheio ou bloqueado. Exporte um backup.' }); });
    EQP.on('migrated', (n) => toast({ kind: 'ok', title: 'Seu histórico foi mantido', text: `${n} trecho(s) foram transferidos para a nova versão dos dados, com as datas originais.`, ms: 7000 }));
    EQP.on('overlay-changed', onOverlay);
    EQP.on('mode-changed', (m) => { if (m !== 'range' && $('#modeBanner').dataset.kind === 'range') hideBanner(); });
  }

  EQP.UI = { init, refresh, go, toast, selectRoad, setPaint, hideLoading, showLoading, get stats() { return stats; } };
})(window.EQP);
