/* =====================================================================
   PERSISTÊNCIA — localStorage
   Guarda apenas o que é do usuário (IDs de trechos marcados + datas,
   conquistas, preferências). A geometria nunca vai para o storage, exceto
   os pacotes de estaduais importados do OSM (chave separada).
   ===================================================================== */
(function (EQP) {
  'use strict';

  const KEY = 'eqp.v1';
  const OSM_PREFIX = 'eqp.osm.';
  const SCHEMA = 1;
  // backups aceitos: o nome atual e o antigo ("Estradas que Já Percorri")
  const BACKUP_APPS = ['ledv', 'estradas-que-ja-percorri'];

  function defaults() {
    return {
      v: SCHEMA,
      criadoEm: Date.now(),
      marks: {},      // { "BR-277/PR/120": timestampMs }
      ach: {},        // { "estradeiro": timestampMs }
      monitor: {},    // { "BR-373_PR": true|false } (sobrescreve o padrão do arquivo)
      states: {},     // { "SC": true|false }        (sobrescreve o padrão do manifesto)
      settings: {
        theme: 'dark',          // dark | light | auto
        basemap: 'offline',     // offline | carto | osm
        showUnmonitored: true,
        shields: true,
        cities: true,
        munis: true,
        panelCollapsed: false,
      },
    };
  }

  function migrate(s) {
    const d = defaults();
    if (!s || typeof s !== 'object') return d;
    s.settings = Object.assign(d.settings, s.settings || {});
    ['marks', 'ach', 'monitor', 'states'].forEach((k) => { if (!s[k] || typeof s[k] !== 'object') s[k] = {}; });
    s.criadoEm = s.criadoEm || Date.now();
    s.v = SCHEMA;
    return s;
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      return raw ? migrate(JSON.parse(raw)) : defaults();
    } catch (e) {
      console.warn('[EQP] não foi possível ler o localStorage', e);
      return defaults();
    }
  }

  let state = load();
  let timer = null;
  let dirty = false;

  function flush() {
    if (!dirty) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      dirty = false;
      EQP.emit('saved', { at: Date.now() });
    } catch (e) {
      EQP.emit('save-error', e);
    }
  }
  function save() {
    dirty = true;
    EQP.emit('saving');
    clearTimeout(timer);
    timer = setTimeout(flush, 120);   // "instantâneo" para o usuário, agrupa rajadas
  }
  window.addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

  /* ---------------------------------------------------------------- desfazer */
  const undoStack = [];
  let group = null;   // agrupa uma "pincelada" inteira em um único desfazer

  function recordUndo(prev) {
    if (group) { Object.keys(prev).forEach((k) => { if (!(k in group)) group[k] = prev[k]; }); return; }
    undoStack.push(prev);
    if (undoStack.length > 100) undoStack.shift();
    EQP.emit('undo-changed', undoStack.length);
  }

  const Store = {
    get state() { return state; },
    get settings() { return state.settings; },
    marks: () => state.marks,
    isMarked: (id) => !!state.marks[id],
    markedAt: (id) => state.marks[id] || 0,

    /** Marca/desmarca uma lista de trechos. Retorna os IDs que mudaram. */
    setMarks(ids, value, opts = {}) {
      const now = opts.at || Date.now();
      const changed = [], prev = {};
      for (const id of ids) {
        const has = !!state.marks[id];
        if (value && !has) { prev[id] = 0; state.marks[id] = now; changed.push(id); }
        else if (!value && has) { prev[id] = state.marks[id]; delete state.marks[id]; changed.push(id); }
      }
      if (changed.length) {
        if (!opts.noUndo) recordUndo(prev);
        save();
        EQP.emit('marks-changed', { ids: changed, value });
      }
      return changed;
    },
    /** Junta marcações vindas de outro aparelho (nuvem da turma): mantém a data mais antiga. Sem desfazer. */
    mergeMarks(incoming) {
      const changed = [];
      Object.entries(incoming || {}).forEach(([id, t]) => {
        if (!t || typeof t !== 'number') return;
        if (!state.marks[id]) { state.marks[id] = t; changed.push(id); }
        else if (t < state.marks[id]) state.marks[id] = t;
      });
      if (changed.length) { save(); EQP.emit('marks-changed', { ids: changed, value: true, source: 'sync' }); }
      return changed;
    },
    beginGroup() { if (!group) group = {}; },
    endGroup() {
      if (!group) return;
      const g = group; group = null;
      if (Object.keys(g).length) { undoStack.push(g); if (undoStack.length > 100) undoStack.shift(); }
      EQP.emit('undo-changed', undoStack.length);
    },
    canUndo: () => undoStack.length > 0,
    undo() {
      const prev = undoStack.pop();
      if (!prev) return 0;
      const ids = Object.keys(prev);
      ids.forEach((id) => { if (prev[id]) state.marks[id] = prev[id]; else delete state.marks[id]; });
      save();
      EQP.emit('marks-changed', { ids, undo: true });
      EQP.emit('undo-changed', undoStack.length);
      return ids.length;
    },

    /* conquistas */
    achAt: (id) => state.ach[id] || 0,
    unlock(id, at) { if (!state.ach[id]) { state.ach[id] = at || Date.now(); save(); return true; } return false; },

    /* monitoramento e estados */
    monitorOverride: (roadId) => state.monitor[roadId],
    setMonitor(roadId, v) { state.monitor[roadId] = !!v; save(); EQP.emit('monitor-changed', { roadId, value: !!v }); },
    stateOverride: (uf) => state.states[uf],
    setStateActive(uf, v) { state.states[uf] = !!v; save(); },

    /* preferências */
    set(key, value) { state.settings[key] = value; save(); EQP.emit('setting', { key, value }); },

    /* pacotes OSM (estaduais) — chave separada para não pesar o estado principal */
    osmKeys() {
      const out = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(OSM_PREFIX)) out.push(k.slice(OSM_PREFIX.length));
      }
      return out;
    },
    getOsm(uf) { try { const r = localStorage.getItem(OSM_PREFIX + uf); return r ? JSON.parse(r) : null; } catch (e) { return null; } },
    putOsm(uf, pack) { localStorage.setItem(OSM_PREFIX + uf, JSON.stringify(pack)); },
    removeOsm(uf) { localStorage.removeItem(OSM_PREFIX + uf); },

    /* ---------------------------------------------------------- backup */
    exportJSON() {
      flush();
      const osm = {};
      Store.osmKeys().forEach((uf) => { osm[uf] = Store.getOsm(uf); });
      return JSON.stringify({
        app: 'ledv',
        formato: SCHEMA,
        exportadoEm: new Date().toISOString(),
        dados: state,
        estaduaisOSM: osm,
      }, null, 1);
    },
    /** mode: 'replace' | 'merge' */
    importJSON(text, mode = 'replace') {
      const obj = JSON.parse(text);
      if (!obj || !BACKUP_APPS.includes(obj.app) || !obj.dados) throw new Error('Arquivo não é um backup do Longa Estrada da Vida.');
      const inc = migrate(obj.dados);
      if (mode === 'merge') {
        Object.entries(inc.marks).forEach(([id, t]) => { if (!state.marks[id] || t < state.marks[id]) state.marks[id] = t; });
        Object.entries(inc.ach).forEach(([id, t]) => { if (!state.ach[id] || t < state.ach[id]) state.ach[id] = t; });
        Object.assign(state.monitor, inc.monitor);
        Object.assign(state.states, inc.states);
      } else {
        state = inc;
      }
      let osmCount = 0;
      Object.entries(obj.estaduaisOSM || {}).forEach(([uf, pack]) => {
        if (pack && (mode === 'replace' || !Store.getOsm(uf))) { Store.putOsm(uf, pack); osmCount++; }
      });
      undoStack.length = 0;
      dirty = true; flush();
      return { marks: Object.keys(inc.marks).length, osm: osmCount };
    },
    reset({ keepSettings = true, clearOsm = false } = {}) {
      const s = state.settings;
      state = defaults();
      if (keepSettings) state.settings = s;
      if (clearOsm) Store.osmKeys().forEach((uf) => Store.removeOsm(uf));
      undoStack.length = 0;
      dirty = true; flush();
      EQP.emit('undo-changed', 0);
    },
    backupApps: BACKUP_APPS,
    usage() {
      let bytes = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('eqp.')) bytes += (localStorage.getItem(k) || '').length * 2;
      }
      return bytes;
    },
    flush,
  };

  EQP.Store = Store;
})(window.EQP);
