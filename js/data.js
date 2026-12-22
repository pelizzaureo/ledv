/* =====================================================================
   DADOS — carrega o manifesto e os pacotes de estado sob demanda,
   e mantém índices em memória (Map) de rodovias e trechos.
   ===================================================================== */
(function (EQP) {
  'use strict';
  const U = EQP.util;

  const states = new Map();  // uf -> { uf, nome, gentilico, artigo, info, active, loaded }
  const roads = new Map();   // id -> rodovia
  const segs = new Map();    // id -> trecho
  let monitoredCache = null;
  const aliases = {};        // id antigo -> [ids novos] (preserva marcações entre versões dos dados)

  function numOf(nome) { const m = /(\d+)/.exec(nome); return m ? +m[1] : 0; }
  function roadSort(a, b) {
    if (a.tipo !== b.tipo) return a.tipo === 'federal' ? -1 : 1;
    const pa = a.nome.split('-')[0], pb = b.nome.split('-')[0];
    const uo = (u) => ['PR', 'SC', 'RS'].indexOf(u) + 1 || 9;
    return pa.localeCompare(pb) || numOf(a.nome) - numOf(b.nome) || uo(a.estado) - uo(b.estado);
  }

  /** Incorpora um pacote (federal SNV ou estadual OSM) aos índices. */
  function ingest(pack, legacy = false) {
    const origem = pack.origem || 'snv';
    if (pack.aliases) Object.assign(aliases, pack.aliases);
    for (const f of pack.trechos.features) {
      const p = f.properties;
      const ex = segs.get(p.id);
      if (ex) { p.rodovias.forEach((r) => { if (!ex.rodovias.includes(r)) ex.rodovias.push(r); }); continue; }
      segs.set(p.id, {
        id: p.id,
        rodovias: p.rodovias.slice(),
        dono: p.dono,
        kmInicio: p.kmInicio,
        kmFim: p.kmFim,
        km: p.extensaoKm,
        municipios: p.municipios || [],
        latlngs: f.geometry.coordinates.map((c) => [c[1], c[0]]),
        uf: pack.uf,
        origem: p.origem || origem,
        aprox: !!p.kmAproximado,
        legacy,                     // veio do importador do navegador (v1)
      });
    }
    for (const r of pack.rodovias) {
      roads.set(r.id, {
        id: r.id,
        nome: r.nome,
        estado: r.estado,
        tipo: r.tipo || U.roadKind(r.nome),
        km: r.extensaoKm,
        descricao: r.descricao || '',
        apelido: r.apelido || '',
        monitoradaPadrao: r.monitoradaPadrao !== false,
        segIds: r.segmentos.filter((id) => segs.has(id)),
        origem: r.origem || (r.tipo === 'estadual' ? 'osm' : origem),
        legacy,
      });
    }
    monitoredCache = null;
  }

  function dropState(uf) {
    for (const [id, r] of roads) if (r.estado === uf) roads.delete(id);
    for (const [id, s] of segs) if (s.uf === uf) segs.delete(id);
    monitoredCache = null;
  }

  async function loadState(uf) {
    const st = states.get(uf);
    if (!st) throw new Error('Estado desconhecido: ' + uf);
    if (!EQP.packs[uf]) await EQP.loadScript(st.info.arquivo);
    ingest(EQP.packs[uf]);
    // extras declarados no manifesto (ex.: data/states/PR-osm.js salvo pelo importador)
    for (const src of st.info.extras || []) {
      try { await EQP.loadScript(src); } catch (e) { console.warn(e.message); }
    }
    if (!EQP.packs[uf].temEstaduais) {
      // versão antiga dos dados: estaduais vinham do importador do navegador
      if (EQP.packs[uf + ':osm']) ingest(EQP.packs[uf + ':osm'], true);
      else { const osm = EQP.Store.getOsm(uf); if (osm) { EQP.packs[uf + ':osm'] = osm; ingest(osm, true); } }
    }
    st.loaded = true;
    migrate(uf);
  }

  /**
   * Preserva o histórico entre versões:
   *  1) aliases publicados nos dados (trechos que mudaram de ID);
   *  2) estaduais que o usuário importou pelo navegador na v1 → trechos
   *     estaduais embutidos na v2, casados por proximidade geográfica.
   */
  let migrated = 0;
  function migrate(uf) {
    const S = EQP.Store, marks = S.marks();
    for (const [old, news] of Object.entries(aliases)) {
      if (!marks[old]) continue;
      const t = marks[old];
      const ok = news.filter((n) => segs.has(n));
      if (!ok.length) continue;
      ok.forEach((n) => { if (!marks[n]) { S.setMarks([n], true, { at: t, noUndo: true }); migrated++; } });
      S.setMarks([old], false, { noUndo: true });
    }
    const legacy = S.getOsm(uf);
    if (legacy && EQP.packs[uf] && EQP.packs[uf].temEstaduais && EQP.OSM) {
      const fc = { trechos: { type: 'FeatureCollection', features: [] } };
      for (const sg of segs.values()) {
        if (sg.uf === uf) fc.trechos.features.push({ id: sg.id, geometry: { coordinates: sg.latlngs.map((p) => [p[1], p[0]]) } });
      }
      const res = EQP.OSM.migrateMarks(legacy, fc, S.marks());
      Object.entries(res.add).forEach(([id, t]) => { if (!S.isMarked(id)) { S.setMarks([id], true, { at: t, noUndo: true }); migrated++; } });
      if (res.remove.length) S.setMarks(res.remove, false, { noUndo: true });
      S.removeOsm(uf);
    }
  }

  const Data = {
    states, roads, segs,

    async init() {
      const man = EQP.manifest;
      if (!man || !man.estados) throw new Error('Manifesto (data/manifest.js) não encontrado.');
      man.estados.forEach((e) => {
        const ov = EQP.Store.stateOverride(e.uf);
        states.set(e.uf, {
          uf: e.uf, nome: e.nome, gentilico: e.gentilico, artigo: e.artigo || 'de',
          info: e, active: ov === undefined ? !!e.ativoPadrao : ov, loaded: false,
        });
      });
      const active = [...states.values()].filter((s) => s.active);
      if (!active.length && states.size) { const f = states.values().next().value; f.active = true; active.push(f); }
      await Promise.all(active.map((s) => loadState(s.uf).catch((e) => { console.error(e); s.active = false; })));
      if (migrated) EQP.emit('migrated', migrated);
      EQP.emit('data-changed', { reason: 'init' });
    },

    async setStateActive(uf, on) {
      const st = states.get(uf);
      if (!st || st.active === on) return;
      st.active = on;
      EQP.Store.setStateActive(uf, on);
      if (on) await loadState(uf);
      else { dropState(uf); st.loaded = false; }
      EQP.emit('data-changed', { reason: 'state', uf, on });
    },

    /** Recarrega o pacote OSM de um estado (após importar ou remover). */
    reloadOsm(uf) {
      const st = states.get(uf);
      if (EQP.packs[uf] && EQP.packs[uf].temEstaduais) {
        // dados completos (v2): só converte estaduais antigas que vieram num backup
        if (st && st.active) { migrated = 0; migrate(uf); if (migrated) EQP.emit('migrated', migrated); }
        EQP.emit('data-changed', { reason: 'osm', uf });
        return;
      }
      // dados antigos: troca o pacote importado pelo navegador
      for (const [id, r] of roads) if (r.estado === uf && r.legacy) roads.delete(id);
      for (const [id, s] of segs) if (s.uf === uf && s.legacy) segs.delete(id);
      delete EQP.packs[uf + ':osm'];
      const osm = EQP.Store.getOsm(uf);
      if (osm && st && st.active) { EQP.packs[uf + ':osm'] = osm; ingest(osm, true); }
      monitoredCache = null;
      EQP.emit('data-changed', { reason: 'osm', uf });
    },

    activeStates: () => [...states.values()].filter((s) => s.active && s.loaded),
    road: (id) => roads.get(id),
    seg: (id) => segs.get(id),
    roadList: () => [...roads.values()].sort(roadSort),
    roadsOfSeg: (id) => { const s = segs.get(id); return s ? s.rodovias.map((r) => roads.get(r)).filter(Boolean) : []; },

    isMonitored(roadId) {
      const r = roads.get(roadId);
      if (!r) return false;
      const ov = EQP.Store.monitorOverride(roadId);
      return ov === undefined ? r.monitoradaPadrao : ov;
    },
    setMonitored(roadId, v) { EQP.Store.setMonitor(roadId, v); monitoredCache = null; },

    /** Conjunto de trechos que pertencem a pelo menos uma rodovia monitorada. */
    monitoredSegIds() {
      if (monitoredCache) return monitoredCache;
      const set = new Set();
      for (const r of roads.values()) if (Data.isMonitored(r.id)) r.segIds.forEach((id) => set.add(id));
      monitoredCache = set;
      return set;
    },
    isSegMonitored: (id) => Data.monitoredSegIds().has(id),

    /** Índice da rodovia (ordem dos trechos) — usado na seleção por intervalo */
    indexInRoad(roadId, segId) { const r = roads.get(roadId); return r ? r.segIds.indexOf(segId) : -1; },

    bounds(ufs) {
      let s = 90, w = 180, n = -90, e = -180, any = false;
      for (const seg of segs.values()) {
        if (ufs && !ufs.includes(seg.uf)) continue;
        for (const [la, lo] of seg.latlngs) { if (la < s) s = la; if (la > n) n = la; if (lo < w) w = lo; if (lo > e) e = lo; any = true; }
      }
      return any ? [[s, w], [n, e]] : [[-33.7, -73.9], [5.3, -34.8]];
    },
  };

  EQP.on('monitor-changed', () => { monitoredCache = null; });
  EQP.Data = Data;
})(window.EQP);
