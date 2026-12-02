/* 配達判定アシスト PWA 本体（端末内のみで動作。外部送信なし） */
(function () {
  'use strict';
  const E = window.UED;
  const KEY = 'ued.v1';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const yen = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '不明' : Math.round(v).toLocaleString('ja-JP') + '円');
  const num = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).normalize('NFKC').replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* 帰宅回廊の初期値：公開駅付近の概略点。自宅までの分・kmは本人が設定（未設定は判定不可）。 */
  const DEFAULT_CORRIDOR = [
    ['渋谷', 35.658, 139.7016, ['渋谷区', '神南', '宇田川', '道玄坂', '桜丘', '神宮前', '恵比寿']],
    ['新宿', 35.6896, 139.7006, ['新宿区', '西新宿', '歌舞伎町', '代々木']],
    ['幡ヶ谷・笹塚', 35.6777, 139.6765, ['幡ヶ谷', '笹塚', '初台', '本町', '大原']],
    ['下北沢', 35.6613, 139.668, ['北沢', '代沢', '下北沢']],
    ['中野', 35.7056, 139.6657, ['中野区', '中野', '野方', '新井']],
    ['高円寺', 35.7053, 139.6497, ['高円寺']],
    ['阿佐ヶ谷', 35.7047, 139.636, ['阿佐谷', '阿佐ヶ谷']],
    ['荻窪', 35.7046, 139.62, ['荻窪', '上荻', '天沼', '清水']],
    ['鷺ノ宮', 35.7224, 139.639, ['鷺宮', '鷺ノ宮', '下井草']],
    ['上石神井', 35.7262, 139.5925, ['石神井', '上石神井', '関町']],
    ['吉祥寺', 35.7031, 139.5798, ['吉祥寺', '武蔵野市']],
    ['田無', 35.7272, 139.5395, ['田無', '西東京市', '保谷']],
    ['花小金井', 35.7262, 139.513, ['花小金井', '小金井']],
    ['小平', 35.7377, 139.488, ['小平市', '小川', '喜平']],
    ['東村山', 35.7546, 139.4688, ['東村山市']],
  ].map(([name, lat, lon, keywords], i) => ({ id: 'c' + i, name, lat, lon, keywords, minToHome: null, kmToHome: null, spreadPct: 10, sample: false }));

  const DEFAULT_SETTINGS = {
    vehicle: 'スーパーカブ50プロ AA04（原付一種・実排気量49cc）', kmPerL: 67.1, fuelPriceYenPerL: 165, maintYenPerKm: null,
    minProfitHourly: 1500, nearBandPct: 10, minProfitYen: null,
    maxExtraMin: 25, minExtraProfitYen: 300, minExtraHourly: null, handoffMin: 0, deadline: '',
    voice: true, voiceStyle: 'custom', voiceNumbers: true, voiceLong: false, voiceRate: 1.1, beep: true,
    voiceItems: ['rec', 'reward', 'hourly', 'distance'], voiceItemsHome: ['rec', 'extraMin', 'extraProfit'], recWords: { ok: 'おすすめ', cond: 'まあまあ', ng: '見送り', na: '判定不可' }, voiceMaxChars: 24,
    mopedAvgKmh: 20, requireMopedCorridor: true,
    dayBoundary: 0, gpsMaxAgeS: 30, profitMethod: 'estimate', fixedDailyYen: null, maintIncludesFixed: false,
    gateUber: { confirmed: false, note: '', at: null }, navFormat: 'gQAddrUrl', navKeepBuilding: false, homeZone: null, corridor: DEFAULT_CORRIDOR,
  };

  let db = load();
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* 起動時の移行結果を保存（失敗は無視） */ }
  let tab = 'shift';
  const mem = { gps: null, lastResult: null, wakeLock: null, watchId: null, dropId: null, curId: null, addOn: false, existingDropId: null, pendingSpeech: null, inputSource: 'manual' };

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw);
        d.settings = Object.assign({}, DEFAULT_SETTINGS, d.settings || {});
        for (const k of ['shifts', 'offers', 'earnings', 'fuels', 'verify']) d[k] = d[k] || [];
        if (!String(E.FORMAT_RESULTS[d.settings.navFormat] || '').startsWith('実機成功') && !d.settings.navFormatUserSet) d.settings.navFormat = 'gQAddrUrl'; // v0.4：実機成功形式へ移行
        if (d.settings.voiceStyle !== 'custom' && !d.settings.voiceMigrated) { d.settings.voiceStyle = 'custom'; d.settings.voiceMigrated = true; } // v1.0：設定可能な読み上げへ
        return d;
      }
    } catch (e) { setTimeout(() => toast('保存データを読めませんでした。初期状態で起動します'), 300); }
    return { schema: E.VERSION.schema, settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), shifts: [], offers: [], earnings: [], fuels: [], verify: [] };
  }
  function save() {
    try { db.schema = E.VERSION.schema; localStorage.setItem(KEY, JSON.stringify(db)); return true; }
    catch (e) { toast('保存に失敗しました（容量不足など）。CSVで書き出してください'); return false; }
  }
  function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('show'), 2600); }
  const S = () => db.settings;
  const activeShift = () => db.shifts.find((s) => !s.endAt) || null;

  /* ---------- 音声 ---------- */
  let audioCtx = null, voiceJa = null;
  function unlockAudio() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      if ('speechSynthesis' in window && !unlockAudio.done) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); unlockAudio.done = true; }
    } catch (e) { /* 音声不可は状態で表示 */ }
  }
  function pickVoice() {
    if (!('speechSynthesis' in window)) return null;
    const vs = speechSynthesis.getVoices().filter((v) => /ja/i.test(v.lang));
    voiceJa = vs.find((v) => /Kyoko|O-ren|Hattori|Siri/i.test(v.name)) || vs[0] || null;
    return voiceJa;
  }
  if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  function beep(status) {
    if (!S().beep || !audioCtx) return;
    const f = { ok: [880, 1175], cond: [660, 660], ng: [440, 330], na: [520] }[status] || [520];
    let t = audioCtx.currentTime;
    for (const hz of f) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = hz; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + 0.18); t += 0.2;
    }
  }
  function speak(text, status) {
    if (!S().voice) return false;
    beep(status);
    if (!('speechSynthesis' in window)) { toast('この環境では読み上げが使えません'); return false; }
    try {
      speechSynthesis.cancel(); // 古い音声を捨てる
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP'; u.rate = S().voiceRate || 1.1; if (voiceJa || pickVoice()) u.voice = voiceJa;
      setTimeout(() => speechSynthesis.speak(u), S().beep ? 450 : 0);
      return true;
    } catch (e) { return false; }
  }

  /* ---------- 位置（前景のみ） ---------- */
  function startGps() {
    if (!('geolocation' in navigator) || mem.watchId !== null) return;
    mem.watchId = navigator.geolocation.watchPosition((p) => {
      mem.gps = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, at: p.timestamp || Date.now() };
      autoCurrentArea(); renderPill();
    }, (err) => { mem.gpsErr = err.code === 1 ? '位置の許可がありません' : '位置を取得できません'; renderPill(); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
  }
  function stopGps() { if (mem.watchId !== null) { navigator.geolocation.clearWatch(mem.watchId); mem.watchId = null; } }
  function gpsAgeS() { return mem.gps ? Math.max(0, (Date.now() - mem.gps.at) / 1000) : null; }
  function autoCurrentArea() {
    if (!mem.gps || mem.curManual) return;
    const n = E.nearestCorridor(S().corridor, mem.gps.lat, mem.gps.lon);
    mem.curId = n && n.distM <= 2500 ? n.point.id : null;
  }
  async function wake(on) {
    try {
      if (on && 'wakeLock' in navigator) { mem.wakeLock = await navigator.wakeLock.request('screen'); }
      else if (!on && mem.wakeLock) { await mem.wakeLock.release(); mem.wakeLock = null; }
    } catch (e) { /* 非対応は無視 */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && activeShift() && mem.wantWake) wake(true); });

  /* ---------- ヘッダ ---------- */
  function renderPill() {
    const sh = activeShift(), p = $('#pill');
    if (!sh) { p.textContent = '停止中'; p.className = 'pill'; return; }
    const brk = sh.breaks.some((b) => !b.end);
    const age = gpsAgeS();
    p.textContent = (brk ? '休憩中' : (sh.mode === 'home' ? '帰宅モード' : '通常モード')) + (age === null ? ' / GPSなし' : age > S().gpsMaxAgeS ? ' / GPS古い' : ' / GPS良好');
    p.className = 'pill' + (brk ? '' : ' on');
  }
  function renderGate() {
    const g = $('#gate');
    if (S().gateUber.confirmed) { g.hidden = true; return; }
    g.hidden = false;
    g.textContent = 'G-UBER未確認：Uber実画面の文字読取は初期OFF。読取入力は合成画像による検証用です。手入力の計算・記録は利用できます。';
  }

  /* ---------- タブ ---------- */
  function go(t) { tab = t; $$('#tabs button').forEach((b) => b.classList.toggle('act', b.dataset.tab === t)); render(); window.scrollTo(0, 0); }
  function render() {
    renderPill(); renderGate();
    const v = $('#view');
    v.innerHTML = ({ shift: viewShift, judge: viewJudge, nav: viewNav, report: viewReport, analysis: viewAnalysis, settings: viewSettings, lab: viewLab }[tab])();
    bind[tab] && bind[tab](v);
  }
  const bind = {};

  /* ===== 稼働 ===== */
  function viewShift() {
    const sh = activeShift(), s = S();
    if (!sh) {
      return `<div class="card"><h2>稼働開始</h2>
        <div class="seg" id="modeSeg"><button data-m="normal" class="on">通常モード</button><button data-m="home">帰宅モード</button></div>
        <div id="homeOpts" hidden>
          <div class="row"><div><label>到着希望（任意）</label><input id="dl" type="time" value="${esc(s.deadline)}"></div>
          <div><label>追加時間上限（分）</label><input id="mx" inputmode="numeric" value="${esc(s.maxExtraMin)}"></div></div>
          <label>最低追加利益（円）</label><input id="mp" inputmode="numeric" value="${esc(s.minExtraProfitYen)}">
          <p class="mut">25分・300円は提案初期値です。ご自身の希望に変更してください。</p>
        </div>
        <label>メーター（km・任意。日報の走行距離に使用）</label><input id="odo" inputmode="decimal" placeholder="例 23456.7">
        <button class="b" id="start">記録を始める</button>
        <p class="mut">開始時に音声・画面点灯維持・位置（このアプリが前面の間のみ）を有効にします。Uberの操作は一切行いません。</p>
      </div>${costWarn()}${voiceCard()}`;
    }
    const brk = sh.breaks.find((b) => !b.end);
    const offers = db.offers.filter((o) => o.shiftId === sh.id);
    return `<div class="card"><h2>${sh.mode === 'home' ? '帰宅モード' : '通常モード'}で記録中</h2>
      <div class="kv"><div>開始</div><div>${E.fmtJst(sh.startAt)}</div><div>判定した提示</div><div>${offers.length}件（受諾数ではありません）</div>
      ${sh.mode === 'home' ? `<div>到着希望</div><div>${esc(sh.deadline || '未設定')}</div><div>追加上限</div><div>${esc(sh.maxExtraMin)}分 / 最低 ${esc(sh.minExtraProfitYen)}円</div>` : ''}
      <div>位置</div><div>${mem.gps ? '取得 ' + Math.round(gpsAgeS()) + '秒前（精度' + Math.round(mem.gps.acc) + 'm）' : esc(mem.gpsErr || '未取得')}</div></div>
      <div class="seg" id="modeSeg2"><button data-m="normal" class="${sh.mode === 'normal' ? 'on' : ''}">通常</button><button data-m="home" class="${sh.mode === 'home' ? 'on' : ''}">帰宅</button></div>
      <button class="b sec" id="brk">${brk ? '休憩を終える' : '休憩する'}</button>
      <button class="b" id="toJudge">案件を判定する</button>
      <details><summary>稼働を終える</summary>
        <label>メーター（km・任意）</label><input id="odo2" inputmode="decimal" value="">
        <label>受注中の時間（分・任意。Uberの記録から）</label><input id="wm" inputmode="numeric">
        <button class="b red" id="end">稼働を終了</button>
      </details></div>${voiceCard()}`;
  }
  function costWarn() {
    const s = S(); const w = [];
    if (s.maintYenPerKm === null) w.push('維持費（円/km）が未設定のため「利益」は表示せず、提示時給だけで判定します（最大「条件付き」）。設定タブで入力できます。');
    if (!S().corridor.some(E.corridorUsable)) w.push('帰宅回廊の所要時間が未設定のため、帰宅判定は「判定不可」になります。設定タブで登録してください。');
    return w.length ? `<div class="warn">${w.map(esc).join('<br>')}</div>` : '';
  }
  function voiceCard() {
    return `<div class="card"><h2>音声（ヘルメットインカム）</h2>
      <p class="mut">iPhoneとインカムをBluetooth接続したうえで「音声テスト」を押してください。iOSの仕様上、最初の1回は画面操作が必要です。</p>
      <div class="row"><button class="s" id="vt1">音声テスト（通常）</button><button class="s" id="vt2">音声テスト（帰宅）</button></div>
      <p class="mut">読み上げ音声：${'speechSynthesis' in window ? (voiceJa ? esc(voiceJa.name) : '日本語音声を確認中') : '非対応'}</p></div>`;
  }
  bind.shift = (v) => {
    let mode = 'normal';
    $$('#modeSeg button', v).forEach((b) => b.onclick = () => { mode = b.dataset.m; $$('#modeSeg button', v).forEach((x) => x.classList.toggle('on', x === b)); $('#homeOpts', v).hidden = mode !== 'home'; });
    const st = $('#start', v);
    if (st) st.onclick = () => {
      unlockAudio();
      const s = S();
      const sh = { id: 'sh_' + uid(), startAt: Date.now(), endAt: null, mode, breaks: [], odoStart: num($('#odo', v).value), costSnap: snapCost() };
      if (mode === 'home') { sh.deadline = $('#dl', v).value; sh.maxExtraMin = num($('#mx', v).value); sh.minExtraProfitYen = num($('#mp', v).value); s.deadline = sh.deadline; }
      db.shifts.push(sh); save(); startGps(); mem.wantWake = true; wake(true); speak('記録を始めます', 'ok'); render();
    };
    $$('#modeSeg2 button', v).forEach((b) => b.onclick = () => {
      const sh = activeShift(); sh.mode = b.dataset.m;
      if (sh.mode === 'home' && sh.maxExtraMin === undefined) { sh.maxExtraMin = S().maxExtraMin; sh.minExtraProfitYen = S().minExtraProfitYen; sh.deadline = S().deadline; }
      save(); render();
    });
    const bk = $('#brk', v);
    if (bk) bk.onclick = () => { const sh = activeShift(); const o = sh.breaks.find((b) => !b.end); if (o) o.end = Date.now(); else sh.breaks.push({ start: Date.now(), end: null }); save(); render(); };
    const tj = $('#toJudge', v); if (tj) tj.onclick = () => go('judge');
    const en = $('#end', v);
    if (en) en.onclick = () => {
      const sh = activeShift(); const now = Date.now();
      sh.breaks.forEach((b) => { if (!b.end) b.end = now; });
      sh.endAt = now; sh.odoEnd = num($('#odo2', v).value); sh.workMin = num($('#wm', v).value);
      save(); stopGps(); mem.wantWake = false; wake(false); toast('稼働を終了しました。日報で確定売上を入力できます'); go('report');
    };
    const demo = Object.assign({}, S(), { maintYenPerKm: S().maintYenPerKm ?? 8 });
    $('#vt1', v).onclick = () => { unlockAudio(); speak(E.judgeNormal({ payoutYen: 900, durationS: 1800, distanceM: 9000, layout: 'x' }, demo).speech, 'ok'); };
    $('#vt2', v).onclick = () => { unlockAudio(); speak(E.judgeHome({ payoutYen: 900, durationS: 1800, distanceM: 9000, layout: 'x' }, { T0s: 5400, L0m: 30000, TdhS: 4680, LdhM: 25000, maxExtraS: 1500, minExtraProfitYen: 300 }, demo).speech, 'ok'); };
  };
  function snapCost() { const s = S(); return { fuelPriceYenPerL: s.fuelPriceYenPerL, kmPerL: s.kmPerL, maintYenPerKm: s.maintYenPerKm, rule: E.VERSION.rule }; }

  /* ===== 判定 ===== */
  function viewJudge() {
    const sh = activeShift(); const mode = sh ? sh.mode : (mem.judgeMode || 'normal');
    const cor = S().corridor;
    const chip = (sel, attr) => cor.map((c) => `<button data-${attr}="${c.id}" class="${sel === c.id ? 'on' : ''}">${esc(c.name)}${E.corridorUsable(c) ? '' : '<span class="badge">未設定</span>'}</button>`).join('') + `<button data-${attr}="" class="${!sel ? 'on' : ''}">不明</button>`;
    return `${resultHtml(mem.lastResult)}
      <div class="card"><h2>案件の値（停車中に入力）</h2>
      ${sh ? '' : `<div class="seg" id="jm"><button data-m="normal" class="${mode === 'normal' ? 'on' : ''}">通常</button><button data-m="home" class="${mode === 'home' ? 'on' : ''}">帰宅</button></div>`}
      <div class="row3 big"><div><label>報酬（円）</label><input id="R" inputmode="numeric" value="${esc(mem.f && mem.f.R)}"></div>
      <div><label>時間（分）</label><input id="T" inputmode="numeric" value="${esc(mem.f && mem.f.T)}"></div>
      <div><label>距離（km）</label><input id="D" inputmode="decimal" value="${esc(mem.f && mem.f.D)}"></div></div>
      <div class="seg" id="addSeg"><button data-a="0" class="${mem.addOn ? '' : 'on'}">新規の案件</button><button data-a="1" class="${mem.addOn ? 'on' : ''}">配達中の追加（+値）</button></div>
      ${mode === 'home' ? `<h3>配達先の地域（${mem.addOn ? '追加後の最終配達先' : '最終配達先'}）</h3><div class="chips" id="drop">${chip(mem.dropId, 'd')}</div>
        ${mem.addOn ? `<h3>既存案件の最終配達先</h3><div class="chips" id="exdrop">${chip(mem.existingDropId, 'x')}</div>` : `<h3>現在地の地域 <span class="mut">${mem.curManual ? '手動' : (mem.gps ? 'GPSから自動' : 'GPS未取得')}</span></h3><div class="chips" id="cur">${chip(mem.curId, 'c')}</div>`}` : ''}
      <button class="b" id="go">判定して読み上げ</button>
      <button class="b sec" id="clr">入力を消す</button></div>
      <div class="card"><details><summary>文字読取の結果から入力（検証用）</summary>
      ${S().gateUber.confirmed ? '' : '<div class="warn">G-UBER未確認のため、Uberの実画面から取った文字には使わないでください。検証タブの合成カードで試せます。</div>'}
      <p class="mut">iPhoneの「テキスト認識表示」やショートカットの「画像からテキストを抽出」の結果を貼り付けます。文字全体は保存しません。</p>
      <textarea id="ocr" placeholder="¥1,250&#10;合計 25分 (5.6 km)"></textarea><button class="b sec" id="parse">読み取って判定</button></details></div>`;
  }
  function resultHtml(r) {
    if (!r) return `<div class="result na"><div class="st">？ 未判定</div><div class="why">値を入れて「判定」を押してください</div></div>`;
    const j = r.judge, n = j.kind === 'home' ? j.normal : j;
    const m = n.metrics || {};
    let main = '';
    if (j.kind === 'home' && j.metrics) {
      const hm = j.metrics;
      main = hm.nearZero && !hm.negative ? `追加時間ほぼなし／追加利益 ${yen(hm.dProfit)}` : `追加 ${Math.round(hm.dT / 60)}分（${Math.round(hm.dTlo / 60)}〜${Math.round(hm.dThi / 60)}分）／追加利益 ${yen(hm.dProfit)}`;
    } else if (m.profitHourly !== null && m.profitHourly !== undefined) main = `見込み利益時給 ${yen(m.profitHourly)}/時`;
    else if (m.hourly) main = `提示時給 ${yen(m.hourly)}/時（費用未控除）`;
    const homeKv = j.kind === 'home' && j.metrics ? `
      <div>直帰 → 経由</div><div>${j.metrics.arriveDirect ? E.fmtJst(j.metrics.arriveDirect) + ' → ' + E.fmtJst(j.metrics.arriveVia) + '（遅い側 ' + E.fmtJst(j.metrics.arriveViaHi) + '）' : Math.round(j.metrics.T0 / 60 || 0) + '分 → ' + Math.round((j.metrics.T1 || 0) / 60) + '分'}</div>
      <div>追加距離</div><div>${(j.metrics.dD / 1000).toFixed(1)}km</div>
      <div>追加時給</div><div>${j.metrics.dHourly !== null ? yen(j.metrics.dHourly) + '/時' : '（追加5分以下または不整合のため表示しない）'}</div>` : '';
    return `<div class="result ${j.status}"><div class="st">${E.STATUS_ICON[j.status]} ${esc(j.kind === 'home' ? '帰宅' + j.label : j.label)}</div>
      <div class="main">${esc(main)}</div><div class="why">${esc((j.reasons || []).join('・'))}${r.sample ? '（架空の試験値を使用）' : ''}${r.source === 'ocr' && !S().gateUber.confirmed ? '（検証用入力）' : ''}</div></div>
      <div class="card"><div class="kv">
      <div>提示</div><div>${yen(r.offer.payoutYen)}・${r.offer.durationS ? Math.round(r.offer.durationS / 60) + '分' : '不明'}・${r.offer.distanceM ? (r.offer.distanceM / 1000).toFixed(1) + 'km' : '不明'}${r.offer.isAddOn ? '（追加分）' : ''}</div>
      <div>読み上げ</div><div>「${esc(j.speech)}」</div>
      ${m.mopedAdjusted ? `<div>原付補正</div><div>表示${Math.round(r.offer.durationS / 60)}分→${Math.round(m.durationS / 60)}分で計算</div>` : ''}
      <div>提示時給</div><div>${m.hourlyDisplayed ? yen(m.hourlyDisplayed) + '/時（表示どおり）' : '不明'}${m.mopedAdjusted && m.hourly ? '／補正後 ' + yen(m.hourly) + '/時' : ''}</div><div>距離単価</div><div>${m.perKm ? yen(m.perKm) + '/km' : '不明'}</div>
      <div>変動費</div><div>${m.cost !== null && m.cost !== undefined ? yen(m.cost) : '不明（原価未設定）'}</div><div>見込み利益</div><div>${yen(m.profit)}</div>
      ${j.kind === 'home' ? `<div>単価判定</div><div>${esc(n.label)}</div>` : ''}${homeKv}</div>
      <button class="s" id="again">もう一度読み上げ</button><p class="mut">時間・距離はUberの表示値（範囲は未確認）。待ち時間を自動で上乗せしていません。</p></div>`;
  }
  bind.judge = (v) => {
    $$('#jm button', v).forEach((b) => b.onclick = () => { mem.judgeMode = b.dataset.m; keepFields(v); render(); });
    $$('#addSeg button', v).forEach((b) => b.onclick = () => { mem.addOn = b.dataset.a === '1'; keepFields(v); render(); });
    $$('#drop button', v).forEach((b) => b.onclick = () => { mem.dropId = b.dataset.d || null; keepFields(v); render(); });
    $$('#exdrop button', v).forEach((b) => b.onclick = () => { mem.existingDropId = b.dataset.x || null; keepFields(v); render(); });
    $$('#cur button', v).forEach((b) => b.onclick = () => { mem.curId = b.dataset.c || null; mem.curManual = true; keepFields(v); render(); });
    $('#go', v).onclick = () => { unlockAudio(); keepFields(v); runJudge('manual'); };
    $('#clr', v).onclick = () => { mem.f = null; mem.lastResult = null; mem.dropId = null; mem.existingDropId = null; mem.curManual = false; autoCurrentArea(); render(); };
    $('#parse', v).onclick = () => { unlockAudio(); fromText($('#ocr', v).value); $('#ocr', v).value = ''; };
    const ag = $('#again', v); if (ag) ag.onclick = () => { unlockAudio(); if (mem.lastResult) speak(mem.lastResult.judge.speech, mem.lastResult.judge.status); };
  };
  function keepFields(v) { mem.f = { R: $('#R', v).value, T: $('#T', v).value, D: $('#D', v).value }; }
  function fromText(text) {
    const p = E.parseOfferText(text);
    text = null; // 全文はここで破棄
    if (!p.offer || p.offer.payoutYen === null) { mem.lastResult = null; mem.f = null; toast('読み取れませんでした：' + p.issues.join('、')); speak('判定不可', 'na'); render(); return; }
    mem.f = { R: p.offer.payoutYen ?? '', T: p.offer.durationS ? p.offer.durationS / 60 : '', D: p.offer.distanceM ? p.offer.distanceM / 1000 : '' };
    mem.addOn = !!p.offer.isAddOn;
    const area = E.corridorByText(S().corridor, p.offer.dropText);
    if (area) mem.dropId = area.id; // 配達先の文字列は地域照合後すぐ捨てる
    if (p.offer.storeName) mem.lastStore = { name: p.offer.storeName, at: Date.now() };
    p.offer.dropText = null;
    if (!p.ok) { mem.lastResult = { judge: Object.assign(E.judgeNormal({ layout: 'unknown' }, S()), { reasons: p.issues }), offer: p.offer, source: 'ocr' }; speak('判定不可', 'na'); render(); return; }
    runJudge('ocr', p.offer);
  }
  function buildOffer() {
    const f = mem.f || {};
    return { payoutYen: num(f.R), durationS: num(f.T) !== null ? num(f.T) * 60 : null, distanceM: num(f.D) !== null ? num(f.D) * 1000 : null, isAddOn: mem.addOn, layout: 'manual', distanceScope: mem.addOn ? 'add' : 'total_displayed', durationScope: mem.addOn ? 'add' : 'total_displayed' };
  }
  function runJudge(source, parsedOffer) {
    const s = S(); const sh = activeShift();
    const mode = sh ? sh.mode : (mem.judgeMode || 'normal');
    const offer = parsedOffer || buildOffer();
    let judge, sample = false;
    if (mode === 'home') {
      const cor = s.corridor; const get = (id) => cor.find((c) => c.id === id) || null;
      const drop = get(mem.dropId), cur = get(mem.curId), ex = get(mem.existingDropId);
      sample = [drop, cur, ex].some((c) => c && c.sample);
      const lim = sh || { maxExtraMin: s.maxExtraMin, minExtraProfitYen: s.minExtraProfitYen, deadline: s.deadline };
      const ctx = {
        TdhS: E.corridorUsable(drop) ? drop.minToHome * 60 : null, LdhM: E.corridorUsable(drop) ? drop.kmToHome * 1000 : null, dhSpread: drop ? (drop.spreadPct || 0) / 100 : 0,
        T0s: E.corridorUsable(cur) ? cur.minToHome * 60 : null, L0m: E.corridorUsable(cur) ? cur.kmToHome * 1000 : null, T0spread: cur ? (cur.spreadPct || 0) / 100 : 0,
        handoffS: (s.handoffMin || 0) * 60, departAt: Date.now(), deadlineAt: deadlineMs(lim.deadline),
        maxExtraS: lim.maxExtraMin !== null && lim.maxExtraMin !== undefined ? lim.maxExtraMin * 60 : null,
        minExtraProfitYen: lim.minExtraProfitYen, minExtraHourly: s.minExtraHourly,
        gpsAgeS: mem.curManual ? null : gpsAgeS(),
        corridorMoped: s.requireMopedCorridor ? !!(drop && drop.moped && (offer.isAddOn ? ex && ex.moped : cur && cur.moped)) : undefined,
        existing: offer.isAddOn && E.corridorUsable(ex) ? { TdhS: ex.minToHome * 60, LdhM: ex.kmToHome * 1000, dhSpread: (ex.spreadPct || 0) / 100 } : null,
      };
      if (!mem.curManual && !mem.gps && !offer.isAddOn) ctx.gpsAgeS = Infinity; // 位置なし
      judge = E.judgeHome(offer, ctx, s);
    } else judge = E.judgeNormal(offer, s);
    mem.lastResult = { judge, offer, source, sample, at: Date.now() };
    speak(judge.speech, judge.status);
    record(judge, offer, mode, source);
    render(); window.scrollTo(0, 0);
  }
  function deadlineMs(hhmm) {
    if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
    const [h, m] = hhmm.split(':').map(Number); const now = Date.now();
    const jst = new Date(now + 9 * 3600e3); const base = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate(), h, m) - 9 * 3600e3;
    return base < now - 6 * 3600e3 ? base + 24 * 3600e3 : base; // 深夜跨ぎ
  }
  function record(judge, offer, mode, source) {
    const sh = activeShift(); const n = judge.kind === 'home' ? judge.normal : judge;
    const cell = mem.gps && gpsAgeS() <= S().gpsMaxAgeS ? E.coarseCell(mem.gps.lat, mem.gps.lon, S().homeZone) : null;
    db.offers.push({
      id: 'of_' + uid(), at: Date.now(), shiftId: sh ? sh.id : null, mode, source,
      payoutYen: offer.payoutYen, durationS: offer.durationS, distanceM: offer.distanceM, isAddOn: !!offer.isAddOn,
      status: judge.status, normalStatus: n.status, hourly: n.metrics.hourly ?? null, profitHourly: n.metrics.profitHourly ?? null, profit: n.metrics.profit ?? null,
      dT: judge.metrics && judge.metrics.dT !== undefined ? judge.metrics.dT : null, dProfit: judge.metrics && judge.metrics.dProfit !== undefined ? judge.metrics.dProfit : null,
      dropArea: mode === 'home' ? (S().corridor.find((c) => c.id === mem.dropId) || {}).name || null : null, cell,
      cost: snapCost(), rule: E.VERSION.rule, mopedAdjusted: !!(n.metrics && n.metrics.mopedAdjusted), homeAdvantage: !!judge.homeAdvantage,
    });
    if (db.offers.length > 5000) db.offers = db.offers.slice(-5000);
    save();
  }

  /* ===== ナビ（ツーリングサポーターへ共有） =====
   * 実機確認：Googleマップの共有→ツーサポで検索結果の一番上に正しい場所が出て、タップで目的地に反映。
   * ここでは同じ共有シートで、住所等をツーサポへ直接渡す。宛先はメモリ内だけで保存しない（2時間で消去）。 */
  function navFresh() { if (mem.nav && Date.now() - mem.nav.at > 2 * 3600e3) mem.nav = null; return mem.nav || { addr: '', name: '', at: Date.now() }; }
  function verifiedFormats() {
    const ok = new Map();
    for (const v of db.verify) { const m = /^NAV-F:(.+)$/.exec(v.id); if (m) ok.set(m[1], v.status); }
    return ok;
  }
  function viewNav() {
    const n = navFresh(); const vf = verifiedFormats();
    const fmts = E.SHARE_FORMATS.filter((f) => f.needs.every((k) => k === 'addr' || k === 'name' || k === 'zip'));
    const mark = (id) => { const st = vf.get(id) || E.FORMAT_RESULTS[id]; return st ? '（' + st + '）' : ''; };
    const vv = n.addr ? E.validateAddress(E.splitZip(n.addr).addr) : null;
    const preview = vv ? (S().navKeepBuilding ? E.sanitizeDest(E.splitZip(n.addr).addr) : vv.addr) : '';
    return `<div class="card"><h2>ツーリングサポーターへ送る</h2>
      <button class="b" id="nOne">コピーした住所をツーサポへ</button>
      <p class="mut">停車中に、Uber等で住所をコピー → このボタン →（iOSの「ペースト」を許可）→ 共有先で「ツーリングサポーター」→ 検索結果をタップ。送る形式は実機で成功した <b>maps.google.com/?q=住所</b> です。</p>
      <label>住所</label><textarea id="nA" style="min-height:70px" placeholder="例 東京都新宿区西新宿2丁目8-1">${esc(n.addr)}</textarea>
      <p class="mut">送る住所：${preview ? esc(preview) : '（未入力）'}${vv && !vv.ok ? ' <b>※' + esc(vv.reason) + '（送る前に確認）</b>' : ''}</p>
      <label><input type="checkbox" id="nKB" style="width:auto" ${S().navKeepBuilding ? 'checked' : ''}> 建物名・部屋番号も送る（既定：送らない＝番地まで）</label>
      <button class="b sec" id="nGo">入力した住所をツーサポへ</button><button class="s" id="nClr">消す</button>
      <details><summary>形式を変える（検証用）</summary><select id="nF">${fmts.map((f) => `<option value="${f.id}" ${S().navFormat === f.id ? 'selected' : ''}>${esc(f.label)}${esc(mark(f.id))}</option>`).join('')}</select>
      <button class="s" id="nG">Googleマップで開く（予備）</button></details>
      <p class="mut" id="nMsg"></p></div>
      ${mem.lastStore && Date.now() - mem.lastStore.at < 3600e3 ? `<div class="card"><h2>店舗へ</h2><p class="mut">直近に読み取った店舗：<b>${esc(mem.lastStore.name)}</b>。店名での検索は<b>未確認</b>です（確認済みは住所）。店舗の住所が分かる場合は住所で送ってください。</p><button class="b sec" id="nStore">店名でツーサポへ（未確認）</button></div>` : ''}
      <div class="card"><h2>共有先の選択を1タップにする</h2><p class="mut">一度ツーリングサポーターに共有すると、共有シートの上段に出やすくなります。さらに、共有シートのアプリ列を右端までスクロール →「その他」→「編集」→ ツーリングサポーターを「よく使う項目」の先頭に追加すると、毎回左端に表示されます。</p></div>`;
  }
  bind.nav = (v) => {
    const keep = () => { mem.nav = { addr: $('#nA', v).value, at: Date.now() }; };
    $('#nA', v).oninput = keep;
    $('#nA', v).onchange = () => { keep(); render(); };
    $('#nKB', v).onchange = () => { S().navKeepBuilding = $('#nKB', v).checked; save(); render(); };
    $('#nClr', v).onclick = () => { mem.nav = null; render(); };
    $('#nF', v).onchange = () => { S().navFormat = $('#nF', v).value; S().navFormatUserSet = S().navFormat !== 'gQAddrUrl'; save(); };
    const send = async (raw) => {
      const z = E.splitZip(raw);
      if (!z.addr) { toast('住所がありません'); return; }
      const vv = E.validateAddress(z.addr);
      if (!vv.ok && mem.navForce !== z.addr) { mem.navForce = z.addr; $('#nMsg', v).textContent = vv.reason + '。住所を確認し、正しければもう一度押してください'; return; }
      if (vv.ok) z.addr = vv.addr;
      mem.navForce = null;
      const fmt = S().navFormat || 'gQAddrUrl';
      const p = fmt === 'gQAddrUrl' ? { url: E.tsusapoShareUrl(z.addr, { keepBuilding: S().navKeepBuilding }) } : E.buildShare(fmt, { addr: z.addr, zip: z.zip });
      if (!p || !(p.url || p.text || p.file)) { toast('この形式では送れません'); return; }
      const r = await shareNative(p);
      $('#nMsg', v).textContent = r;
    };
    $('#nOne', v).onclick = async () => {
      let t = '';
      try { t = await navigator.clipboard.readText(); } catch (e) { toast('貼り付けできませんでした。住所欄に貼り付けて「入力した住所をツーサポへ」を押してください'); return; }
      $('#nA', v).value = t; keep();
      await send(t);
    };
    $('#nGo', v).onclick = () => { keep(); send($('#nA', v).value); };
    const ns = $('#nStore', v); if (ns) ns.onclick = async () => { $('#nMsg', v).textContent = await shareNative({ url: E.TSUSAPO_URL_PREFIX + encodeURIComponent(mem.lastStore.name) }); };
    $('#nG', v).onclick = () => { keep(); const z = E.splitZip($('#nA', v).value); if (!z.addr) { toast('住所を入れてください'); return; } location.href = 'comgooglemaps://?q=' + encodeURIComponent(E.addressForSearch(z.addr)); };
  };
  async function shareNative(p) {
    if (!navigator.share) return '共有シートが使えません（ホーム画面版かSafariで開いてください）';
    const data = {};
    if (p.text) data.text = p.text;
    if (p.url) data.url = p.url;
    if (p.file) { const f = new File([p.file.body], p.file.name, { type: p.file.type }); if (navigator.canShare && navigator.canShare({ files: [f] })) data.files = [f]; else return 'この端末ではファイル共有ができません'; }
    try { await navigator.share(data); return '共有しました。ツーサポの検索結果をタップしてください'; }
    catch (e) {
      if (e.name === 'AbortError') return '共有を取り消しました';
      if (e.name === 'NotAllowedError') return '住所は入りました。もう一度「入力した住所をツーサポへ」を押してください（iOSの制限）';
      return '共有に失敗しました（' + e.name + '）';
    }
  }

  /* ===== 日報 ===== */
  function viewReport() {
    const s = S();
    const list = [...db.shifts].sort((a, b) => b.startAt - a.startAt);
    if (!mem.repId && list[0]) mem.repId = list[0].id;
    const sh = db.shifts.find((x) => x.id === mem.repId);
    let body = '<p class="mut">まだ稼働記録がありません。</p>';
    if (sh) {
      const r = E.shiftReport(sh, db.earnings, db.fuels, s);
      const evs = E.dedupeById(db.earnings.filter((e) => e.shiftId === sh.id));
      const est = db.offers.filter((o) => o.shiftId === sh.id);
      body = `<div class="kv">
        <div>確定売上</div><div><b>${yen(r.confirmed)}</b>（配送料${yen(r.fee)}・チップ${yen(r.tip)}・クエスト${yen(r.quest)}・調整${yen(r.adjust)}）</div>
        <div>稼働時間</div><div>${r.onlineS !== null ? fmtDur(r.onlineS) + '（休憩除く・待機含む）' : '稼働中'}</div>
        <div>稼働時給</div><div>${r.onlineHourly !== null ? yen(r.onlineHourly) + '/時' : '不明'}</div>
        <div>受注中時給</div><div>${r.workHourly !== null ? yen(r.workHourly) + '/時' : '受注中の時間が未入力'}</div>
        <div>走行</div><div>${r.km !== null ? r.km.toFixed(1) + 'km' : 'メーター未入力'}</div>
        <div>変動費</div><div>${r.variableCost !== null ? yen(r.variableCost) + '（' + (r.method === 'actual' ? '給油実費＋維持費' : '推定燃料費＋維持費') + '）' : '不明'}</div>
        <div>変動費を引いた利益</div><div>${yen(r.profit)}</div>
        <div>現金精算</div><div>${yen(r.cashClearing)}（売上に含めません）</div>
        <div>判定した提示</div><div>${est.length}件（見込み値・確定とは別）</div></div>
        <h3>確定売上を追加</h3>
        <div class="row"><select id="et">${Object.entries(E.EARNING_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><input id="ea" inputmode="numeric" placeholder="金額（円）"></div>
        <button class="b" id="eadd">追加</button>
        <table><tr><th>種別</th><th>金額</th><th></th></tr>${evs.map((e) => `<tr><td>${esc(E.EARNING_TYPES[e.type])}</td><td>${yen(e.amountYen)}</td><td><button class="s" data-del="${e.id}">削除</button></td></tr>`).join('')}</table>
        <h3>給油（実費方式で使用）</h3><div class="row"><input id="fa" inputmode="numeric" placeholder="給油額（円）"><button class="s" id="fadd">追加</button></div>
        <p class="mut">${db.fuels.filter((f) => f.shiftId === sh.id).map((f) => yen(f.amountYen)).join('、') || 'なし'}</p>
        <div class="row"><div><label>メーター開始</label><input id="os" inputmode="decimal" value="${esc(sh.odoStart)}"></div><div><label>メーター終了</label><input id="oe" inputmode="decimal" value="${esc(sh.odoEnd)}"></div></div>
        <label>受注中の時間（分）</label><input id="wm2" inputmode="numeric" value="${esc(sh.workMin)}"><button class="s" id="ssave">保存</button>`;
    }
    return `<div class="card"><h2>日報</h2>
      <select id="rsel">${list.map((x) => `<option value="${x.id}" ${x.id === mem.repId ? 'selected' : ''}>${E.dayKey(x.startAt, s.dayBoundary)} ${E.fmtJst(x.startAt)}〜${x.endAt ? E.fmtJst(x.endAt) : '稼働中'} ${x.mode === 'home' ? '帰宅' : '通常'}</option>`).join('')}</select>
      ${body}</div>
      <div class="card"><h2>書き出し・取り込み</h2>
      <p class="mut">CSVには自宅区域・顧客情報・画像・読取全文を含めません。</p>
      <button class="s" id="x1">稼働CSV</button><button class="s" id="x2">確定売上CSV</button><button class="s" id="x3">判定履歴CSV</button>
      <label>確定売上CSVの取り込み（同じ行は二重になりません）</label><input type="file" id="imp" accept=".csv,text/csv">
      <label>ショートカット判定記録（ued-log.jsonl）の取り込み</label><input type="file" id="impsc" accept=".jsonl,.json,.txt,application/json,text/plain"></div>`;
  }
  function fmtDur(s) { const m = Math.round(s / 60); return Math.floor(m / 60) + '時間' + (m % 60) + '分'; }
  bind.report = (v) => {
    const sel = $('#rsel', v); if (sel) sel.onchange = () => { mem.repId = sel.value; render(); };
    const sh = db.shifts.find((x) => x.id === mem.repId);
    const ea = $('#eadd', v);
    if (ea && sh) ea.onclick = () => {
      const a = num($('#ea', v).value); if (a === null || a < 0) { toast('金額を入力してください'); return; }
      const type = $('#et', v).value;
      db.earnings.push({ id: E.eventId([sh.id, type, a, Date.now()]), shiftId: sh.id, day: E.dayKey(sh.startAt, S().dayBoundary), type, amountYen: Math.round(a) });
      save(); render();
    };
    $$('[data-del]', v).forEach((b) => b.onclick = () => { db.earnings = db.earnings.filter((e) => e.id !== b.dataset.del); save(); render(); });
    const fa = $('#fadd', v); if (fa && sh) fa.onclick = () => { const a = num($('#fa', v).value); if (a === null) return; db.fuels.push({ id: 'fu_' + uid(), shiftId: sh.id, amountYen: Math.round(a) }); save(); render(); };
    const ss = $('#ssave', v); if (ss && sh) ss.onclick = () => { sh.odoStart = num($('#os', v).value); sh.odoEnd = num($('#oe', v).value); sh.workMin = num($('#wm2', v).value); save(); toast('保存しました'); render(); };
    $('#x1', v).onclick = () => download('shifts.csv', E.toCSV(db.shifts.map((x) => { const r = E.shiftReport(x, db.earnings, db.fuels, S()); return { day: E.dayKey(x.startAt, S().dayBoundary), start_utc: new Date(x.startAt).toISOString(), end_utc: x.endAt ? new Date(x.endAt).toISOString() : '', mode: x.mode, confirmed_yen: r.confirmed, online_min: r.onlineS !== null ? Math.round(r.onlineS / 60) : '', work_min: x.workMin ?? '', km: r.km ?? '', variable_cost_yen: r.variableCost !== null ? Math.round(r.variableCost) : '', profit_yen: r.profit !== null ? Math.round(r.profit) : '' }; }), ['day', 'start_utc', 'end_utc', 'mode', 'confirmed_yen', 'online_min', 'work_min', 'km', 'variable_cost_yen', 'profit_yen']));
    $('#x2', v).onclick = () => download('earnings.csv', E.toCSV(db.earnings, ['id', 'shiftId', 'day', 'type', 'amountYen']));
    $('#x3', v).onclick = () => download('offers.csv', E.toCSV(db.offers.map((o) => Object.assign({}, o, { at_utc: new Date(o.at).toISOString(), cell: o.cell === 'home-excluded' ? '' : o.cell })), ['id', 'at_utc', 'mode', 'source', 'payoutYen', 'durationS', 'distanceM', 'isAddOn', 'status', 'normalStatus', 'hourly', 'profitHourly', 'profit', 'dT', 'dProfit', 'dropArea', 'cell', 'rule']));
    $('#impsc', v).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const have = new Set(db.offers.map((o) => o.id)); let added = 0, skipped = 0;
      for (const line of (await f.text()).split(/\r?\n/)) {
        let r; try { r = JSON.parse(line); } catch (err) { continue; }
        if (!r || r.kind !== 'offer' || !r.id || !Number.isFinite(r.at)) continue;
        if (have.has(r.id)) { skipped++; continue; }
        const sh = db.shifts.find((x) => r.at >= x.startAt && r.at <= (x.endAt || Infinity));
        db.offers.push({ id: r.id, at: r.at, shiftId: sh ? sh.id : null, mode: r.mode, source: 'shortcut' + (r.synthetic ? '-synthetic' : ''),
          payoutYen: r.payoutYen, durationS: r.durationS, distanceM: r.distanceM, isAddOn: !!r.isAddOn, status: r.status, normalStatus: r.normalStatus,
          hourly: r.hourly, profitHourly: r.profitHourly, profit: r.profit, dT: r.dT, dProfit: r.dProfit, dropArea: r.dropArea, cell: null, cost: r.cost, rule: r.rule, latencyMs: r.latencyMs ?? null });
        have.add(r.id); added++;
      }
      save(); toast(`取り込み：追加${added}件・重複${skipped}件`); render();
    };
    $('#imp', v).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const rows = E.parseCSV(await f.text()).filter((r) => r.id && r.type && E.EARNING_TYPES[r.type] && Number.isFinite(Number(r.amountYen)))
        .map((r) => ({ id: r.id, shiftId: r.shiftId, day: r.day, type: r.type, amountYen: Math.round(Number(r.amountYen)) }));
      const m = E.mergeEarnings(db.earnings, rows); db.earnings = m.list; save(); toast(`取り込み：追加${m.added}件・更新${m.updated}件`); render();
    };
  };
  function download(name, text, type) {
    const blob = new Blob([text], { type: type || 'text/csv' }); const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* ===== 分析 ===== */
  function viewAnalysis() {
    const offs = db.offers.filter((o) => !o.isAddOn && !/synthetic|ocr/.test(o.source || '')); // 合成・検証用の読取は分析に入れない
    const byHour = E.analyzeOffers(offs, { key: (x) => E.jstHour(x.at) });
    const wd = '日月火水木金土';
    const byWd = E.analyzeOffers(offs, { key: (x) => E.jstWeekday(x.at) });
    const tbl = (rows, fmt) => `<table><tr><th>区分</th><th>n</th><th>利益時給中央値</th><th>条件内率</th><th>欠測率</th></tr>${rows.map((r) => `<tr><td>${fmt(r.key)}</td><td>${r.n}</td><td>${r.enough ? yen(r.median) : 'データ不足'}</td><td>${r.enough ? Math.round(r.okRate * 100) + '%' : '-'}</td><td>${Math.round(r.missingRate * 100)}%</td></tr>`).join('')}</table>`;
    const shifts = db.shifts.filter((x) => x.endAt).map((x) => E.shiftReport(x, db.earnings, db.fuels, S())).filter((r) => r.onlineHourly !== null);
    const hs = shifts.map((r) => r.onlineHourly);
    return `<div class="card"><h2>提示の傾向（本人の判定記録）</h2>
      <p class="mut">n&lt;20の区分は順位付けせず「データ不足」と表示します。判定した提示だけの集計で、Uberの需要や次の案件を予測するものではありません。受けなかった案件の実績は含みません。</p>
      <h3>時間帯（JST）</h3>${byHour.length ? tbl(byHour, (k) => k + '時') : '<p class="mut">記録なし</p>'}
      <h3>曜日</h3>${byWd.length ? tbl(byWd, (k) => wd[k]) : '<p class="mut">記録なし</p>'}</div>
      <div class="card"><h2>稼働時給（確定売上）</h2><div class="kv"><div>終了済み稼働</div><div>${shifts.length}回</div>
      <div>中央値</div><div>${hs.length ? yen(E.median(hs)) + '/時' : '不明'}</div></div>
      <p class="mut">${shifts.length < 20 ? '回数が少ないため参考値です。' : ''}</p></div>`;
  }

  // Scriptable用の設定コード（自宅除外区域・記録は含めない）
  function settingsCode() {
    const st = JSON.parse(JSON.stringify(S())); delete st.homeZone; delete st.vehicle;
    return 'UEDCFG1' + JSON.stringify({ settings: st, app: E.VERSION.app });
  }

  /* ===== 設定 ===== */
  function viewSettings() {
    const s = S();
    const f = (id, label, val, mode, ph) => `<div><label>${label}</label><input id="${id}" inputmode="${mode || 'decimal'}" value="${esc(val ?? '')}" placeholder="${esc(ph || '')}"></div>`;
    return `<div class="card"><h2>車両と原価</h2><p class="mut">${esc(s.vehicle)}</p>
      <div class="row">${f('sF', '燃費（km/L）', s.kmPerL)}${f('sP', 'ガソリン単価（円/L）', s.fuelPriceYenPerL)}</div>
      <div class="row">${f('sM', '変動維持費（円/km）', s.maintYenPerKm, 'decimal', '未設定')}${f('sFix', '固定費（円/日・参考）', s.fixedDailyYen, 'numeric', '未設定')}</div>
      <label><input type="checkbox" id="sMI" style="width:auto" ${s.maintIncludesFixed ? 'checked' : ''}> 維持費に保険・税などの固定費を含めている</label>
      ${s.maintIncludesFixed && s.fixedDailyYen ? '<div class="warn">固定費が維持費と固定費の両方に入っている可能性があります（二重控除）。</div>' : ''}
      <label>日報の利益方式</label><select id="sPM"><option value="estimate" ${s.profitMethod === 'estimate' ? 'selected' : ''}>推定燃料費＋維持費（給油額は引かない）</option><option value="actual" ${s.profitMethod === 'actual' ? 'selected' : ''}>給油実費＋維持費（推定燃料費は引かない）</option></select>
      <p class="mut">維持費（タイヤ・オイル等の距離比例費）は実測値を入れてください。未設定のままなら「利益」は出しません。</p></div>
      <div class="card"><h2>判定基準（提案初期値）</h2>
      <div class="row">${f('sTh', '最低 利益時給（円/時）', s.minProfitHourly, 'numeric')}${f('sNb', '「条件付き」幅（%）', s.nearBandPct, 'numeric')}</div>
      <div class="row">${f('sMinY', '最低 利益額（円・任意）', s.minProfitYen, 'numeric', '未設定')}${f('sHo', '受け渡し等の追加（分）', s.handoffMin, 'numeric')}</div>
      <div class="row">${f('sMx', '帰宅 追加時間上限（分）', s.maxExtraMin, 'numeric')}${f('sMe', '帰宅 最低追加利益（円）', s.minExtraProfitYen, 'numeric')}</div>
      <div class="row">${f('sMeh', '帰宅 最低追加時給（任意）', s.minExtraHourly, 'numeric', '未設定')}${f('sGa', 'GPS有効秒数', s.gpsMaxAgeS, 'numeric')}</div>
      <p class="mut">受け渡し等の追加は、Uberの表示時間に含まれないと確認できた場合だけ入れてください（既定0）。</p></div>
      <div class="card"><h2>音声（ヘルメットのスピーカー）</h2>
      <label><input type="checkbox" id="sV" style="width:auto" ${s.voice ? 'checked' : ''}> 読み上げる</label>
      <label><input type="checkbox" id="sB" style="width:auto" ${s.beep ? 'checked' : ''}> 判定音を先に鳴らす（このアプリのみ）</label>
      <h3>通常モードで読む項目（順番どおり）</h3><div class="chips">${[['rec','おすすめ度'],['reward','報酬'],['hourly','時給'],['distance','距離'],['time','時間']].map(([k, l]) => `<button data-vi="${k}" class="${(s.voiceItems || []).includes(k) ? 'on' : ''}">${l}</button>`).join('')}</div>
      <h3>帰宅モードで読む項目</h3><div class="chips">${[['rec','おすすめ度'],['extraMin','追加時間'],['extraProfit','追加利益'],['closer','家に近づく分'],['reward','報酬']].map(([k, l]) => `<button data-vh="${k}" class="${(s.voiceItemsHome || []).includes(k) ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="row3">${f('rwOk', 'おすすめの言葉', s.recWords.ok, 'text')}${f('rwCond', 'まあまあの言葉', s.recWords.cond, 'text')}${f('rwNg', '見送りの言葉', s.recWords.ng, 'text')}</div>
      <div class="row">${f('sVM', '最大文字数（超えた項目は省く）', s.voiceMaxChars, 'numeric')}${f('sVR', '読み上げ速度（このアプリ 0.5〜2）', s.voiceRate)}</div>
      <p class="mut">例：「${esc(E.judgeNormal({ payoutYen: 900, durationS: 1800, distanceM: 9000, layout: 'x' }, Object.assign({}, s, { maintYenPerKm: s.maintYenPerKm ?? 8 })).speech)}」。ショートカットの読み上げ速度は「テキストを読み上げる」アクションで設定します。短いほどツーリングサポーターの案内を妨げにくくなります。</p>
      <div><label>集計の日付区切り</label><select id="sDB"><option value="0" ${+s.dayBoundary === 0 ? 'selected' : ''}>0時</option><option value="4" ${+s.dayBoundary === 4 ? 'selected' : ''}>4時</option></select></div></div>
      <div class="card"><h2>原付（49cc）の考慮</h2>
      <div class="row">${f('sMop', '平均速度の上限（km/h、0で補正なし）', s.mopedAvgKmh)}<div></div></div>
      <p class="mut">Uberの表示時間が「距離÷この速度」より短いときは、時間を長めに見積もって時給・帰宅時間を計算します（法定30km/h・二段階右折・信号を含む平均）。表示値は記録に残します。</p>
      <label><input type="checkbox" id="sRMC" style="width:auto" ${s.requireMopedCorridor ? 'checked' : ''}> 帰宅判定は、ツーサポの原付設定で測った回廊だけで「おすすめ」にする（未確認なら「まあまあ」まで）</label></div>
      <div class="card"><h2>帰宅回廊（地域→自宅）</h2>
      <p class="mut">自宅の座標は保存しません。代わりに各地域から自宅までの所要（分・km）を登録します。ツーリングサポーター（原付設定）で自宅までのルート検索をした到着予想を停車中に写すのがおすすめです。±%は誤差幅。未設定の地域は帰宅判定不可になります。</p>
      <div style="overflow-x:auto"><table class="corr"><tr><th>地域</th><th>分</th><th>km</th><th>±%</th><th>原付</th><th></th></tr>
      ${s.corridor.map((c) => `<tr data-id="${c.id}"><td><input data-k="name" value="${esc(c.name)}">${c.sample ? '<span class="badge">架空</span>' : ''}</td><td><input data-k="minToHome" inputmode="numeric" value="${esc(c.minToHome ?? '')}" style="width:64px"></td><td><input data-k="kmToHome" inputmode="decimal" value="${esc(c.kmToHome ?? '')}" style="width:64px"></td><td><input data-k="spreadPct" inputmode="numeric" value="${esc(c.spreadPct ?? '')}" style="width:52px"></td><td><input type="checkbox" data-moped="${c.id}" ${c.moped ? 'checked' : ''} style="width:auto"></td><td><button class="s" data-rm="${c.id}">×</button></td></tr>`).join('')}</table></div>
      <p class="mut">「原付」は、その地域→自宅の所要をツーサポの原付（49cc）設定で調べた時にチェックします。</p>
      <button class="s" id="cMopAll">表示中の値はすべて原付設定で測った</button><button class="s" id="cAdd">地域を追加（現在地）</button><button class="s" id="cSample">架空の試験値を入れる</button><button class="s" id="cClear">所要を全て消す</button>
      <h3>自宅付近の記録除外</h3><p class="mut">${s.homeZone ? '設定済み（半径800m内の位置区画を記録しません。書き出しにも含めません）' : '未設定'}</p>
      <button class="s" id="hz">自宅にいる時に押す：現在地を除外区域にする</button>${s.homeZone ? '<button class="s" id="hzc">除外区域を消す</button>' : ''}</div>
      <div class="card"><h2>G-UBER（利用根拠の確認）</h2>
      <p class="mut">Uber日本の配達パートナー契約（公開版7.2）にはスクレイピング等の制限があり、画面の文字読取の明示的な許可は確認できていません。ご自身が同意した現行契約とUberへの問い合わせ回答等で根拠を確認できるまで、実画面の読取は使わないでください。この設定は本人の記録であり、規約上の安全を保証するものではありません。</p>
      <label><input type="checkbox" id="gU" style="width:auto" ${s.gateUber.confirmed ? 'checked' : ''}> 利用根拠を自分で確認した</label>
      <label>根拠のメモ（回答日・範囲など）</label><input id="gN" value="${esc(s.gateUber.note)}"></div>
      <button class="b" id="sSave">設定を保存</button>
      <div class="card"><h2>データ</h2>
      <button class="s" id="bk">バックアップ（JSON）</button><button class="s" id="scc">設定コードをコピー（Scriptable用）</button><button class="s" id="scx">設定をファイルに書き出す</button><label>バックアップから復元</label><input type="file" id="rs" accept=".json,application/json">
      <button class="b red" id="wipe">全データを削除</button>
      <p class="mut">データはこのiPhoneのこのアプリ内（ホーム画面版とSafari版は別保存）だけにあります。外部へ送信しません。バックアップには自宅除外区域を含めません。</p></div>`;
  }
  bind.settings = (v) => {
    const s = S();
    const corrFromDom = () => $$('tr[data-id]', v).forEach((tr) => {
      const c = s.corridor.find((x) => x.id === tr.dataset.id); if (!c) return;
      $$('input[data-k]', tr).forEach((i) => { const k = i.dataset.k; const old = c[k]; c[k] = k === 'name' ? i.value.trim() || c.name : num(i.value); if (k !== 'name' && old !== c[k]) { c.sample = false; c.moped = false; } });
    });
    $('#sSave', v).onclick = () => {
      const g = (id) => num($('#' + id, v).value);
      const F = g('sF'), P = g('sP');
      if (F !== null && F <= 0) { toast('燃費は0より大きい値にしてください'); return; }
      if (P !== null && P <= 0) { toast('ガソリン単価は0より大きい値にしてください'); return; }
      Object.assign(s, { kmPerL: F, fuelPriceYenPerL: P, maintYenPerKm: g('sM'), fixedDailyYen: g('sFix'), maintIncludesFixed: $('#sMI', v).checked, profitMethod: $('#sPM', v).value,
        minProfitHourly: g('sTh'), nearBandPct: g('sNb') ?? 10, minProfitYen: g('sMinY'), handoffMin: g('sHo') ?? 0, maxExtraMin: g('sMx'), minExtraProfitYen: g('sMe'), minExtraHourly: g('sMeh'), gpsMaxAgeS: g('sGa') || 30,
        voice: $('#sV', v).checked, voiceStyle: 'custom', beep: $('#sB', v).checked, voiceRate: Math.min(2, Math.max(0.5, g('sVR') || 1.1)), dayBoundary: Number($('#sDB', v).value),
        voiceItems: $$('[data-vi].on', v).map((b) => b.dataset.vi), voiceItemsHome: $$('[data-vh].on', v).map((b) => b.dataset.vh), voiceMaxChars: g('sVM') || 24,
        recWords: { ok: $('#rwOk', v).value.trim() || 'おすすめ', cond: $('#rwCond', v).value.trim() || 'まあまあ', ng: $('#rwNg', v).value.trim() || '見送り', na: '判定不可' },
        mopedAvgKmh: g('sMop') ?? 0, requireMopedCorridor: $('#sRMC', v).checked });
      if (!s.voiceItems.length) s.voiceItems = ['rec'];
      if (!s.voiceItemsHome.length) s.voiceItemsHome = ['rec'];
      corrFromDom();
      const gu = $('#gU', v).checked;
      s.gateUber = { confirmed: gu, note: $('#gN', v).value.slice(0, 200), at: gu ? (s.gateUber.at || Date.now()) : null };
      if (save()) toast('保存しました'); render();
    };
    $$('[data-rm]', v).forEach((b) => b.onclick = () => { s.corridor = s.corridor.filter((c) => c.id !== b.dataset.rm); save(); render(); });
    $$('[data-vi],[data-vh]', v).forEach((b) => b.onclick = () => b.classList.toggle('on')); // 保存ボタンで確定
    $$('[data-moped]', v).forEach((b) => b.onchange = () => { const c = s.corridor.find((x) => x.id === b.dataset.moped); if (c) { c.moped = b.checked; save(); } });
    $('#cMopAll', v).onclick = () => { corrFromDom(); s.corridor.forEach((c) => { if (E.corridorUsable(c) && !c.sample) c.moped = true; }); save(); toast('所要が入っている地域（架空値を除く）を原付確認済みにしました'); render(); };
    $('#cAdd', v).onclick = () => {
      corrFromDom();
      if (!mem.gps) { startGps(); toast('位置を取得中です。数秒後にもう一度押してください'); return; }
      s.corridor.push({ id: 'c' + uid(), name: '地点' + (s.corridor.length + 1), lat: +mem.gps.lat.toFixed(3), lon: +mem.gps.lon.toFixed(3), keywords: [], minToHome: null, kmToHome: null, spreadPct: 10 });
      save(); render();
    };
    $('#cSample', v).onclick = () => {
      // 架空の試験値（実測ではない）。東へ行くほど自宅から遠い想定。
      const sample = { '渋谷': [95, 31], '新宿': [85, 28], '幡ヶ谷・笹塚': [78, 26], '下北沢': [88, 28], '中野': [72, 23], '高円寺': [66, 21], '阿佐ヶ谷': [61, 19], '荻窪': [55, 17], '鷺ノ宮': [55, 17], '上石神井': [42, 12], '吉祥寺': [45, 13], '田無': [30, 8], '花小金井': [24, 6], '小平': [15, 3.5], '東村山': [6, 1.5] };
      s.corridor.forEach((c) => { if (sample[c.name]) { c.minToHome = sample[c.name][0]; c.kmToHome = sample[c.name][1]; c.sample = true; c.moped = false; } });
      save(); toast('架空の試験値を入れました。実際の値に置き換えてください'); render();
    };
    $('#cClear', v).onclick = () => { s.corridor.forEach((c) => { c.minToHome = null; c.kmToHome = null; c.sample = false; }); save(); render(); };
    $('#hz', v).onclick = () => { if (!mem.gps) { startGps(); toast('位置を取得中です。数秒後にもう一度押してください'); return; } s.homeZone = { lat: mem.gps.lat, lon: mem.gps.lon, radiusM: 800 }; save(); toast('除外区域を設定しました'); render(); };
    const hzc = $('#hzc', v); if (hzc) hzc.onclick = () => { s.homeZone = null; save(); render(); };
    $('#bk', v).onclick = () => { const d = JSON.parse(JSON.stringify(db)); d.settings.homeZone = null; d.exportedAt = new Date().toISOString(); download('ued-backup.json', JSON.stringify(d), 'application/json'); };
    $('#scc', v).onclick = async () => { try { await navigator.clipboard.writeText(settingsCode()); toast('コピーしました。Scriptableの UED →「設定コードを取り込む」'); } catch (e) { toast('コピーできませんでした'); } };
    $('#scx', v).onclick = () => { const st = JSON.parse(JSON.stringify(S())); st.homeZone = null; download('ued-settings-export.json', JSON.stringify({ settings: st, exportedAt: new Date().toISOString(), app: E.VERSION.app }), 'application/json'); toast('「ファイル」に保存し、Scriptableの ued-config で取り込んでください'); };
    $('#rs', v).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { const d = JSON.parse(await f.text()); if (!d.settings || !Array.isArray(d.shifts)) throw new Error('形式');
        const hz = db.settings.homeZone; db = d; db.settings = Object.assign({}, DEFAULT_SETTINGS, d.settings, { homeZone: hz });
        for (const k of ['shifts', 'offers', 'earnings', 'fuels', 'verify']) db[k] = db[k] || [];
        if (save()) toast('復元しました'); render();
      } catch (err) { toast('復元できませんでした（形式が違います）'); }
    };
    $('#wipe', v).onclick = () => {
      if (!mem.wipeArmed) { mem.wipeArmed = true; toast('もう一度押すと全データを削除します（元に戻せません）'); setTimeout(() => { mem.wipeArmed = false; }, 5000); return; }
      mem.wipeArmed = false;
      try { localStorage.removeItem(KEY); } catch (e) { /* noop */ }
      if ('caches' in window) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k)));
      db = load(); mem.lastResult = null; toast('削除しました'); render();
    };
  };

  /* ===== 検証 ===== */
  function viewLab() {
    const vr = db.verify.slice(-12).reverse();
    return `<div class="card"><h2>検証ラボ</h2>
      <p class="mut">未検証の機能（画面共有・文字認識・背景での音声・ツーリングサポーター連携・ショートカット）を、Uberの実画面を使わずに試すページです。結果は「未実施／合格／不合格／対象外」で端末内に記録します。</p>
      <a href="setup.html"><button class="b">導入ガイド（Scriptable・ショートカット）</button></a><a href="verify.html"><button class="b sec">検証ラボを開く</button></a><a href="verify.html#v5"><button class="b sec">ツーサポ共有形式テスター（V5）</button></a></div>
      <div class="card"><h2>直近の検証記録</h2>${vr.length ? `<table><tr><th>試験</th><th>結果</th><th>メモ</th></tr>${vr.map((x) => `<tr><td>${esc(x.id)}</td><td>${esc(x.status)}</td><td style="text-align:left">${esc(x.note || '')}</td></tr>`).join('')}</table>` : '<p class="mut">まだありません</p>'}</div>
      <div class="card"><h2>状態</h2><div class="kv">
      <div>版</div><div>${E.VERSION.app}（規則${E.VERSION.rule}・解析${E.VERSION.layout}）</div>
      <div>表示形態</div><div>${navigator.standalone || matchMedia('(display-mode: standalone)').matches ? 'ホーム画面アプリ' : 'Safari'}</div>
      <div>読み上げ</div><div>${'speechSynthesis' in window ? '利用可（実機の背景再生は未検証）' : '非対応'}</div>
      <div>画面共有API</div><div>${navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia ? 'あり（他アプリ前面での継続は未検証）' : 'なし'}</div>
      <div>ツーサポ直接連携</div><div>未確認</div></div></div>`;
  }

  /* ---------- ショートカット等からの入力（#ocr= / #offer=） ---------- */
  function handleHash() {
    const h = location.hash.slice(1); if (!h) return;
    const q = new URLSearchParams(h);
    history.replaceState(null, '', location.pathname + location.search); // 履歴に全文を残さない
    if (q.has('ocr')) { go('judge'); fromText(q.get('ocr')); toast('読み上げが鳴らない場合は「もう一度読み上げ」を押してください'); }
    else if (q.has('r')) { mem.f = { R: q.get('r'), T: q.get('t'), D: q.get('d') }; go('judge'); runJudge('shortcut'); }
  }
  window.addEventListener('hashchange', handleHash);

  /* ---------- 埋め込み表示（お試し）の検出 ---------- */
  let framed = false; try { framed = window.self !== window.top; } catch (e) { framed = true; }
  if (framed) {
    const n = document.createElement('div'); n.className = 'gate';
    n.textContent = 'お試し表示です：位置情報・画面共有・共有シート・CSV書き出し・オフライン動作・データの長期保存は使えません。本番はGitHub Pages等に置いたホーム画面版を使ってください。';
    document.body.insertBefore(n, document.querySelector('main'));
  }

  /* ---------- 起動 ---------- */
  $('#ver').textContent = 'v' + E.VERSION.app;
  $$('#tabs button').forEach((b) => b.onclick = () => go(b.dataset.tab));
  document.addEventListener('touchend', unlockAudio, { once: true, passive: true });
  document.addEventListener('click', unlockAudio, { once: true });
  if (activeShift()) { startGps(); mem.wantWake = true; tab = 'shift'; }
  go(tab);
  handleHash();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  setInterval(() => { if (tab === 'shift' || tab === 'judge') renderPill(); }, 5000);
  window.__ued = { get db() { return db; }, E }; // テスト用
})();
