/* =====================================================================
   TURMA — grupo de amigos com login Google (Firebase)
   ---------------------------------------------------------------------
   Coleções no Firestore (as regras liberam só a lista de convidados):
     pilotos/{uid}  resumo público: nome, foto, km, % do Sul, conquistas…
     rotas/{uid}    { marcas: '{"BR-277/PR/120": timestampMs, …}' } — texto JSON:
                    um campo só (sem índice por trecho, longe do limite de campos)
   O app continua 100% local sem configuração: esta camada só entra quando
   js/firebase-config.js tem o objeto do projeto e o site está em https.
   ===================================================================== */
(function (EQP) {
  'use strict';
  const U = EQP.util, $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const ic = U.icon;

  const VENDOR = 'assets/vendor/firebase/';
  const SDK = ['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-firestore-compat.js'];
  const SUL_KM = 44239;   // malha completa de PR + SC + RS nesta versão dos dados
  const COLORS = ['#38bdf8', '#f472b6', '#a78bfa', '#34d399', '#facc15', '#fb7185', '#60a5fa', '#c084fc', '#2dd4bf', '#f59e0b', '#e879f9', '#4ade80'];
  const PUSH_DELAY = 4000;

  // status: off | local | loading | signedout | denied | ready | error
  const st = { status: 'off', user: null, pilots: [], unsub: null, timer: null, lastPush: 0, pushing: false, error: '', sort: 'km', busy: '' };
  let auth = null, db = null, fb = null;

  function marksOf(data) {
    if (!data) return {};
    if (typeof data.marcas === 'string') { try { return JSON.parse(data.marcas) || {}; } catch (e) { return {}; } }
    return data.marks || {};
  }

  /* ---------------------------------------------------------------- inicialização */
  async function init() {
    const cfg = window.LEDV_FIREBASE;
    if (!cfg) { st.status = 'off'; render(); return; }
    if (location.protocol === 'file:') { st.status = 'local'; render(); return; }
    st.status = 'loading'; render();
    try {
      for (const f of SDK) await EQP.loadScript(VENDOR + f);
      fb = window.firebase;
      fb.initializeApp(cfg);
      auth = fb.auth();
      auth.useDeviceLanguage();
      db = fb.firestore();
      await auth.getRedirectResult().catch((e) => showAuthError(e));
      auth.onAuthStateChanged(onUser);
    } catch (e) {
      console.error('[LEDV] turma', e);
      st.status = 'error'; st.error = 'Não foi possível carregar o login. Confira a internet e o arquivo js/firebase-config.js.'; render();
    }
    EQP.on('marks-changed', schedulePush);
    document.addEventListener('visibilitychange', () => { if (document.hidden && st.timer) { clearTimeout(st.timer); push(); } });
  }

  async function onUser(user) {
    if (st.unsub) { st.unsub(); st.unsub = null; }
    st.user = user; st.pilots = [];
    if (!user) { st.status = 'signedout'; render(); return; }
    st.status = 'loading'; render();
    try {
      // 1) traz o que estiver na nuvem (outro aparelho) e junta com o que está aqui
      const snap = await db.collection('rotas').doc(user.uid).get();
      if (snap.exists) {
        const n = EQP.Store.mergeMarks(marksOf(snap.data())).length;
        if (n) EQP.UI.toast({ kind: 'ok', title: 'Rotas sincronizadas', text: `${n} trecho(s) vieram da sua conta para este aparelho.` });
      }
      // 2) sobe o estado combinado
      await push();
      // 3) acompanha a turma em tempo real (só os resumos, que são pequenos)
      st.unsub = db.collection('pilotos').onSnapshot((qs) => {
        st.pilots = qs.docs.map((d) => Object.assign({ uid: d.id }, d.data()));
        st.status = 'ready'; render();
      }, (e) => fail(e));
    } catch (e) { fail(e); }
  }

  function fail(e) {
    console.warn('[LEDV] turma', e);
    if (e && (e.code === 'permission-denied' || /permission/i.test(e.message || ''))) { st.status = 'denied'; }
    else { st.status = 'error'; st.error = (e && e.message) || String(e); }
    render();
  }

  /* ---------------------------------------------------------------- envio das minhas rotas */
  function summary() {
    const s = EQP.Stats.compute();
    const a = EQP.Stats.evaluate(s, { silent: true });
    const marks = EQP.Store.marks();
    const ufs = new Set();
    let km = 0, trechos = 0;
    for (const id in marks) {
      const uf = id.split('/')[1]; if (uf) ufs.add(uf);
      const seg = EQP.Data.seg(id); if (seg) { km += seg.km; trechos++; }
    }
    km = Math.max(km, s.done);
    return {
      km: Math.round(km * 10) / 10,
      pctSul: Math.round((km / SUL_KM) * 1000) / 10,
      concluidas: s.roadsCompleted,
      conquistas: a.unlocked,
      nivel: s.level.n,
      trechos: trechos || Object.keys(marks).length,
      estados: [...ufs].sort(),
    };
  }

  function schedulePush() {
    if (!st.user || st.status === 'denied') return;
    clearTimeout(st.timer);
    st.timer = setTimeout(push, PUSH_DELAY);
  }

  async function push() {
    st.timer = null;
    if (!st.user || !db) return;
    const u = st.user, ts = fb.firestore.FieldValue.serverTimestamp();
    const batch = db.batch();
    batch.set(db.collection('rotas').doc(u.uid), { marcas: JSON.stringify(EQP.Store.marks()), atualizadoEm: ts });
    batch.set(db.collection('pilotos').doc(u.uid), Object.assign({
      nome: (u.displayName || 'Piloto').slice(0, 60),
      foto: u.photoURL || '',
      atualizadoEm: ts,
    }, summary()), { merge: true });
    st.pushing = true;
    try { await batch.commit(); st.lastPush = Date.now(); }
    catch (e) { fail(e); }
    finally { st.pushing = false; }
  }

  /* ---------------------------------------------------------------- login */
  function inAppBrowser() { return /Instagram|FBAN|FBAV|Line\/|; wv\)/i.test(navigator.userAgent); }

  async function signIn() {
    if (!auth) return;
    const provider = new fb.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try { await auth.signInWithPopup(provider); }
    catch (e) {
      if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) {
        try { await auth.signInWithRedirect(provider); } catch (e2) { showAuthError(e2); }
      } else showAuthError(e);
    }
  }
  function showAuthError(e) {
    if (!e || e.code === 'auth/popup-closed-by-user') return;
    const msg = e.code === 'auth/unauthorized-domain'
      ? 'Este endereço ainda não está autorizado no Firebase (Authentication > Configurações > Domínios autorizados).'
      : (e.message || String(e));
    EQP.UI.toast({ kind: 'err', title: 'Não foi possível entrar', text: msg, ms: 9000 });
  }
  async function signOut() {
    if (st.timer) { clearTimeout(st.timer); await push(); }
    EQP.Map.setOverlay(null);
    await auth.signOut();
    EQP.UI.toast({ kind: 'info', title: 'Você saiu da turma', text: 'Suas marcações continuam salvas neste aparelho.' });
  }

  /* ---------------------------------------------------------------- mapas da turma */
  function colorOf(uid) {
    const i = sorted().findIndex((p) => p.uid === uid);
    return COLORS[(i < 0 ? 0 : i) % COLORS.length];
  }

  async function ensureStates(ids) {
    const ufs = new Set();
    ids.forEach((id) => { const uf = id.split('/')[1]; if (uf) ufs.add(uf); });
    const turnOn = [...ufs].filter((uf) => { const s = EQP.Data.states.get(uf); return s && !s.active; });
    for (const uf of turnOn) await EQP.Data.setStateActive(uf, true);
    if (turnOn.length) EQP.UI.toast({ kind: 'info', title: 'Estados ativados', text: `${turnOn.join(', ')} ligado(s) para mostrar as rotas da turma.` });
  }

  async function showFriend(uid) {
    const p = st.pilots.find((x) => x.uid === uid); if (!p) return;
    if (uid === (st.user && st.user.uid)) { EQP.Map.setOverlay(null); EQP.UI.go('map'); return; }
    st.busy = uid; render();
    try {
      const snap = await db.collection('rotas').doc(uid).get();
      const marks = snap.exists ? marksOf(snap.data()) : {};
      await ensureStates(Object.keys(marks));
      EQP.Map.setOverlay({
        kind: 'friend', label: firstName(p.nome), color: colorOf(uid),
        count: (id) => (marks[id] ? 1 : 0),
        names: (id) => (marks[id] ? [U.date(marks[id])] : []),
      });
      EQP.UI.go('map');
    } catch (e) { fail(e); }
    finally { st.busy = ''; render(); }
  }

  async function showGroup() {
    st.busy = 'group'; render();
    try {
      await push();
      const qs = await db.collection('rotas').get();
      const names = new Map(st.pilots.map((p) => [p.uid, firstName(p.nome)]));
      const who = new Map();
      const all = [];
      qs.docs.forEach((d) => {
        const nm = d.id === st.user.uid ? 'Você' : (names.get(d.id) || 'Piloto');
        Object.keys(marksOf(d.data())).forEach((id) => { (who.get(id) || who.set(id, []).get(id)).push(nm); all.push(id); });
      });
      await ensureStates(all);
      EQP.Map.setOverlay({ kind: 'group', label: 'Turma', pilots: qs.size, count: (id) => (who.get(id) || []).length, names: (id) => who.get(id) || [] });
      EQP.UI.go('map');
    } catch (e) { fail(e); }
    finally { st.busy = ''; render(); }
  }

  /* ---------------------------------------------------------------- tela */
  const firstName = (n) => String(n || 'Piloto').trim().split(/\s+/)[0];
  const SORTS = { km: ['km', 'Quilômetros'], pctSul: ['pctSul', '% do Sul'], concluidas: ['concluidas', 'Rodovias concluídas'], conquistas: ['conquistas', 'Conquistas'] };
  function sorted() {
    const k = SORTS[st.sort][0];
    return st.pilots.slice().sort((a, b) => (b[k] || 0) - (a[k] || 0) || (b.km || 0) - (a.km || 0));
  }
  function avatar(p, size = 40) {
    const init = U.esc(firstName(p.nome).slice(0, 1).toUpperCase());
    return p.foto
      ? `<img class="tm-av" src="${U.esc(p.foto)}" alt="" width="${size}" height="${size}" referrerpolicy="no-referrer" onerror="this.outerHTML='<span class=&quot;tm-av tm-av-txt&quot;>${init}</span>'">`
      : `<span class="tm-av tm-av-txt">${init}</span>`;
  }
  function since(ts) {
    const t = ts && ts.toMillis ? ts.toMillis() : 0;
    return t ? U.relTime(t) : '—';
  }

  function render() {
    const root = $('#turmaBody'); if (!root) return;
    const sub = $('#turmaSub');
    const S = st.status;
    if (S === 'off') {
      root.innerHTML = `<div class="card tm-empty">${ic('users')}<h3>A turma ainda não está ligada</h3>
        <p class="muted">O LEDV funciona sozinho neste aparelho. Para ver as rotas dos amigos, o administrador cria o grupo no Firebase e preenche o arquivo <code>js/firebase-config.js</code>, como no passo a passo.</p></div>`;
      return;
    }
    if (S === 'local') {
      root.innerHTML = `<div class="card tm-empty">${ic('globe')}<h3>Abra pelo endereço do site</h3>
        <p class="muted">Aberto direto do computador (arquivo), o login do Google não funciona. Use o link do LEDV no GitHub Pages para entrar na turma. Suas marcações continuam aqui.</p></div>`;
      return;
    }
    if (S === 'loading') { root.innerHTML = '<div class="card tm-empty"><div class="tm-spin"></div><p class="muted">Conectando à turma…</p></div>'; return; }
    if (S === 'error') {
      root.innerHTML = `<div class="card tm-empty">${ic('info')}<h3>Algo deu errado</h3><p class="muted">${U.esc(st.error)}</p><button class="btn btn-ghost" id="tmRetry">${ic('refresh')}<span>Tentar de novo</span></button></div>`;
      $('#tmRetry').onclick = () => location.reload();
      return;
    }
    if (S === 'signedout') {
      const warn = inAppBrowser() ? '<p class="tm-warn">Você abriu o link dentro de outro app. O Google só permite entrar pelo Chrome ou pelo Safari: toque nos três pontos e escolha "Abrir no navegador".</p>' : '';
      root.innerHTML = `<div class="card tm-login">
        <svg class="tm-logo"><use href="#i-logo"/></svg>
        <h3>Entre para ver as rotas da turma</h3>
        <p class="muted">Ranking, o mapa de cada amigo e o mapa da turma inteira. Suas marcações atuais vão junto para a conta.</p>
        ${warn}
        <button class="btn btn-light tm-google" id="tmSignIn"><svg class="g"><use href="#i-google"/></svg><span>Entrar com Google</span></button>
        <p class="muted tiny">A turma vê seu nome, sua foto e as estradas que você marcou. Só e-mails convidados entram.</p></div>`;
      $('#tmSignIn').onclick = signIn;
      if (sub) sub.textContent = 'As rotas de todo mundo, num mapa só';
      return;
    }
    if (S === 'denied') {
      const email = st.user && st.user.email;
      root.innerHTML = `<div class="card tm-empty">${ic('lock')}<h3>Seu e-mail ainda não está na lista</h3>
        <p class="muted">Você entrou como <b>${U.esc(email || '')}</b>, mas esse e-mail não está entre os convidados. Mande o endereço para quem administra o LEDV; depois é só abrir esta aba de novo.</p>
        <button class="btn btn-ghost" id="tmOut">${ic('x')}<span>Sair e usar outra conta</span></button></div>`;
      $('#tmOut').onclick = signOut;
      return;
    }
    // ready
    const me = st.user.uid, list = sorted(), k = SORTS[st.sort][0];
    const mine = list.findIndex((p) => p.uid === me);
    if (sub) sub.textContent = `${list.length} piloto${list.length === 1 ? '' : 's'} na turma${mine >= 0 ? ` · você está em ${mine + 1}º` : ''}`;
    const medal = ['🥇', '🥈', '🥉'];
    const ov = EQP.Map.overlay;
    root.innerHTML = `
      <div class="tm-top">
        <div class="card tm-me">
          ${avatar({ nome: st.user.displayName, foto: st.user.photoURL }, 48)}
          <div class="tm-me-txt"><b>${U.esc(st.user.displayName || 'Você')}</b><small>${st.pushing ? 'Sincronizando…' : st.lastPush ? 'Sincronizado ' + U.relTime(st.lastPush) : 'Conectado'}</small></div>
          <button class="btn btn-ghost sm" id="tmOut" title="Sair da turma">${ic('x')}<span>Sair</span></button>
        </div>
        <button class="card tm-group ${ov && ov.kind === 'group' ? 'on' : ''}" id="tmGroup" ${st.busy ? 'disabled' : ''}>
          <span class="tm-group-ic">${ic('map')}</span>
          <span><b>${st.busy === 'group' ? 'Montando o mapa…' : 'Mapa da turma'}</b><small>Cada trecho pintado pela quantidade de amigos que já passaram</small></span>
          ${ic('chev-right')}
        </button>
      </div>
      <div class="card tm-rank">
        <div class="tm-rank-head"><h3>Ranking</h3>
          <div class="seg-control tm-sort">${Object.entries(SORTS).map(([id, [, lb]]) => `<button data-sort="${id}" class="${st.sort === id ? 'active' : ''}">${lb}</button>`).join('')}</div>
        </div>
        <ol class="tm-list">${list.map((p, i) => {
          const val = k === 'km' ? `${U.km(p.km || 0)} km` : k === 'pctSul' ? U.pct(p.pctSul || 0) : `${p[k] || 0}`;
          return `<li class="${p.uid === me ? 'me' : ''}">
            <span class="tm-pos">${medal[i] || (i + 1) + 'º'}</span>
            ${avatar(p)}
            <span class="tm-main"><b>${U.esc(p.nome || 'Piloto')}${p.uid === me ? ' <em>você</em>' : ''}</b>
              <small>${U.km(p.km || 0)} km · ${U.pct(p.pctSul || 0)} do Sul · ${p.concluidas || 0} rodovia(s) · ${p.conquistas || 0} conquista(s)${p.estados && p.estados.length ? ' · ' + U.esc(p.estados.join(' ')) : ''}</small>
              <small class="muted">atualizado ${since(p.atualizadoEm)}</small></span>
            <span class="tm-val">${val}</span>
            <button class="btn btn-ghost sm tm-see" data-see="${U.esc(p.uid)}" ${st.busy ? 'disabled' : ''} title="${p.uid === me ? 'Voltar ao meu mapa' : 'Ver as rotas de ' + U.esc(firstName(p.nome))}">
              <i class="tm-dot" style="background:${p.uid === me ? 'var(--green)' : colorOf(p.uid)}"></i>${st.busy === p.uid ? '…' : ic('eye')}<span>${p.uid === me ? 'Meu mapa' : 'Ver mapa'}</span></button>
          </li>`;
        }).join('')}</ol>
        ${list.length < 2 ? '<p class="muted small">Quando os amigos entrarem, eles aparecem aqui. Mande o link do LEDV no grupo.</p>' : ''}
      </div>`;
    $('#tmOut').onclick = signOut;
    $('#tmGroup').onclick = showGroup;
    $$('[data-sort]', root).forEach((b) => (b.onclick = () => { st.sort = b.dataset.sort; render(); }));
    $$('[data-see]', root).forEach((b) => (b.onclick = () => showFriend(b.dataset.see)));
  }

  EQP.Turma = { init, render, push, get status() { return st.status; } };
})(window.EQP);
