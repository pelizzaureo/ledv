/* =====================================================================
   ESTATÍSTICAS & CONQUISTAS
   Tudo é calculado por QUILÔMETRO (nunca por quantidade de rodovias).
   Um trecho compartilhado por duas rodovias conta uma vez no total geral
   e uma vez em cada rodovia — o recálculo completo leva < 2 ms mesmo com
   milhares de trechos, então não há cache incremental para dar defeito.
   ===================================================================== */
(function (EQP) {
  'use strict';
  const U = EQP.util;

  /* ---------------------------------------------------------------- cálculo */
  function compute() {
    const D = EQP.Data, marks = EQP.Store.marks();
    const mon = D.monitoredSegIds();

    let total = 0, done = 0;
    for (const id of mon) {
      const s = D.seg(id);
      total += s.km;
      if (marks[id]) done += s.km;
    }

    const perRoad = [];
    for (const r of D.roads.values()) {
      let d = 0, last = 0, n = 0;
      for (const id of r.segIds) {
        const t = marks[id];
        if (t) { d += D.seg(id).km; n++; if (t > last) last = t; }
      }
      perRoad.push({
        id: r.id, road: r, total: r.km, done: d, nMarked: n, nSegs: r.segIds.length,
        pct: r.km ? (d / r.km) * 100 : 0, last,
        monitored: D.isMonitored(r.id),
        complete: n > 0 && n === r.segIds.length,
      });
    }

    const perState = [];
    for (const st of D.states.values()) {
      if (!st.active || !st.loaded) { perState.push({ uf: st.uf, nome: st.nome, inactive: true, total: 0, done: 0, pct: 0 }); continue; }
      let t = 0, dn = 0, roadsN = 0, roadsDone = 0;
      for (const id of mon) { const s = D.seg(id); if (s.uf !== st.uf) continue; t += s.km; if (marks[id]) dn += s.km; }
      perRoad.forEach((p) => { if (p.road.estado === st.uf && p.monitored) { roadsN++; if (p.complete) roadsDone++; } });
      perState.push({ uf: st.uf, nome: st.nome, total: t, done: dn, pct: t ? (dn / t) * 100 : 0, roads: roadsN, roadsDone });
    }

    const monitoredRoads = perRoad.filter((p) => p.monitored);
    const completed = monitoredRoads.filter((p) => p.complete).sort((a, b) => b.last - a.last);
    const ranking = monitoredRoads.filter((p) => p.done > 0)
      .sort((a, b) => b.pct - a.pct || b.done - a.done);
    let trechos = 0;
    for (const id in marks) if (D.seg(id)) trechos++;

    const stats = {
      total, done, remaining: Math.max(0, total - done),
      pct: total ? (done / total) * 100 : 0,
      roadsCount: monitoredRoads.length,
      roadsCompleted: completed.length,
      roadsTouched: monitoredRoads.filter((p) => p.done > 0).length,
      trechos,
      trechosTotal: mon.size,
      perRoad, perState, completed, ranking,
      statesActive: perState.filter((s) => s.done > 0).length,
      statesLoaded: perState.filter((s) => !s.inactive).length,
    };
    stats.level = level(done);
    stats.rank = rankTitle(stats.pct);
    return stats;
  }

  /* ---------------------------------------------------------------- nível & título */
  function level(km) {
    const l = Math.floor(Math.sqrt(km / 20)) + 1;
    const lo = 20 * (l - 1) ** 2, hi = 20 * l ** 2;
    return { n: l, progress: (km - lo) / (hi - lo), next: hi, toNext: hi - km };
  }
  const RANKS = [
    [90, 'Mestre do Asfalto'], [75, 'Lenda das Estradas'], [50, 'Desbravador'],
    [25, 'Explorador Rodoviário'], [10, 'Estradeiro'], [1, 'Viajante'], [0, 'Recém-Habilitado'],
  ];
  function rankTitle(pct) { for (const [min, t] of RANKS) if (pct >= min) return t; return RANKS[RANKS.length - 1][1]; }

  /* ---------------------------------------------------------------- atividade recente */
  function activity(limit = 8) {
    const D = EQP.Data, marks = EQP.Store.marks();
    const groups = new Map();
    for (const [id, t] of Object.entries(marks)) {
      const s = D.seg(id); if (!s) continue;
      const r = D.road(s.dono) || D.road(s.rodovias[0]);
      const key = Math.floor(t / 300000) + '|' + (r ? r.nome : '?');   // janelas de 5 min por rodovia
      const g = groups.get(key) || { t: 0, road: r, n: 0, km: 0 };
      g.t = Math.max(g.t, t); g.n++; g.km += s.km;
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => b.t - a.t).slice(0, limit);
  }

  /* ---------------------------------------------------------------- conquistas */
  const TIERS = {
    bronze: { pts: 10, label: 'Bronze' },
    prata: { pts: 25, label: 'Prata' },
    ouro: { pts: 50, label: 'Ouro' },
    platina: { pts: 100, label: 'Platina' },
  };

  const kmFmt = (v) => U.km(v) + ' km';
  const pctFmt = (v) => U.pct(v, 0);

  function definitions(s) {
    const D = EQP.Data;
    const list = [
      { id: 'primeira-viagem', icon: '🚗', title: 'Primeira Viagem', desc: 'Percorrer 100 km.', tier: 'bronze', grp: 'Distância', cur: s.done, target: 100, fmt: kmFmt },
      { id: 'pe-na-estrada', icon: '🛣️', title: 'Pé na Estrada', desc: 'Percorrer 500 km.', tier: 'bronze', grp: 'Distância', cur: s.done, target: 500, fmt: kmFmt },
      { id: 'estradeiro', icon: '🚚', title: 'Estradeiro', desc: 'Percorrer 1.000 km.', tier: 'prata', grp: 'Distância', cur: s.done, target: 1000, fmt: kmFmt },
      { id: 'rodoviario', icon: '🧭', title: 'Rodoviário de Carteirinha', desc: 'Percorrer 2.500 km.', tier: 'ouro', grp: 'Distância', cur: s.done, target: 2500, fmt: kmFmt },
      { id: 'lenda', icon: '🌎', title: 'Lenda do Asfalto', desc: 'Percorrer 5.000 km.', tier: 'platina', grp: 'Distância', cur: s.done, target: 5000, fmt: kmFmt },
      { id: 'volta-ao-brasil', icon: '🛰️', title: 'Volta ao Brasil', desc: 'Percorrer 10.000 km.', tier: 'platina', grp: 'Distância', cur: s.done, target: 10000, fmt: kmFmt },

      { id: 'linha-de-chegada', icon: '🏁', title: 'Linha de Chegada', desc: 'Concluir a primeira rodovia.', tier: 'bronze', grp: 'Rodovias', cur: s.roadsCompleted, target: 1 },
      { id: 'trinca', icon: '🥉', title: 'Trinca', desc: 'Concluir 3 rodovias.', tier: 'prata', grp: 'Rodovias', cur: s.roadsCompleted, target: 3 },
      { id: 'rodador-pro', icon: '🗺️', title: 'Rodador Profissional', desc: 'Concluir 10 rodovias.', tier: 'ouro', grp: 'Rodovias', cur: s.roadsCompleted, target: 10 },
      { id: 'colecionador', icon: '🎖️', title: 'Colecionador de Rodovias', desc: 'Ter trechos percorridos em 10 rodovias diferentes.', tier: 'prata', grp: 'Rodovias', cur: s.roadsTouched, target: 10 },
      { id: 'mao-no-pincel', icon: '🖌️', title: 'Mão no Pincel', desc: 'Registrar 100 trechos.', tier: 'prata', grp: 'Rodovias', cur: s.trechos, target: 100 },
    ];

    // conquistas geradas automaticamente para cada estado ativo
    s.perState.filter((p) => !p.inactive).forEach((p) => {
      const st = D.states.get(p.uf);
      const ao = st.artigo === 'do' ? 'ao' : 'a';
      list.push(
        { id: 'boas-vindas-' + p.uf, icon: '📍', title: `Bem-vindo ${ao} ${st.nome}`, desc: `Percorrer o primeiro trecho em ${st.nome}.`, tier: 'bronze', grp: 'Estados', cur: p.done > 0 ? 1 : 0, target: 1 },
        { id: 'explorador-' + p.uf, icon: '🏆', title: `Explorador ${st.gentilico}`, desc: `50% de cobertura das rodovias monitoradas de ${st.nome}.`, tier: 'ouro', grp: 'Estados', cur: p.pct, target: 50, fmt: pctFmt },
        { id: 'mestre-' + p.uf, icon: '👑', title: `Mestre ${st.artigo} ${st.nome}`, desc: `90% de cobertura em ${st.nome}.`, tier: 'platina', grp: 'Estados', cur: p.pct, target: 90, fmt: pctFmt },
      );
    });
    const best = Math.max(0, ...s.perState.filter((p) => !p.inactive && p.total > 0).map((p) => p.pct));
    list.push({ id: 'perfeccionista', icon: '💯', title: 'Perfeccionista', desc: '100% de cobertura em um estado.', tier: 'platina', grp: 'Estados', cur: best, target: 100, fmt: pctFmt });
    if (D.states.size > 1) {
      list.push({ id: 'interestadual', icon: '✈️', title: 'Interestadual', desc: 'Percorrer trechos em 2 estados.', tier: 'prata', grp: 'Estados', cur: s.statesActive, target: 2 });
    }
    // região Sul inteira
    const sulStates = s.perState.filter((p) => !p.inactive && ['PR', 'SC', 'RS'].includes(p.uf));
    if (sulStates.length === 3) {
      const t = sulStates.reduce((a, p) => a + p.total, 0), d = sulStates.reduce((a, p) => a + p.done, 0);
      const pctSul = t ? (d / t) * 100 : 0;
      list.push(
        { id: 'desbravador-sul', icon: '🧭', title: 'Desbravador do Sul', desc: '25% de cobertura da Região Sul (PR, SC e RS).', tier: 'ouro', grp: 'Estados', cur: pctSul, target: 25, fmt: pctFmt },
        { id: 'mestre-sul', icon: '🏔️', title: 'Mestre do Sul', desc: '90% de cobertura da Região Sul.', tier: 'platina', grp: 'Estados', cur: pctSul, target: 90, fmt: pctFmt },
      );
    }
    if (['PR', 'SC', 'RS'].every((u) => D.states.has(u))) {
      const sul = ['PR', 'SC', 'RS'].filter((u) => (s.perState.find((p) => p.uf === u) || {}).done > 0).length;
      list.push({ id: 'rota-do-sul', icon: '🧉', title: 'Rota do Sul', desc: 'Ter trechos percorridos no PR, em SC e no RS.', tier: 'ouro', grp: 'Estados', cur: sul, target: 3 });
    }

    // especiais do Paraná
    const byId = (id) => s.perRoad.find((p) => p.id === id);
    const r277 = byId('BR-277_PR');
    if (r277) {
      list.push({ id: 'mar-cataratas', icon: '🌊', title: 'Do Mar às Cataratas', desc: 'Concluir a BR-277, de Paranaguá a Foz do Iguaçu.', tier: 'ouro', grp: 'Especiais', cur: r277.pct, target: 100, fmt: pctFmt, done: r277.complete });
      const anel = ['BR-277_PR', 'BR-369_PR', 'BR-376_PR'].map(byId).filter(Boolean);
      if (anel.length === 3) {
        const km = anel.reduce((a, p) => a + p.done, 0), tot = anel.reduce((a, p) => a + p.total, 0);
        list.push({ id: 'anel-integracao', icon: '🔺', title: 'Anel de Integração', desc: 'Concluir BR-277, BR-369 e BR-376.', tier: 'platina', grp: 'Especiais', cur: (km / tot) * 100, target: 100, fmt: pctFmt, done: anel.every((p) => p.complete) });
      }
      const r116 = byId('BR-116_PR');
      if (r116) list.push({ id: 'regis', icon: '⛰️', title: 'Serra Acima', desc: 'Concluir a BR-116 no Paraná.', tier: 'prata', grp: 'Especiais', cur: r116.pct, target: 100, fmt: pctFmt, done: r116.complete });
    }

    // especiais de SC e RS (só aparecem se a rodovia existir nos dados)
    const special = (id, ach) => { const p = byId(id); if (p) list.push(Object.assign({ grp: 'Especiais', cur: p.pct, target: 100, fmt: pctFmt, done: p.complete }, ach)); };
    special('SC-390_SC', { id: 'rio-do-rastro', icon: '🌀', title: 'Serra do Rio do Rastro', desc: 'Concluir a SC-390, com a serra mais famosa do Brasil.', tier: 'ouro' });
    special('BR-101_SC', { id: 'litoral-sc', icon: '🏖️', title: 'Litoral Catarinense', desc: 'Concluir a BR-101 em Santa Catarina.', tier: 'ouro' });
    special('ERS-486_RS', { id: 'rota-do-sol', icon: '☀️', title: 'Rota do Sol', desc: 'Concluir a ERS-486, da serra ao litoral gaúcho.', tier: 'prata' });
    special('ERS-235_RS', { id: 'serra-gaucha', icon: '🍇', title: 'Serra Gaúcha', desc: 'Concluir a ERS-235 (Gramado e Canela).', tier: 'prata' });
    const b116 = ['BR-116_PR', 'BR-116_SC', 'BR-116_RS'].map(byId).filter(Boolean);
    if (b116.length === 3) {
      const km = b116.reduce((a, p) => a + p.done, 0), tot = b116.reduce((a, p) => a + p.total, 0);
      list.push({ id: 'br116-sul', icon: '🛣️', title: 'BR-116 de Ponta a Ponta', desc: 'Concluir a BR-116 no PR, em SC e no RS (até Jaguarão).', tier: 'platina', grp: 'Especiais', cur: (km / tot) * 100, target: 100, fmt: pctFmt, done: b116.every((p) => p.complete) });
    }

    list.forEach((a) => {
      a.ok = a.done !== undefined ? a.done : a.cur >= a.target;
      a.progress = U.clamp(a.cur / a.target, 0, 1);
      a.pts = TIERS[a.tier].pts;
      a.unlockedAt = EQP.Store.achAt(a.id);
    });
    return list;
  }

  /** Avalia conquistas e dispara evento para as recém-desbloqueadas. */
  function evaluate(stats, { silent = false } = {}) {
    const defs = definitions(stats);
    const fresh = [];
    defs.forEach((a) => {
      if (a.ok && !a.unlockedAt) {
        EQP.Store.unlock(a.id);
        a.unlockedAt = EQP.Store.achAt(a.id);
        fresh.push(a);
      }
    });
    if (!silent) fresh.forEach((a) => EQP.emit('achievement', a));
    const unlocked = defs.filter((a) => a.unlockedAt);
    return {
      list: defs,
      unlocked: unlocked.length,
      total: defs.length,
      points: unlocked.reduce((s, a) => s + a.pts, 0),
      maxPoints: defs.reduce((s, a) => s + a.pts, 0),
      fresh,
    };
  }

  EQP.Stats = { compute, evaluate, activity, level, rankTitle, TIERS };
})(window.EQP);
