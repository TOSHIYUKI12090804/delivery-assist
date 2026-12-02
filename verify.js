/* 検証ラボ：未検証機能を合成データで試す。画像・読取全文は保存しない。 */
(function () {
  'use strict';
  const E = window.UED; const KEY = 'ued.v1';
  const $ = (s) => document.querySelector(s); const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function db() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } }
  function settings() { const d = db(); return (d && d.settings) || { kmPerL: 67.1, fuelPriceYenPerL: 165, maintYenPerKm: null, minProfitHourly: 1500, nearBandPct: 10 }; }
  function logVerify(id, status, note) {
    let d = db(); if (!d) d = { schema: 1, settings: null, shifts: [], offers: [], earnings: [], fuels: [], verify: [] };
    d.verify = d.verify || [];
    d.verify.push({ id, status, note: String(note || '').slice(0, 300), at: new Date().toISOString(), ua: navigator.userAgent.replace(/\s+/g, ' ').slice(0, 160), standalone: !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches) });
    if (!d.settings) delete d.settings;
    try { localStorage.setItem(KEY, JSON.stringify(d)); toast('記録しました：' + id + ' ' + status); } catch (e) { toast('記録に失敗しました'); }
    renderLog();
  }
  function toast(t) { const el = $('#toast'); el.textContent = t; el.className = 'show'; el.style.cssText = 'position:fixed;left:50%;bottom:30px;transform:translateX(-50%);background:#000c;color:#fff;padding:10px 16px;border-radius:10px;z-index:30'; clearTimeout(el._t); el._t = setTimeout(() => { el.style.opacity = 0; }, 2500); }
  function speak(t) { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'ja-JP'; speechSynthesis.speak(u); return u; } catch (e) { return null; } }

  // 結果ボタン
  $$('.res').forEach((el) => {
    const id = el.dataset.id; const opts = (el.dataset.opts || '合格,不合格,未実施,対象外').split(',');
    el.innerHTML = `<label>${esc(id)} の結果</label><input placeholder="メモ（数値・条件。個人情報は書かない）" data-note>` + opts.map((o) => `<button class="s" data-st="${esc(o)}">${esc(o)}</button>`).join('');
    el.querySelectorAll('[data-st]').forEach((b) => b.onclick = () => logVerify(id, b.dataset.st, el.querySelector('[data-note]').value + (el._auto ? ' | 自動計測: ' + el._auto : '')));
  });
  function setAuto(id, text) { const el = document.querySelector(`.res[data-id="${id}"]`); if (el) el._auto = text; }

  /* ---------- V1 合成カード ---------- */
  const CARDS = {
    T019: { lines: ['12:05', '配達リクエスト', '¥1,250', '見込み額（チップ込み）', '合計 25分 (5.6 km)', '受取: テスト食堂 渋谷店', 'お届け: 杉並区上荻'], truth: { R: 1250, T: 1500, D: 5600 } },
    T033: { lines: ['21:00', '配達リクエスト', '¥900', '見込み額', '合計 30分 (9 km)', '受取: テスト食堂 新宿店', 'お届け: 西東京市田無町'], truth: { R: 900, T: 1800, D: 9000 } },
    T020: { lines: ['12:41', '配達リクエスト', '￥１，２５０', '見込み額', '合計　２５分（５．６ｋｍ）', '受取: テスト食堂 中野店', 'お届け: 中野区野方'], truth: { R: 1250, T: 1500, D: 5600 } },
    T025: { lines: ['22:10', '追加の配達', '+¥500', '+5分 +1 km', 'お届け: 小平市小川町'], truth: { R: 500, T: 300, D: 1000, add: true } },
    T030: { lines: ['13:20', '買い物の注文', '¥1,500', '合計 40分 (5 km)'], truth: null },
    NAV: { lines: ['お届け中（合成）', '施設: 東京都庁', '住所: 東京都新宿区西新宿2丁目8-1'], truth: null, nav: true },
  };
  function randomCard(rng) {
    const R = Math.round((300 + rng() * 1700) / 10) * 10, T = Math.round(8 + rng() * 52), D = Math.round((1 + rng() * 14) * 10) / 10;
    const hh = String(Math.floor(rng() * 24)).padStart(2, '0') + ':' + String(Math.floor(rng() * 60)).padStart(2, '0');
    const fw = rng() < 0.2; const z = (s) => (fw ? s.replace(/[0-9]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)) : s);
    return { lines: [hh, '配達リクエスト', '¥' + z(R.toLocaleString('en-US')), '見込み額', z(`合計 ${T}分 (${D} km)`), '受取: テスト食堂', 'お届け: 杉並区荻窪'], truth: { R, T: T * 60, D: Math.round(D * 1000) }, dark: rng() < 0.4, scale: 0.85 + rng() * 0.3 };
  }
  function drawCard(cv, card, dark) {
    const g = cv.getContext('2d'); const W = cv.width, H = cv.height; const sc = card.scale || 1;
    g.fillStyle = dark ? '#121212' : '#ffffff'; g.fillRect(0, 0, W, H);
    g.fillStyle = dark ? '#1f1f1f' : '#f1f1f1'; g.fillRect(40, 220, W - 80, H - 380);
    g.fillStyle = dark ? '#ffcc00' : '#b00020'; g.font = 'bold 34px sans-serif'; g.fillText('【検証用・合成カード】実在の案件ではありません', 60, 120);
    let y = 330;
    card.lines.forEach((l, i) => {
      const big = /^[+]?[¥￥]/.test(l);
      g.font = `${big ? 'bold ' : ''}${Math.round((big ? 120 : i === 0 ? 40 : 58) * sc)}px "Hiragino Sans","Noto Sans CJK JP",sans-serif`;
      g.fillStyle = dark ? (big ? '#ffffff' : '#d0d0d0') : (big ? '#000000' : '#333333');
      g.fillText(l, 90, y); y += Math.round((big ? 160 : 100) * sc);
    });
  }
  let curCard = null;
  function pickCard() { const v = $('#cv').value; if (v === 'rnd') { const r = mulberry(Date.now() & 0xffff); return randomCard(r); } return CARDS[v]; }
  $('#showCard').onclick = () => { curCard = pickCard(); drawCard($('#cardCv'), curCard, $('#ct').value === 'dark'); $('#cardWrap').classList.add('show'); $('#cardTruth').textContent = '正解：' + (curCard.nav ? 'ナビ送信で東京都新宿区西新宿2丁目8-1' : curCard.truth ? `${curCard.truth.R}円・${curCard.truth.T / 60}分・${curCard.truth.D / 1000}km${curCard.truth.add ? '（追加）' : ''}` : '未対応レイアウト→判定不可が正解'); };
  $('#cardClose').onclick = () => $('#cardWrap').classList.remove('show');
  $('#saveCard').onclick = async () => {
    curCard = pickCard(); const cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1500; drawCard(cv, curCard, $('#ct').value === 'dark');
    cv.toBlob(async (b) => {
      const f = new File([b], 'synthetic-card.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f] }); } catch (e) { /* キャンセル */ } }
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'synthetic-card.png'; a.click(); }
    });
  };
  function mulberry(a) { return function () { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  /* ---------- V2 OCR ---------- */
  let worker = null;
  async function getWorker(out) {
    if (worker) return worker;
    if (!window.Tesseract) {
      out('OCRエンジンを読み込み中…');
      await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'; s.onload = res; s.onerror = () => rej(new Error('OCRエンジンを取得できません（通信を確認）')); document.head.appendChild(s); });
    }
    out('日本語モデルを準備中…（初回は時間がかかります）');
    worker = await window.Tesseract.createWorker('jpn');
    return worker;
  }
  const pct = (a, p) => E.percentile(a, p);
  $('#ocrRun').onclick = async () => {
    const box = $('#ocrOut'); const lines = []; const out = (t) => { lines.push(t); box.textContent = lines.slice(-14).join('\n'); };
    const N = Math.min(200, Math.max(1, Number($('#ocrN').value) || 30));
    let w; try { w = await getWorker(out); } catch (e) { out('失敗：' + e.message); return; }
    const S = settings(); const rng = mulberry(12345); const cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1500;
    const lat = []; let exact = 0, hold = 0, wrong = 0, falseOk = 0;
    for (let i = 0; i < N; i++) {
      const card = i < 4 ? Object.assign({}, CARDS[['T019', 'T033', 'T020', 'T025'][i]]) : randomCard(rng);
      drawCard(cv, card, card.dark);
      const t0 = performance.now();
      const { data } = await w.recognize(cv);
      const p = E.parseOfferText(data.text); // 全文はここで捨てる
      const ms = performance.now() - t0; lat.push(ms);
      const tr = card.truth; const o = p.offer || {};
      let lab = '一致';
      if (!p.ok) { hold++; lab = '保留'; }
      else if (o.payoutYen === tr.R && o.durationS === tr.T && o.distanceM === tr.D) exact++;
      else {
        lab = '誤読';
        wrong++;
        const jw = E.judgeNormal(o, S).status, jt = E.judgeNormal({ payoutYen: tr.R, durationS: tr.T, distanceM: tr.D, isAddOn: !!tr.add, layout: 'x' }, S).status;
        if (jw === 'ok' && jt !== 'ok') falseOk++;
      }
      out(`${i + 1}/${N} ${lab} ${Math.round(ms)}ms`);
    }
    const sum = `N=${N} 完全一致${exact} 保留${hold} 誤読${wrong}（誤った条件内${falseOk}） 処理P50=${Math.round(pct(lat, 50))}ms P95=${Math.round(pct(lat, 95))}ms P99=${Math.round(pct(lat, 99))}ms`;
    out('結果：' + sum + '\n※CPU処理時間のみ。画面表示からの遅延ではありません。合成カードの値で、実画面の精度ではありません。');
    setAuto('G-OCR-SYN', sum);
  };

  /* ---------- V3 画面共有 ---------- */
  const sh = { stream: null, timer: null, log: [], hidden: [], busy: false, stab: null, an: null, lastVis: 'visible' };
  function shOut(t) { $('#shOut').textContent = t; }
  $('#shStart').onclick = async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) { shOut('この環境には getDisplayMedia がありません（T016相当：画像取り込みへ縮退）'); setAuto('T014', 'getDisplayMediaなし'); return; }
    try { sh.stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 2 }, audio: false }); }
    catch (e) { shOut('開始できませんでした：' + e.name + '（拒否またはキャンセル）'); setAuto('T014', '開始失敗 ' + e.name); return; }
    if ($('#shOcr').checked) { try { await getWorker(shOut); } catch (e) { shOut('OCRなしで続行：' + e.message); } }
    const track = sh.stream.getVideoTracks()[0]; const st = track.getSettings ? track.getSettings() : {};
    track.onended = () => { sh.log.push({ t: Date.now(), ev: 'ended' }); summarize('システム側で停止'); };
    track.onmute = () => sh.log.push({ t: Date.now(), ev: 'mute' }); track.onunmute = () => sh.log.push({ t: Date.now(), ev: 'unmute' });
    const video = document.createElement('video'); video.muted = true; video.playsInline = true; video.srcObject = sh.stream; await video.play().catch(() => {});
    const cv = document.createElement('canvas'); const g = cv.getContext('2d', { willReadFrequently: true });
    sh.log = [{ t: Date.now(), ev: 'start', w: st.width, h: st.height, surface: st.displaySurface || '不明' }]; sh.stab = E.createStabilizer(); sh.an = E.createAnnouncer();
    let lastHash = null;
    sh.timer = setInterval(async () => {
      const vis = document.visibilityState;
      if (!video.videoWidth) { sh.log.push({ t: Date.now(), ev: 'noframe', vis }); return; }
      cv.width = 48; cv.height = Math.round(48 * video.videoHeight / video.videoWidth); g.drawImage(video, 0, 0, cv.width, cv.height);
      const px = g.getImageData(0, 0, cv.width, cv.height).data; let h = 0; for (let i = 0; i < px.length; i += 16) h = (h * 31 + px[i]) >>> 0;
      sh.log.push({ t: Date.now(), ev: 'frame', vis, changed: h !== lastHash }); lastHash = h;
      if ($('#shOcr').checked && worker && !sh.busy) { // 同時1件・最新1枚
        sh.busy = true; const big = document.createElement('canvas'); big.width = Math.min(1080, video.videoWidth); big.height = Math.round(big.width * video.videoHeight / video.videoWidth);
        big.getContext('2d').drawImage(video, 0, 0, big.width, big.height);
        try {
          const t0 = Date.now(); const { data } = await worker.recognize(big);
          const synthetic = /検証用.?合成カード/.test(E.normalizeText(data.text)); // 合成カード以外は解析しない
          const p = synthetic ? E.parseOfferText(data.text) : null;
          const r = sh.stab.push(p);
          sh.log.push({ t: Date.now(), ev: 'ocr', vis: document.visibilityState, ms: Date.now() - t0, synthetic, result: r.event });
          if (r.offer && $('#shSpeak').checked) { const j = E.judgeNormal(r.offer, settings()); if (sh.an.enqueue({ session: r.session, status: j.status, text: j.speech, at: t0 })) { const it = sh.an.take(Date.now(), r.session); if (it) { const u = speak('合成カード、' + it.text); sh.log.push({ t: Date.now(), ev: 'speak', vis: document.visibilityState, ok: !!u }); } } }
        } catch (e) { sh.log.push({ t: Date.now(), ev: 'ocrerr' }); }
        sh.busy = false;
      }
    }, 500);
    document.addEventListener('visibilitychange', onVis);
    shOut(`共有中：${st.width || '?'}×${st.height || '?'} 種別=${st.displaySurface || '不明'}\nこのまま別のアプリへ移動し、5分以上たってから戻って「停止して集計」を押してください。`);
  };
  function onVis() { sh.log.push({ t: Date.now(), ev: 'vis', vis: document.visibilityState }); }
  $('#shStop').onclick = () => summarize('利用者が停止');
  function summarize(why) {
    if (sh.timer) { clearInterval(sh.timer); sh.timer = null; }
    if (sh.stream) { sh.stream.getTracks().forEach((t) => t.stop()); sh.stream = null; }
    document.removeEventListener('visibilitychange', onVis);
    const L = sh.log; if (!L.length) return;
    const fr = L.filter((x) => x.ev === 'frame'); const hid = fr.filter((x) => x.vis === 'hidden');
    let maxGap = 0; for (let i = 1; i < fr.length; i++) maxGap = Math.max(maxGap, fr[i].t - fr[i - 1].t);
    const hiddenMs = (() => { let s = 0, from = null; for (const x of L) { if (x.ev === 'vis') { if (x.vis === 'hidden') from = x.t; else if (from) { s += x.t - from; from = null; } } } return s; })();
    const ocr = L.filter((x) => x.ev === 'ocr'); const ocrHid = ocr.filter((x) => x.vis === 'hidden'); const spk = L.filter((x) => x.ev === 'speak');
    const txt = `終了理由：${why}\n総時間 ${Math.round((L[L.length - 1].t - L[0].t) / 1000)}秒／うち他アプリ前面 ${Math.round(hiddenMs / 1000)}秒\nフレーム ${fr.length}（他アプリ前面中 ${hid.length}、内容変化 ${hid.filter((x) => x.changed).length}）最大間隔 ${Math.round(maxGap / 1000)}秒\nOCR ${ocr.length}回（他アプリ前面中 ${ocrHid.length}、合成カード検出 ${ocr.filter((x) => x.synthetic).length}）\n読み上げ要求 ${spk.length}回（他アプリ前面中 ${spk.filter((x) => x.vis === 'hidden').length}）\n種別 ${L[0].surface}\n判定の目安：他アプリ前面中のフレーム・OCR・読み上げがすべて0なら、PWAのライブ判定は不可（記録・手入力専用）。聞こえたかどうかは耳で確認して記録してください。`;
    shOut(txt); const brief = txt.replace(/\n/g, ' / ').slice(0, 280); setAuto('T014', brief); setAuto('T015', brief);
  }

  /* ---------- V4 音声 ---------- */
  const au = { timer: null, n: 0, log: [] };
  $('#auStart').onclick = () => {
    if (!('speechSynthesis' in window)) { $('#auOut').textContent = '読み上げ非対応'; return; }
    au.n = 0; au.log = []; speak('音声試験を始めます。15秒ごとに番号を読みます');
    au.timer = setInterval(() => {
      au.n++; const vis = document.visibilityState; const t0 = Date.now();
      const u = speak('テスト' + au.n); const rec = { n: au.n, vis, start: null, end: null };
      if (u) { u.onstart = () => { rec.start = Date.now() - t0; }; u.onend = () => { rec.end = Date.now() - t0; }; }
      au.log.push(rec); show();
      if (au.n >= 20) stop();
    }, 15000);
    document.addEventListener('visibilitychange', show); show();
  };
  function show() { $('#auOut').textContent = au.log.map((r) => `#${r.n} ${r.vis === 'hidden' ? '他アプリ前面' : '前面'} 開始${r.start === null ? '未' : r.start + 'ms'} 終了${r.end === null ? '未' : r.end + 'ms'}`).join('\n') || '待機中（15秒後に最初の読み上げ）'; }
  function stop() { clearInterval(au.timer); au.timer = null; const h = au.log.filter((r) => r.vis === 'hidden'); const s = `要求${au.log.length}回 他アプリ前面中${h.length}回（開始イベント${h.filter((r) => r.start !== null).length}回）`; setAuto('T057', s); setAuto('T058', s); show(); $('#auOut').textContent += '\n' + s + '\n※タイマー自体が止まると要求回数が増えません。'; }
  $('#auStop').onclick = stop;

  /* ---------- V5 共有形式テスター ---------- */
  const DEST = [
    { name: '東京都庁', addr: '東京都新宿区西新宿2丁目8-1', zip: '163-8001', lat: 35.68956, lon: 139.69171 },
    { name: '東村山市役所', addr: '東京都東村山市本町1丁目2-3', zip: '189-8501', lat: 35.75465, lon: 139.46851 },
    { name: '新宿区役所', addr: '東京都新宿区歌舞伎町1丁目4-1', zip: '160-8484', lat: 35.69384, lon: 139.70355 },
  ];
  $('#nvDest').innerHTML = DEST.map((d, i) => `<option value="${i}">${esc(d.name)}（${esc(d.addr)}）</option>`).join('');
  const dest = () => DEST[Number($('#nvDest').value)];
  const RES = ['共有先に出ない', '一覧に出ない', '一番上が違う', '一番上が正しい', '目的地反映'];
  const RANK = Object.fromEntries(RES.map((r, i) => [r, i]));
  function nvInfo() { const d = dest(); $('#nvInfo').textContent = `${d.name}：〒${d.zip} ${d.addr}（座標 ${d.lat}, ${d.lon}・概略／Plus Code ${E.plusCode(d.lat, d.lon)}）。ツーサポの一番上がこの施設なら「一番上が正しい」、タップで地図に目的地が出たら「目的地反映」。`; }
  $('#nvDest').onchange = nvInfo; nvInfo();
  $('#fmtList').innerHTML = E.SHARE_FORMATS.map((f, i) => `<div class="card" style="padding:10px;margin:8px 0" data-f="${f.id}"><b>F${String(i + 1).padStart(2, '0')} ${esc(f.label)}</b>${f.needs.every((k) => k === 'addr') ? '<span class="badge">住所だけで可</span>' : ''}
    <div><button class="s" data-send="${f.id}">送る</button><button class="s" data-peek="${f.id}">中身を見る</button></div>
    <div>${RES.map((r) => `<button class="s" data-r="${f.id}|${r}">${r}</button>`).join('')}</div><pre class="peek" hidden></pre></div>`).join('');
  async function shareP(p) {
    if (!navigator.share) { toast('共有シート非対応（ホーム画面版かSafariで開いてください）'); return; }
    const data = {}; if (p.text) data.text = p.text; if (p.url) data.url = p.url;
    if (p.file) { const f = new File([p.file.body], p.file.name, { type: p.file.type }); if (navigator.canShare && navigator.canShare({ files: [f] })) data.files = [f]; else { toast('この端末ではこのファイルを共有できません'); return; } }
    try { await navigator.share(data); } catch (e) { if (e.name !== 'AbortError') toast('共有失敗：' + e.name); }
  }
  $('#pwaShare').onclick = () => shareP({ url: E.tsusapoShareUrl(dest().addr) });
  $$('[data-send]').forEach((b) => b.onclick = () => shareP(E.buildShare(b.dataset.send, dest())));
  $$('[data-peek]').forEach((b) => b.onclick = () => { const pre = b.closest('[data-f]').querySelector('.peek'); const p = E.buildShare(b.dataset.peek, dest()); pre.textContent = [p.text ? '文字: ' + p.text : '', p.url ? 'URL: ' + p.url : '', p.file ? 'ファイル: ' + p.file.name + '\n' + p.file.body : ''].filter(Boolean).join('\n'); pre.hidden = !pre.hidden; });
  $$('[data-r]').forEach((b) => b.onclick = () => { const [id, r] = b.dataset.r.split('|'); logVerify('NAV-F:' + id, r, dest().name); renderSum(); });
  function renderSum() {
    const d = db(); const v = ((d && d.verify) || []).filter((x) => x.id.startsWith('NAV-F:'));
    if (!v.length) { $('#fmtSum').textContent = '未実施'; return; }
    const best = new Map(), n = new Map();
    for (const x of v) { const id = x.id.slice(6); n.set(id, (n.get(id) || 0) + 1); if (!best.has(id) || RANK[x.status] > RANK[best.get(id)]) best.set(id, x.status); }
    const rows = E.SHARE_FORMATS.filter((f) => best.has(f.id)).sort((a, b) => RANK[best.get(b.id)] - RANK[best.get(a.id)]);
    $('#fmtSum').innerHTML = rows.map((f) => `${esc(f.label)}：最良「${esc(best.get(f.id))}」（${n.get(f.id)}回）${RANK[best.get(f.id)] >= 3 ? ` <button class="s" data-def="${f.id}">既定にする</button>` : ''}`).join('<br>');
    $$('[data-def]').forEach((b) => b.onclick = () => { const dd = db() || { schema: 1, shifts: [], offers: [], earnings: [], fuels: [], verify: [] }; dd.settings = dd.settings || {}; dd.settings.navFormat = b.dataset.def; dd.settings.navFormatUserSet = b.dataset.def !== 'gQAddrUrl'; try { localStorage.setItem(KEY, JSON.stringify(dd)); toast('既定の形式にしました（アプリのナビ画面とショートカット用設定に反映）'); } catch (e) { toast('保存に失敗しました'); } });
  }
  renderSum();
  $$('[data-nv]').forEach((b) => b.onclick = () => { const d = dest(); const q = b.dataset.nv === 'gAppName' ? d.name + ' ' + d.addr : d.addr; location.href = 'comgooglemaps://?q=' + encodeURIComponent(q); });

  /* ---------- 記録 ---------- */
  function renderLog() { const d = db(); const v = (d && d.verify) || []; $('#vlog').textContent = v.slice(-20).reverse().map((x) => `${x.at.slice(0, 16)} ${x.id} ${x.status} ${x.note}`).join('\n') || '記録なし'; }
  $('#vx').onclick = () => { const d = db(); const v = (d && d.verify) || []; const blob = new Blob([E.toCSV(v, ['at', 'id', 'status', 'note', 'standalone', 'ua'])], { type: 'text/csv' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'verify-log.csv'; a.click(); };
  renderLog();
})();
