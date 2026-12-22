/* =====================================================================
   IMPORTADOR OPENSTREETMAP (rodovias estaduais)
   Roda no navegador do usuário: consulta a Overpass API uma única vez,
   transforma as vias do OSM em uma linha contínua por rodovia, divide em
   trechos de ~10 km e salva no localStorage (e opcionalmente em arquivo).

   Etapas por rodovia (ex.: PR-445):
     1. vias com ref=PR-445 → grafo não direcionado (nós compartilhados)
     2. vias que também são BR e já existem no SNV são descartadas
        (o trecho coincidente é contado na BR, sem duplicar)
     3. componentes conexos → "diâmetro" de cada componente (Dijkstra
        duas vezes) = eixo principal; pistas duplas viram uma linha só
     4. partes paralelas/repetidas são removidas (distância < 90 m)
     5. simplificação (Douglas–Peucker 15 m) e corte em trechos ~10 km
   As funções de processamento são puras (testáveis fora do navegador).
   ===================================================================== */
(function (EQP) {
  'use strict';
  const U = EQP.util;

  const ENDPOINTS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ];
  const DEDUPE_M = 90, FED_M = 400, MIN_PART_KM = 1, SIMPLIFY_M = 15, TARGET_KM = 10;

  /* ---------------------------------------------------------------- refs */
  function normRef(r) {
    const m = /^\s*([A-Za-z]+)\s*-?\s*(\d+)\s*$/.exec(r);
    return m ? `${m[1].toUpperCase()}-${m[2].padStart(3, '0')}` : r.trim().toUpperCase();
  }
  function wayRefs(tags) { return (tags && tags.ref ? tags.ref.split(/[;,/]/) : []).map(normRef).filter(Boolean); }

  function buildQuery(uf, refs, prefixes) {
    const nums = [...new Set(refs.map((r) => String(+normRef(r).split('-')[1])))];
    const pref = (prefixes && prefixes.length ? prefixes : [uf]).join('|');
    const re = `(^|;) *(${pref}) ?-? ?0*(${nums.join('|')}) *(;|$)`;
    return `[out:json][timeout:240];
area["ISO3166-2"="BR-${uf}"]["admin_level"="4"]->.uf;
way["highway"]["highway"!~"_link$|^(construction|proposed|abandoned|razed|platform|footway|cycleway|path|steps|bridleway|corridor|raceway|bus_guideway)$"]["ref"~"${re}"](area.uf);
out body geom qt;`;
  }

  /* ---------------------------------------------------------------- geometria */
  const R = 6371008.8, RAD = Math.PI / 180;
  function distM(a, b) {   // equiretangular local (rápido e preciso a curta distância)
    const x = (b[1] - a[1]) * RAD * Math.cos(((a[0] + b[0]) / 2) * RAD), y = (b[0] - a[0]) * RAD;
    return Math.sqrt(x * x + y * y) * R;
  }
  function pointSegM(p, a, b) {
    const k = Math.cos(p[0] * RAD);
    const ax = a[1] * k, ay = a[0], bx = b[1] * k, by = b[0], px = p[1] * k, py = p[0];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = ax + t * dx, qy = ay + t * dy;
    return Math.sqrt((px - qx) ** 2 + (py - qy) ** 2) * RAD * R;
  }
  function lineKm(pts) { let s = 0; for (let i = 1; i < pts.length; i++) s += distM(pts[i - 1], pts[i]); return s / 1000; }

  /** índice espacial simples em grade para "distância até a linha mais próxima" */
  function GridIndex(cell = 0.02) {
    const cells = new Map();
    const key = (i, j) => i * 100000 + j;
    return {
      addLine(pts, tag) {
        for (let n = 1; n < pts.length; n++) {
          const a = pts[n - 1], b = pts[n];
          const i0 = Math.floor(Math.min(a[0], b[0]) / cell), i1 = Math.floor(Math.max(a[0], b[0]) / cell);
          const j0 = Math.floor(Math.min(a[1], b[1]) / cell), j1 = Math.floor(Math.max(a[1], b[1]) / cell);
          for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
            const k = key(i, j); if (!cells.has(k)) cells.set(k, []);
            cells.get(k).push([a, b, tag]);
          }
        }
      },
      nearest(p, maxM) {
        const i = Math.floor(p[0] / cell), j = Math.floor(p[1] / cell);
        let best = Infinity, tag = null;
        for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
          const arr = cells.get(key(i + di, j + dj)); if (!arr) continue;
          for (const [a, b, t] of arr) { const d = pointSegM(p, a, b); if (d < best) { best = d; tag = t; } }
        }
        return best <= maxM ? { d: best, tag } : null;
      },
    };
  }

  function simplify(pts, tolM) {   // Douglas–Peucker iterativo
    if (pts.length < 3) return pts.slice();
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [s, e] = stack.pop(); let idx = -1, max = tolM;
      for (let i = s + 1; i < e; i++) { const d = pointSegM(pts[i], pts[s], pts[e]); if (d > max) { max = d; idx = i; } }
      if (idx > 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
    }
    return pts.filter((_, i) => keep[i]);
  }

  /** corta a polilinha em n pedaços de mesmo comprimento */
  function cutEqual(pts, n) {
    const total = lineKm(pts) * 1000, step = total / n, out = [];
    let cur = [pts[0]], acc = 0, target = step;
    for (let i = 1; i < pts.length; i++) {
      let a = pts[i - 1]; const b = pts[i];
      let d = distM(a, b);
      while (acc + d >= target - 1e-6 && out.length < n - 1) {
        const t = (target - acc) / d;
        const m = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        cur.push(m); out.push(cur); cur = [m];
        d -= target - acc; acc = target; a = m; target += step;
      }
      acc += d; cur.push(b);
    }
    out.push(cur);
    return out;
  }

  /* ---------------------------------------------------------------- grafo */
  function Heap() {
    const a = [];
    return {
      push(d, v) { a.push([d, v]); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } },
      pop() {
        const top = a[0], last = a.pop();
        if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
        return top;
      },
      get size() { return a.length; },
    };
  }
  function dijkstra(adj, src, allowed) {
    const dist = new Map([[src, 0]]), prev = new Map(), h = Heap();
    h.push(0, src);
    let far = src, farD = 0;
    while (h.size) {
      const [d, u] = h.pop();
      if (d > dist.get(u)) continue;
      if (d > farD) { farD = d; far = u; }
      for (const [v, w] of adj.get(u)) {
        if (allowed && !allowed.has(v)) continue;
        const nd = d + w;
        if (nd < (dist.has(v) ? dist.get(v) : Infinity)) { dist.set(v, nd); prev.set(v, u); h.push(nd, v); }
      }
    }
    return { far, farD, prev };
  }

  /** Extrai as "partes" (linhas contínuas) de uma rodovia a partir das vias */
  function roadParts(ways, opts) {
    const coords = new Map(), adj = new Map();
    const addNode = (k, p) => { if (!coords.has(k)) { coords.set(k, p); adj.set(k, []); } };
    for (const w of ways) {
      const g = w.geometry || []; if (g.length < 2) continue;
      const ids = (w.nodes && w.nodes.length === g.length) ? w.nodes : g.map((p) => p.lat.toFixed(7) + ',' + p.lon.toFixed(7));
      for (let i = 0; i < g.length; i++) addNode(ids[i], [g[i].lat, g[i].lon]);
      for (let i = 1; i < g.length; i++) {
        const a = ids[i - 1], b = ids[i]; if (a === b) continue;
        const d = distM(coords.get(a), coords.get(b));
        adj.get(a).push([b, d]); adj.get(b).push([a, d]);
      }
    }
    // componentes conexos
    const seen = new Set(), comps = [];
    for (const k of adj.keys()) {
      if (seen.has(k)) continue;
      const comp = new Set([k]), st = [k]; seen.add(k);
      let len = 0;
      while (st.length) { const u = st.pop(); for (const [v, w] of adj.get(u)) { len += w; if (!seen.has(v)) { seen.add(v); comp.add(v); st.push(v); } } }
      comps.push({ nodes: comp, km: len / 2000 });
    }
    comps.sort((a, b) => b.km - a.km);
    const parts = [];
    for (const c of comps) {
      if (c.km < MIN_PART_KM * 0.8) continue;
      const first = c.nodes.values().next().value;
      const A = dijkstra(adj, first, c.nodes).far;
      const { far: B, prev } = dijkstra(adj, A, c.nodes);
      const path = [];
      for (let v = B; v !== undefined; v = prev.get(v)) { path.push(coords.get(v)); if (v === A) break; }
      if (path.length > 1) parts.push(path);
    }
    return parts;
  }

  /** remove pedaços que repetem geometria já aceita (pista dupla, coincidências) */
  function dedupe(path, index, maxM, minCovKm = 1.2) {
    const flags = path.map((p) => index.nearest(p, maxM));
    let runs = [];
    for (let i = 0; i < path.length;) {
      const c = !!flags[i]; let j = i;
      while (j + 1 < path.length && !!flags[j + 1] === c) j++;
      runs.push({ covered: c, a: i, b: j, by: c ? flags[i].tag : null });
      i = j + 1;
    }
    // cruzamentos e encostas curtas não são coincidência: mantém a geometria
    runs.forEach((r) => { if (r.covered && lineKm(path.slice(Math.max(0, r.a - 1), r.b + 2)) < minCovKm) r.covered = false; });
    const merged = [];
    runs.forEach((r) => { const l = merged[merged.length - 1]; if (l && l.covered === r.covered) l.b = r.b; else merged.push(Object.assign({}, r)); });
    return merged.map((r, k) => ({ covered: r.covered, by: r.by, pts: path.slice(k > 0 ? r.a - 1 : r.a, r.b + 1) }));
  }

  function orderParts(parts) {
    if (parts.length < 2) return parts;
    const ends = parts.map((p) => [p[0], p[p.length - 1]]);
    const c = ends.flat().reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]).map((v) => v / (ends.length * 2));
    let bi = 0, bend = 0, bd = -1;
    ends.forEach((e, i) => e.forEach((p, j) => { const d = distM(p, c); if (d > bd) { bd = d; bi = i; bend = j; } }));
    const used = new Set([bi]); const out = [bend === 0 ? parts[bi] : parts[bi].slice().reverse()];
    while (used.size < parts.length) {
      const tail = out[out.length - 1][out[out.length - 1].length - 1];
      let best = null;
      parts.forEach((p, i) => {
        if (used.has(i)) return;
        const d0 = distM(tail, p[0]), d1 = distM(tail, p[p.length - 1]);
        const d = Math.min(d0, d1);
        if (!best || d < best.d) best = { i, d, rev: d1 < d0 };
      });
      used.add(best.i); out.push(best.rev ? parts[best.i].slice().reverse() : parts[best.i]);
    }
    return out;
  }

  function nearestMuni(p, munis) {
    let best = null, bd = Infinity;
    for (const m of munis || []) { const d = distM(p, [m[1], m[2]]); if (d < bd) { bd = d; best = m[0]; } }
    return best;
  }

  /**
   * Processa a resposta da Overpass.
   * ctx: { uf, refs:[...], fedLines:[[ [lat,lon],... ], ...], munis:[[nome,lat,lon]], dataOsm }
   */
  function process(json, ctx) {
    const ways = (json.elements || []).filter((e) => e.type === 'way' && e.geometry);
    const fed = GridIndex(0.02); (ctx.fedLines || []).forEach((l) => fed.addLine(l, 'fed'));
    const accepted = GridIndex(0.02);
    const report = [];
    const roads = [], features = [];
    const wanted = ctx.refs.map(normRef);

    // rodovias mais longas primeiro: ficam "donas" dos trechos coincidentes entre estaduais
    const byRef = wanted.map((ref) => {
      const ws = ways.filter((w) => wayRefs(w.tags).includes(ref)).filter((w) => {
        const hasBR = wayRefs(w.tags).some((r) => r.startsWith('BR-'));
        if (!hasBR) return true;
        const g = w.geometry, mid = g[Math.floor(g.length / 2)];
        return !fed.nearest([mid.lat, mid.lon], FED_M);   // coincide com BR já carregada
      });
      return { ref, ways: ws, n: ways.filter((w) => wayRefs(w.tags).includes(ref)).length };
    });
    byRef.forEach((r) => { r.est = r.ways.reduce((s, w) => s + lineKm(w.geometry.map((g) => [g.lat, g.lon])), 0); });
    byRef.sort((a, b) => b.est - a.est);

    const sharedRuns = [];
    for (const { ref, ways: ws, n } of byRef) {
      if (!ws.length) { report.push({ ref, ok: false, msg: n ? 'só trechos coincidentes com BR' : 'não encontrada no OSM' }); continue; }
      let parts = roadParts(ws);
      // remove repetição (pistas duplas separadas, trechos já aceitos de outra estadual, BR)
      const clean = [];
      for (const p of parts) {
        const local = GridIndex(0.02); clean.forEach((c) => local.addLine(c, ref));
        for (const run of dedupe(p, { nearest: (pt, m) => local.nearest(pt, m) || accepted.nearest(pt, m) || fed.nearest(pt, m * 2) }, DEDUPE_M)) {
          if (run.covered) { if (run.by && run.by !== ref && run.by !== 'fed' && lineKm(run.pts) >= 1) sharedRuns.push({ ref, pts: run.pts, by: run.by }); continue; }
          if (lineKm(run.pts) >= MIN_PART_KM) clean.push(run.pts);
        }
      }
      if (!clean.length) { report.push({ ref, ok: false, msg: 'sem trechos próprios (coincide com outras rodovias)' }); continue; }
      parts = orderParts(clean.map((p) => simplify(p, SIMPLIFY_M)));
      const rid = `${ref}_${ctx.uf}`, segIds = [];
      let km0 = 0;
      parts.forEach((p) => {
        const L = lineKm(p), nPieces = Math.max(1, Math.round(L / TARGET_KM));
        cutEqual(p, nPieces).forEach((piece) => {
          const len = lineKm(piece);
          if (len < 0.05) return;
          const id = `${ref}/${ctx.uf}/osm-${Math.round(km0 * 10)}`;
          const mid = piece[Math.floor(piece.length / 2)];
          const ms = [...new Set([nearestMuni(piece[0], ctx.munis), nearestMuni(mid, ctx.munis), nearestMuni(piece[piece.length - 1], ctx.munis)].filter(Boolean))];
          features.push({
            type: 'Feature', id,
            properties: { id, dono: rid, rodovias: [rid], kmInicio: +km0.toFixed(1), kmFim: +(km0 + len).toFixed(1), extensaoKm: +len.toFixed(2), municipios: ms.slice(0, 2), kmAproximado: true },
            geometry: { type: 'LineString', coordinates: piece.map((q) => [+q[1].toFixed(5), +q[0].toFixed(5)]) },
          });
          segIds.push(id);
          km0 += len;
        });
        accepted.addLine(p, ref);
      });
      const f = features.find((x) => x.id === segIds[0]), l = features.find((x) => x.id === segIds[segIds.length - 1]);
      roads.push({
        id: rid, nome: ref, estado: ctx.uf, tipo: 'estadual', extensaoKm: +km0.toFixed(1),
        descricao: f && l ? `${f.properties.municipios[0] || ''} → ${l.properties.municipios.slice(-1)[0] || ''}` : '',
        monitoradaPadrao: true, segmentos: segIds,
      });
      report.push({ ref, ok: true, km: km0, segs: segIds.length, parts: parts.length });
    }

    // trechos coincidentes entre estaduais: compartilha os trechos do "dono"
    sharedRuns.forEach(({ ref, pts }) => {
      const road = roads.find((r) => r.nome === ref); if (!road) return;
      const idx = GridIndex(0.02);
      features.forEach((f) => { if (f.properties.dono !== road.id) idx.addLine(f.geometry.coordinates.map((c) => [c[1], c[0]]), f.id); });
      const hit = new Set();
      for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 20))) { const h = idx.nearest(pts[i], 150); if (h) hit.add(h.tag); }
      hit.forEach((fid) => {
        const f = features.find((x) => x.id === fid);
        if (!f.properties.rodovias.includes(road.id)) { f.properties.rodovias.push(road.id); road.segmentos.push(fid); road.extensaoKm = +(road.extensaoKm + f.properties.extensaoKm).toFixed(1); }
      });
    });
    roads.sort((a, b) => +a.nome.split('-')[1] - +b.nome.split('-')[1]);
    return {
      pack: {
        formato: 'eqp-estado/1', uf: ctx.uf, origem: 'osm', nome: ctx.nome || ctx.uf,
        versao: 'OSM ' + (ctx.dataOsm || new Date().toISOString().slice(0, 10)),
        geradoEm: new Date().toISOString().slice(0, 10),
        fontes: ['© colaboradores do OpenStreetMap (ODbL) — via Overpass API'],
        rodovias: roads, trechos: { type: 'FeatureCollection', features },
      },
      report,
    };
  }

  /** migra marcações de um pacote antigo para o novo (por proximidade) */
  function migrateMarks(oldPack, newPack, marks) {
    if (!oldPack) return { add: {}, remove: [] };
    const idx = GridIndex(0.02);
    oldPack.trechos.features.forEach((f) => { if (marks[f.id]) idx.addLine(f.geometry.coordinates.map((c) => [c[1], c[0]]), f.id); });
    const add = {};
    newPack.trechos.features.forEach((f) => {
      const c = f.geometry.coordinates, mid = c[Math.floor(c.length / 2)];
      const h = idx.nearest([mid[1], mid[0]], 150);
      if (h) add[f.id] = marks[h.tag];
    });
    const newIds = new Set(newPack.trechos.features.map((f) => f.id));
    const remove = oldPack.trechos.features.map((f) => f.id).filter((id) => marks[id] && !newIds.has(id));
    return { add, remove };
  }

  async function fetchOverpass(query, log) {
    let lastErr;
    for (const ep of ENDPOINTS) {
      const host = new URL(ep).host;
      try {
        log(`Consultando ${host}…`);
        const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 260000);
        const res = await fetch(ep, { method: 'POST', body: 'data=' + encodeURIComponent(query), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
        clearTimeout(to);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        log('Recebendo dados…');
        const json = await res.json();
        return json;
      } catch (e) { lastErr = e; log(`${host} não respondeu (${e.message}).`); }
    }
    throw new Error('Nenhum servidor Overpass respondeu. Verifique a internet e tente mais tarde. ' + (lastErr ? lastErr.message : ''));
  }

  /** fluxo completo no navegador */
  async function importState(uf, refs, log = () => {}) {
    const D = EQP.Data, st = D.states.get(uf);
    if (!st || !st.active) throw new Error('Ative o estado antes de importar.');
    if (!EQP.bases[uf]) { try { await EQP.loadScript(st.info.base); } catch (e) { /* segue sem nomes */ } }
    const query = buildQuery(uf, refs, st.info.prefixosEstaduais);
    const t0 = performance.now();
    const json = await fetchOverpass(query, log);
    log(`${(json.elements || []).length} vias recebidas. Processando…`);
    await new Promise((r) => setTimeout(r, 30));
    const fedLines = [...D.segs.values()].filter((s) => s.uf === uf && s.origem !== 'osm').map((s) => s.latlngs);
    const { pack, report } = process(json, {
      uf, refs, fedLines, nome: st.nome,
      munis: EQP.bases[uf] ? EQP.bases[uf].municipios : [],
      dataOsm: json.osm3s && json.osm3s.timestamp_osm_base ? json.osm3s.timestamp_osm_base.slice(0, 10) : null,
    });
    if (!pack.rodovias.length) throw new Error('Nenhuma rodovia encontrada. Confira os códigos (ex.: PR-445).');
    const old = EQP.Store.getOsm(uf);
    const mig = migrateMarks(old, pack, EQP.Store.marks());
    try { EQP.Store.putOsm(uf, pack); }
    catch (e) { throw new Error('Sem espaço no armazenamento do navegador para salvar as estaduais. Use "Salvar como arquivo".'); }
    Object.entries(mig.add).forEach(([id, t]) => EQP.Store.setMarks([id], true, { at: t, noUndo: true }));
    if (mig.remove.length) EQP.Store.setMarks(mig.remove, false, { noUndo: true });
    D.reloadOsm(uf);
    log(`Pronto em ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
    return { pack, report, migrated: Object.keys(mig.add).length };
  }

  function packAsScript(pack) {
    return '/* Rodovias estaduais importadas do OpenStreetMap (© colaboradores do OSM, ODbL).\n' +
      `   Para usar sem o navegador: salve em data/states/${pack.uf}-osm.js e inclua\n` +
      `   "data/states/${pack.uf}-osm.js" em "extras" do estado no data/manifest.js. */\n` +
      'EQP.registerState(' + JSON.stringify(pack) + ');\n';
  }

  EQP.OSM = { buildQuery, process, roadParts, cutEqual, simplify, migrateMarks, importState, packAsScript, normRef, lineKm };
})(window.EQP);
