/*!
 * tw-calc-engine.js — 台灣年終獎金試算引擎
 * 5% 所得稅扣繳（非每月給付薪資）＋ 二代健保 2.11% 補充保費（獎金）
 *
 * 純函式、無 DOM 依賴：瀏覽器端為 window.TWCalc，也可在 Node / dukpy 直接載入。
 *
 * 法源與依據（2026-12-03 查核）
 *  - 薪資所得扣繳辦法 §6 Ⅱ、§7 Ⅱ（非每月給付薪資按給付額扣 5%；未達起扣點免扣）
 *  - 各類所得扣繳率標準 §2、§13
 *  - 全民健康保險法 §31 Ⅰ①（全年累計逾當月投保金額 4 倍部分之獎金）
 *  - 全民健康保險扣取及繳納補充保險費辦法 §4、§6（累計自 1/1 起；單次逾 1,000 萬元部分不計）
 *  - 健保署《扣取及繳納補充保險費實務手冊》115.01 版
 */
(function (root) {
  'use strict';

  var TAX_RATE = 0.05;
  var NHI_RATE = 0.0211;
  var NHI_PAYMENT_CAP = 10000000; /* 單次給付超過 1,000 萬元的部分不計 */

  /* 非每月給付薪資的起扣點（薪資所得扣繳稅額表「無配偶及受扶養親屬者」） */
  var YEARS = {
    '114': { year: 2025, threshold: 88501, confirmed: true },
    '115': { year: 2026, threshold: 90501, confirmed: true },
    '116': { year: 2027, threshold: 90501, confirmed: false }
  };

  /* 115.01.01 生效的健保投保金額分級表（58 級，29,500–313,000） */
  var LEVELS = [
    29500, 30300, 31800, 33300, 34800, 36300, 38200, 40100, 42000, 43900,
    45800, 48200, 50600, 53000, 55400, 57800, 60800, 63800, 66800, 69800,
    72800, 76500, 80200, 83900, 87600, 92100, 96600, 101100, 105600, 110100,
    115500, 120900, 126300, 131700, 137100, 142500, 147900, 150000, 156400, 162800,
    169200, 175600, 182000, 189500, 197000, 204500, 212000, 219500, 228200, 236900,
    245600, 254300, 263000, 273000, 283000, 293000, 303000, 313000
  ];

  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  function whole(v) {
    var n = num(v);
    return n > 0 ? Math.floor(n) : 0;
  }

  function clamp0(n) {
    return n > 0 ? n : 0;
  }

  function pct(v) {
    var n = num(v);
    return n > 0 ? n : NHI_RATE;
  }

  function yearInfo(key) {
    return YEARS[String(key)] || YEARS['115'];
  }

  function thresholdFor(yearKey) {
    return yearInfo(yearKey).threshold;
  }

  /* 5% 扣繳：達到起扣點才扣，且按「給付全額」計算；稅額元以下無條件捨去。 */
  function tax(bonus, threshold) {
    var b = whole(bonus);
    var t = whole(threshold) || YEARS['115'].threshold;
    var applies = b > 0 && b >= t;
    var amount = applies ? Math.floor(b * 5 / 100) : 0;
    return {
      bonus: b,
      threshold: t,
      applies: applies,
      rate: TAX_RATE,
      amount: amount,
      gap: b - t,                 /* 正數：超過起扣點多少；負數：還差多少 */
      cliff: Math.floor(t * 5 / 100) /* 跨過 1 元要多被預扣的金額 */
    };
  }

  /* 2.11% 補充保費：取「本次獎金」與「累計超過 4 倍部分」較小者為費基。 */
  function nhi(bonus, ytd, insured, rate) {
    var b = whole(bonus);
    var prev = whole(ytd);
    var ins = whole(insured);
    var r = pct(rate);
    var limit4 = ins * 4;
    var cumulative = prev + b;
    var excess = clamp0(cumulative - limit4);
    var base = Math.min(b, excess, NHI_PAYMENT_CAP);
    var amount = Math.round(base * r + 1e-9);
    return {
      bonus: b,
      ytd: prev,
      insured: ins,
      rate: r,
      limit4: limit4,
      cumulative: cumulative,
      excess: excess,
      base: base,
      amount: amount,
      remainingBefore: clamp0(limit4 - prev),
      remainingAfter: clamp0(limit4 - cumulative),
      over: cumulative > limit4,
      capped: excess > NHI_PAYMENT_CAP && b > NHI_PAYMENT_CAP
    };
  }

  function compute(opts) {
    opts = opts || {};
    var bonusAmount = whole(opts.bonus);
    var ytdAmount = whole(opts.ytd);
    var insured = whole(opts.insured) || 29500;
    var yearKey = opts.year || '115';
    var threshold = opts.threshold ? whole(opts.threshold) : thresholdFor(yearKey);

    var t = tax(bonusAmount, threshold);
    var h = nhi(bonusAmount, ytdAmount, insured, opts.rate);
    var deductions = t.amount + h.amount;
    var net = Math.max(0, bonusAmount - deductions);

    return {
      year: String(yearKey),
      yearInfo: yearInfo(yearKey),
      bonus: bonusAmount,
      ytd: ytdAmount,
      insured: insured,
      tax: t,
      nhi: h,
      deductions: deductions,
      net: net,
      netRate: bonusAmount > 0 ? net / bonusAmount : 0
    };
  }

  /* 分次給付：平均分成 n 次（餘數放在前幾次），逐次計算。 */
  function split(totalBonus, parts, opts) {
    opts = opts || {};
    var total = whole(totalBonus);
    var n = Math.min(24, Math.max(1, Math.floor(num(parts) || 1)));
    var insured = whole(opts.insured) || 29500;
    var ytd = whole(opts.ytd);
    var yearKey = opts.year || '115';
    var threshold = opts.threshold ? whole(opts.threshold) : thresholdFor(yearKey);
    var rate = pct(opts.rate);

    var each = Math.floor(total / n);
    var rest = total - each * n;
    var payments = [];
    var cumulative = ytd;
    var taxTotal = 0;
    var nhiTotal = 0;

    for (var i = 0; i < n; i++) {
      var amount = each + (i < rest ? 1 : 0);
      var t = tax(amount, threshold);
      var h = nhi(amount, cumulative, insured, rate);
      cumulative += amount;
      taxTotal += t.amount;
      nhiTotal += h.amount;
      payments.push({
        index: i + 1,
        amount: amount,
        tax: t.amount,
        nhi: h.amount,
        net: amount - t.amount - h.amount,
        cumulative: cumulative,
        nhiBase: h.base
      });
    }

    var once = compute({ bonus: total, ytd: ytd, insured: insured, year: yearKey, threshold: threshold, rate: rate });

    return {
      total: total,
      parts: n,
      each: each,
      payments: payments,
      taxTotal: taxTotal,
      nhiTotal: nhiTotal,
      net: total - taxTotal - nhiTotal,
      onceTax: once.tax.amount,
      onceNhi: once.nhi.amount,
      onceNet: once.net,
      taxSaved: once.tax.amount - taxTotal,
      nhiDiff: once.nhi.amount - nhiTotal
    };
  }

  /* 要分成幾次，才能讓每一次都低於起扣點（每次稅額 0）。 */
  function minPartsForZeroTax(totalBonus, threshold) {
    var total = whole(totalBonus);
    var t = whole(threshold) || YEARS['115'].threshold;
    if (total <= 0) return 1;
    if (total < t) return 1;
    return Math.ceil(total / (t - 1));
  }

  /* 月薪 → 投保金額（依 115 年分級表：取第一個大於等於月薪的級距，上限 313,000） */
  function insuredFromSalary(salary) {
    var s = whole(salary);
    if (s <= 0) return 29500;
    for (var i = 0; i < LEVELS.length; i++) {
      if (s <= LEVELS[i]) return LEVELS[i];
    }
    return 313000;
  }

  function format(n) {
    var v = Math.round(num(n));
    return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  var api = {
    TAX_RATE: TAX_RATE,
    NHI_RATE: NHI_RATE,
    NHI_PAYMENT_CAP: NHI_PAYMENT_CAP,
    YEARS: YEARS,
    LEVELS: LEVELS,
    yearInfo: yearInfo,
    thresholdFor: thresholdFor,
    tax: tax,
    nhi: nhi,
    compute: compute,
    split: split,
    minPartsForZeroTax: minPartsForZeroTax,
    insuredFromSalary: insuredFromSalary,
    format: format
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.TWCalc = api;
  }
})(typeof window !== 'undefined' ? window : this);
