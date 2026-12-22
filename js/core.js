/* =====================================================================
   Longa Estrada da Vida (LEDV) — NÚCLEO
   Namespace global, registro de dados, barramento de eventos e utilitários.
   Sem dependências; carregado antes de todos os outros módulos.
   ===================================================================== */
(function (global) {
  'use strict';

  const EQP = global.EQP = global.EQP || {};
  EQP.version = '1.0.0';

  /* ---------------------------------------------------------------- registro
     Os arquivos de dados são .js (e não .json) porque navegadores bloqueiam
     fetch() de arquivos locais em file://. Cada arquivo chama uma destas
     funções ao ser carregado por <script>. */
  EQP.manifest = null;
  EQP.ufs = null;
  EQP.packs = {};   // chave "PR" (federais) ou "PR:osm" (estaduais importadas)
  EQP.bases = {};   // base cartográfica por UF

  EQP.registerManifest = (m) => { EQP.manifest = m; };
  EQP.registerUFs = (u) => { EQP.ufs = u; };
  EQP.registerState = (p) => {
    const key = p.uf + (p.origem === 'osm' ? ':osm' : '');
    EQP.packs[key] = p;
    EQP.emit('pack-registered', p);
  };
  EQP.registerBase = (b) => { EQP.bases[b.uf] = b; EQP.emit('base-registered', b); };

  /* ---------------------------------------------------------------- eventos */
  const handlers = {};
  EQP.on = (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); return fn; };
  EQP.off = (ev, fn) => { handlers[ev] = (handlers[ev] || []).filter((f) => f !== fn); };
  EQP.emit = (ev, data) => {
    (handlers[ev] || []).slice().forEach((fn) => {
      try { fn(data); } catch (e) { console.error('[EQP] erro no evento', ev, e); }
    });
  };

  /* ---------------------------------------------------------------- carregador
     Injeta <script> sob demanda (lazy loading). Funciona em file://. */
  const loaded = {};
  EQP.loadScript = (src) => {
    if (loaded[src]) return loaded[src];
    loaded[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve(src);
      s.onerror = () => { delete loaded[src]; reject(new Error('Falha ao carregar ' + src)); };
      document.head.appendChild(s);
    });
    return loaded[src];
  };

  /* ---------------------------------------------------------------- utilitários */
  const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
  const nf1 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const df = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const dfShort = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' });

  const U = EQP.util = {
    km: (v) => nf0.format(Math.round(v || 0)),
    int: (v) => nf0.format(v || 0),
    pct: (v, digits = 1) => {
      if (!isFinite(v)) v = 0;
      if (digits === 0) return nf0.format(Math.floor(v)) + '%';
      // 99,96% não deve virar "100,0%" antes de completar de verdade
      const f = Math.floor(v * 10) / 10;
      return nf1.format(f) + '%';
    },
    date: (t) => (t ? df.format(new Date(t)) : '—'),
    dateShort: (t) => (t ? dfShort.format(new Date(t)).replace('.', '') : '—'),
    relTime: (t) => {
      if (!t) return '';
      const s = (Date.now() - t) / 1000;
      if (s < 60) return 'agora';
      if (s < 3600) return `há ${Math.floor(s / 60)} min`;
      if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
      const d = Math.floor(s / 86400);
      if (d < 30) return `há ${d} dia${d > 1 ? 's' : ''}`;
      return df.format(new Date(t));
    },
    esc: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
    debounce: (fn, ms) => {
      let t;
      return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms); };
    },
    rafThrottle: (fn) => {
      let pending = false, lastArgs;
      return function (...a) {
        lastArgs = a;
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => { pending = false; fn.apply(this, lastArgs); });
      };
    },
    idle: (fn) => (global.requestIdleCallback ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 200)),
    /** Distância em km entre [lat, lon] */
    hav: (a, b) => {
      const R = 6371.0088, r = Math.PI / 180;
      const dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
      const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
      return 2 * R * Math.asin(Math.sqrt(h));
    },
    /** Decodifica Google Encoded Polyline -> [[lat, lon], ...] */
    decodePolyline: (str, precision = 4) => {
      const f = Math.pow(10, precision), out = [];
      let i = 0, lat = 0, lon = 0;
      while (i < str.length) {
        for (let k = 0; k < 2; k++) {
          let b, shift = 0, res = 0;
          do { b = str.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
          const d = (res & 1) ? ~(res >> 1) : (res >> 1);
          if (k === 0) lat += d; else lon += d;
        }
        out.push([lat / f, lon / f]);
      }
      return out;
    },
    /** cria elemento a partir de HTML */
    html: (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content.firstElementChild; },
    icon: (name, cls = '') => `<svg class="ic ${cls}"><use href="#i-${name}"/></svg>`,
    download: (filename, data, mime = 'application/json') => {
      const blob = data instanceof Blob ? data : new Blob([data], { type: mime + ';charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    },
    stamp: () => {
      const d = new Date(), p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
    },
    /** tipo da rodovia pelo prefixo */
    roadKind: (nome) => (/^BR/i.test(nome) ? 'federal' : 'estadual'),
  };
})(window);
