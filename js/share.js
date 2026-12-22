/* =====================================================================
   COMPARTILHAMENTO — gera o card PNG direto em <canvas>, desenhando o
   mapa a partir dos próprios dados (sem tiles), então funciona offline
   e nunca "contamina" o canvas com imagens de outra origem.
   ===================================================================== */
(function (EQP) {
  'use strict';
  const U = EQP.util;

  const FORMATS = {
    story: { w: 1080, h: 1920, label: 'story-9x16' },
    square: { w: 1080, h: 1080, label: 'quadrado-1x1' },
    linkedin: { w: 1200, h: 627, label: 'linkedin' },
  };
  const COL = {
    bg1: '#07100c', bg2: '#0b1220', panel: 'rgba(255,255,255,0.045)', line: 'rgba(255,255,255,0.09)',
    ink: '#f3f6f9', ink2: '#b4bfcc', ink3: '#7d8a99', green: '#22c55e', green2: '#4ade80', gold: '#fbbf24',
    todo: '#56657a', uf: '#17212d', ufOn: '#1c2836', ufLine: '#2e3c4d',
  };
  const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif';
  const EMOJI = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji"';

  function font(px, weight = 600) { return `${weight} ${px}px ${FONT}, ${EMOJI}`; }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function text(ctx, s, x, y, { size = 32, weight = 600, color = COL.ink, align = 'left', base = 'alphabetic', track = 0, max } = {}) {
    ctx.font = font(size, weight); ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = base;
    if ('letterSpacing' in ctx) ctx.letterSpacing = track + 'px';
    if (max) { let t = s; while (ctx.measureText(t).width > max && t.length > 3) t = t.slice(0, -2); if (t !== s) s = t.trimEnd() + '…'; }
    ctx.fillText(s, x, y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    return ctx.measureText(s).width;
  }

  function background(ctx, W, H) {
    const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
    g.addColorStop(0, COL.bg1); g.addColorStop(1, COL.bg2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const r = ctx.createRadialGradient(W * 0.9, H * 0.05, 10, W * 0.9, H * 0.05, Math.max(W, H) * 0.7);
    r.addColorStop(0, 'rgba(34,197,94,0.22)'); r.addColorStop(1, 'rgba(34,197,94,0)');
    ctx.fillStyle = r; ctx.fillRect(0, 0, W, H);
    // linhas topográficas sutis
    ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.035)'; ctx.lineWidth = 2;
    for (let i = 0; i < 9; i++) { ctx.beginPath(); ctx.ellipse(W * 0.1, H * 1.02, W * (0.3 + i * 0.13), H * (0.18 + i * 0.07), -0.25, 0, Math.PI * 2); ctx.stroke(); }
    ctx.restore();
  }

  // marca do LEDV (escudo com estrada e sol) em PNG embutido: não "contamina" o canvas, nem via file://
  const MARK = new Image();
  MARK.src = 'data:image/png;base64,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';
  function logo(ctx, x, y, s) {
    if (MARK.complete && MARK.naturalWidth) { ctx.drawImage(MARK, x, y - s * 0.08, s, s); return; }
    ctx.save(); ctx.translate(x, y); ctx.scale(s / 32, s / 32);
    const p = new Path2D('M11 30c0-6 10-6 10-12S11 12 11 6c0-2 1-4 3-4');
    ctx.lineCap = 'round'; ctx.strokeStyle = COL.green; ctx.lineWidth = 5; ctx.stroke(p);
    ctx.setLineDash([2.4, 2.6]); ctx.strokeStyle = COL.bg1; ctx.lineWidth = 1.4; ctx.stroke(p); ctx.setLineDash([]);
    ctx.fillStyle = COL.green; ctx.beginPath(); ctx.arc(24, 6, 4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /** desenha o mapa (contornos + trechos) dentro de uma caixa */
  function drawMap(ctx, x, y, w, h) {
    ctx.save();
    rr(ctx, x, y, w, h, 28); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fill();
    ctx.strokeStyle = COL.line; ctx.lineWidth = 2; ctx.stroke();
    rr(ctx, x, y, w, h, 28); ctx.clip();
    const ufs = EQP.Data.activeStates().map((s) => s.uf);
    const [[s, wl], [n, e]] = EQP.Data.bounds(ufs);
    const latc = ((s + n) / 2) * Math.PI / 180, k = Math.cos(latc);
    const pad = 40;
    const bw = (e - wl) * k, bh = n - s;
    const sc = Math.min((w - pad * 2) / bw, (h - pad * 2) / bh);
    const ox = x + (w - bw * sc) / 2, oy = y + (h - bh * sc) / 2;
    const P = (la, lo) => [ox + (lo - wl) * k * sc, oy + (n - la) * sc];

    if (EQP.ufs) {
      Object.entries(EQP.ufs.ufs).forEach(([uf, d]) => {
        const on = ufs.includes(uf);
        d.aneis.forEach((enc) => {
          const pts = U.decodePolyline(enc, EQP.ufs.precisao);
          ctx.beginPath(); pts.forEach(([la, lo], i) => { const [px, py] = P(la, lo); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
          ctx.closePath(); ctx.fillStyle = on ? COL.ufOn : COL.uf; ctx.fill();
          ctx.strokeStyle = on ? '#3a4b60' : COL.ufLine; ctx.lineWidth = on ? 2.5 : 1.2; ctx.stroke();
        });
      });
    }
    const mon = EQP.Data.monitoredSegIds(), marks = EQP.Store.marks();
    const lw = Math.max(2, Math.min(5, sc / 90));
    const drawSegs = (filter, color, width, glow) => {
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (glow) { ctx.shadowColor = 'rgba(34,197,94,0.75)'; ctx.shadowBlur = glow; }
      ctx.beginPath();
      for (const seg of EQP.Data.segs.values()) {
        if (!filter(seg)) continue;
        seg.latlngs.forEach(([la, lo], i) => { const [px, py] = P(la, lo); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
      }
      ctx.stroke(); ctx.restore();
    };
    drawSegs((sg) => mon.has(sg.id) && !marks[sg.id], COL.todo, lw * 0.75);
    drawSegs((sg) => marks[sg.id], COL.green, lw * 1.25, 14);
    drawSegs((sg) => marks[sg.id], COL.green2, lw * 0.45);
    ctx.restore();
  }

  function ring(ctx, cx, cy, r, pct, width) {
    ctx.save(); ctx.lineCap = 'round'; ctx.lineWidth = width;
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    const a0 = -Math.PI / 2, a1 = a0 + Math.PI * 2 * U.clamp(pct / 100, 0, 1);
    if (pct > 0) {
      const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      g.addColorStop(0, COL.green2); g.addColorStop(1, '#16a34a');
      ctx.strokeStyle = g; ctx.shadowColor = 'rgba(34,197,94,.6)'; ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.arc(cx, cy, r, a0, Math.max(a1, a0 + 0.02)); ctx.stroke();
    }
    ctx.restore();
  }

  function statTile(ctx, x, y, w, h, value, label, emoji) {
    rr(ctx, x, y, w, h, 22); ctx.fillStyle = COL.panel; ctx.fill(); ctx.strokeStyle = COL.line; ctx.lineWidth = 2; ctx.stroke();
    const vs = Math.min(52, h * 0.34);
    text(ctx, emoji, x + w - 20, y + 20 + vs * 0.3, { size: vs * 0.55, base: 'middle', align: 'right' });
    text(ctx, value, x + 22, y + h * 0.58, { size: vs, weight: 800, max: w - 36 - vs * 0.6 });
    text(ctx, label.toUpperCase(), x + 22, y + h - 20, { size: Math.max(14, vs * 0.34), weight: 700, color: COL.ink3, track: 1.2, max: w - 34 });
  }

  function ranking(ctx, x, y, w, rows, n, rowH) {
    text(ctx, 'RANKING DE RODOVIAS', x, y, { size: Math.max(16, rowH * 0.38), weight: 800, color: COL.ink3, track: 2 });
    const list = rows.slice(0, n);
    if (!list.length) { text(ctx, 'Marque seus primeiros trechos no mapa!', x, y + rowH * 1.1, { size: rowH * 0.5, color: COL.ink2, weight: 500 }); return; }
    list.forEach((p, i) => {
      const yy = y + rowH * (i + 1.05);
      const fs = rowH * 0.5;
      text(ctx, `${i + 1}º`, x, yy, { size: fs, weight: 800, color: i === 0 ? COL.gold : COL.ink2 });
      text(ctx, p.road.nome, x + fs * 2.1, yy, { size: fs, weight: 800 });
      const bx = x + fs * 7.2, bw = w - fs * 7.2 - fs * 4.2, by = yy - fs * 0.42;
      rr(ctx, bx, by, bw, fs * 0.42, fs * 0.21); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
      rr(ctx, bx, by, Math.max(fs * 0.42, bw * p.pct / 100), fs * 0.42, fs * 0.21); ctx.fillStyle = COL.green; ctx.fill();
      text(ctx, U.pct(p.pct, 0), x + w, yy, { size: fs, weight: 800, align: 'right', color: COL.ink });
    });
  }

  function render(canvas, fmt = 'story', { scale = 1 } = {}) {
    const F = FORMATS[fmt]; const W = F.w, H = F.h;
    canvas.width = W * scale; canvas.height = H * scale;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const s = EQP.Stats.compute();
    const ach = EQP.Stats.evaluate(s, { silent: true });
    const ufs = EQP.Data.activeStates().map((st) => st.nome).join(' · ') || '—';
    background(ctx, W, H);

    const header = (x, y, sz) => {
      logo(ctx, x, y - sz * 0.9, sz * 1.1);
      text(ctx, 'LONGA ESTRADA DA VIDA', x + sz * 1.5, y - sz * 0.15, { size: sz * 0.48, weight: 800, color: COL.gold, track: 3 });
      text(ctx, '🏆 Explorador Rodoviário', x, y + sz * 1.45, { size: sz * 1.15, weight: 800 });
      text(ctx, `Nível ${s.level.n} · ${s.rank} · ${ufs}`, x, y + sz * 2.35, { size: sz * 0.56, weight: 600, color: COL.ink2 });
    };
    const hero = (cx, cy, r) => {
      ring(ctx, cx, cy, r, s.pct, r * 0.2);
      text(ctx, U.pct(s.pct), cx, cy + r * 0.12, { size: r * 0.46, weight: 800, align: 'center' });
      text(ctx, 'COBERTURA', cx, cy + r * 0.42, { size: r * 0.14, weight: 800, align: 'center', color: COL.ink3, track: 2 });
    };
    const footer = (y, x1, x2) => {
      text(ctx, U.date(Date.now()), x1, y, { size: 22, weight: 600, color: COL.ink3 });
      text(ctx, 'Dados: DNIT/SNV · IBGE · OpenStreetMap', x2, y, { size: 22, weight: 600, color: COL.ink3, align: 'right' });
    };
    const tiles = [
      [U.km(s.done), 'km percorridos', '🛣️'],
      [`${s.roadsCompleted}`, 'concluídas', '🏁'],
      [`${s.statesActive}`, 'estados ativos', '🗺️'],
      [`${ach.unlocked}/${ach.total}`, 'conquistas', '🏆'],
    ];

    if (fmt === 'story') {
      const P = 64;
      header(P, 150, 52);
      drawMap(ctx, P, 330, W - P * 2, 770);
      hero(P + 130, 1262, 118);
      text(ctx, `${U.km(s.done)} km`, P + 300, 1232, { size: 74, weight: 800 });
      text(ctx, `de ${U.km(s.total)} km monitorados`, P + 302, 1284, { size: 30, weight: 600, color: COL.ink2 });
      // barra de nível
      rr(ctx, P + 302, 1320, W - P * 2 - 302, 14, 7); ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fill();
      rr(ctx, P + 302, 1320, Math.max(14, (W - P * 2 - 302) * s.level.progress), 14, 7); ctx.fillStyle = COL.gold; ctx.fill();
      text(ctx, `Nível ${s.level.n} → ${s.level.n + 1}: faltam ${U.km(s.level.toNext)} km`, P + 302, 1368, { size: 22, weight: 600, color: COL.ink3 });
      const tw = (W - P * 2 - 3 * 20) / 4;
      tiles.forEach((t, i) => statTile(ctx, P + i * (tw + 20), 1424, tw, 160, t[0], t[1], t[2]));
      ranking(ctx, P, 1652, W - P * 2, s.ranking, 4, 44);
      footer(H - 40, P, W - P);
    } else if (fmt === 'square') {
      const P = 52;
      header(P, 96, 40);
      drawMap(ctx, P, 250, 560, 560);
      const rx = P + 560 + 36, rw = W - rx - P;
      hero(rx + rw / 2, 380, 118);
      text(ctx, `${U.km(s.done)} km`, rx + rw / 2, 570, { size: 52, weight: 800, align: 'center' });
      text(ctx, `de ${U.km(s.total)} km`, rx + rw / 2, 606, { size: 24, weight: 600, align: 'center', color: COL.ink2 });
      statTile(ctx, rx, 640, (rw - 16) / 2, 170, tiles[1][0], 'rodovias', '🏁');
      statTile(ctx, rx + (rw - 16) / 2 + 16, 640, (rw - 16) / 2, 170, tiles[3][0], 'conquistas', '🏆');
      ranking(ctx, P, 870, W - P * 2, s.ranking, 3, 46);
      footer(H - 26, P, W - P);
    } else {
      const P = 36;
      drawMap(ctx, P, P, 540, H - P * 2);
      const rx = P + 540 + 40, rw = W - rx - P;
      logo(ctx, rx, 46, 34);
      text(ctx, 'LONGA ESTRADA DA VIDA', rx + 46, 74, { size: 18, weight: 800, color: COL.gold, track: 3 });
      text(ctx, '🏆 Explorador Rodoviário', rx, 128, { size: 40, weight: 800 });
      text(ctx, `Nível ${s.level.n} · ${s.rank}`, rx, 164, { size: 21, weight: 600, color: COL.ink2 });
      hero(rx + 82, 268, 76);
      text(ctx, `${U.km(s.done)} km`, rx + 190, 262, { size: 46, weight: 800 });
      text(ctx, `de ${U.km(s.total)} km · ${ufs}`, rx + 192, 296, { size: 19, weight: 600, color: COL.ink2, max: rw - 200 });
      const tw = (rw - 24) / 3;
      [tiles[1], tiles[2], tiles[3]].forEach((t, i) => statTile(ctx, rx + i * (tw + 12), 368, tw, 104, t[0], t[1].split(' ')[0], t[2]));
      ranking(ctx, rx, 512, rw, s.ranking, 2, 34);
      text(ctx, U.date(Date.now()) + ' · DNIT/SNV · IBGE · OSM', rx, H - 22, { size: 15, weight: 600, color: COL.ink3 });
    }
    return canvas;
  }

  async function download(fmt) {
    const c = document.createElement('canvas');
    render(c, fmt, { scale: 1 });
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    U.download(`ledv-${FORMATS[fmt].label}-${U.stamp()}.png`, blob, 'image/png');
    return blob;
  }
  async function share(fmt) {
    const c = document.createElement('canvas');
    render(c, fmt);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    const file = new File([blob], `ledv-${FORMATS[fmt].label}.png`, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Longa Estrada da Vida' });
      return true;
    }
    return false;
  }

  EQP.Share = { render, download, share, FORMATS };
})(window.EQP);
