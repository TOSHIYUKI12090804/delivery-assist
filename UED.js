// Variables used by Scriptable.
// These must be at the top of the file. Do not edit.
// icon-color: green; icon-glyph: motorcycle;
// 配達アシスト（Uber Eats配達員 本人用）Scriptable 1ファイル版 v1.0.0
// このファイルを丸ごと Scriptable の新規スクリプトに貼り付け、名前を「UED」にしてください。
// 端末内だけで動きます（外部送信なし）。Uberの操作は一切しません。
const UED = (function () {
  'use strict';

  const VERSION = { app: '1.0.0', schema: 1, rule: 'r3', layout: 'generic-jp-v1', spec: 'v1.0' };
  const STATUS = { OK: 'ok', COND: 'cond', NG: 'ng', NA: 'na' };
  const STATUS_LABEL = { ok: '条件内', cond: '条件付き', ng: '設定条件外', na: '判定不可' };
  const STATUS_ICON = { ok: '◎', cond: '△', ng: '×', na: '？' };

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const pos = (v) => isNum(v) && v > 0;

  /* ---------- 原価 ---------- */
  function costPerKm(s) {
    // s: { fuelPriceYenPerL:P, kmPerL:F, maintYenPerKm:M }
    const P = s.fuelPriceYenPerL, F = s.kmPerL, M = s.maintYenPerKm;
    if (!pos(P) || !pos(F)) return null; // 燃料が未設定・不正なら利益は出さない
    if (!isNum(M) || M < 0) return null; // 維持費が未設定なら「利益」を確定値として出さない
    const fuel = P / F;
    return { fuel, c: fuel + M };
  }

  /* ---------- 通常モード ---------- */
  function computeNormal(offer, s) {
    const R = offer.payoutYen, T = offer.durationS, D = offer.distanceM;
    const E = isNum(offer.extraCostYen) ? offer.extraCostYen : 0;
    const m = { hourly: null, perKm: null, profit: null, profitHourly: null, cost: null, c: null };
    const cost = costPerKm(s);
    if (cost) m.c = cost.c;
    if (pos(R) && pos(T)) m.hourly = (3600 * R) / T;
    if (pos(R) && pos(D)) m.perKm = R / (D / 1000);
    if (pos(R) && pos(D) && cost) {
      m.cost = cost.c * (D / 1000) + E;
      m.profit = R - m.cost;
      if (pos(T)) m.profitHourly = (3600 * m.profit) / T;
    }
    return m;
  }

  /* 原付一種（49cc）の補正：表示時間が「距離÷原付の平均速度の上限」より短い場合は、時間を長めに見積もる。
   * 法定最高30km/h・二段階右折・信号を含む平均速度の上限を本人が設定（0なら補正しない）。表示値は durationDisplayedS に残す。 */
  function mopedAdjust(offer, s) {
    const v = s && s.mopedAvgKmh;
    if (!offer || !pos(v) || !pos(offer.distanceM) || !pos(offer.durationS)) return offer;
    const tMin = (offer.distanceM / 1000 / v) * 3600;
    if (offer.durationS >= tMin) return offer;
    return Object.assign({}, offer, { durationS: Math.round(tMin), durationDisplayedS: offer.durationDisplayedS || offer.durationS, mopedAdjusted: true });
  }

  function judgeNormal(offer0, s) {
    const reasons = [];
    if (!offer0 || offer0.layout === 'unknown') return na(['この表示はまだ判定できません']);
    if (!pos(offer0.payoutYen)) return na(['報酬が読めません']);
    if (!pos(offer0.durationS)) return na(['時間が不明です']);
    const offer = mopedAdjust(offer0, s);
    if (offer.mopedAdjusted) reasons.push('原付補正：表示' + Math.round(offer.durationDisplayedS / 60) + '分→' + Math.round(offer.durationS / 60) + '分で計算');
    const m = computeNormal(offer, s);
    m.durationS = offer.durationS; m.distanceM = offer.distanceM; m.payoutYen = offer.payoutYen; m.mopedAdjusted = !!offer.mopedAdjusted;
    m.hourlyDisplayed = offer.mopedAdjusted ? (3600 * offer.payoutYen) / offer.durationDisplayedS : m.hourly; // 表示どおりの提示時給
    const th = s.minProfitHourly; // 円/時
    const band = isNum(s.nearBandPct) ? s.nearBandPct / 100 : 0.1;
    const label = offer.isAddOn ? '追加分' : '';
    let status;
    if (m.profitHourly !== null) {
      if (!pos(th)) { status = STATUS.COND; reasons.push('基準時給が未設定'); }
      else if (m.profitHourly >= th) status = STATUS.OK;
      else if (m.profitHourly >= th * (1 - band)) { status = STATUS.COND; reasons.push('基準に近い'); }
      else status = STATUS.NG;
      if (status === STATUS.OK && isNum(s.minProfitYen) && m.profit < s.minProfitYen) { status = STATUS.COND; reasons.push('利益額が最低額未満'); }
    } else {
      // 距離または原価が不明：提示時給だけ。費用未控除なので最大でも条件付き
      if (pos(th) && m.hourly < th * (1 - band)) status = STATUS.NG; // 控除前でも基準未満
      else { status = STATUS.COND; reasons.push(pos(offer.distanceM) ? '原価未設定' : '距離不明・費用未控除'); }
    }
    if (offer.tipIncluded) reasons.push('チップ込み見込み');
    const res = { status, label: STATUS_LABEL[status], reasons, metrics: m, kind: 'normal', isAddOn: !!offer.isAddOn };
    res.speech = s.voiceStyle === 'custom' ? composeSpeech(res, s) : speakNormal(status, m, s, label);
    return res;
  }

  function na(reasons) {
    return { status: STATUS.NA, label: STATUS_LABEL.na, reasons, metrics: {}, speech: '判定不可', kind: 'normal' };
  }

  /* ---------- 読み上げ文の組み立て（設定で内容・言葉・長さを変更） ----------
   * s.voiceItems（通常）／s.voiceItemsHome（帰宅）：rec=おすすめ度, reward=報酬, hourly=時給, distance=距離, time=時間,
   *   extraMin=追加時間, extraProfit=追加利益, closer=家に近づく分
   * s.recWords：{ ok, cond, ng, na }  s.voiceMaxChars：これを超える項目は後ろから省く（ナビ音声を妨げないため） */
  const DEFAULT_REC = { ok: 'おすすめ', cond: 'まあまあ', ng: '見送り', na: '判定不可' };
  const r10 = (v) => Math.round(v / 10) * 10;
  function composeSpeech(j, s) {
    const home = j.kind === 'home';
    const words = Object.assign({}, DEFAULT_REC, s.recWords || {});
    const n = home ? j.normal : j;
    const m = (n && n.metrics) || {};
    const hm = home ? j.metrics : null;
    const items = (home ? s.voiceItemsHome : s.voiceItems) || (home ? ['rec', 'extraMin', 'extraProfit'] : ['rec', 'reward', 'hourly', 'distance']);
    const recWord = (home ? '帰宅' : '') + (j.status === STATUS.NA ? words.na : words[j.status]);
    if (j.status === STATUS.NA) return recWord;
    const piece = {
      rec: () => (j.isAddOn || (n && n.isAddOn) ? '追加 ' : '') + recWord,
      reward: () => (isNum(m.payoutYen) ? m.payoutYen + '円' : null),
      hourly: () => { const v = isNum(m.profitHourly) ? m.profitHourly : m.hourly; return isNum(v) ? '時給' + r10(v) : null; },
      distance: () => (isNum(m.distanceM) ? (Math.round(m.distanceM / 100) / 10) + 'キロ' : null),
      time: () => (isNum(m.durationS) ? Math.round(m.durationS / 60) + '分' : null),
      extraMin: () => (!hm ? null : hm.negative ? '要確認' : hm.nearZero ? '追加ほぼなし' : '追加' + Math.round(hm.dT / 60) + '分'),
      extraProfit: () => (hm && isNum(hm.dProfit) ? '利益' + r10(hm.dProfit) : null),
      closer: () => (hm && isNum(hm.closerS) && hm.closerS > 60 ? '家まで' + Math.round(hm.closerS / 60) + '分近づく' : null),
    };
    const max = isNum(s.voiceMaxChars) && s.voiceMaxChars > 0 ? s.voiceMaxChars : 24;
    let t = '';
    for (const k of items) {
      const f = piece[k]; if (!f) continue;
      const p = f(); if (!p) continue;
      const next = t ? t + ' ' + p : p;
      if (t && next.length > max) break;
      t = next;
    }
    return t || recWord;
  }

  const SHORT_LABEL = { ok: '条件内', cond: '条件付き', ng: '条件外', na: '判定不可' };
  function speakNormal(status, m, s, label) {
    if (s.voiceStyle === 'short') { // ナビ音声を妨げない短文（約2秒）
      let t = (label ? '追加分 ' : '') + SHORT_LABEL[status];
      const v = m.profitHourly !== null && m.profitHourly !== undefined ? m.profitHourly : m.hourly;
      if (s.voiceNumbers !== false && status !== STATUS.NA && isNum(v)) t += ' ' + Math.round(v / 10) * 10;
      return t;
    }
    let t = (label ? label + '、' : '') + STATUS_LABEL[status];
    if (s.voiceNumbers !== false && status !== STATUS.NA) {
      const v = m.profitHourly !== null ? m.profitHourly : m.hourly;
      if (isNum(v)) t += '、' + (m.profitHourly !== null ? '利益時給' : '提示時給') + Math.round(v) + '円';
    }
    return t;
  }

  /* ---------- 帰宅モード ----------
   * ctx: {
   *   T0s, L0m, T0spread(0..1)        現在地→自宅（直帰）
   *   TdhS, LdhM, dhSpread(0..1)      最終配達先→自宅（null なら宛先不明）
   *   handoffS                        受け渡し等で表示時間に含まれない追加分（既定0）
   *   departAt(ms), deadlineAt(ms|null)
   *   maxExtraS, minExtraProfitYen, minExtraHourly(null可)
   *   existing: { TdhS, LdhM, dhSpread } 既存案件中の追加（offer.isAddOn）の場合の「既存のみ」最終区間
   *   gpsAgeS
   * }
   */
  function computeHome(offer, ctx, s) {
    const cost = costPerKm(s);
    const h = isNum(ctx.handoffS) ? ctx.handoffS : 0;
    const sd = clamp01(ctx.dhSpread), s0 = clamp01(ctx.T0spread);
    let mid, lo, hi, dMid, dLo, dHi, T1, T0;
    if (offer.isAddOn && ctx.existing) {
      // 既存のみ vs 既存＋追加。既存報酬は足さない。Uberの+分/+kmは既存行程への増分と解釈（scopeを保持）
      const ex = ctx.existing, se = clamp01(ex.dhSpread);
      mid = offer.durationS + h + ctx.TdhS - ex.TdhS;
      hi = offer.durationS + h + ctx.TdhS * (1 + sd) - ex.TdhS * (1 - se);
      lo = offer.durationS + h + ctx.TdhS * (1 - sd) - ex.TdhS * (1 + se);
      dMid = offer.distanceM + ctx.LdhM - ex.LdhM;
      dHi = offer.distanceM + ctx.LdhM * (1 + sd) - ex.LdhM * (1 - se);
      dLo = offer.distanceM + ctx.LdhM * (1 - sd) - ex.LdhM * (1 + se);
      T0 = null; T1 = null;
    } else {
      T0 = ctx.T0s;
      T1 = offer.durationS + h + ctx.TdhS;
      mid = T1 - T0;
      hi = offer.durationS + h + ctx.TdhS * (1 + sd) - T0 * (1 - s0);
      lo = offer.durationS + h + ctx.TdhS * (1 - sd) - T0 * (1 + s0);
      dMid = offer.distanceM + ctx.LdhM - ctx.L0m;
      dHi = offer.distanceM + ctx.LdhM * (1 + sd) - ctx.L0m * (1 - s0);
      dLo = offer.distanceM + ctx.LdhM * (1 - sd) - ctx.L0m * (1 + s0);
    }
    const E = isNum(offer.extraCostYen) ? offer.extraCostYen : 0;
    const R = offer.payoutYen;
    const prof = (dm) => (cost ? R - cost.c * (dm / 1000) - E : null);
    const r = {
      T0, T1, dT: mid, dTlo: lo, dThi: hi, dD: dMid, dDlo: dLo, dDhi: dHi,
      dProfit: prof(dMid), dProfitLo: prof(dHi), dProfitHi: prof(dLo), // 距離が長いほど利益は小さい
      dHourly: null, nearZero: false, negative: false,
      arriveDirect: null, arriveVia: null, arriveViaHi: null,
    };
    if (mid <= 5 * 60) r.nearZero = true;
    if (mid < 0 || dMid < 0) r.negative = true;
    if (!r.nearZero && r.dProfit !== null && mid > 0) r.dHourly = (3600 * r.dProfit) / mid;
    if (isNum(ctx.departAt) && T0 !== null) {
      r.arriveDirect = ctx.departAt + T0 * 1000;
      r.arriveVia = ctx.departAt + T1 * 1000;
      r.arriveViaHi = ctx.departAt + (T0 * (1 - s0) + hi) * 1000;
    }
    return r;
  }

  function judgeHome(offer0, ctx, s) {
    const base = judgeNormal(offer0, s); // 単価の速報は常に別に返す
    const offer = mopedAdjust(offer0, s);
    const out = { kind: 'home', normal: base, reasons: [], metrics: null };
    const fail = (why) => Object.assign(out, { status: STATUS.NA, label: STATUS_LABEL.na, reasons: [why], speech: s.voiceStyle === 'short' || s.voiceStyle === 'custom' ? '帰宅判定不可' : '帰宅判定できません' });
    if (base.status === STATUS.NA) return fail(base.reasons[0] || '案件の値が不足');
    if (!pos(offer.distanceM)) return fail('距離が不明');
    if (isNum(ctx.gpsAgeS) && ctx.gpsAgeS > (s.gpsMaxAgeS || 30)) return fail('位置情報が古い');
    if (!isNum(ctx.TdhS) || !isNum(ctx.LdhM) || ctx.TdhS < 0) return fail('配達先が不明のため帰宅時間は計算できません');
    if (offer.isAddOn) {
      if (!ctx.existing || !isNum(ctx.existing.TdhS) || !isNum(ctx.existing.LdhM)) return fail('既存案件の最終配達先が不明');
    } else if (!pos(ctx.T0s) || !pos(ctx.L0m)) return fail('現在地から自宅までの時間が不明');
    const m = computeHome(offer, ctx, s);
    if (!offer.isAddOn && isNum(ctx.T0s) && isNum(ctx.TdhS)) m.closerS = ctx.T0s - ctx.TdhS; // 配達後に家へどれだけ近づくか（参考）
    out.metrics = m;
    out.isAddOn = !!offer.isAddOn;
    if (m.dProfit === null) return fail('原価が未設定');
    let status = STATUS.OK;
    const down = (st, why) => {
      const rank = { ok: 0, cond: 1, ng: 2 };
      if (rank[st] > rank[status]) status = st;
      out.reasons.push(why);
    };
    if (m.negative) down(STATUS.COND, '直帰より短い計算（経路の不整合を確認）');
    if (offer.isAddOn && isNum(ctx.deadlineAt)) down(STATUS.COND, '到着期限は未評価（既存行程の到着が不明）');
    // 到着期限
    if (isNum(ctx.deadlineAt) && m.arriveVia !== null) {
      const viaLo = ctx.departAt + (ctx.T0s * (1 + clamp01(ctx.T0spread)) + m.dTlo) * 1000;
      if (viaLo > ctx.deadlineAt) down(STATUS.NG, '到着希望に間に合わない');
      else if (m.arriveViaHi > ctx.deadlineAt) down(STATUS.COND, '帰宅時間に注意');
    }
    // 追加時間上限
    if (isNum(ctx.maxExtraS)) {
      if (m.dTlo > ctx.maxExtraS) down(STATUS.NG, '追加時間が上限超え');
      else if (m.dThi > ctx.maxExtraS) down(STATUS.COND, '追加時間が上限を跨ぐ可能性');
    }
    // 追加利益
    if (isNum(ctx.minExtraProfitYen)) {
      if (m.dProfitHi < ctx.minExtraProfitYen) down(STATUS.NG, '追加利益が不足');
      else if (m.dProfitLo < ctx.minExtraProfitYen) down(STATUS.COND, '追加利益が最低額付近');
    }
    if (isNum(ctx.minExtraHourly) && m.dHourly !== null && m.dHourly < ctx.minExtraHourly) down(STATUS.COND, '追加時給が基準未満');
    if (ctx.corridorMoped === false) down(STATUS.COND, '回廊の所要が原付経路で未確認');
    if (offer.mopedAdjusted) out.reasons.push('原付補正あり');
    out.status = status;
    out.label = STATUS_LABEL[status];
    // 通常の時給基準では低評価でも、帰宅の条件（追加時間・追加利益・到着）を満たせば有利と判定する
    out.homeAdvantage = status === STATUS.OK && (base.status === STATUS.NG || base.status === STATUS.COND);
    if (out.homeAdvantage) out.reasons.push('通常基準では' + base.label + 'だが帰宅向き');
    if (s.voiceStyle === 'custom') { out.speech = composeSpeech(out, s); return out; }
    const mins = Math.round(m.dT / 60);
    if (s.voiceStyle === 'short') {
      out.speech = '帰宅' + SHORT_LABEL[status] + (m.negative ? ' 要確認' : m.nearZero ? ' 追加ほぼなし' : ' 追加' + mins + '分');
      return out;
    }
    let sp = '帰宅' + STATUS_LABEL[status];
    if (status === STATUS.NG) sp = '帰宅、設定条件外';
    if (m.nearZero && !m.negative) sp += '、追加時間ほぼなし';
    else if (!m.negative) sp += '、追加' + mins + '分';
    if (s.voiceNumbers !== false && s.voiceLong && status !== STATUS.NG) sp += '、見込み' + Math.round(m.dProfit) + '円';
    out.speech = sp;
    return out;
  }

  function clamp01(v) { return isNum(v) ? Math.min(Math.max(v, 0), 1) : 0; }

  /* ---------- 帰宅回廊（本人が登録した区域→自宅の所要） ---------- */
  function nearestCorridor(corridor, lat, lon) {
    let best = null, bd = Infinity;
    for (const c of corridor || []) {
      if (!isNum(c.lat) || !isNum(c.lon)) continue;
      const d = haversineM(lat, lon, c.lat, c.lon);
      if (d < bd) { bd = d; best = c; }
    }
    return best ? { point: best, distM: bd } : null;
  }
  function corridorByText(corridor, text) {
    if (!text) return null;
    const t = text.normalize('NFKC');
    const hits = [];
    for (const c of corridor || []) {
      const keys = [c.name].concat(c.keywords || []).filter(Boolean);
      if (keys.some((k) => t.includes(k))) hits.push(c);
    }
    return hits.length === 1 ? hits[0] : null; // 複数一致は断定しない
  }
  function corridorUsable(c) { return !!c && pos(c.minToHome) && pos(c.kmToHome); }
  function haversineM(a, b, c, d) {
    const R = 6371000, r = Math.PI / 180;
    const x = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  /* ---------- OCR文字列の解析 ---------- */
  const UNSUPPORTED = /(買い物|ショッピング|返却|お届け物を返|Shop\s*&\s*Pay)/;
  function normalizeText(t) {
    return String(t || '').normalize('NFKC').replace(/[，､]/g, ',').replace(/[．]/g, '.').replace(/ /g, ' ')
      .replace(/\\(?=\s*\d)/g, '¥') // OCRで円記号が「\」になる誤読
      .replace(/(^|[\s+])[yY](?=\d{1,3}(?:[,.]\d{3})+\b|\d{3,5}\b)/gm, '$1¥') // 「y1,420」→「¥1,420」
      .replace(/([^\x00-\x7F])[ \t]+(?=[^\x00-\x7F])/g, '$1') // 日本語文字間の余分な空白
      .replace(/(\d) (?=\d[\d ]*(?:分|km|円))/g, '$1') // 「1 2 分」→「12分」（単位直前の数字の分割）
      .replace(/(\d) (?=\d[\d ]*(?:分|km|円))/g, '$1');
  }
  function parseYen(s) { const n = Number(String(s).replace(/[^0-9]/g, '')); return Number.isFinite(n) ? Math.round(n) : null; }

  function parseOfferText(raw) {
    const text = normalizeText(raw);
    const issues = [];
    const res = { ok: false, layout: 'unknown', issues, offer: null };
    if (!text.trim()) { issues.push('文字がありません'); return res; }
    if (UNSUPPORTED.test(text)) { issues.push('未対応の案件種別（買い物/返却等）'); return res; }
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

    // 金額
    const amounts = [];
    // 桁区切りはOCRで「.」「」」等に化けるため、3桁単位の形のときだけ区切りとして扱う。円に小数はない。
    const yenRe = /([+＋])?\s*[¥￥]\s*(\d{1,3}(?:[,.」j'`]{1,2}\d{3})+|\d+)(?![\d.,])|([+＋])?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*円/g;
    lines.forEach((line, i) => {
      let m; yenRe.lastIndex = 0;
      while ((m = yenRe.exec(line))) {
        const plus = !!(m[1] || m[3]);
        const v = parseYen(m[2] || m[4]);
        if (v === null) continue;
        amounts.push({ v, plus, line: i, ctx: line });
      }
    });
    // 時間
    const durs = [];
    lines.forEach((line, i) => {
      const re = /([+＋])?\s*(?:(\d{1,2})\s*時間\s*)?(\d{1,3})\s*分(?!前)|([+＋])?\s*(\d{1,2})\s*時間(?!\s*\d)/g;
      let m;
      while ((m = re.exec(line))) {
        let sec;
        if (m[5] !== undefined) sec = Number(m[5]) * 3600;
        else sec = (m[2] ? Number(m[2]) * 3600 : 0) + Number(m[3]) * 60;
        durs.push({ v: sec, plus: !!(m[1] || m[4]), line: i, ctx: line });
      }
    });
    // 距離
    const dists = [];
    lines.forEach((line, i) => {
      const re = /([+＋])?\s*(\d+(?:\.\d+)?)\s*(km|ｋｍ|キロ|m)(?![a-zA-Z])/g;
      let m;
      while ((m = re.exec(line))) {
        const v = m[3] === 'm' ? Number(m[2]) : Number(m[2]) * 1000;
        dists.push({ v: Math.round(v), plus: !!m[1], line: i, ctx: line, pickup: /ピック|受取まで|お店まで|集荷/.test(line) });
      }
    });

    const pick = (arr, label, prefer) => {
      if (!arr.length) return { v: null };
      const plusItems = arr.filter((a) => a.plus);
      const main = arr.filter((a) => !a.plus && !a.pickup);
      if (plusItems.length === 1 && main.length === 0) return { v: plusItems[0].v, plus: true, line: plusItems[0].line };
      if (plusItems.length >= 1) {
        // 追加案件表示に既存合計が併記されている場合は追加値を採用
        if (plusItems.length === 1) return { v: plusItems[0].v, plus: true, line: plusItems[0].line };
        issues.push(label + 'の追加値が複数'); return { v: null, ambiguous: true };
      }
      const uniq = [...new Set(main.map((a) => a.v))];
      if (uniq.length === 1) return { v: uniq[0], line: main[0].line };
      if (uniq.length === 0) return { v: null };
      const pref = main.filter((a) => prefer.test(a.ctx));
      const pu = [...new Set(pref.map((a) => a.v))];
      if (pu.length === 1) return { v: pu[0], line: pref[0].line };
      issues.push(label + 'の候補が複数あり断定できません');
      return { v: null, ambiguous: true };
    };
    const A = pick(amounts, '報酬', /見込み|報酬|合計|総額/);
    // レイアウト定義 generic-jp-v1：報酬の行（またはその後2行以内）に「見込み/報酬」、追加案件は「追加」の語が必要。
    // 文字認識で行が欠けた場合（例：金額が2つあるのに1つだけ読めた）に別の金額を報酬と取り違えないため。
    if (A.v !== null && A.line !== undefined) {
      const near = lines.slice(A.line, A.line + 3).join(' ');
      if (A.plus ? !/追加/.test(text) : !/見込|報酬/.test(near)) { issues.push('報酬の表示位置がレイアウト定義と一致しません'); A.v = null; A.layoutMiss = true; }
    }
    const Dr = pick(durs, '時間', /合計|全体|所要/);
    const Ds = pick(dists, '距離', /合計|全体|総/);

    const batchM = text.match(/(\d+)\s*件の(?:配達|注文|お届け)/);
    const batch = batchM ? Number(batchM[1]) : 1;
    const plusFlags = [A.plus, Dr.plus, Ds.plus].filter((x) => x !== undefined && x !== null);
    const isAddOn = !!A.plus;
    if (isAddOn && (!Dr.plus || !Ds.plus)) issues.push('追加案件の時間・距離が追加値か不明');

    const offer = {
      payoutYen: A.v, durationS: Dr.v, distanceM: Ds.v,
      distanceScope: isAddOn ? 'add' : 'total_displayed',
      durationScope: isAddOn ? 'add' : 'total_displayed',
      tipIncluded: /チップ込/.test(text), estimate: /見込/.test(text),
      batchCount: batch, isAddOn, layout: VERSION.layout,
      dropText: extractDropLine(lines),
      storeName: extractStoreName(lines),
    };
    // 範囲検証（桁違い等を保留）
    if (offer.payoutYen !== null && (offer.payoutYen < 100 || offer.payoutYen > 20000) && !isAddOn) issues.push('報酬が想定範囲外');
    if (offer.durationS !== null && (offer.durationS <= 0 || offer.durationS > 4 * 3600)) issues.push('時間が想定範囲外');
    if (offer.distanceM !== null && (offer.distanceM <= 0 || offer.distanceM > 60000)) issues.push('距離が想定範囲外');
    if (offer.payoutYen === null && !A.layoutMiss) issues.push('報酬が見つかりません');
    if (offer.durationS === null) issues.push('時間が見つかりません');
    if (offer.distanceM === null) issues.push('距離が見つかりません');
    void plusFlags;
    res.offer = offer;
    const blocking = issues.filter((x) => !/距離が見つかりません|追加案件の時間/.test(x));
    res.ok = blocking.length === 0 && offer.payoutYen !== null && offer.durationS !== null;
    res.layout = res.ok ? VERSION.layout : 'unknown';
    if (!res.ok) offer.layout = 'unknown';
    return res;
  }
  // 店舗名（公開情報）。「受取」「店舗」等のラベル行から。住所や電話は除く。
  function extractStoreName(lines) {
    const l = lines.find((x) => /^(受取|受け取り|ピックアップ|店舗|お店)\s*[:：]/.test(x));
    if (!l) return null;
    const v = sanitizeDest(l.replace(/^[^:：]+[:：]\s*/, '')).replace(/\s*(東京都|埼玉県|神奈川県).*$/, '').trim();
    return v ? v.slice(0, 40) : null;
  }
  // 配達先の行は「地域照合」のためだけに一時的に使う。保存しない。
  function extractDropLine(lines) {
    const l = lines.find((x) => /^(お届け|配達先|届け先|ドロップ)/.test(x));
    return l ? l.replace(/^(お届け先?|配達先|届け先|ドロップ)\s*[:：]?\s*/, '').slice(0, 40) : null;
  }

  /* ---------- 2フレーム整合・同一提示の重複抑止 ---------- */
  function createStabilizer(opts) {
    const o = Object.assign({ need: 2, goneFrames: 2 }, opts || {});
    let session = 0, last = null, streak = 0, gone = 0, announcedKey = null, active = false;
    const key = (of) => [of.payoutYen, of.durationS, of.distanceM, of.isAddOn ? 1 : 0].join('|');
    return {
      // parsed: parseOfferText の結果、または null（案件カードなし）
      push(parsed) {
        if (!parsed || !parsed.offer || parsed.offer.payoutYen === null) {
          gone++;
          if (gone >= o.goneFrames && active) { active = false; last = null; streak = 0; announcedKey = null; return { event: 'gone', session }; }
          return { event: 'none', session };
        }
        gone = 0;
        if (!active) { session++; active = true; last = null; streak = 0; announcedKey = null; }
        if (!parsed.ok) { last = null; streak = 0; return { event: 'hold', session, reason: parsed.issues }; }
        const k = key(parsed.offer);
        if (last === k) streak++; else { last = k; streak = 1; }
        if (streak < o.need) return { event: 'pending', session };
        if (announcedKey === k) return { event: 'same', session };
        const revised = announcedKey !== null;
        announcedKey = k;
        return { event: revised ? 'revised' : 'stable', session, offer: parsed.offer };
      },
      get session() { return session; },
    };
  }

  /* ---------- 音声キュー（最新のみ・期限切れ破棄） ---------- */
  function createAnnouncer(opts) {
    const o = Object.assign({ ttlMs: 8000 }, opts || {});
    let pending = null, lastSpoken = new Set();
    return {
      enqueue(item) { // {session, status, text, at}
        const k = item.session + ':' + item.status + ':' + item.text;
        if (lastSpoken.has(k)) return false;
        pending = Object.assign({ key: k }, item);
        return true;
      },
      take(now, currentSession) {
        if (!pending) return null;
        const p = pending; pending = null;
        if (now - p.at > o.ttlMs) return null;
        if (currentSession !== undefined && p.session !== currentSession) return null;
        lastSpoken.add(p.key);
        if (lastSpoken.size > 200) lastSpoken = new Set([...lastSpoken].slice(-100));
        return p;
      },
      clear() { pending = null; },
    };
  }

  /* ---------- 日付・日報 ---------- */
  const JST = 9 * 3600 * 1000;
  function dayKey(ms, boundaryHour) {
    const d = new Date(ms + JST - (boundaryHour || 0) * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }
  function jstHour(ms) { return new Date(ms + JST).getUTCHours(); }
  function jstWeekday(ms) { return new Date(ms + JST).getUTCDay(); }
  function fmtJst(ms) { const d = new Date(ms + JST); return d.toISOString().slice(11, 16); }

  const EARNING_TYPES = { fee: '配送料', tip: 'チップ', quest: 'クエスト', adjust: '調整', cash_clearing: '現金精算(売上外)' };
  // 確定売上は fee/tip/quest/adjust のみ。提示見込みや現金回収は含めない。
  function shiftReport(shift, earnings, fuels, s) {
    const evs = dedupeById(earnings.filter((e) => e.shiftId === shift.id));
    const sum = (t) => evs.filter((e) => e.type === t).reduce((a, e) => a + e.amountYen, 0);
    const confirmed = sum('fee') + sum('tip') + sum('quest') + sum('adjust');
    const end = shift.endAt || null;
    const breaksS = (shift.breaks || []).reduce((a, b) => a + Math.max(0, ((b.end || end || b.start) - b.start) / 1000), 0);
    const onlineS = end ? Math.max(0, (end - shift.startAt) / 1000 - breaksS) : null;
    const workS = isNum(shift.workMin) && shift.workMin > 0 ? shift.workMin * 60 : null;
    const km = isNum(shift.odoStart) && isNum(shift.odoEnd) && shift.odoEnd >= shift.odoStart ? shift.odoEnd - shift.odoStart : null;
    const cost = costPerKm(s);
    let vc = null, method = s.profitMethod || 'estimate';
    if (km !== null) {
      if (method === 'actual') {
        const fuelPaid = fuels.filter((f) => f.shiftId === shift.id).reduce((a, f) => a + f.amountYen, 0);
        vc = isNum(s.maintYenPerKm) ? fuelPaid + s.maintYenPerKm * km : null; // 実費方式：給油額＋維持費。推定燃料費は引かない
      } else if (cost) vc = cost.c * km; // 推定方式：給油額は引かない
    }
    const profit = vc !== null ? confirmed - vc : null;
    return {
      confirmed, fee: sum('fee'), tip: sum('tip'), quest: sum('quest'), adjust: sum('adjust'),
      cashClearing: sum('cash_clearing'), estimatedOffers: shift.estimatedYen || null,
      onlineS, workS, km, variableCost: vc, profit, method,
      onlineHourly: onlineS && onlineS >= 600 ? (3600 * confirmed) / onlineS : null, // 10分未満は時給を出さない
      workHourly: workS ? (3600 * confirmed) / workS : null,
      profitHourly: profit !== null && onlineS >= 600 ? (3600 * profit) / onlineS : null,
      count: evs.filter((e) => e.type === 'fee').length,
    };
  }
  function dedupeById(arr) { const m = new Map(); for (const e of arr) m.set(e.id, e); return [...m.values()]; }
  function mergeEarnings(existing, incoming) { // 冪等取込
    const m = new Map(existing.map((e) => [e.id, e]));
    let added = 0, updated = 0;
    for (const e of incoming) { if (!e.id) continue; if (m.has(e.id)) { if (JSON.stringify(m.get(e.id)) !== JSON.stringify(e)) updated++; } else added++; m.set(e.id, e); }
    return { list: [...m.values()], added, updated };
  }
  function eventId(parts) { // 決定的ID（FNV-1a）
    let h = 0x811c9dc5; const s = parts.join('|');
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return 'ev_' + h.toString(36);
  }

  /* ---------- 分析 ---------- */
  function median(a) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
  function percentile(a, p) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const i = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1)); return s[i]; }
  function analyzeOffers(offers, opts) {
    const o = Object.assign({ minN: 20, key: (x) => jstHour(x.at) }, opts || {});
    const cells = new Map();
    for (const x of offers) {
      const k = o.key(x); if (k === null || k === undefined) continue;
      if (!cells.has(k)) cells.set(k, { key: k, n: 0, hourly: [], missing: 0, ok: 0 });
      const c = cells.get(k); c.n++;
      const v = x.profitHourly !== null && x.profitHourly !== undefined ? x.profitHourly : null;
      if (v === null) c.missing++; else c.hourly.push(v);
      if (x.status === 'ok') c.ok++;
    }
    return [...cells.values()].map((c) => ({
      key: c.key, n: c.n, median: median(c.hourly), missingRate: c.n ? c.missing / c.n : null,
      okRate: c.n ? c.ok / c.n : null, enough: c.n >= o.minN, label: c.n >= o.minN ? '' : 'データ不足',
    })).sort((a, b) => (a.key > b.key ? 1 : -1));
  }

  /* ---------- 粗い区画（約500m）・自宅付近の除外 ---------- */
  function coarseCell(lat, lon, homeZone) {
    if (!isNum(lat) || !isNum(lon)) return null;
    if (homeZone && isNum(homeZone.lat) && haversineM(lat, lon, homeZone.lat, homeZone.lon) < (homeZone.radiusM || 800)) return 'home-excluded';
    const a = Math.floor(lat / 0.0045), b = Math.floor(lon / 0.0055);
    return a + ':' + b;
  }

  /* ---------- CSV ---------- */
  function csvEscape(v) { if (v === null || v === undefined) return ''; const s = String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function toCSV(rows, cols) { return '﻿' + [cols.join(',')].concat(rows.map((r) => cols.map((c) => csvEscape(r[c])).join(','))).join('\r\n'); }
  function parseCSV(text) {
    text = String(text).replace(/^﻿/, '');
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
      else f += ch;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    if (!rows.length) return [];
    const head = rows[0];
    return rows.slice(1).filter((r) => r.some((x) => x !== '')).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
  }

  /* ---------- ナビ送出用の宛先文字列の正規化 ---------- */
  function sanitizeDest(text) {
    let t = String(text || '').normalize('NFKC').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    t = t.replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, ''); // 不審なscheme/URLを除去
    t = t.replace(/\S*(様|さま)(\s.*)?$/, ''); // 「〇〇様」以降（氏名）を除去
    t = t.replace(/0\d{1,4}-?\d{1,4}-?\d{3,4}/g, ''); // 電話番号
    return t.slice(0, 80).trim();
  }


  /* ---------- v0.2: ショートカット受け渡し ----------
   * 形式: 先頭行 "UED1"、続いて "MODE x" "T0 <ISO>" "LOC lat,lon" と <<<TEXT ... >>> / <<<ITEM 名前|開始|終了 ... >>> ブロック。
   * 先頭が UED1 でなければ全体を1枚分の文字として扱う。 */
  function parsePayload(raw) {
    const str = String(raw === null || raw === undefined ? '' : raw).replace(/\r\n?/g, '\n');
    const out = { mode: 'judge', t0: null, loc: null, texts: [], items: [] };
    if (!/^\s*UED1\b/.test(str)) {
      // 簡易形式：先頭行 "#モード"（任意）、2枚目以降は "=====" の行で区切る。モードなしは自動（判定か住所かを中身で決める）
      let body = str; const mm = body.match(/^\s*#(\S+)\s*\n?/);
      if (mm) { out.mode = mm[1]; body = body.slice(mm[0].length); } else out.mode = 'auto';
      out.texts = body.split(/\n={5,}\n?/).filter((x) => x.trim());
      return out;
    }
    const head = str.split('<<<')[0];
    for (const line of head.split('\n')) {
      const m = line.trim().match(/^(MODE|T0|LOC)\s+(.+)$/);
      if (!m) continue;
      if (m[1] === 'MODE') out.mode = m[2].trim();
      if (m[1] === 'T0') { const t = Date.parse(m[2].trim()); out.t0 = Number.isFinite(t) ? t : null; }
      if (m[1] === 'LOC') { const p = m[2].replace(/[^\d.,\-]/g, '').split(',').map(Number); if (p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 90) out.loc = { lat: p[0], lon: p[1] }; }
    }
    const re = /<<<(TEXT|ITEM)([^\n]*)\n([\s\S]*?)\n?>>>/g; let m;
    while ((m = re.exec(str))) {
      if (m[1] === 'TEXT') out.texts.push(m[3]);
      else { const [name, st, en] = m[2].trim().split('|'); out.items.push({ name: (name || '').trim(), start: Date.parse((st || '').trim()), end: Date.parse((en || '').trim()), text: m[3] }); }
    }
    return out;
  }
  const SYNTH = /検証用.?合成/;
  function isSynthetic(text) { return SYNTH.test(normalizeText(text)); }
  // G-UBER未確認なら合成カード以外は解析しない（文字は呼び出し側で破棄）
  function gateAllows(text, s) { return !!(s && s.gateUber && s.gateUber.confirmed) || isSynthetic(text); }

  // 1〜2枚の読取結果を整合。2枚とも読めて同じ値のときだけ ok（1枚ならその旨を付ける）
  function consensus(texts) {
    const ps = texts.slice(0, 2).map(parseOfferText);
    if (!ps.length) return { ok: false, issues: ['文字がありません'], offer: null, frames: 0 };
    if (ps.length === 1) return Object.assign({}, ps[0], { frames: 1 });
    const [a, b] = ps;
    const k = (p) => p.offer && [p.offer.payoutYen, p.offer.durationS, p.offer.distanceM, p.offer.isAddOn].join('|');
    if (a.ok && b.ok && k(a) === k(b)) return Object.assign({}, a, { frames: 2 });
    const r = Object.assign({}, a.ok ? a : b, { ok: false, frames: 2 });
    r.issues = (r.issues || []).concat(['2枚の読取が一致しません']);
    if (r.offer) r.offer = Object.assign({}, r.offer, { layout: 'unknown' });
    return r;
  }

  /* ---------- v0.2: 標準OCRのベンチ集計（ファイル名に正解） ----------
   * 例: c001_R1250_T1500_D5600_A0_light.png / c101_HOLD_shop.png */
  function truthFromName(name) {
    if (/HOLD/.test(name)) return { hold: true };
    const m = String(name).match(/R(\d+)_T(\d+)_D(\d+)_A([01])/);
    return m ? { R: +m[1], T: +m[2], D: +m[3], add: m[4] === '1' } : null;
  }
  function benchEvaluate(items, s) {
    const r = { n: 0, exact: 0, hold: 0, wrong: 0, falseOk: 0, holdCorrect: 0, holdMissed: 0, unknownName: 0, ms: [], perItem: [] };
    for (const it of items) {
      const tr = truthFromName(it.name);
      if (!tr) { r.unknownName++; continue; }
      r.n++;
      const ms = Number.isFinite(it.start) && Number.isFinite(it.end) ? it.end - it.start : null;
      if (ms !== null && ms >= 0) r.ms.push(ms);
      const p = parseOfferText(it.text); const o = p.offer || {};
      let res;
      if (tr.hold) { if (!p.ok) { r.holdCorrect++; res = '保留(正)'; } else { r.holdMissed++; res = '誤って判定'; if (judgeNormal(o, s).status === STATUS.OK) r.falseOk++; } }
      else if (!p.ok) { r.hold++; res = '保留'; }
      else if (o.payoutYen === tr.R && o.durationS === tr.T && o.distanceM === tr.D && !!o.isAddOn === tr.add) { r.exact++; res = '一致'; }
      else {
        r.wrong++; res = '誤読';
        const jw = judgeNormal(o, s).status, jt = judgeNormal({ payoutYen: tr.R, durationS: tr.T, distanceM: tr.D, isAddOn: tr.add, layout: 'x' }, s).status;
        if (jw === STATUS.OK && jt !== STATUS.OK) r.falseOk++;
      }
      r.perItem.push({ name: it.name, res, ms }); // 読取全文は残さない
    }
    const nv = r.n - r.holdCorrect - r.holdMissed;
    r.exactRate = nv ? r.exact / nv : null; r.holdRate = nv ? r.hold / nv : null;
    r.p50 = percentile(r.ms, 50); r.p95 = percentile(r.ms, 95); r.p99 = percentile(r.ms, 99);
    return r;
  }

  /* ---------- v0.2: ナビ宛先 ---------- */
  function parseDeliveryAddress(text) {
    const lines = normalizeText(text).split('\n').map((l) => l.trim()).filter(Boolean);
    const l = lines.find((x) => /^(住所|お届け先住所|届け先住所|配達先住所)\s*[:：]?/.test(x));
    if (!l) return { address: null, precision: 'unknown' };
    const addr = sanitizeDest(l.replace(/^(住所|お届け先住所|届け先住所|配達先住所)\s*[:：]?\s*/, ''));
    // 番地（数字-数字 や 番・号）まで無いものは精密宛先として扱わない
    const precision = /\d+\s*[-−ー]\s*\d+|\d+番|\d+号/.test(addr) ? 'street' : (/丁目|町|区|市/.test(addr) ? 'area' : 'unknown');
    return { address: addr || null, precision };
  }
  function buildNavUrls(addr, lat, lon) {
    const q = encodeURIComponent(addr || '');
    const ll = isNum(lat) && isNum(lon) ? lat.toFixed(6) + ',' + lon.toFixed(6) : null;
    return {
      apple: 'https://maps.apple.com/?daddr=' + q + '&dirflg=d',
      appleScheme: 'maps://?daddr=' + q + '&dirflg=d',
      google: 'https://www.google.com/maps/dir/?api=1&destination=' + q,
      // Google公開のURL形式（Maps URLs / iOS URLスキーム）。ツーサポがGoogleマップの共有を受け取れるかの試験用
      gSearchAddr: 'https://www.google.com/maps/search/?api=1&query=' + q,
      gSearchLL: ll ? 'https://www.google.com/maps/search/?api=1&query=' + ll : null,
      gAppAddr: 'comgooglemaps://?q=' + q,
      gAppLL: ll ? 'comgooglemaps://?q=' + ll + '&center=' + ll : null,
      plusCode: ll ? plusCode(lat, lon) : null,
    };
  }
  // Open Location Code（Plus Code、Apache-2.0公開仕様）の10桁符号化
  function plusCode(lat, lon) {
    const A = '23456789CFGHJMPQRVWX';
    lat = Math.min(Math.max(lat, -90), 90 - 1e-10); lon = ((lon + 180) % 360 + 360) % 360 - 180;
    let la = Math.floor(Math.round((lat + 90) * 8000 * 1e6) / 1e6), lo = Math.floor(Math.round((lon + 180) * 8000 * 1e6) / 1e6);
    const dl = [], dn = [];
    for (let i = 0; i < 5; i++) { dl.unshift(la % 20); la = Math.floor(la / 20); dn.unshift(lo % 20); lo = Math.floor(lo / 20); }
    let c = '';
    for (let i = 0; i < 5; i++) { c += A[dl[i]] + A[dn[i]]; if (i === 3) c += '+'; }
    return c;
  }

  /* ---------- v0.3: ツーリングサポーターへの共有形式 ----------
   * 実機確認（2026-12-02）：Googleマップの「共有」→ツーサポで、検索結果の一番上に正しい場所が出て、タップで目的地に反映。
   * どの形式をツーサポが正しく認識するかを試すため、同じ宛先を複数の形式で作る。
   * d = { name, addr, zip, lat, lon }（name・zip・座標は任意） */
  const gSearch = (q) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
  const llStr = (d) => (isNum(d.lat) && isNum(d.lon) ? d.lat.toFixed(6) + ',' + d.lon.toFixed(6) : null);
  // 実機確認（2026-12-02 利用者）：ショートカット「URL」→「共有」で https://maps.google.com/?q=<URLエンコードした住所> を渡すと、
  // 共有先にツーサポが出て、正しい住所の検索結果が1件表示された。住所文字・Search API形式・施設ID付き・緯度経度は失敗/不完全。
  const TSUSAPO_URL_PREFIX = 'https://maps.google.com/?q=';
  // 検索用の住所：番地（例 2丁目8-1、8番1号）までにして、後ろの建物名・部屋番号を落とす（検索の確実性と、渡す情報を最小にするため）
  function addressForSearch(addr) {
    const t = sanitizeDest(addr);
    const m = t.match(/^(.*?\d+\s*(?:[-−ー‐]\s*\d+){1,2}|.*?\d+番地?\s*(?:\d+号)?|.*?\d+丁目\s*\d+番地?\s*(?:\d+号)?)/);
    return (m ? m[1] : t).replace(/\s+$/, '');
  }
  function tsusapoShareUrl(addr, opts) {
    const a = opts && opts.keepBuilding ? sanitizeDest(addr) : addressForSearch(addr);
    return a ? TSUSAPO_URL_PREFIX + encodeURIComponent(a) : null;
  }
  const FORMAT_RESULTS = { gQAddrUrl: '実機成功（複数住所・ショートカット）', addr: '失敗/不完全', gAddrUrl: '失敗/不完全', gLLUrl: '失敗/不完全', gQUrl: '失敗/不完全' };
  const SHARE_FORMATS = [
    { id: 'gQAddrUrl', label: 'maps.google.com/?q=住所（URL）【実機成功・採用】', needs: ['addr'], make: (d) => ({ url: tsusapoShareUrl(d.addr) }) },
    { id: 'addr', label: '住所（文字）', needs: ['addr'], make: (d) => ({ text: d.addr }) },
    { id: 'nameAddr', label: '施設名＋改行＋住所（文字）', needs: ['name', 'addr'], make: (d) => ({ text: d.name + '\n' + d.addr }) },
    { id: 'name', label: '施設名（文字）', needs: ['name'], make: (d) => ({ text: d.name }) },
    { id: 'zipAddr', label: '〒郵便番号＋住所（文字）', needs: ['zip', 'addr'], make: (d) => ({ text: '〒' + d.zip + ' ' + d.addr }) },
    { id: 'llText', label: '緯度,経度（文字）', needs: ['ll'], make: (d) => ({ text: llStr(d) }) },
    { id: 'gAddrUrl', label: 'GoogleマップURL・住所検索（URL）', needs: ['addr'], make: (d) => ({ url: gSearch(d.addr) }) },
    { id: 'gNameAddrUrl', label: 'GoogleマップURL・施設名＋住所検索（URL）', needs: ['name', 'addr'], make: (d) => ({ url: gSearch(d.name + ' ' + d.addr) }) },
    { id: 'gLLUrl', label: 'GoogleマップURL・座標検索（URL）', needs: ['ll'], make: (d) => ({ url: gSearch(llStr(d)) }) },
    { id: 'gPlaceUrl', label: 'Googleマップ place形式URL（URL）', needs: ['addr'], make: (d) => ({ url: 'https://www.google.com/maps/place/' + encodeURIComponent(d.addr) }) },
    { id: 'gQUrl', label: 'maps.google.com/?q=座標（URL）', needs: ['ll'], make: (d) => ({ url: 'https://maps.google.com/?q=' + llStr(d) }) },
    { id: 'gStyle2', label: 'Googleマップ風：施設名＋住所の文字＋URLの2項目', needs: ['name', 'addr'], make: (d) => ({ text: d.name + '\n' + d.addr, url: gSearch(d.name + ' ' + d.addr) }) },
    { id: 'gStyle1', label: 'Googleマップ風：施設名＋住所＋URLを1つの文字に', needs: ['name', 'addr'], make: (d) => ({ text: d.name + '\n' + d.addr + '\n' + gSearch(d.name + ' ' + d.addr) }) },
    { id: 'addrUrl1', label: '住所＋URLを1つの文字に', needs: ['addr'], make: (d) => ({ text: d.addr + '\n' + gSearch(d.addr) }) },
    { id: 'appleUrl', label: 'AppleマップURL（URL）', needs: ['addr'], make: (d) => ({ url: 'https://maps.apple.com/?address=' + encodeURIComponent(d.addr) + (llStr(d) ? '&ll=' + llStr(d) : '') + (d.name ? '&q=' + encodeURIComponent(d.name) : '') }) },
    { id: 'plusCode', label: 'Plus Code（文字）', needs: ['ll'], make: (d) => ({ text: plusCode(d.lat, d.lon) }) },
    { id: 'vcard', label: '位置のvCardファイル（.vcf）', needs: ['ll'], make: (d) => ({ file: { name: (d.name || '目的地') + '.loc.vcf', type: 'text/vcard', body: ['BEGIN:VCARD', 'VERSION:3.0', 'N:;' + (d.name || d.addr) + ';;;', 'FN:' + (d.name || d.addr), 'item1.ADR;type=WORK:;;' + (d.addr || '') + ';;;;', 'item2.URL;type=pref:https://maps.apple.com/?ll=' + llStr(d) + '&q=' + encodeURIComponent(d.name || d.addr || ''), 'item2.X-ABLabel:map url', 'END:VCARD', ''].join('\r\n') } }) },
  ];
  function formatAvailable(f, d) {
    if (f.id === 'gQAddrUrl') return !!tsusapoShareUrl(d.addr || '');
    return f.needs.every((k) => (k === 'll' ? !!llStr(d) : !!(d[k] && String(d[k]).trim())));
  }
  function buildShare(formatId, d) {
    const f = SHARE_FORMATS.find((x) => x.id === formatId);
    if (!f || !formatAvailable(f, d)) return null;
    return Object.assign({ format: f.id, label: f.label }, f.make(d));
  }
  // 住所だけ分かる場合（配達先）に使える形式
  const ADDRESS_ONLY_FORMATS = SHARE_FORMATS.filter((f) => f.needs.every((k) => k === 'addr')).map((f) => f.id);
  // 共有シート1項目に落とす（ショートカット・Scriptable用）：URLだけならURL、ほかは文字
  function shareToSingle(p) {
    if (!p) return null;
    if (p.url && !p.text) return { kind: 'url', value: p.url };
    if (p.text && !p.url) return { kind: 'text', value: p.text };
    if (p.text && p.url) return { kind: 'text', value: p.text + '\n' + p.url };
    return null;
  }
  // 住所の正規化（郵便番号を分離、氏名・電話・URLを除去）
  function splitZip(addr) {
    const t = normalizeText(addr || '');
    const m = t.match(/〒?\s*(\d{3})[-−ー‐]?(\d{4})/);
    return { zip: m ? m[1] + '-' + m[2] : null, addr: sanitizeDest(m ? t.replace(m[0], '') : t) };
  }

  /* ---------- v0.4: 住所の取り出しと誤認識防止 ---------- */
  const TOKYO = ['千代田区', '中央区', '港区', '新宿区', '文京区', '台東区', '墨田区', '江東区', '品川区', '目黒区', '大田区', '世田谷区', '渋谷区', '中野区', '杉並区', '豊島区', '北区', '荒川区', '板橋区', '練馬区', '足立区', '葛飾区', '江戸川区',
    '八王子市', '立川市', '武蔵野市', '三鷹市', '青梅市', '府中市', '昭島市', '調布市', '町田市', '小金井市', '小平市', '日野市', '東村山市', '国分寺市', '国立市', '福生市', '狛江市', '東大和市', '清瀬市', '東久留米市', '武蔵村山市', '多摩市', '稲城市', '羽村市', 'あきる野市', '西東京市'];
  const NEARBY = { '所沢市': '埼玉県', '新座市': '埼玉県', '和光市': '埼玉県', '朝霞市': '埼玉県', '志木市': '埼玉県', '川崎市': '神奈川県' };
  const MUNI = Object.assign(Object.fromEntries(TOKYO.map((m) => [m, '東京都'])), NEARBY);
  const MUNI_RE = new RegExp('(' + Object.keys(MUNI).sort((a, b) => b.length - a.length).join('|') + ')');
  const STREET_RE = /\d+\s*[-−ー‐]\s*\d+|\d+番/;
  // 住所として妥当か：既知の区市（東京都・近隣）を含み、番地まであること。都県名が無ければ補う。
  function validateAddress(raw) {
    const a = sanitizeDest(normalizeText(raw || '').replace(/\s+/g, ' '));
    const m = a.match(MUNI_RE);
    if (!m) return { ok: false, addr: a, reason: '区市町村名を確認できません' };
    const pref = MUNI[m[1]];
    let addr = a.slice(a.indexOf(m[1]) - (a.slice(0, a.indexOf(m[1])).endsWith(pref) ? pref.length : 0));
    if (!addr.startsWith(pref)) addr = pref + addr;
    const before = a.slice(0, a.indexOf(m[1]));
    if (/(都|道|府|県)$/.test(before.trim()) && !before.trim().endsWith(pref)) return { ok: false, addr: a, reason: '都県名と区市名が合いません' };
    if (!STREET_RE.test(addr)) return { ok: false, addr: addressForSearch(addr), reason: '番地まで分かりません' };
    return { ok: true, addr: addressForSearch(addr), reason: null };
  }
  // 画面の文字から住所を1つだけ取り出す。候補が複数（店舗の住所と配達先など）なら断定しない。
  function findAddress(text) {
    const lines = normalizeText(text).split('\n').map((l) => l.trim()).filter(Boolean);
    const labeled = lines.filter((x) => /^(住所|お届け先住所|届け先住所|配達先住所|お届け先|配達先)\s*[:：]/.test(x)).map((x) => x.replace(/^[^:：]+[:：]\s*/, ''));
    const pool = labeled.length ? labeled : lines;
    const cands = [];
    for (const l of pool) { if (MUNI_RE.test(l) && STREET_RE.test(l)) { const v = validateAddress(l); if (v.ok && !cands.includes(v.addr)) cands.push(v.addr); } }
    if (cands.length === 1) return { ok: true, address: cands[0], candidates: 1 };
    if (cands.length > 1) return { ok: false, address: null, candidates: cands.length, reason: '住所の候補が複数あります' };
    const area = pool.find((l) => MUNI_RE.test(l));
    return { ok: false, address: null, candidates: 0, reason: area ? '番地まで読めません' : '住所が見つかりません' };
  }
  // 2枚の読取が同じ住所のときだけ採用
  function addressConsensus(texts) {
    const r = texts.slice(0, 2).map(findAddress);
    if (!r.length) return { ok: false, reason: '文字がありません' };
    if (r.length === 1) return Object.assign({ frames: 1 }, r[0]);
    if (r[0].ok && r[1].ok && r[0].address === r[1].address) return Object.assign({ frames: 2 }, r[0]);
    return { ok: false, frames: 2, reason: r[0].ok && r[1].ok ? '2枚の住所が一致しません' : (r[0].reason || r[1].reason) };
  }

  const api = {
    VERSION, STATUS, STATUS_LABEL, STATUS_ICON, EARNING_TYPES,
    costPerKm, computeNormal, judgeNormal, mopedAdjust, composeSpeech, DEFAULT_REC, computeHome, judgeHome,
    nearestCorridor, corridorByText, corridorUsable, haversineM,
    normalizeText, parseOfferText, createStabilizer, createAnnouncer,
    dayKey, jstHour, jstWeekday, fmtJst, shiftReport, mergeEarnings, dedupeById, eventId,
    median, percentile, analyzeOffers, coarseCell, toCSV, parseCSV, sanitizeDest,
    parsePayload, isSynthetic, gateAllows, consensus, truthFromName, benchEvaluate, parseDeliveryAddress, buildNavUrls, plusCode,
    SHARE_FORMATS, ADDRESS_ONLY_FORMATS, FORMAT_RESULTS, TSUSAPO_URL_PREFIX, addressForSearch, tsusapoShareUrl, validateAddress, findAddress, addressConsensus, MUNI, formatAvailable, buildShare, shareToSingle, splitZip,
  };
  return api;
})();

/* ===== 配達アシスト（Scriptable 1ファイル版）本体 =====
 * ・ショートカットから呼ぶ：画面の文字（1〜2枚）または住所を受け取り、
 *   読み上げ文（ふつうの文字）か、ツーリングサポーターへ渡すURL（https://maps.google.com/?q=…）を返す。
 * ・Scriptableアプリで直接実行：設定メニュー。
 * 画像は受け取らず、読み取った文字・住所は保存しない。Uberの操作は一切しない。 */

/* ---------- 保存（端末内のみ） ---------- */
const fm = FileManager.local();
const P = (n) => fm.joinPath(fm.documentsDirectory(), n);
const FILES = { settings: 'ued-settings.json', state: 'ued-state.json', log: 'ued-log.jsonl', bench: 'ued-bench-report.json' };
const CORRIDOR0 = [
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
].map(([name, lat, lon, keywords], i) => ({ id: 'c' + i, name, lat, lon, keywords, minToHome: null, kmToHome: null, spreadPct: 10, moped: false }));
const DEFAULTS = {
  kmPerL: 67.1, fuelPriceYenPerL: 165, maintYenPerKm: null, minProfitHourly: 1500, nearBandPct: 10, minProfitYen: null,
  maxExtraMin: 25, minExtraProfitYen: 300, minExtraHourly: null, handoffMin: 0, gpsMaxAgeS: 30, mopedAvgKmh: 20, requireMopedCorridor: true,
  voiceStyle: 'custom', voiceItems: ['rec', 'reward', 'hourly', 'distance'], voiceItemsHome: ['rec', 'extraMin', 'extraProfit'],
  recWords: { ok: 'おすすめ', cond: 'まあまあ', ng: '見送り', na: '判定不可' }, voiceMaxChars: 24,
  twoFrames: true, navKeepBuilding: false,
  gateUber: { confirmed: false, note: '', at: null }, corridor: CORRIDOR0,
};
const STATE0 = { mode: 'normal', deadline: '', manualArea: null, lastLoc: null, lastSession: null };
const clone = (o) => JSON.parse(JSON.stringify(o));
function readJSON(n, def) { try { if (fm.fileExists(P(n))) return JSON.parse(fm.readString(P(n))); } catch (e) { /* 破損時は既定値 */ } return clone(def); }
function loadSettings() { return Object.assign(clone(DEFAULTS), readJSON(FILES.settings, {})); }
function saveSettings(s) { fm.writeString(P(FILES.settings), JSON.stringify(s)); }
function loadState() { return Object.assign({}, STATE0, readJSON(FILES.state, {})); }
function saveState(s) { fm.writeString(P(FILES.state), JSON.stringify(s)); }
function appendLog(rec) {
  const p = P(FILES.log); const prev = fm.fileExists(p) ? fm.readString(p) : '';
  let lines = prev ? prev.split('\n').filter(Boolean) : []; lines.push(JSON.stringify(rec));
  if (lines.length > 5000) lines = lines.slice(-5000);
  fm.writeString(p, lines.join('\n') + '\n');
}
function readLog() { const p = P(FILES.log); return fm.fileExists(p) ? fm.readString(p) : ''; }
// PWAの「設定コード」（UEDCFG1＋JSON）・バックアップJSONから取り込む。自宅除外区域・記録は取り込まない
const IMPORT_KEYS = ['kmPerL', 'fuelPriceYenPerL', 'maintYenPerKm', 'minProfitHourly', 'nearBandPct', 'minProfitYen', 'maxExtraMin', 'minExtraProfitYen', 'minExtraHourly', 'handoffMin', 'gpsMaxAgeS',
  'mopedAvgKmh', 'requireMopedCorridor', 'voiceStyle', 'voiceItems', 'voiceItemsHome', 'recWords', 'voiceMaxChars', 'navKeepBuilding', 'gateUber'];
function importSettings(text, s) {
  const t = String(text || '').trim().replace(/^UEDCFG1\s*/, '');
  const obj = JSON.parse(t);
  const src = obj && obj.settings ? obj.settings : obj;
  if (!src || typeof src !== 'object') throw new Error('形式が違います');
  for (const k of IMPORT_KEYS) if (k in src) s[k] = src[k];
  if (Array.isArray(src.corridor) && src.corridor.length) s.corridor = src.corridor.map((c) => ({ id: c.id, name: c.name, lat: c.lat, lon: c.lon, keywords: c.keywords || [], minToHome: c.minToHome, kmToHome: c.kmToHome, spreadPct: c.spreadPct, moped: !!c.moped, sample: !!c.sample }));
  if (src.deadline !== undefined) { const st = loadState(); st.deadline = src.deadline || ''; saveState(st); }
  s.voiceStyle = 'custom';
  return s;
}

/* ---------- 判定 ---------- */
function deadlineMs(hhmm, now) {
  if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number); const j = new Date(now + 9 * 3600e3);
  const base = Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate(), h, m) - 9 * 3600e3;
  return base < now - 6 * 3600e3 ? base + 24 * 3600e3 : base;
}
async function currentLoc(payload, st, s) {
  const now = Date.now();
  if (payload.loc) return Object.assign({ at: now }, payload.loc);
  try {
    Location.setAccuracyToHundredMeters();
    const got = await Promise.race([Location.current(), new Promise((res) => Timer.schedule(2000, false, () => res(null)))]);
    if (got && Number.isFinite(got.latitude)) return { lat: got.latitude, lon: got.longitude, at: now };
  } catch (e) { /* 位置なし */ }
  if (st.lastLoc && (now - st.lastLoc.at) / 1000 <= s.gpsMaxAgeS) return st.lastLoc;
  return null;
}
async function judge(payload, s, st, source) {
  const now = Date.now();
  if (!payload.texts.length) return '判定不可';
  const synthetic = payload.texts.some(UED.isSynthetic);
  const c = UED.consensus(payload.texts);
  payload.texts = []; // 読み取った文字はここで破棄
  const offer = c.offer || { layout: 'unknown' };
  const dropArea = offer.dropText ? UED.corridorByText(s.corridor, offer.dropText) : null;
  if (offer.storeName) st.lastStore = { name: offer.storeName, at: now }; // 店舗名（公開情報）を短時間だけ保持
  offer.dropText = null;
  let j;
  if (!c.ok) j = UED.judgeNormal({ layout: 'unknown' }, s);
  else if (st.mode === 'home') {
    const loc = await currentLoc(payload, st, s);
    if (loc) st.lastLoc = loc;
    let cur = null;
    if (loc) { const n = UED.nearestCorridor(s.corridor, loc.lat, loc.lon); if (n && n.distM <= 2500) cur = n.point; }
    if (!cur && st.manualArea && now - st.manualArea.at < 20 * 60e3) cur = s.corridor.find((x) => x.id === st.manualArea.id) || null;
    const ok = UED.corridorUsable;
    j = UED.judgeHome(offer, {
      TdhS: ok(dropArea) ? dropArea.minToHome * 60 : null, LdhM: ok(dropArea) ? dropArea.kmToHome * 1000 : null, dhSpread: dropArea ? (dropArea.spreadPct || 0) / 100 : 0,
      T0s: ok(cur) ? cur.minToHome * 60 : null, L0m: ok(cur) ? cur.kmToHome * 1000 : null, T0spread: cur ? (cur.spreadPct || 0) / 100 : 0,
      handoffS: (s.handoffMin || 0) * 60, departAt: now, deadlineAt: deadlineMs(st.deadline, now),
      maxExtraS: s.maxExtraMin !== null ? s.maxExtraMin * 60 : null, minExtraProfitYen: s.minExtraProfitYen, minExtraHourly: s.minExtraHourly,
      corridorMoped: s.requireMopedCorridor ? !!(dropArea && dropArea.moped && cur && cur.moped) : undefined,
    }, s);
  } else j = UED.judgeNormal(offer, s);
  let speech = j.speech;
  if (c.ok && c.frames === 1 && s.twoFrames) speech += ' 1枚';
  const n = j.kind === 'home' ? j.normal : j;
  const key = [offer.payoutYen, offer.durationS, offer.distanceM].join('|');
  const repeat = !!(st.lastSession && st.lastSession.key === key && now - st.lastSession.at < 90e3);
  st.lastSession = { key, at: now }; saveState(st);
  appendLog({
    id: 'sc_' + now.toString(36), at: now, kind: 'offer', source, mode: st.mode, synthetic, frames: c.frames || 0, repeat,
    payoutYen: offer.payoutYen ?? null, durationS: offer.durationS ?? null, distanceM: offer.distanceM ?? null, isAddOn: !!offer.isAddOn,
    status: j.status, normalStatus: n.status, hourly: n.metrics.hourly ?? null, profitHourly: n.metrics.profitHourly ?? null, profit: n.metrics.profit ?? null,
    mopedAdjusted: !!n.metrics.mopedAdjusted, homeAdvantage: !!j.homeAdvantage,
    dT: j.metrics && j.metrics.dT !== undefined ? j.metrics.dT : null, dProfit: j.metrics && j.metrics.dProfit !== undefined ? j.metrics.dProfit : null,
    dropArea: dropArea ? dropArea.name : null, latencyMs: payload.t0 ? now - payload.t0 : null, rule: UED.VERSION.rule,
    cost: { fuelPriceYenPerL: s.fuelPriceYenPerL, kmPerL: s.kmPerL, maintYenPerKm: s.maintYenPerKm },
  });
  return speech;
}

/* ---------- ツーリングサポーターへ（実機確認済みの形式：https://maps.google.com/?q=住所） ---------- */
function navFromText(payload, s, st) {
  const c = UED.addressConsensus(payload.texts); // 2枚とも同じ住所・候補1件のときだけ
  payload.texts = [];
  if (!c.ok) return c.reason + '。送りません';
  Pasteboard.copy(c.address);
  return UED.tsusapoShareUrl(c.address, { keepBuilding: !!s.navKeepBuilding });
}
function navFromCopied(payload, s) {
  const v = UED.validateAddress(UED.splitZip(payload.texts[0] || '').addr); // 本人がコピーした住所
  payload.texts = [];
  if (!v.ok) return v.reason + '。送りません';
  return UED.tsusapoShareUrl(v.addr, { keepBuilding: !!s.navKeepBuilding });
}

/* ---------- 入口 ---------- */
async function run(input, s, st) {
  const payload = UED.parsePayload(typeof input === 'string' ? input : Array.isArray(input) ? input.join('\n=====\n') : JSON.stringify(input));
  const mode = payload.mode;
  if (mode === 'home' || mode === 'mode-home') { st.mode = 'home'; saveState(st); return '帰宅モード'; }
  if (mode === 'normal' || mode === 'mode-normal') { st.mode = 'normal'; saveState(st); return '通常モード'; }
  if (mode === 'bench') {
    const r = UED.benchEvaluate(payload.items, s); payload.items = [];
    r.at = new Date().toISOString(); r.device = Device.model() + ' iOS ' + Device.systemVersion();
    fm.writeString(P(FILES.bench), JSON.stringify(r, null, 1));
    const pct = (v) => (v === null ? '-' : Math.round(v * 100) + '%');
    return `ベンチ ${r.n}枚 一致${pct(r.exactRate)} 保留${pct(r.holdRate)} 誤読${r.wrong} 誤った条件内${r.falseOk} 処理中央値${r.p50 === null ? '-' : Math.round(r.p50)}ms P95 ${r.p95 === null ? '-' : Math.round(r.p95)}ms`;
  }
  if (mode === 'navtext') return navFromCopied(payload, s); // コピーした住所（画面の読取ではない）
  if (mode === 'config') { const ns = importSettings(payload.texts.join('\n'), s); saveSettings(ns); return '設定を取り込みました'; }
  // ここから下は画面の文字（G-UBER未確認なら合成画面のみ）
  if (!payload.texts.length) return '判定不可';
  if (!payload.texts.every((t) => UED.gateAllows(t, s))) { payload.texts = []; return '検証モード。合成画面以外は読みません'; }
  if (mode === 'nav') return navFromText(payload, s, st);
  if (mode === 'judge') return await judge(payload, s, st, 'shortcut');
  // 自動：案件カードなら判定、住所の画面ならツーサポへ
  const offerLike = payload.texts.some((t) => { const o = UED.parseOfferText(t).offer; return o && o.payoutYen !== null; });
  if (offerLike) {
    if (UED.addressConsensus(payload.texts).ok && !payload.texts.some((t) => UED.parseOfferText(t).ok)) { payload.texts = []; return '案件と住所の両方が見えるため判定しません'; }
    return await judge(payload, s, st, 'shortcut-auto');
  }
  return navFromText(payload, s, st);
}

/* ---------- 設定メニュー（Scriptableアプリ内・停車中） ---------- */
async function ask(title, fields, msg) {
  const a = new Alert(); a.title = title; if (msg) a.message = msg;
  fields.forEach(([ph, v]) => a.addTextField(ph, v === null || v === undefined ? '' : String(v)));
  a.addAction('保存'); a.addCancelAction('キャンセル');
  const i = await a.presentAlert(); return i === -1 ? null : fields.map((_, k) => a.textFieldValue(k));
}
async function pick(title, opts, msg) { const a = new Alert(); a.title = title; if (msg) a.message = msg; opts.forEach((o) => a.addAction(o)); a.addCancelAction('戻る'); return await a.presentSheet(); }
async function info(title, msg) { const a = new Alert(); a.title = title; a.message = msg; a.addAction('OK'); await a.presentAlert(); }
const num = (v) => { if (v === null || v === undefined || String(v).trim() === '') return null; const n = Number(String(v).normalize('NFKC').replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const SAMPLE_CARD = '【検証用・合成カード】\n12:05\n配達リクエスト\n¥900\n見込み額\n合計 30分 (9 km)\n受取: テスト食堂 渋谷店\nお届け: 西東京市田無町';
const SAMPLE_ADDR = '【検証用・合成カード】お届け中\n住所: 東京都新宿区西新宿2丁目8-1';

async function menu() {
  let s = loadSettings(); let st = loadState();
  for (;;) {
    const usable = s.corridor.filter(UED.corridorUsable).length, moped = s.corridor.filter((c) => c.moped).length;
    const head = `モード：${st.mode === 'home' ? '帰宅' : '通常'}／維持費：${s.maintYenPerKm ?? '未設定'}／回廊 ${usable}地域（原付確認 ${moped}）\n読み上げ：${(s.voiceItems || []).join('・')}（最大${s.voiceMaxChars}字）／2枚整合：${s.twoFrames ? 'ON' : 'OFF'}\nG-UBER：${s.gateUber.confirmed ? '確認済み（本人記録）' : '未確認（合成画面のみ）'}`;
    const items = ['動作確認（合成カードで判定と住所送信）', '設定コードを取り込む（PWAでコピーしたもの）', '通常／帰宅を切り替え', '帰宅条件（到着希望・追加上限・最低追加利益）',
      '原価と判定基準', '原付の平均速度の上限', '読み上げの内容と言葉', '2枚整合 ON/OFF', '現在地の地域を手動で選ぶ（20分有効）', 'ベンチ結果を見る',
      '判定記録を書き出す（PWAへ取込用）', 'Scriptableからの共有試験（未確認の経路）', '通知トリガー試験（5秒後に合成通知）', 'G-UBERの確認記録', '判定記録を消去'];
    const i = await pick('配達アシスト 設定', items, head);
    if (i === -1) break;
    try {
      if (i === 0) {
        const t0 = Date.now(); const r1 = await run(SAMPLE_CARD + '\n=====\n' + SAMPLE_CARD, s, st); const t1 = Date.now(); const r2 = await run(SAMPLE_ADDR + '\n=====\n' + SAMPLE_ADDR, s, st);
        if (typeof Speech !== 'undefined' && Speech.speak) Speech.speak(r1);
        await info('動作確認', `判定：「${r1}」（${t1 - t0}ms）\n住所：${r2.startsWith('https://') ? 'URLを作成 ' + r2 : r2}\n\n正しく動いていれば、判定は「おすすめ…」等、住所は https://maps.google.com/?q=… になります。`);
      }
      if (i === 1) { const t = Pasteboard.paste(); s = importSettings(t, s); saveSettings(s); await info('取り込み完了', `回廊 ${s.corridor.filter(UED.corridorUsable).length} 地域・維持費 ${s.maintYenPerKm ?? '未設定'}・原付上限 ${s.mopedAvgKmh}km/h`); }
      if (i === 2) { st.mode = st.mode === 'home' ? 'normal' : 'home'; saveState(st); }
      if (i === 3) { const v = await ask('帰宅条件', [['到着希望 例 22:30（空欄=なし）', st.deadline], ['追加時間上限（分）', s.maxExtraMin], ['最低追加利益（円）', s.minExtraProfitYen]]); if (v) { st.deadline = /^\d{1,2}:\d{2}$/.test(v[0].trim()) ? v[0].trim() : ''; s.maxExtraMin = num(v[1]); s.minExtraProfitYen = num(v[2]); saveState(st); saveSettings(s); } }
      if (i === 4) {
        const v = await ask('原価と判定基準', [['燃費 km/L', s.kmPerL], ['ガソリン 円/L', s.fuelPriceYenPerL], ['維持費 円/km（未設定可）', s.maintYenPerKm], ['最低 利益時給 円', s.minProfitHourly], ['「まあまあ」の幅 %', s.nearBandPct]]);
        if (v) { const F = num(v[0]), Pp = num(v[1]); if ((F !== null && F <= 0) || (Pp !== null && Pp <= 0)) await info('入力エラー', '燃費・単価は0より大きい値にしてください'); else { Object.assign(s, { kmPerL: F, fuelPriceYenPerL: Pp, maintYenPerKm: num(v[2]), minProfitHourly: num(v[3]), nearBandPct: num(v[4]) ?? 10 }); saveSettings(s); } }
      }
      if (i === 5) { const v = await ask('原付の平均速度の上限', [['km/h（0で補正なし）', s.mopedAvgKmh]], 'Uberの表示時間が「距離÷この速度」より短い時、時間を長めに見積もります。信号・二段階右折込みの平均速度です。'); if (v) { s.mopedAvgKmh = num(v[0]) ?? 0; saveSettings(s); } }
      if (i === 6) {
        const v = await ask('読み上げの内容', [['通常（rec,reward,hourly,distance,time）', (s.voiceItems || []).join(',')], ['帰宅（rec,extraMin,extraProfit,closer,reward）', (s.voiceItemsHome || []).join(',')], ['最大文字数', s.voiceMaxChars], ['おすすめの言葉', s.recWords.ok], ['まあまあの言葉', s.recWords.cond], ['見送りの言葉', s.recWords.ng]], 'rec=おすすめ度 reward=報酬 hourly=時給 distance=距離 time=時間 extraMin=追加時間 extraProfit=追加利益 closer=家に近づく分。速度はショートカットの「テキストを読み上げる」で設定します。');
        if (v) { const sp = (x) => x.split(/[,、\s]+/).filter(Boolean); s.voiceItems = sp(v[0]); s.voiceItemsHome = sp(v[1]); s.voiceMaxChars = num(v[2]) || 24; s.recWords = { ok: v[3] || 'おすすめ', cond: v[4] || 'まあまあ', ng: v[5] || '見送り', na: '判定不可' }; s.voiceStyle = 'custom'; saveSettings(s); }
      }
      if (i === 7) { s.twoFrames = !s.twoFrames; saveSettings(s); }
      if (i === 8) { const k = await pick('現在地の地域', s.corridor.map((c) => c.name + (UED.corridorUsable(c) ? '' : '（未設定）'))); if (k >= 0) { st.manualArea = { id: s.corridor[k].id, at: Date.now() }; saveState(st); } }
      if (i === 9) { const r = readJSON(FILES.bench, null); if (!r) await info('ベンチ', 'まだ結果がありません'); else await QuickLook.present(JSON.stringify(Object.assign({}, r, { perItem: (r.perItem || []).filter((x) => x.res !== '一致') }), null, 1)); }
      if (i === 10) { const t = readLog(); if (!t) await info('記録', 'まだ記録がありません'); else await DocumentPicker.exportString(t, 'ued-log.jsonl'); }
      if (i === 11) { await ShareSheet.present([UED.tsusapoShareUrl('東京都新宿区西新宿2丁目8-1')]); await info('記録してください', '共有先にツーリングサポーターが出たか、検索結果に西新宿2丁目8-1が出たかを、PWAの検証ラボV5「Scriptable共有」に記録してください。'); }
      if (i === 12) { const n = new Notification(); n.title = '【検証用・合成カード】配達リクエスト'; n.body = '検証用・合成カード ¥1,250 見込み額 合計 25分 (5.6 km)'; n.setTriggerDate(new Date(Date.now() + 5000)); await n.schedule(); await info('通知試験', '5秒後に合成の通知が届きます。オートメーションが動くか確認してください。'); }
      if (i === 13) { const v = await ask('G-UBERの確認記録', [['確認した（はい／いいえ）', s.gateUber.confirmed ? 'はい' : 'いいえ'], ['根拠のメモ（回答日・範囲）', s.gateUber.note]], 'ご自身が同意した現行契約とUberの回答等で、画面の文字読取の利用根拠を確認できた場合だけ「はい」にしてください。この記録は規約上の安全を保証しません。'); if (v) { const ok = v[0].trim() === 'はい'; s.gateUber = { confirmed: ok, note: v[1].slice(0, 200), at: ok ? Date.now() : null }; saveSettings(s); } }
      if (i === 14) { const k = await pick('判定記録を消去しますか', ['消去する（元に戻せません）']); if (k === 0 && fm.fileExists(P(FILES.log))) fm.remove(P(FILES.log)); }
    } catch (e) { await info('エラー', String(e && e.message || e)); }
  }
}

/* ---------- 実行 ---------- */
const input = args.shortcutParameter;
if (input !== null && input !== undefined) {
  const s = loadSettings(), st = loadState();
  let r;
  try { r = await run(input, s, st); } catch (e) { r = '判定不可'; }
  Script.setShortcutOutput(r);
} else if (config.runsInApp) {
  await menu();
}
Script.complete();
