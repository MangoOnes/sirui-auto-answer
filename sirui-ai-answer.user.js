// ==UserScript==
// @name         思睿智训 · 咩咩 AI 自动答题
// @namespace    https://ec.jhsirui.com/
// @version      2.7.1
// @description  实训流水线：学习 → 实操 → 答题（AI）+ 自动提交，附带答案缓存管理
// @author       咩咩 for 汁机
// @match        https://ec.jhsirui.com/*
// @match        http://ec.jhsirui.com/*
// @match        https://dssj.jhsirui.com/*
// @connect      api.deepseek.com
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @grant        GM_openInTab
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  /* ============================ 0. 配置 ============================ */

  const STORE_KEY = 'miao_cfg_v1';
  const CACHE_KEY = 'miao_answer_cache_v1';
  const CACHE_MAX = 300;

  const DEFAULTS = {
    apiKey: '',                                               // DeepSeek API Key（面板里填一次就记住了）
    endpoint: 'https://api.deepseek.com/v1/chat/completions', // 用中转站就改这里
    model: 'deepseek-flash',      // 官方现役：deepseek-flash(V4.1) / deepseek-v4-pro(V4 Pro)
    thinking: true,               // 思考模式（默认开，准确率更高）
    effort: 'high',               // 思考强度 low / high / max
    autoRun: false,               // 打开答题页是否自动开始
    useCache: true,               // 同一道题不重复花 token
    selfCheck: true,              // 双通道自检：打乱选项再答一次，有分歧再仲裁
    customPrompt: '',             // 课程补充资料 / 自定义提示词
    autoSubmit: false,            // 答完自动点「提交任务」+ 确认（默认关，建议先手动试一次）
    closePracticeTab: true,       // 实操弹出的 dssj 标签页自动关闭
    openPracticeIfBlocked: false, // 弹窗被拦时用 GM_openInTab 补开（实测点击就记分，默认不补开）
    pipelineWait: 3000,           // 流水线每一步之间的等待(ms)
    clickDelay: 120,              // 每个选项点击之间的间隔(ms)
    temperature: 0.1,             // 仅在关闭思考模式时生效
    panelPos: null,               // { left, top }
  };

  /** 老模型名自动迁移到现役模型（deepseek-chat / deepseek-reasoner 已于 2026-07-24 停用） */
  const LEGACY_MODEL_MAP = {
    'deepseek-chat': 'deepseek-flash',
    'deepseek-reasoner': 'deepseek-v4-pro',
    'deepseek-v3': 'deepseek-flash',
    'deepseek-v3.1': 'deepseek-flash',
    'deepseek-v3.2': 'deepseek-flash',
    'deepseek-r1': 'deepseek-v4-pro',
    'deepseek-v4-flash': 'deepseek-flash',
  };

  const cfg = Object.assign({}, DEFAULTS, safeLoad(STORE_KEY, {}));

  (function migrateModel() {
    const old = String(cfg.model || '').trim();
    const lower = old.toLowerCase();
    if (!old) { cfg.model = DEFAULTS.model; return; }
    if (LEGACY_MODEL_MAP[lower]) {
      cfg.model = LEGACY_MODEL_MAP[lower];
      try { safeSave(STORE_KEY, cfg); } catch (e) { /* ignore */ }
    }
  })();

  function safeLoad(key, fallback) {
    try {
      const raw = (typeof GM_getValue === 'function') ? GM_getValue(key, '') : localStorage.getItem(key);
      if (!raw) return fallback;
      return (typeof raw === 'string') ? JSON.parse(raw) : raw;   // ScriptCat 有时直接返回对象
    } catch (e) {
      return fallback;
    }
  }

  function safeSave(key, value) {
    const raw = JSON.stringify(value);
    try {
      if (typeof GM_setValue === 'function') GM_setValue(key, raw);
      else localStorage.setItem(key, raw);
    } catch (e) { /* 存储满了也不影响答题 */ }
  }

  function saveCfg() { safeSave(STORE_KEY, cfg); }

  /* ============================ 1. 样式 ============================ */

  const CSS_TEXT = `
  #miao-panel{position:fixed;right:24px;bottom:110px;width:330px;z-index:2147483000;
    font:13px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:#2b2b2b;
    background:rgba(255,255,255,.97);border:1px solid #ffd7e6;border-radius:14px;
    box-shadow:0 12px 32px rgba(255,120,170,.22),0 2px 8px rgba(0,0,0,.08);overflow:hidden;
    backdrop-filter:blur(6px);}
  #miao-panel .miao-head{display:flex;align-items:center;gap:6px;cursor:move;
    padding:9px 12px;background:linear-gradient(135deg,#ffd3e2,#ffe9f1);font-weight:600;user-select:none;}
  #miao-panel .miao-head .grow{flex:1}
  #miao-panel .miao-head button{border:0;background:transparent;font-size:14px;cursor:pointer;
    color:#a05a78;padding:0 3px;line-height:1;border-radius:4px}
  #miao-panel .miao-head button:hover{background:rgba(255,255,255,.7)}
  #miao-body{padding:10px 12px 12px}
  #miao-status{font-size:12px;color:#8a6b77;min-height:36px;padding:6px 8px;border-radius:8px;
    background:#fdf3f6;margin-bottom:8px;white-space:pre-wrap;word-break:break-all;max-height:130px;overflow:auto}
  .miao-row{display:flex;gap:6px;margin-bottom:6px}
  .miao-row button{flex:1;border:0;border-radius:8px;padding:7px 0;cursor:pointer;font-size:13px;
    background:#ffe3ee;color:#c2467a;font-weight:600;transition:.15s}
  .miao-row button:hover{background:#ffd2e3}
  .miao-row button:disabled{opacity:.45;cursor:not-allowed}
  .miao-row button.primary{background:linear-gradient(135deg,#ff8fb8,#ff6fa3);color:#fff}
  .miao-row button.primary:hover{filter:brightness(1.04)}
  .miao-row button.ghost{background:#f2f2f4;color:#666}
  #miao-set{display:none;border-top:1px dashed #ffd7e6;margin-top:8px;padding-top:8px}
  #miao-set label{display:block;font-size:12px;color:#8a6b77;margin:6px 0 2px}
  #miao-set input[type=text],#miao-set input[type=password]{
    width:100%;box-sizing:border-box;border:1px solid #f0dbe3;border-radius:7px;padding:5px 8px;
    font-size:12px;outline:none;background:#fff}
  #miao-set textarea{width:100%;box-sizing:border-box;border:1px solid #f0dbe3;border-radius:7px;
    padding:5px 8px;font-size:12px;outline:none;background:#fff;resize:vertical;font-family:inherit}
  #miao-set select{width:100%;box-sizing:border-box;border:1px solid #f0dbe3;border-radius:7px;
    padding:5px 8px;font-size:12px;outline:none;background:#fff}
  #miao-set button.mini{width:100%;margin-top:6px;border:0;border-radius:7px;padding:5px 0;
    background:#f2f2f4;color:#666;font-size:12px;cursor:pointer}
  #miao-set button.mini:hover{background:#e9e9ee}
  #miao-model-list{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
  #miao-model-list .chip{background:#ffe3ee;color:#c2467a;border-radius:6px;padding:2px 7px;
    font-size:11px;cursor:pointer;border:1px solid transparent}
  #miao-model-list .chip:hover{border-color:#ffb0cc}
  #miao-model-list .chip.active{background:#ff6fa3;color:#fff}
  #miao-set input:focus{border-color:#ffb0cc}
  #miao-set .chk{display:flex;align-items:center;gap:6px;margin-top:8px;font-size:12px;color:#8a6b77}
  #miao-pipe .chk{display:flex;align-items:center;gap:6px;margin:2px 0 8px;font-size:12px;color:#8a6b77}
  #miao-answers{margin-top:8px;max-height:150px;overflow:auto;font-size:12px}
  #miao-answers .ans{padding:4px 6px;border-radius:6px;background:#f7f7f9;margin-bottom:4px;
    display:flex;gap:6px;align-items:flex-start}
  #miao-answers .ans b{color:#e0508b;flex:0 0 auto}
  #miao-answers .ans span{color:#666;flex:1;word-break:break-all}
  #miao-panel.miao-min #miao-body{display:none}
  .miao-flash{animation:miaoFlash .8s ease}
  @keyframes miaoFlash{0%{box-shadow:0 0 0 0 rgba(255,120,170,.7)}
    100%{box-shadow:0 0 0 14px rgba(255,120,170,0)}}
  .miao-hint{outline:2px dashed #ff9ec1 !important;outline-offset:2px !important;}

  /* ---- 缓存管理弹窗 ---- */
  #miao-cm-mask{position:fixed;inset:0;z-index:2147483600;background:rgba(30,20,26,.45);
    display:flex;align-items:center;justify-content:center;backdrop-filter:blur(2px);}
  #miao-cm-card{width:min(880px,94vw);height:min(72vh,720px);display:flex;flex-direction:column;
    background:#fff;border-radius:16px;box-shadow:0 24px 70px rgba(0,0,0,.35);overflow:hidden;
    font:13px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:#2b2b2b;}
  .miao-cm-head{display:flex;align-items:center;gap:10px;padding:12px 16px;
    background:linear-gradient(135deg,#ffd3e2,#ffe9f1);font-weight:600;}
  .miao-cm-head .miao-cm-stat{flex:1;font-weight:400;font-size:12px;color:#a05a78;}
  .miao-cm-head button{border:0;background:transparent;font-size:20px;line-height:1;color:#a05a78;
    cursor:pointer;padding:0 4px;border-radius:6px}
  .miao-cm-head button:hover{background:rgba(255,255,255,.7)}
  .miao-cm-bar{display:flex;gap:6px;padding:10px 16px;border-bottom:1px solid #f4e6ec;flex-wrap:wrap}
  .miao-cm-bar input#miao-cm-search{flex:1;min-width:180px;border:1px solid #f0dbe3;border-radius:8px;
    padding:6px 10px;font-size:13px;outline:none;background:#fff}
  .miao-cm-bar input#miao-cm-search:focus{border-color:#ffb0cc}
  .mini2{border:1px solid #ffd7e6;background:#fff;color:#c2467a;border-radius:8px;
    padding:6px 12px;font-size:12px;cursor:pointer;white-space:nowrap}
  .mini2:hover{background:#fff2f7}
  .mini2.primary2{background:#ff6fa3;color:#fff;border-color:#ff6fa3}
  .mini2.primary2:hover{filter:brightness(1.05)}
  .mini2.danger{color:#d9534f;border-color:#f5c6c3}
  .mini2.danger:hover{background:#fff0ef}
  #miao-cm-import-area{padding:10px 16px;border-bottom:1px solid #f4e6ec;background:#fdf7fa}
  #miao-cm-import-area textarea{width:100%;box-sizing:border-box;height:120px;border:1px solid #f0dbe3;
    border-radius:8px;padding:8px;font:12px/1.5 Consolas,monospace;outline:none;resize:vertical}
  .miao-cm-iabar{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}
  #miao-cm-list{flex:1;overflow:auto;padding:8px 12px}
  .miao-cm-empty{text-align:center;color:#b9a3ab;padding:40px 0;font-size:13px}
  .miao-cm-row{display:flex;gap:10px;align-items:center;padding:9px 10px;border-radius:10px;
    transition:.2s}
  .miao-cm-row:hover{background:#fdf3f6}
  .miao-cm-row.saved{background:#e8fbef}
  .miao-cm-main{flex:1;min-width:0}
  .miao-cm-stem{font-weight:600;color:#333;overflow:hidden;text-overflow:ellipsis;
    display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;line-clamp:2}
  .miao-cm-opts{font-size:12px;color:#8a6b77;margin-top:2px;overflow:hidden;text-overflow:ellipsis;
    white-space:nowrap}
  .miao-cm-meta{font-size:11px;color:#b9a3ab;margin-top:2px;font-family:Consolas,monospace}
  .miao-cm-ans{width:86px;flex:0 0 auto;border:1px solid #f0dbe3;border-radius:8px;padding:5px 8px;
    font:600 13px Consolas,monospace;text-align:center;letter-spacing:1px;outline:none;background:#fff;color:#c2467a}
  .miao-cm-ans:focus{border-color:#ff8fb8;box-shadow:0 0 0 3px rgba(255,143,184,.15)}
  .miao-cm-del{flex:0 0 auto;border:0;background:#f4f4f6;color:#888;border-radius:7px;
    padding:5px 9px;font-size:12px;cursor:pointer}
  .miao-cm-del:hover{background:#ffe0e0;color:#d9534f}
  .miao-cm-foot{padding:8px 16px;font-size:11px;color:#b9a3ab;border-top:1px solid #f4e6ec;background:#fffafa}
  `;

  function injectStyleOnce() {
    if (document.getElementById('miao-style')) return;
    const style = document.createElement('style');
    style.id = 'miao-style';
    style.textContent = CSS_TEXT;
    (document.head || document.documentElement).appendChild(style);
  }

  /* ============================ 2. 工具函数 ============================ */

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function hash(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return 'h' + (h >>> 0).toString(36);
  }

  const TYPE_RE = /[（(]\s*(单选题?|多选题?|不定项(选择题?)?|判断题?|填空题?|简答题?)\s*[)）]/;
  const OPT_LINE_RE = /^([A-H])\s*[.、．:：)）]\s*(.*)$/;
  const ONLY_LETTERS_RE = /^[A-H](?:[\s、,.]+[A-H])*$/;   // 只有字母的一行（控件行），要丢掉

  function normText(t) {
    return (t || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
  }

  function getLines(el) {
    const raw = el.innerText || el.textContent || '';
    return raw.split(/\n+/).map(normText).filter(Boolean);
  }

  function cssEscape(s) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(s);
    return String(s).replace(/(["\\\]\[])/g, '\\$1');
  }

  /* ============================ 3. 题目提取 ============================ */

  function isVisibleInput(el) {
    if (!el || el.disabled) return false;
    if (el.type !== 'radio' && el.type !== 'checkbox') return false;
    if (el.getClientRects && el.getClientRects().length) return true;
    // 有些框架把原生 input 隐藏，用外层 label/容器做样式，这种也算可见
    const box = el.closest('label') || el.parentElement;
    if (!box) return false;
    try {
      // 沙箱里 window 可能是代理对象，统一走 document.defaultView 并兜底
      const view = document.defaultView || window;
      const cs = view.getComputedStyle(box);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    } catch (e) {
      if (box.offsetParent === null) return false;
    }
    return !!(box.getClientRects && box.getClientRects().length);
  }

  function visibleInputs(root) {
    return [...root.querySelectorAll('input[type=radio],input[type=checkbox]')].filter(isVisibleInput);
  }

  function countInputs(el) { return visibleInputs(el).length; }

  /** 判断某个元素是否"像一个完整题目块" */
  function looksLikeBlock(el) {
    if (!el || el.nodeType !== 1) return false;
    const n = countInputs(el);
    if (n < 2 || n > 12) return false;
    const text = el.innerText || '';
    if (text.length < 4 || text.length > 2400) return false;
    if (TYPE_RE.test(text)) return true;
    const optCount = getLines(el).filter((l) => OPT_LINE_RE.test(l)).length;
    return optCount >= 2;
  }

  /** 这一簇选项的"固有数量"：从 input 往上，第一个 >=2 的数量就是本题选项数 */
  function groupCount(input) {
    let cur = input.parentElement;
    let depth = 0;
    while (cur && depth < 10) {
      const n = countInputs(cur);
      if (n >= 2) return n;
      cur = cur.parentElement;
      depth++;
    }
    return Math.max(1, countInputs(document && document.body ? document.body : input));
  }

  /**
   * 从某个 input 往上找"这一题"最外层的块：
   * 往上爬时如果 input 数量变多，说明已经跨到别的题，必须停。
   */
  function findBlockFor(input) {
    const base = groupCount(input);
    if (!base) return null;

    let cur = input.parentElement;
    let best = null;
    let lastSame = null;
    let depth = 0;
    while (cur && depth < 14 && cur !== document.documentElement) {
      const n = countInputs(cur);
      if (n > base) break;
      if (n === base) {
        lastSame = cur;
        if (looksLikeBlock(cur)) best = cur;
      }
      cur = cur.parentElement;
      depth++;
    }
    return best || lastSame;
  }

  /** 兜底：整页扫候选块（识别部分题时也会并进来补漏） */
  function findBlocksByScan() {
    const cands = document.querySelectorAll(
      '.question,.subject,.topic,.q-item,.que-item,.test-item,.exam-item,.question-item,' +
      '[class*="question"],[class*="subject"],[class*="topic"],[class*="timu"],[class*="test-item"]'
    );
    const out = [];
    cands.forEach((el) => { if (looksLikeBlock(el)) out.push(el); });
    return out;
  }

  /** 从一个 label 文本里抠出选项字母 */
  function letterFromText(txt) {
    const m = normText(txt).match(/^([A-H])(?![A-Za-z])/);
    return m ? m[1] : null;
  }

  /** 某个 input 真实对应的选项字母（拿不到就按顺序兜底） */
  function letterForInput(inp, i) {
    const label = inp.closest('label');
    if (label) {
      const l = letterFromText(label.innerText || '');
      if (l) return l;
    }
    if (inp.value && /^[A-H]$/i.test(inp.value)) return inp.value.toUpperCase();
    const pid = inp.id || inp.getAttribute('value');
    if (pid && /^[A-H]$/i.test(String(pid))) return String(pid).toUpperCase();
    // label[for] 的形式
    if (inp.id) {
      const lb = document.querySelector('label[for="' + cssEscape(inp.id) + '"]');
      if (lb) {
        const l = letterFromText(lb.innerText || '');
        if (l) return l;
      }
    }
    return String.fromCharCode(65 + i);
  }

  /** 把一行里多个 "A. xx B. yy" 拆开 */
  function splitInlineOptions(line) {
    if (!/^[A-H]/.test(line)) return [line];
    const parts = line.split(/(?=(?:^|\s)[A-H]\s*[.、．:：)）])/).map(normText).filter(Boolean);
    return parts.length > 1 ? parts : [line];
  }

  function detectType(stemText, inputs) {
    const m = String(stemText || '').match(TYPE_RE);
    if (m) {
      const t = m[1];
      if (t.startsWith('判断')) return 'judge';
      if (t.startsWith('多选') || t.startsWith('不定项')) return 'multi';
      if (t.startsWith('单选')) return 'single';
      if (t.startsWith('填空') || t.startsWith('简答')) return 'other';
      return 'other';
    }
    if (inputs.some((i) => i.type === 'checkbox')) return 'multi';
    return 'single';
  }

  /** 提取单块：题干 + 选项 + input 列表 */
  function extractBlock(block, idx) {
    const inputs = visibleInputs(block);
    const rawLines = getLines(block);

    const optMap = {};        // 字母 -> 选项文本
    const stemLines = [];
    let started = false;

    rawLines.forEach((rawLine) => {
      splitInlineOptions(rawLine).forEach((line) => {
        if (ONLY_LETTERS_RE.test(line)) return;              // 控件行 A B C D 一律丢掉
        const m = line.match(OPT_LINE_RE);
        if (m) {
          started = true;
          const letter = m[1];
          const txt = normText(m[2]);
          if (letter in optMap) optMap[letter] = (optMap[letter] + ' ' + txt).trim();
          else optMap[letter] = txt;
          return;
        }
        if (!started) { stemLines.push(line); return; }
        // 选项文本折行：拼到上一个字母上
        const letters = Object.keys(optMap);
        if (letters.length) {
          const last = letters[letters.length - 1];
          optMap[last] = (optMap[last] + ' ' + line).trim();
        }
      });
    });

    // 选项字母与 input 对齐：优先用 label 上的字母
    const letters = inputs.map((inp, i) => letterForInput(inp, i));

    // 完全没抓到 "A." 文本时，退化为读 label 文本
    if (!Object.keys(optMap).length) {
      inputs.forEach((inp, i) => {
        const label = inp.closest('label');
        let txt = label ? normText(label.innerText || '') : '';
        if (!txt) {
          let s = inp.nextSibling;
          while (s && !txt) {
            if (s.nodeType === 3) txt = normText(s.textContent);
            else if (s.nodeType === 1 && !/input/i.test(s.tagName)) txt = normText(s.innerText || s.textContent);
            s = s.nextSibling;
          }
        }
        txt = txt.replace(/^[A-H]\s*[.、．:：)）]?\s*/, '');
        optMap[letters[i]] = txt;
      });
    }

    // 题干里混进来的选项文本 / 控件文本要清掉
    const optTextSet = new Set(Object.values(optMap).map((t) => normText(t)).filter(Boolean));
    let stem = stemLines
      .filter((l) => !optTextSet.has(l) && !ONLY_LETTERS_RE.test(l))
      .join(' ')
      .replace(/^\s*\d+\s*[.、．)）:：]?\s*/, '')   // 去掉题号（不会吃掉年份：要求分隔符或行首空白）
      .replace(/\s+/g, ' ')
      .trim();
    stem = stem.replace(/([）)])(?=\S)/g, '$1 ').trim();

    const options = inputs.map((inp, i) => ({ letter: letters[i], text: optMap[letters[i]] || '' }));
    const type = detectType(stem, inputs);

    return {
      index: idx + 1,
      type,
      stem,
      options,
      letters,
      inputs,
      blockEl: block,
      key: hash(stem + '|' + options.map((o) => o.text).join('|')),
    };
  }

  /** 全页提取题目 */
  function extractQuestions() {
    const blocks = [];
    const pushUnique = (el) => {
      if (!el) return;
      for (const b of blocks) {
        if (b === el || b.contains(el) || el.contains(b)) {
          if (el.contains(b)) blocks[blocks.indexOf(b)] = el;   // 保留更外层
          return;
        }
      }
      blocks.push(el);
    };

    visibleInputs(document).forEach((inp) => pushUnique(findBlockFor(inp)));
    findBlocksByScan().forEach(pushUnique);                     // 祖先法 + 扫描法合并，互相补漏

    blocks.sort((a, b) => {
      const p = a.compareDocumentPosition(b);
      if (p & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (p & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });

    const qs = blocks
      .map((b, i) => extractBlock(b, i))
      .filter((q) => q.inputs.length >= 2 && q.stem.length >= 2);

    qs.forEach((q, i) => { q.index = i + 1; });
    return qs;
  }

  /** 粗估"页面上到底该有几道题"，用来提醒漏识别 */
  function estimateQuestionCount() {
    const total = visibleInputs(document).length;
    if (!total) return 0;
    const typical = 4;                                  // 常见每道题 4 个选项
    return Math.max(1, Math.round(total / typical));
  }

  /* ============================ 4. AI 调用 ============================ */

  /* ---------- 4.1 提示词 ---------- */

  const BASE_SYSTEM_PROMPT = [
    '你是中国高校「电子商务数据化运营」实训课程的命题与阅卷专家，长期负责该课程题库编写。',
    '你的强项领域：',
    '1) 网络数据采集：HTTP 请求/响应与状态码、抓包、HTML 源码解析、正则与 XPath、JSON 解析、',
    '   Selenium/无头浏览器、反爬虫机制（IP 限制、账号限制、UA/Referer 限制、访问频率限制、验证码、加密参数）、',
    '   爬虫合规与 robots 协议；',
    '2) 数据清洗与预处理：缺失值、异常值、去重、格式统一、ETL 流程；',
    '3) 数据存储与可视化：数据库与表、CSV/Excel、各种图表类型及其适用场景；',
    '4) 市场分析：市场规模（销售额、增长率、渗透率、客单价×用户数）、市场趋势、竞争格局（波特五力、CR3/CR5、',
    '   竞争者分层）、价格带与最佳价格波段、竞品与竞争店铺分析、SWOT；',
    '5) 电商运营指标：GMV、UV/PV、转化率、客单价、复购率、动销率、ROI、DSR。',
    '',
    '答题规则（非常重要，必须遵守）：',
    'A. 按国内高校教材与主流平台题库的通行口径作答，不要按个别公司的特殊做法作答。',
    'B. 单选题：只选一个最准确、最规范的。若某选项是"以上都是/以上都对/以上均正确"，且其余选项都成立，就选该项。',
    'C. 多选题：逐项独立判断。题干出现"完整/全部/一般包括/包含哪些/有哪些/流程是/有哪些环节"等表述时通常有多项正确，',
    '   不要把多选题只答一个字母。答完后回头逐项复核：每个选中的选项都必须能在题干里找到依据。',
    'D. 判断题：出现"一定/必须/只有/完全/所有/绝对/唯一/不可能"等绝对化措辞的多为错误；出现"一般/通常/可能/',
    '   有利于/可以/往往"等缓和表述的多为正确。以选项文本语义为准——"正确"不一定排在 A。',
    'E. 概念题选覆盖面最全、表述最规范的；流程题选先后逻辑正确的；计算题先列式再核对量纲。',
    'F. 严禁输出"不确定/需要更多信息/建议查阅"之类的话，必须给出明确字母答案。',
    '',
    '输出格式（严格 JSON，不要 markdown 代码块，不要任何解释性前后缀）：',
    '{"answers":{"1":"D","2":"ABD","3":"B"},"reasons":{"1":"不超过20字","2":"不超过20字"}}',
    '要求：answers 的键为题目编号（字符串，从 1 开始，与输入编号一致）；值为大写选项字母，多选按字母升序、不留空格；',
    'reasons 强烈建议每题都给一句依据（会显示给用户核对）。',
  ].join('\n');

  function buildSystemPrompt() {
    const extra = String(cfg.customPrompt || '').trim();
    if (!extra) return BASE_SYSTEM_PROMPT;
    return BASE_SYSTEM_PROMPT +
      '\n\n【课程/教材补充资料（与补充资料冲突时，以补充资料为准）】\n' + extra;
  }

  function shuffleArr(a) {
    const arr = a.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  /** 构造一次请求的视图：order[k] 是第 k 个显示项对应的原始选项下标 */
  function makeView(batch, doShuffle) {
    return batch.map((q) => {
      const order = doShuffle
        ? shuffleArr(q.options.map((_, i) => i))
        : q.options.map((_, i) => i);
      return {
        q,
        order,
        view: order.map((oi) => q.options[oi]),
        origLetters: order.map((oi) => q.letters[oi]),
      };
    });
  }

  function renderBatch(items) {
    return items.map((it, i) => {
      const q = it.q;
      const typeName = q.type === 'multi' ? '多选' : q.type === 'judge' ? '判断' : '单选';
      const opts = it.view
        .map((o, k) => `${String.fromCharCode(65 + k)}. ${o.text}`)
        .join('\n');
      return `【第 ${i + 1} 题｜${typeName}｜共 ${it.view.length} 个选项】\n${q.stem}\n${opts}`;
    }).join('\n\n');
  }

  function buildUserPrompt(items, hint) {
    return [
      `请作答下面 ${items.length} 道题，题号必须与给出的编号严格一致。`,
      hint || '',
      renderBatch(items),
      '严格按 JSON 输出（不要 markdown 代码块、不要解释）：' +
        '{"answers":{"1":"D","2":"ABD"},"reasons":{"1":"依据一句话"}}',
    ].filter(Boolean).join('\n\n');
  }

  function requestAI(payload) {
    const url = cfg.endpoint;
    const headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.apiKey };

    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest({
          method: 'POST',
          url,
          headers,
          data: payload,
          timeout: 90000,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300) resolve(res.responseText);
            else reject(new Error('HTTP ' + res.status + ' ' + String(res.responseText || '').slice(0, 300)));
          },
          onerror: () => reject(new Error('网络请求失败（检查接口地址 / 网络 / 代理）')),
          ontimeout: () => reject(new Error('请求超时（90s）')),
        });
        return;
      }
      // 退路：没装 GM_xmlhttpRequest 时用 fetch（大概率被 CORS 拦，会给出明确提示）
      const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, 30000);
      fetch(url, { method: 'POST', headers, body: payload, signal: ctrl ? ctrl.signal : undefined })
        .then((r) => r.text().then((t) => {
          clearTimeout(timer);
          if (r.ok) resolve(t);
          else reject(new Error('HTTP ' + r.status + ' ' + t.slice(0, 300)));
        }))
        .catch((e) => { clearTimeout(timer); reject(new Error('fetch 失败：' + e.message)); });
    });
  }

  /** 拉取官方可用模型列表：GET {base}/models */
  function fetchModels() {
    if (!cfg.apiKey) return Promise.reject(new Error('先填 API Key 喵'));
    let base = String(cfg.endpoint || DEFAULTS.endpoint)
      .replace(/\/+$/, '')
      .replace(/\/chat\/completions$/i, '');
    const url = base + '/models';

    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== 'function') {
        reject(new Error('当前环境不支持 GM_xmlhttpRequest'));
        return;
      }
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        headers: { 'Authorization': 'Bearer ' + cfg.apiKey },
        timeout: 30000,
        onload: (res) => {
          if (res.status < 200 || res.status >= 300) {
            reject(new Error('HTTP ' + res.status + ' ' + String(res.responseText || '').slice(0, 200)));
            return;
          }
          try {
            const data = JSON.parse(res.responseText);
            const list = (data.data || []).map((m) => ({
              id: m.id,
              name: m.name || m.id,
              ctx: m.context_window,
              efforts: m.effort && m.effort.supported_levels,
            }));
            resolve(list);
          } catch (e) {
            reject(new Error('返回不是 JSON：' + String(res.responseText || '').slice(0, 200)));
          }
        },
        onerror: () => reject(new Error('网络请求失败')),
        ontimeout: () => reject(new Error('请求超时')),
      });
    });
  }

  const CN_ANSWER_MAP = [
    [/^(正确|对|是|√|真|true|t)$/i, 'A'],
    [/^(错误|错|否|×|假|false|f)$/i, 'B'],
  ];
  function normalizeValue(v) {
    if (v == null) return '';
    if (Array.isArray(v)) return v.map(normalizeValue).join('');
    let s = String(v).trim();
    for (const [re, letter] of CN_ANSWER_MAP) if (re.test(s)) return letter;
    s = s.toUpperCase().replace(/[^A-H]/g, '');
    return s;
  }

  /** 解析模型返回，兼容 {"answers":{...}} / 裸 {"1":"A"} / 宽松文本 */
  function parseAIJson(content) {
    let t = String(content || '').trim();
    t = t.replace(/^```(?:json|JSON)?/i, '').replace(/```$/, '').trim();

    const tryParse = (s) => {
      const a = s.indexOf('{');
      const b = s.lastIndexOf('}');
      if (a < 0 || b <= a) return null;
      try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
    };

    let obj = tryParse(t);
    let looseUsed = false;
    if (!obj) {  // 宽松兜底：1:A / "1"=A / 1. A ...
      looseUsed = true;
      const loose = {};
      const re = /(\d+)\s*["']?\s*[:：=．.)）]\s*["']?([A-Ha-h]+)/g;
      let m;
      while ((m = re.exec(t))) loose[m[1]] = m[2].toUpperCase();
      obj = loose;
    }

    // 取出 answers 与 reasons 容器
    let ansObj = obj;
    let rsnObj = {};
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      const ansKey = ['answers', 'answer', '答案', '答案列表', 'result', 'results']
        .find((k) => obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k]));
      if (ansKey) ansObj = obj[ansKey];
      const rsnKey = ['reasons', 'reason', '理由', '解析', 'explain']
        .find((k) => obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k]));
      if (rsnKey) rsnObj = obj[rsnKey];
    }

    // 再剥一层：{ "答案": { "1": "A" } } 已被 ansKey 处理；剩下 { "1": {...} } 这种
    if (ansObj && typeof ansObj === 'object' && !Array.isArray(ansObj)) {
      const ks = Object.keys(ansObj);
      if (ks.length === 1 && ansObj[ks[0]] && typeof ansObj[ks[0]] === 'object' &&
        !Array.isArray(ansObj[ks[0]]) &&
        Object.keys(ansObj[ks[0]]).some((k) => /^\d+$/.test(k))) {
        ansObj = ansObj[ks[0]];
      }
    }

    const answers = {};
    if (ansObj && typeof ansObj === 'object') {
      Object.keys(ansObj).forEach((k) => {
        const n = parseInt(String(k).replace(/[^\d]/g, ''), 10);
        let v = ansObj[k];
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          // { "1": {"选项":"A","理由":"..."} } 这种
          if (v.reason && !rsnObj[k]) rsnObj[k] = String(v.reason);
          if (v.解析 && !rsnObj[k]) rsnObj[k] = String(v.解析);
          v = v.answer != null ? v.answer : (v.选项 != null ? v.选项 : v.a);
        }
        const val = normalizeValue(v);
        if (!isNaN(n) && val) answers[n] = val;
      });
    }

    // 模型有时给 0 基编号：整体 +1
    const nums = Object.keys(answers).map(Number);
    if (nums.length && Math.min.apply(null, nums) === 0) {
      const shifted = {};
      Object.keys(answers).forEach((k) => { shifted[Number(k) + 1] = answers[k]; });
      Object.keys(answers).forEach((k) => { delete answers[k]; });
      Object.assign(answers, shifted);
    }

    const reasons = {};
    if (rsnObj && typeof rsnObj === 'object') {
      Object.keys(rsnObj).forEach((k) => {
        const n = parseInt(String(k).replace(/[^\d]/g, ''), 10);
        const v = rsnObj[k];
        if (!isNaN(n) && v != null) reasons[n] = String(v).slice(0, 60);
      });
    }

    if (looseUsed && !Object.keys(answers).length) console.warn('[咩咩答题] 解析空，原文：', t.slice(0, 400));
    return { answers, reasons };
  }

  /** 发一轮请求，返回 { answers:{题号:原始字母}, reasons:{题号:理由} } */
  async function askPass(batch, opt) {
    const items = makeView(batch, !!(opt && opt.shuffle));
    const body = {
      model: cfg.model || DEFAULTS.model,
      stream: false,
      max_tokens: 4096,
      messages: [
        { role: 'system', content: buildSystemPrompt() },
        { role: 'user', content: buildUserPrompt(items, opt && opt.hint) },
      ],
    };
    if (cfg.thinking) {
      // 思考模式：默认开启，effort = low / high / max（思考模式不吃 temperature）
      body.reasoning_effort = cfg.effort || 'high';
    } else {
      body.thinking = { type: 'disabled' };
      body.temperature = Number(cfg.temperature) || 0.1;
    }

    const raw = await requestAI(JSON.stringify(body));
    let data;
    try { data = JSON.parse(raw); } catch (e) { throw new Error('接口返回不是 JSON：' + raw.slice(0, 200)); }
    if (data && data.error) throw new Error('接口报错：' + (data.error.message || JSON.stringify(data.error)));

    const msg = data && data.choices && data.choices[0] && data.choices[0].message;
    const content = msg && msg.content ? msg.content : '';
    if (!content) throw new Error('接口没有返回内容：' + raw.slice(0, 200));

    const parsed = parseAIJson(content);
    const answers = {};
    const reasons = {};
    items.forEach((it, i) => {
      const a = parsed.answers[i + 1];        // 键是本次请求内部的 1..k
      if (!a) return;
      const letters = a.split('')
        .map((L) => it.origLetters[L.charCodeAt(0) - 65])   // 映射回原始选项字母
        .filter(Boolean)
        .filter((v, idx, arr) => arr.indexOf(v) === idx)
        .sort()
        .join('');
      if (letters) answers[it.q.index] = letters;
      if (parsed.reasons[i + 1]) reasons[it.q.index] = parsed.reasons[i + 1];
    });
    return { answers, reasons };
  }

  /**
   * 三通道答题：
   *  ① 正常作答
   *  ② 打乱选项顺序再答一次（消除位置偏好 / B、C 偏见）
   *  ③ 两次不一致的题，交给模型仲裁
   */
  async function askAI(batch, onStatus) {
    if (!cfg.apiKey) throw new Error('还没填 API Key 喵，先点面板右上角 ⚙ 填一下');

    const pass1 = await askPass(batch, { shuffle: false });
    const result = {
      answers: Object.assign({}, pass1.answers),
      reasons: Object.assign({}, pass1.reasons),
    };

    if (!cfg.selfCheck) return result;

    if (onStatus) onStatus('第 2 轮：打乱选项顺序复核中…');
    const pass2 = await askPass(batch, {
      shuffle: true,
      hint: '注意：下面每道题的选项顺序都已重新打乱，请完全独立地重新作答一次，不要参考任何先前结论。',
    });

    const disputes = [];
    batch.forEach((q) => {
      const a1 = pass1.answers[q.index] || '';
      const a2 = pass2.answers[q.index] || '';
      if (a1 && a2 && a1 === a2) {
        result.answers[q.index] = a1;
        result.reasons[q.index] = pass1.reasons[q.index] || '两轮一致';
      } else if (a1 && a2) {
        disputes.push({ q, a1, a2 });
      } else if (!result.answers[q.index] && a2) {
        result.answers[q.index] = a2;
      }
    });

    if (disputes.length) {
      if (onStatus) onStatus(`第 3 轮：${disputes.length} 道题两轮不一致，正在仲裁…`);
      const judgeBatch = disputes.map((d) => d.q);
      const hint = [
        '以下题目出现了两份候选答案，请逐项严格分析（每个选项单独判断）后给出最终答案：',
        disputes.map((d, i) => `第 ${i + 1} 题：候选① = ${d.a1}，候选② = ${d.a2}`).join('\n'),
        '若只有一个选项可能正确，就只给这一个；若是多选题请把确实成立的项全部列出。',
      ].join('\n');
      const pass3 = await askPass(judgeBatch, { hint });
      disputes.forEach((d) => {
        const a3 = pass3.answers[d.q.index];
        result.answers[d.q.index] = a3 || d.a1;
        result.reasons[d.q.index] = a3
          ? ('仲裁→' + (pass3.reasons[d.q.index] || a3))
          : '两轮分歧，未能仲裁，取了第 1 轮';
      });
    }
    return result;
  }

  /* ============================ 5. 勾选选项 ============================ */

  /**
   * 模拟真人点击。
   * 注意：用户脚本沙箱里的 window 往往不是真正的 Window 对象，
   * 传 { view: window } 会抛 "Failed to convert value to 'Window'"。所以不传 view。
   */
  function makeMouseEvent(type) {
    try {
      return new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
    } catch (e) {
      try {
        const ev = document.createEvent('MouseEvents');
        ev.initEvent(type, true, true);
        return ev;
      } catch (e2) {
        return new Event(type, { bubbles: true, cancelable: true });
      }
    }
  }

  function fireMouse(el) {
    ['mousedown', 'mouseup', 'click'].forEach((type) => {
      el.dispatchEvent(makeMouseEvent(type));
    });
  }

  function labelsFor(input) {
    const out = [];
    const l = input.closest('label');
    if (l) out.push(l);
    if (input.id) {
      const byFor = document.querySelector('label[for="' + cssEscape(input.id) + '"]');
      if (byFor && byFor !== l) out.push(byFor);
    }
    if (input.parentElement) out.push(input.parentElement);
    return out;
  }

  async function checkInput(input) {
    for (const lb of labelsFor(input)) {
      fireMouse(lb);
      await sleep(25);
      if (input.checked) return true;
    }
    fireMouse(input);
    if (input.checked) { input.dispatchEvent(new Event('change', { bubbles: true })); return true; }

    // 暴力写值 + 事件（Vue / React 受控组件兜底）
    input.checked = true;
    input.setAttribute('checked', 'checked');
    ['input', 'change'].forEach((t) => input.dispatchEvent(new Event(t, { bubbles: true })));
    await sleep(20);
    return input.checked;
  }

  async function uncheckInput(input) {
    for (const lb of labelsFor(input)) {
      fireMouse(lb);
      await sleep(20);
      if (!input.checked) return true;
    }
    input.checked = false;
    input.removeAttribute('checked');
    ['input', 'change'].forEach((t) => input.dispatchEvent(new Event(t, { bubbles: true })));
    await sleep(15);
    return !input.checked;
  }

  /** 按字母答案勾选一道题 */
  async function applyAnswer(q, letters) {
    const wanted = String(letters).split('').map((c) => c.trim().toUpperCase()).filter(Boolean);
    if (!wanted.length) return false;
    if (q.type === 'other') return false;                    // 填空/简答不碰

    const isMulti = q.type === 'multi' || q.inputs.some((i) => i.type === 'checkbox');
    const idxOf = (letter) => q.letters.indexOf(letter);

    if (!isMulti) {
      const target = idxOf(wanted[0]);
      if (target < 0) return false;
      // 先清掉同题里其他勾（防止 name 缺失 / 模板串台）
      for (let i = 0; i < q.inputs.length; i++) {
        if (i !== target && q.inputs[i].checked) await uncheckInput(q.inputs[i]);
      }
      await checkInput(q.inputs[target]);
      return q.inputs.filter((i) => i.checked).length === 1 && q.inputs[target].checked;
    }

    // 多选：先清掉答案外的勾
    for (let i = 0; i < q.inputs.length; i++) {
      if (stopped) return false;
      if (!wanted.includes(q.letters[i]) && q.inputs[i].checked) await uncheckInput(q.inputs[i]);
    }
    let ok = true;
    for (const letter of wanted) {
      if (stopped) return false;
      const idx = idxOf(letter);
      if (idx < 0) { ok = false; continue; }
      if (!q.inputs[idx].checked) await checkInput(q.inputs[idx]);
      if (!q.inputs[idx].checked) ok = false;
      await sleep(cfg.clickDelay);
    }
    // 复查：答案内全勾上、答案外全清空
    const exact = q.inputs.every((inp, i) => inp.checked === wanted.includes(q.letters[i]));
    return ok && exact;
  }

  /* ============================ 6. 答案缓存 ============================ */

  function loadCache() { return safeLoad(CACHE_KEY, {}); }

  function saveCache(cache) {
    const keys = Object.keys(cache);
    if (keys.length > CACHE_MAX) {
      // 简单的 LRU：按时间戳裁掉最旧的
      const sorted = keys
        .map((k) => ({ k, t: normCacheEntry(cache[k]).t || 0 }))
        .sort((a, b) => b.t - a.t)
        .slice(0, CACHE_MAX);
      const trimmed = {};
      sorted.forEach(({ k }) => { trimmed[k] = cache[k]; });
      safeSave(CACHE_KEY, trimmed);
      return trimmed;
    }
    safeSave(CACHE_KEY, cache);
    return cache;
  }

  /** 统一缓存条目格式（兼容 v1.1 的纯字符串 / {a,t}） */
  function normCacheEntry(v) {
    if (v == null) return { a: '', t: 0, s: '', o: [], ty: '', n: '' };
    if (typeof v === 'string') return { a: v, t: 0, s: '', o: [], ty: '', n: '' };
    if (typeof v !== 'object') return { a: '', t: 0, s: '', o: [], ty: '', n: '' };
    const a = typeof v.a === 'string' ? v.a
      : (typeof v.answer === 'string' ? v.answer : '');
    const s = v.s || v.stem || '';
    return {
      a: a.toUpperCase().replace(/[^A-H]/g, ''),
      t: v.t || v.time || 0,
      s,
      o: Array.isArray(v.o) ? v.o : (Array.isArray(v.options) ? v.options : []),
      ty: v.ty || v.type || '',
      n: v.n || (s ? normalizeStemKey(s) : ''),
    };
  }

  /** 题干指纹：去掉题号、题型标记、空白和标点，用于跨页面匹配同一道题 */
  function normalizeStemKey(s) {
    return String(s || '')
      .replace(/^\s*\d+\s*[.、．)）:：]?\s*/, '')
      .replace(/[（(]\s*(单选题?|多选题?|判断题?|不定项(选择题?)?)\s*[)）]/g, '')
      .replace(/[\s\u3000]/g, '')
      .replace(/[，。、“”‘’；;：:！!？?（）()《》〈〉【】\[\]{}·—\-~…、.,'"`]/g, '')
      .toLowerCase();
  }

  function cacheGet(cache, key) {
    const e = normCacheEntry(cache[key]);
    return e.a || null;
  }

  /** 先按 key 精确命中，再按题干指纹兜底（跨页面/排版差异） */
  function lookupCache(cache, q) {
    const direct = cacheGet(cache, q.key);
    if (direct) return direct;
    if (!q || !q.stem) return null;
    const n = normalizeStemKey(q.stem);
    if (!n) return null;
    const keys = Object.keys(cache);
    for (let i = 0; i < keys.length; i++) {
      const e = normCacheEntry(cache[keys[i]]);
      if (e.a && (e.n || normalizeStemKey(e.s)) === n) return e.a;
    }
    return null;
  }

  function cacheSet(cache, key, answer, q) {
    const prev = normCacheEntry(cache[key]);
    cache[key] = {
      a: String(answer).toUpperCase().replace(/[^A-H]/g, ''),
      t: Date.now(),
      s: (q && q.stem) || prev.s || '',
      o: q ? q.options.map((o) => o.letter + '. ' + o.text) : prev.o,
      ty: (q && q.type) || prev.ty || '',
      n: normalizeStemKey((q && q.stem) || prev.s || ''),
    };
    return cache;
  }

  /* ============================ 6.5 缓存管理（搜索 / 编辑 / 导入导出） ============================ */

  /* ---------- 6.5.1 从"有答案的页面"抓题入库（错题解析 / 课程题库 / 已提交试卷） ---------- */

  const PAGE_ANSWER_RE = /^(?:正确答案|参考答案|标准答案|答案)\s*[:：]?\s*([A-H]{1,8}|正确|错误|对|错|是|否)/;
  const PAGE_NAV_RE = /^(上一题|下一题|返回|提交|收起|展开|解析|说明|首页|课程题库|实训任务|我的课程|答题卡|快速查看|考试结果)$/;

  function resolveAnswerLetters(raw, options) {
    const s = String(raw || '').trim();
    if (/^(正确|对|是|√|真|true)$/i.test(s)) {
      const hit = options.find((o) => /^(正确|对|是|√|真)$/.test(o.text));
      return hit ? hit.letter : 'A';
    }
    if (/^(错误|错|否|×|假|false)$/i.test(s)) {
      const hit = options.find((o) => /^(错误|错|否|×|假)$/.test(o.text));
      return hit ? hit.letter : 'B';
    }
    return s.toUpperCase().replace(/[^A-H]/g, '');
  }

  function typeFromMarker(m) {
    if (!m) return '';
    const t = m[1] || '';
    if (t.startsWith('判断')) return 'judge';
    if (t.startsWith('多选') || t.startsWith('不定项')) return 'multi';
    if (t.startsWith('单选')) return 'single';
    return '';
  }

  /**
   * 按行扫描页面文本，抓出 [{stem, options, answer, type}]
   * @param {string} [rawText] 不传就用 document.body.innerText（也方便单元测试）
   */
  function parseAnswersFromPage(rawText) {
    let text;
    if (typeof rawText === 'string') {
      text = rawText;
    } else {
      if (typeof document === 'undefined' || !document.body) return [];
      text = document.body.innerText || '';
    }
    const lines = text.split(/\n+/).map(normText).filter(Boolean);
    const out = [];
    let cur = null;

    const flush = () => {
      if (!cur) return;
      const stem = cur.stemLines.join(' ')
        .replace(/^\s*\d+\s*[.、．)）:：]?\s*/, '')
        .replace(/\s+/g, ' ').trim();
      if (stem && cur.options.length >= 2 && cur.answer) {
        out.push({
          stem,
          options: cur.options,
          answer: cur.answer,
          type: cur.type || 'single',
        });
      }
      cur = null;
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // 正确答案行
      const am = line.match(PAGE_ANSWER_RE);
      if (am) {
        if (cur) {
          cur.answer = resolveAnswerLetters(am[1], cur.options);
        } else if (out.length) {
          // 答案行紧跟在上一题后面但 cur 已 flush 的情况
          out[out.length - 1].answer = resolveAnswerLetters(am[1], out[out.length - 1].options);
        }
        flush();
        continue;
      }
      if (/^(学生答案|你的答案|我的答案|说明|解析|答案解析)\s*[:：]/.test(line)) continue;
      if (PAGE_NAV_RE.test(line)) continue;

      const optM = line.match(OPT_LINE_RE);
      if (optM && cur) {
        cur.options.push({ letter: optM[1], text: normText(optM[2]) });
        continue;
      }

      const numM = line.match(/^\d+\s*[.、．)）]\s*/) || /^\d+$/.test(line);
      const typeM = line.match(TYPE_RE);

      if (numM) {
        flush();
        cur = { stemLines: [], options: [], answer: '', type: typeFromMarker(typeM) };
        const rest = line.replace(/^\d+\s*[.、．)）]?\s*/, '');
        if (rest) cur.stemLines.push(rest);
        continue;
      }

      if (!cur) {
        // 没题号，直接是题干（课程题库常见）
        cur = { stemLines: [line], options: [], answer: '', type: typeFromMarker(typeM) };
        continue;
      }

      if (!cur.options.length) {
        cur.stemLines.push(line);
        if (!cur.type) cur.type = typeFromMarker(typeM);
      }
    }
    flush();
    return out;
  }

  /** 把当前页面的「正确答案」写进缓存，返回统计 */
  function importFromCurrentPage() {
    const items = parseAnswersFromPage();
    if (!items.length) {
      return { parsed: 0, added: 0, updated: 0, needPage: true };
    }

    const cache = loadCache();

    // 指纹索引
    const byNorm = {};
    Object.keys(cache).forEach((k) => {
      const e = normCacheEntry(cache[k]);
      if (e.n) byNorm[e.n] = k;
    });

    let added = 0, updated = 0;
    items.forEach((it) => {
      const optTexts = it.options.map((o) => o.text);
      const key = hash(it.stem + '|' + optTexts.join('|'));
      const n = normalizeStemKey(it.stem);
      const target = byNorm[n] || key;          // 优先命中已有条目（题干同、排版不同）
      const exist = !!cache[target];
      cache[target] = {
        a: it.answer,
        t: Date.now(),
        s: it.stem,
        o: it.options.map((o) => o.letter + '. ' + o.text),
        ty: it.type,
        n,
      };
      byNorm[n] = target;
      if (exist) updated++; else added++;
    });

    saveCache(cache);
    return { parsed: items.length, added, updated, needPage: false };
  }

  /* ---------- 6.5.2 缓存管理弹窗 ---------- */

  let cmMask = null;      // 缓存管理弹窗

  function fmtTime(t) {
    if (!t) return '旧版';
    const d = new Date(t);
    const p = (n) => (n < 10 ? '0' + n : '' + n);
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function cacheToEntries(cache) {
    return Object.keys(cache).map((k) => {
      const e = normCacheEntry(cache[k]);
      return Object.assign({ key: k }, e);
    });
  }

  function buildExportText(cache) {
    return JSON.stringify({
      format: 'miao-answer-cache',
      version: 1,
      exportedAt: new Date().toISOString(),
      count: Object.keys(cache).length,
      entries: cache,
    }, null, 2);
  }

  function parseImportText(text, cache) {
    let data;
    try { data = JSON.parse(String(text || '').trim()); } catch (e) { throw new Error('不是合法的 JSON 喵'); }

    let entries = null;
    let isArray = false;
    if (Array.isArray(data)) { entries = data; isArray = true; }
    else if (data && typeof data === 'object') {
      if (data.entries && typeof data.entries === 'object') entries = data.entries;
      else if (data.data && typeof data.data === 'object') entries = data.data;
      else entries = data;
    }
    if (!entries) throw new Error('没有找到 entries 字段喵');

    let added = 0, updated = 0, skipped = 0;

    if (isArray) {
      entries.forEach((it) => {
        if (!it || typeof it !== 'object') { skipped++; return; }
        const stem = String(it.stem || it.s || it.question || it.title || '').trim();
        if (!stem) { skipped++; return; }
        let opts = it.options || it.o || [];
        if (typeof opts === 'string') opts = opts.split(/[|｜]/);
        if (!Array.isArray(opts)) opts = [];
        const texts = opts.map((o) => String(o).replace(/^\s*[A-H]\s*[.、．:：)）]\s*/, '').trim());
        const key = it.key || hash(stem + '|' + texts.join('|'));
        const ans = String(it.answer || it.a || it.ans || '').toUpperCase().replace(/[^A-H]/g, '');
        if (!ans) { skipped++; return; }
        if (cache[key]) updated++; else added++;
        cache[key] = {
          a: ans,
          t: Number(it.t) || Date.now(),
          s: stem,
          o: opts.map((o, i) => /^\s*[A-H]\s*[.、．]/.test(String(o))
            ? String(o).trim()
            : String.fromCharCode(65 + i) + '. ' + texts[i]),
          ty: it.type || it.ty || '',
        };
      });
    } else {
      Object.keys(entries).forEach((k) => {
        const raw = entries[k];
        if (raw == null) { skipped++; return; }
        const e = normCacheEntry(raw);
        if (!e.a) { skipped++; return; }
        const isNew = !cache[k];
        cache[k] = { a: e.a, t: e.t || Date.now(), s: e.s, o: e.o, ty: e.ty };
        if (isNew) added++; else updated++;
      });
    }
    return { added, updated, skipped };
  }

  function openCacheManager() {
    if (!document.body) return;
    if (cmMask) { cmMask.remove(); cmMask = null; }
    injectStyleOnce();

    cmMask = document.createElement('div');
    cmMask.id = 'miao-cm-mask';
    cmMask.innerHTML = `
      <div id="miao-cm-card">
        <div class="miao-cm-head">
          <span>🐱 答案缓存管理</span>
          <span class="miao-cm-stat" id="miao-cm-stat"></span>
          <button id="miao-cm-close" title="关闭">×</button>
        </div>
        <div class="miao-cm-bar">
          <input id="miao-cm-search" type="text" placeholder="搜索题干 / 选项 / 答案 / 编号…">
          <button id="miao-cm-grab" class="mini2 primary2">抓取本页答案</button>
          <button id="miao-cm-import-file" class="mini2">导入文件</button>
          <button id="miao-cm-import-text" class="mini2">粘贴导入</button>
          <button id="miao-cm-export-file" class="mini2">导出文件</button>
          <button id="miao-cm-export-text" class="mini2">复制导出</button>
          <button id="miao-cm-clear" class="mini2 danger">清空</button>
          <input id="miao-cm-file" type="file" accept=".json,application/json" style="display:none">
        </div>
        <div id="miao-cm-import-area" style="display:none">
          <textarea id="miao-cm-import-textarea" placeholder='粘贴 JSON 后点「导入」喵。支持：
1) 本脚本导出的 {"format":"miao-answer-cache","entries":{...}}
2) 纯对象 {"h1a2b3":{"a":"AB","s":"题干"}}
3) 数组 [{"stem":"题干","options":["A. x","B. y"],"answer":"A"}]'></textarea>
          <div class="miao-cm-iabar">
            <button id="miao-cm-import-do" class="mini2 primary2">导入</button>
            <button id="miao-cm-import-cancel" class="mini2">取消</button>
          </div>
        </div>
        <div id="miao-cm-list"></div>
        <div class="miao-cm-foot">
          修改答案后会自动保存喵。答过的题再次运行时直接读缓存，不再花 token；留空等于删掉答案（下次会重新问 AI）。
        </div>
      </div>
    `;
    document.body.appendChild(cmMask);

    const listEl = cmMask.querySelector('#miao-cm-list');
    const statEl = cmMask.querySelector('#miao-cm-stat');
    const searchEl = cmMask.querySelector('#miao-cm-search');

    function refresh() {
      let cache = loadCache();
      const q = searchEl.value.trim().toLowerCase();
      const entries = cacheToEntries(cache)
        .sort((a, b) => (b.t || 0) - (a.t || 0));

      const filtered = q
        ? entries.filter((e) => (e.s + ' ' + e.o.join(' ') + ' ' + e.a + ' ' + e.key).toLowerCase().indexOf(q) >= 0)
        : entries;

      statEl.textContent = q
        ? `${filtered.length} / ${entries.length} 条`
        : `${entries.length} 条（可搜 ${entries.filter((e) => e.s).length} 条的题干）`;

      listEl.innerHTML = '';
      if (!filtered.length) {
        const empty = document.createElement('div');
        empty.className = 'miao-cm-empty';
        empty.textContent = entries.length ? '没有匹配的题喵～' : '缓存还是空的喵，先点「开始答题」跑一轮吧喵～';
        listEl.appendChild(empty);
        return;
      }

      filtered.forEach((e) => {
        const row = document.createElement('div');
        row.className = 'miao-cm-row';

        const main = document.createElement('div');
        main.className = 'miao-cm-main';

        const stem = document.createElement('div');
        stem.className = 'miao-cm-stem';
        stem.textContent = e.s || '（旧版缓存，没存题干 · ' + e.key + '）';
        stem.title = e.s || e.key;
        main.appendChild(stem);

        if (e.o && e.o.length) {
          const opts = document.createElement('div');
          opts.className = 'miao-cm-opts';
          opts.textContent = e.o.join('　');
          main.appendChild(opts);
        }

        const meta = document.createElement('div');
        meta.className = 'miao-cm-meta';
        meta.textContent = [e.ty || '', fmtTime(e.t), e.key].filter(Boolean).join(' · ');
        main.appendChild(meta);

        const ans = document.createElement('input');
        ans.className = 'miao-cm-ans';
        ans.type = 'text';
        ans.maxLength = 8;
        ans.value = e.a;
        ans.placeholder = '答案';
        ans.oninput = () => {
          ans.value = ans.value.toUpperCase().replace(/[^A-H]/g, '');
        };
        ans.onchange = () => {
          const c = loadCache();
          const cur = normCacheEntry(c[e.key]);
          c[e.key] = Object.assign({}, {
            a: ans.value.toUpperCase().replace(/[^A-H]/g, ''),
            t: Date.now(),
            s: cur.s, o: cur.o, ty: cur.ty,
          });
          saveCache(c);
          row.classList.add('saved');
          setTimeout(() => row.classList.remove('saved'), 600);
        };

        const del = document.createElement('button');
        del.className = 'miao-cm-del';
        del.textContent = '删除';
        del.onclick = () => {
          const c = loadCache();
          delete c[e.key];
          saveCache(c);
          refresh();
        };

        row.appendChild(main);
        row.appendChild(ans);
        row.appendChild(del);
        listEl.appendChild(row);
      });
    }

    searchEl.oninput = refresh;

    cmMask.querySelector('#miao-cm-close').onclick = closeCacheManager;
    cmMask.addEventListener('mousedown', (ev) => { if (ev.target === cmMask) closeCacheManager(); });

    // 抓取本页答案
    cmMask.querySelector('#miao-cm-grab').onclick = () => {
      const r = importFromCurrentPage();
      if (r.needPage) {
        setStatus('本页没有「正确答案」喵～去错题解析 / 课程题库页点它喵');
        return;
      }
      refresh();
      setStatus(`已从本页抓取 ${r.parsed} 道题：新增 ${r.added} 条，更新 ${r.updated} 条喵～`);
    };

    // 导入文件
    const fileInput = cmMask.querySelector('#miao-cm-file');
    cmMask.querySelector('#miao-cm-import-file').onclick = () => fileInput.click();
    fileInput.onchange = () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const cache = loadCache();
          const r = parseImportText(reader.result, cache);
          saveCache(cache);
          refresh();
          setStatus(`导入完成：新增 ${r.added} 条，更新 ${r.updated} 条，跳过 ${r.skipped} 条喵`);
        } catch (e) {
          setStatus('导入失败喵：' + e.message);
        }
        fileInput.value = '';
      };
      reader.readAsText(f, 'utf-8');
    };

    // 粘贴导入
    const importArea = cmMask.querySelector('#miao-cm-import-area');
    const importTa = cmMask.querySelector('#miao-cm-import-textarea');
    cmMask.querySelector('#miao-cm-import-text').onclick = () => {
      importArea.style.display = importArea.style.display === 'block' ? 'none' : 'block';
      if (importArea.style.display === 'block') importTa.focus();
    };
    cmMask.querySelector('#miao-cm-import-cancel').onclick = () => { importArea.style.display = 'none'; };
    cmMask.querySelector('#miao-cm-import-do').onclick = () => {
      try {
        const cache = loadCache();
        const r = parseImportText(importTa.value, cache);
        saveCache(cache);
        importArea.style.display = 'none';
        refresh();
        setStatus(`导入完成：新增 ${r.added} 条，更新 ${r.updated} 条，跳过 ${r.skipped} 条喵`);
      } catch (e) {
        setStatus('导入失败喵：' + e.message);
      }
    };

    // 导出文件
    cmMask.querySelector('#miao-cm-export-file').onclick = () => {
      const text = buildExportText(loadCache());
      const d = new Date();
      const p = (n) => (n < 10 ? '0' + n : '' + n);
      const name = `sirui-answer-cache-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
      try {
        const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
        setStatus('已导出 ' + name + ' 喵～');
      } catch (e) {
        importArea.style.display = 'block';
        importTa.value = text;
        importTa.select();
        setStatus('浏览器不给下载喵，已把 JSON 放进文本框，手动复制吧喵');
      }
    };

    // 复制导出
    cmMask.querySelector('#miao-cm-export-text').onclick = () => {
      const text = buildExportText(loadCache());
      importArea.style.display = 'block';
      importTa.value = text;
      importTa.select();
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).catch(() => {});
        } else {
          document.execCommand('copy');
        }
      } catch (e) { /* 忽略 */ }
      setStatus('已复制 ' + Object.keys(loadCache()).length + ' 条缓存喵～');
    };

    // 清空
    cmMask.querySelector('#miao-cm-clear').onclick = () => {
      const n = Object.keys(loadCache()).length;
      if (!n) { setStatus('缓存本来就是空的喵'); return; }
      if (!confirm(`确定清空全部 ${n} 条答案缓存吗喵？`)) return;
      safeSave(CACHE_KEY, {});
      refresh();
      setStatus('缓存已清空喵～');
    };

    refresh();

    // ESC 关闭
    cmMask._onKey = (e) => { if (e.key === 'Escape') closeCacheManager(); };
    document.addEventListener('keydown', cmMask._onKey);
  }

  function closeCacheManager() {
    if (!cmMask) return;
    if (cmMask._onKey) document.removeEventListener('keydown', cmMask._onKey);
    cmMask.remove();
    cmMask = null;
  }

  /* ============================ 6.6 实验流水线（学习 → 实操 → 答题 → 提交） ============================ */

  const PIPE_KEY = 'miao_pipeline_v1';

  function loadPipe() {
    try {
      const raw = sessionStorage.getItem(PIPE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function savePipe(st) {
    try { sessionStorage.setItem(PIPE_KEY, JSON.stringify(st)); } catch (e) { /* ignore */ }
  }

  function clearPipe() {
    try { sessionStorage.removeItem(PIPE_KEY); } catch (e) { /* ignore */ }
  }

  function pageKind() {
    const p = location.pathname;
    if (/taskList\.html/i.test(p)) return 'list';
    if (/testDetail\.html/i.test(p)) return 'answer';
    if (/other\.html/i.test(p)) return 'video';
    if (/mistakeDetail\.html/i.test(p)) return 'answers';
    return 'other';
  }

  function isShown(el) {
    if (!el || !el.getClientRects) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  const elText = (el) => (el.textContent || '').replace(/\s+/g, '').trim();

  /** 按文字找可点元素（只保留最内层命中） */
  function findByText(re, opt) {
    const o = opt || {};
    const hits = [];
    document.querySelectorAll('a,button,li,span,div,td,p,i,em,strong,label').forEach((el) => {
      const t = elText(el);
      if (!t || t.length > (o.maxLen || 40)) return;
      if (!re.test(t)) return;
      if (!isShown(el)) return;
      const r = el.getBoundingClientRect();
      if (o.minTop != null && r.top < o.minTop) return;
      if (o.leftOf != null && r.left > o.leftOf) return;
      if (o.rightOf != null && r.right < o.rightOf) return;
      hits.push(el);
    });
    return hits.filter((el) => !hits.some((x) => x !== el && el.contains(x)))[0] || null;
  }

  function clickEl(el) {
    if (!el) return false;
    try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
    fireMouse(el);
    try { el.click(); } catch (e) { /* ignore */ }
    return true;
  }

  /**
   * 左栏实验列表（已用真实页面结构确认）：
   *   div.secLevelItem            —— 单个实验条目
   *   .learned                    —— 已完成
   *   .learneding                 —— 进行中（注意 learned 是它的前缀，必须用 \b 区分）
   * 找不到 .secLevelItem 时退回文字扫描（页面改版兜底）。
   */
  function listExperiments() {
    const items = [];

    document.querySelectorAll('.secLevelItem').forEach((el) => {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!t) return;
      const cls = String(el.className || '');
      const r = el.getBoundingClientRect();
      items.push({
        el,
        text: t.replace(/\s*[✓✔√]\s*$/, '').trim(),
        done: /\blearned\b/.test(cls),
        doing: /learneding/.test(cls),
        top: r.top,
      });
    });

    if (items.length) return items.sort((a, b) => a.top - b.top);

    // ---- 兜底：按文字扫描 ----
    const side = (window.innerWidth || 1200) * 0.5;
    const map = new Map();
    document.querySelectorAll('div,li,a,span,p,td').forEach((el) => {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t.length < 5 || t.length > 60) return;
      if (!/^(实验|实训项目|项目)\s*[一二三四五六七八九十百零\d]+/.test(t)) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      if (r.left > side) return;
      if (r.height > 90) return;
      const name = t.replace(/\s*[✓✔√]\s*$/, '').trim();
      if (name.length > 40) return;
      const area = r.width * r.height;
      const prev = map.get(name);
      if (!prev || area < prev.area) {
        map.set(name, {
          el,
          text: name,
          done: /[✓✔√]/.test(t) || /\blearned\b/.test(String(el.className || '')),
          doing: /learneding/.test(String(el.className || '')),
          top: r.top,
          area,
        });
      }
    });
    return [...map.values()].sort((a, b) => a.top - b.top);
  }

  /** 当前选中的实验：优先 .active/.selected，其次进行中，再次第一个没做完的 */
  function currentExperiment() {
    const items = listExperiments();
    if (!items.length) return null;
    const pick = (re) => {
      const hit = items.find((it) => re.test(String(it.el.className || '')));
      return hit || null;
    };
    return pick(/\b(active|cur|current|selected|hover)\b/) ||
      items.find((it) => it.doing) ||
      items.find((it) => !it.done) ||
      items[0];
  }

  /** 点一下实验条目（.secLevelItem 本身就有点击事件） */
  function clickItem(it) {
    if (!it || !it.el) return false;
    const el = it.el;
    try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
    try { el.click(); } catch (e) { /* ignore */ }
    fireMouse(el);
    // 少数情况下事件绑在父级 .secLevel 上，再补一次
    const parent = el.parentElement;
    if (parent) fireMouse(parent);
    return true;
  }

  /** 三个按钮的真实 id（已用页面结构确认） */
  const ACTION_BTN_IDS = {
    '学习': 'assignLearnBtn',
    '实操': 'assignOperateBtn',
    '答题': 'assignAnswerBtn',
  };

  /** 点「学习/实操/答题」：优先用 id，找不到再退回文字匹配 */
  function clickActionButton(name) {
    const id = ACTION_BTN_IDS[name];
    const byId = id ? document.getElementById(id) : null;
    if (byId) {
      const cs = document.defaultView ? document.defaultView.getComputedStyle(byId) : null;
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
      try { byId.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
      try { byId.click(); } catch (e) { /* ignore */ }
      fireMouse(byId);
      return true;
    }

    const re = new RegExp('^' + name + '[✓✔√]?$');
    let btn = findByText(re, { maxLen: 8 });
    if (!btn) return false;
    clickEl(btn);
    return true;
  }

  async function waitFor(cond, timeout, step) {
    const t0 = Date.now();
    while (Date.now() - t0 < (timeout || 8000)) {
      try { if (cond()) return true; } catch (e) { /* ignore */ }
      await sleep(step || 250);
    }
    return false;
  }

  /** 提交当前答题页：点「提交任务」+ 确认弹窗 */
  async function submitAnswers() {
    const btn = findByText(/^(提交任务|提交试卷|交卷|提交)$/, { maxLen: 8 });
    if (!btn) throw new Error('没找到「提交任务」按钮喵');
    clickEl(btn);
    await sleep(1000);

    // 可能有二次确认弹窗
    for (let i = 0; i < 3; i++) {
      const ok = findByText(/^(确定|确认|是|提交|继续|好的)$/, { maxLen: 6 });
      if (ok && ok !== btn && !btn.contains(ok)) {
        clickEl(ok);
        await sleep(900);
      } else break;
    }
    await sleep(1200);
    return true;
  }

  /* ---------- 实操新标签页：捕获 + 关闭 ---------- */

  let practiceWin = null;
  let practiceUrl = '';
  let practiceTab = null;

  function pageWindow() {
    try {
      if (typeof unsafeWindow !== 'undefined' && unsafeWindow) return unsafeWindow;
    } catch (e) { /* ignore */ }
    return window;
  }

  /** 点击「实操」之前先劫持 window.open：记下句柄和地址，好在实操结束后关掉 */
  function armPracticeCapture() {
    const W = pageWindow();
    practiceWin = null;
    practiceUrl = '';
    if (!W || W.__miao_open_patched) return;
    try {
      const orig = W.open;
      W.__miao_open_patched = true;
      W.open = function (url) {
        practiceUrl = String(url || '');
        const w = orig.apply(W, arguments);
        try { practiceWin = w; } catch (e) { /* ignore */ }
        return w;
      };
    } catch (e) {
      console.log('[咩咩流水线] 无法劫持 window.open', e);
    }
  }

  function closePracticeTab() {
    // ① 页面自己开的窗口句柄
    if (practiceWin) {
      try {
        practiceWin.close();
        practiceWin = null;
        return true;
      } catch (e) { /* 继续试下一种 */ }
    }
    // ② 我们通过 GM_openInTab 补开的标签页
    if (practiceTab) {
      try {
        if (typeof practiceTab.close === 'function') { practiceTab.close(); practiceTab = null; return true; }
      } catch (e) { /* ignore */ }
      practiceTab = null;
    }
    return false;
  }

  /**
   * 弹窗被浏览器拦截时的补救：用 GM_openInTab 自己开一个（不受弹窗拦截限制），
   * 这样「实操」真的会被打开、平台也能记分喵。
   */
  function openPracticeFallback() {
    if (practiceWin || !practiceUrl) return false;
    if (typeof GM_openInTab !== 'function') return false;
    try {
      practiceTab = GM_openInTab(practiceUrl, { active: false, insert: true, setParent: true });
      console.log('[咩咩流水线] 弹窗被拦截，已用 GM_openInTab 补开:', practiceUrl.slice(0, 80));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------- 流水线状态机 ---------- */

  function pipeStatus(msg) {
    setStatus(msg);
    console.log('[咩咩流水线]', msg);
  }

  async function pipeStart(names, startIdx, force) {
    const st = {
      active: true,
      list: names || [],
      idx: Number(startIdx) || 0,
      phase: 'pick',
      startedAt: Date.now(),
      force: !!force,          // 单个实验强跑：即使显示已完成也照做
      skipped: [],
    };
    savePipe(st);
    pipeStatus(`流水线启动喵：共 ${st.list.length} 个实验\n第 1 个：${st.list[st.idx] || '（当前选中）'}`);
    pipeTick();
  }

  async function pipeTick() {
    const st = loadPipe();
    if (!st || !st.active) return;
    if (pageKind() !== 'list') return;
    if (st.phase === 'pick') return pipePick(st);
    if (st.phase === 'backed-study') return pipePractice(st);
    if (st.phase === 'backed-answer') return pipeNext(st);
  }

  /**
   * 当前这道实验是不是"已完成"喵。
   * 主要看左栏条目的 class（.learned），右侧「当前状态：已完成」只作为兜底。
   */
  function isCurrentDone(clickedItem) {
    if (clickedItem && clickedItem.done) return true;

    // 兜底：右侧详情区里的「当前状态：已完成」
    const minLeft = (window.innerWidth || 1200) * 0.35;
    let hit = false;
    document.querySelectorAll('span,div,p,em,i,strong,td,label').forEach((el) => {
      if (hit) return;
      const t = elText(el);
      if (t.length > 22) return;
      if (!/^当前状态[:：]?(已完成|已通过|已答完)$/.test(t)) return;
      const r = el.getBoundingClientRect();
      if (!r.width || r.left < minLeft) return;
      hit = true;
    });
    return hit;
  }

  const CN_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };

  /** 从「实验十一 xxx」里取序号，用来排序/定位 */
  function experimentNo(text) {
    const m = String(text || '').match(/^实验\s*([一二三四五六七八九十百零\d]+)/);
    if (!m) return 0;
    const s = m[1];
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    if (s === '十') return 10;
    if (s.length === 1) return CN_NUM[s] || 0;
    if (s.length === 2 && s[0] === '十') return 10 + (CN_NUM[s[1]] || 0);      // 十一 ~ 十九
    if (s.length === 2 && s[1] === '十') return (CN_NUM[s[0]] || 0) * 10;      // 二十 / 三十
    if (s.length === 3 && s[1] === '十') return (CN_NUM[s[0]] || 0) * 10 + (CN_NUM[s[2]] || 0); // 二十一
    return 0;
  }

  /** 只看右半边的文字（左栏列表里的实验名不算喵） */
  function rightPanelText() {
    const w = window.innerWidth || 1200;
    const parts = [];
    document.querySelectorAll('div,span,p,h1,h2,h3,h4,td,li,em,strong').forEach((el) => {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!t || t.length > 60) return;
      const r = el.getBoundingClientRect();
      if (!r.width || r.left < w * 0.4) return;
      parts.push(t);
    });
    return parts.join(' ');
  }

  /** 去掉「实验十 」前缀，取名字里有辨识度的一段 */
  function expKeyword(name) {
    const s = String(name || '').replace(/^实验\s*[一二三四五六七八九十百零\d]+\s*/, '').trim();
    return s.slice(0, 10);
  }

  /** 右侧详情是不是这个实验喵（看不清右侧内容时按"通过"处理，避免误停） */
  function isShowingExperiment(name) {
    const key = expKeyword(name);
    if (!key) return true;
    const text = rightPanelText().replace(/\s+/g, '');
    if (text.length < 12) return true;        // 右侧没有可读文字，无法验证，放行喵
    const k = key.replace(/\s+/g, '').slice(0, 6);
    return text.indexOf(k) >= 0;
  }

  /** 确保左栏选中的就是目标实验：不对就重新点，最多 3 次喵 */
  async function ensureSelected(name) {
    await sleep(700);                       // 右栏是异步刷新的，先等一下再判断喵
    if (isShowingExperiment(name)) return true;
    for (let i = 0; i < 3; i++) {
      const items = listExperiments();
      const key = expKeyword(name).slice(0, 6);
      const it = items.find((x) => x.text === name) ||
        items.find((x) => x.text.replace(/\s+/g, '').indexOf(key) >= 0);
      if (!it) return false;
      pipeStatus(`右侧不是「${name}」，重新点一次喵（第 ${i + 1} 次）`);
      clickItem(it);
      await sleep(1300);
      if (isShowingExperiment(name)) return true;
    }
    return isShowingExperiment(name);
  }

  /**
   * 读答题页顶部那行标题，例如：
   * 「实训二十 (共5题,判断 20分/题，单选 20分/题，多选 20分/题，共100 分，
   *   已答题1次，还可答题2次，已答题最高60 分)」
   */
  function parseAnswerHeader(rawText) {
    let text;
    if (typeof rawText === 'string') text = rawText.replace(/\s+/g, ' ');
    else text = ((typeof document !== 'undefined' && document.body ? document.body.innerText : '') || '').replace(/\s+/g, ' ');
    const m = text.match(/实训\s*([一二三四五六七八九十百零\d]+)\s*[（(]/);
    const no = m ? experimentNo('实验' + m[1]) : 0;
    const a = text.match(/已答题\s*(\d+)\s*次/);
    const left = text.match(/还可答题\s*(\d+)\s*次/);
    const best = text.match(/已答题最高\s*(\d+)\s*分/);
    return {
      no,
      name: m ? m[0].replace(/[（(].*$/, '').trim() : '',
      answered: a ? parseInt(a[1], 10) : 0,
      left: left ? parseInt(left[1], 10) : null,
      best: best ? parseInt(best[1], 10) : null,
    };
  }

  /** 读「答题」按钮的真实状态（可能是 查看答卷 / 已隐藏 / 不存在） */
  function answerBtnInfo() {
    const el = document.getElementById('assignAnswerBtn');
    if (el) {
      const cs = document.defaultView ? document.defaultView.getComputedStyle(el) : null;
      const hidden = !!(cs && (cs.display === 'none' || cs.visibility === 'hidden'));
      return { el, text: elText(el), hidden };
    }
    const alt = findByText(/^(查看答卷|查看答案|答题|查看试卷)$/, { maxLen: 8 });
    return alt ? { el: alt, text: elText(alt), hidden: false } : null;
  }

  /** 这个实验算做完了：记账 + 指针后移 + 继续下一个喵 */
  function markDoneAndAdvance(st, why) {
    st.done = st.done || [];
    const name = st.list[st.idx];
    if (name && st.done.indexOf(name) < 0) st.done.push(name);
    st.idx += 1;
    st.retry = 0;
    st.answerClickedAt = 0;

    if (st.idx >= st.list.length) {
      st.active = false;
      st.phase = 'done';
      savePipe(st);
      pipeStatus(`🎉 流水线跑完啦喵！本轮一共处理 ${st.done.length} 个实验喵～`);
      return;
    }
    st.phase = 'pick';
    savePipe(st);
    pipeStatus(`${why ? why + '，' : ''}跳过「${name || ''}」，继续下一个喵…`);
    setTimeout(() => { try { pipeTick(); } catch (e) { console.error(e); } }, 1200);
  }

  /** 点答题前先确认按钮可用；不可用就当成已完成跳过喵 */
  function canClickAnswer() {
    const info = answerBtnInfo();
    if (!info) return { ok: false, reason: '没有答题按钮' };
    if (info.hidden) return { ok: false, reason: '答题按钮被隐藏' };
    if (/查看|答案|试卷/.test(info.text) && info.text.indexOf('答题') < 0) {
      return { ok: false, reason: `按钮是「${info.text}」` };
    }
    return { ok: true, el: info.el, text: info.text };
  }

  /** 答题页顶部通常会写「实训十 xxx」，用来确认没答错实验喵 */
  function answerPageMatches(name) {
    const key = expKeyword(name).replace(/\s+/g, '').slice(0, 8);
    if (!key) return true;
    const text = (document.body ? document.body.innerText : '').replace(/\s+/g, '');
    if (text.length < 20) return true;
    return text.indexOf(key) >= 0;
  }

  /** 在左栏里找"从这个实验开始、往后所有还没完成的" */
  function buildQueue(fromText) {
    const all = listExperiments().slice().sort((a, b) => {
      const na = experimentNo(a.text); const nb = experimentNo(b.text);
      if (na && nb && na !== nb) return na - nb;
      return a.top - b.top;
    });
    let start = 0;
    if (fromText) {
      const idx = all.findIndex((it) => it.text === fromText);
      if (idx >= 0) start = idx;
      else {
        const hit = all.findIndex((it) => it.text.indexOf(String(fromText).slice(0, 6)) >= 0 ||
          String(fromText).indexOf(it.text.slice(0, 6)) >= 0);
        if (hit >= 0) start = hit;
      }
    }
    const seq = [];
    for (let i = 0; i < all.length; i++) {
      const it = all[(start + i) % all.length];
      if (!it.done) seq.push(it.text);
    }
    return { all, seq, start };
  }

  async function pipePick(st) {
    await sleep(600);
    let items = listExperiments();
    if (!items.length) {
      // 刚从别的页面 replace 过来，列表可能还没渲染完，等一等喵
      await waitFor(() => listExperiments().length > 0, 9000, 300);
      items = listExperiments();
    }
    if (!items.length) {
      pipeStatus('左栏没找到实验列表喵，先停一下喵（列表还没渲染出来？请告诉咩咩）');
      st.active = false; savePipe(st); return;
    }

    // 已经做过的实验（本次流水线内）直接跳过喵，绝不重做
    st.done = st.done || [];
    let guard = 0;
    while (st.idx < st.list.length && st.done.indexOf(st.list[st.idx]) >= 0 && guard < 60) {
      pipeStatus(`「${st.list[st.idx]}」本轮已经做过了，跳过喵`);
      st.idx += 1;
      guard += 1;
    }
    if (st.idx >= st.list.length) {
      st.active = false; st.phase = 'done'; savePipe(st);
      pipeStatus(`🎉 流水线结束喵：本轮一共处理 ${st.done.length} 个实验喵～`);
      return;
    }
    savePipe(st);

    const name = st.list[st.idx];
    const target = items.find((it) => it.text === name) ||
      items.find((it) => it.text.indexOf(String(name || '').slice(0, 8)) >= 0);

    if (!target) {
      pipeStatus('找不到第 ' + (st.idx + 1) + ' 个实验：' + name + '\n流水线停止喵');
      st.active = false; savePipe(st); return;
    }

    pipeStatus(`(${st.idx + 1}/${st.list.length}) 选中：${target.text}`);
    clickItem(target);
    await sleep(Math.max(900, cfg.pipelineWait * 0.5));

    // 已完成的实验跳过喵（单个实验强制模式除外）
    if (isCurrentDone(target) && !st.force) {
      st.skipped = st.skipped || [];
      st.skipped.push(target.text);
      pipeStatus(`「${target.text}」显示已完成，跳过喵（已跳过 ${st.skipped.length} 个）`);
      st.idx += 1;
      if (st.idx >= st.list.length) {
        st.active = false; st.phase = 'done'; savePipe(st);
        pipeStatus(`🎉 流水线结束喵：跳过 ${st.skipped.length} 个已完成实验，没有可做的了喵`);
        return;
      }
      savePipe(st);
      return pipeTick();
    }

    armPracticeCapture();                 // 提前劫持 window.open，好在实操后关掉新标签页
    if (!clickActionButton('学习')) {
      pipeStatus('没找到「学习」按钮喵，停止喵');
      st.active = false; savePipe(st); return;
    }
    st.phase = 'left-study';
    savePipe(st);
    pipeStatus('已点「学习」，等视频页加载…');
  }

  async function pipePractice(st) {
    await sleep(Math.max(600, cfg.pipelineWait * 0.3));
    armPracticeCapture();
    if (!clickActionButton('实操')) {
      pipeStatus('没找到「实操」按钮喵，跳过实操直接答题喵');
    } else {
      pipeStatus('已点「实操」，等新标签页弹出…');
    }
    await sleep(2200);

    // 弹窗被拦截的话，可选：自己补开一个（默认关，实测点击就记分喵）
    if (!practiceWin && practiceUrl && cfg.openPracticeIfBlocked) {
      const opened = openPracticeFallback();
      pipeStatus(opened
        ? '弹窗被浏览器拦了，咩咩用脚本接口补开了实操页喵'
        : '实操弹窗被浏览器拦截了喵（点击已记分，可以忽略）');
      if (opened) await sleep(1500);
    } else if (!practiceWin) {
      pipeStatus('实操已点击（弹窗被拦不影响记分喵）');
    }

    // 关掉实操弹出的那个标签页
    if (cfg.closePracticeTab) {
      const closed = closePracticeTab();
      if (closed) pipeStatus('实操标签页已关闭喵');
      else if (!practiceWin && !practiceTab) pipeStatus('实操页没有打开或已被拦，跳过关闭喵');
      else pipeStatus('实操标签页没能自动关闭（可能没有 opener），先留着喵');
    }
    await sleep(Math.max(800, cfg.pipelineWait * 0.3));

    // 不再反复校验右侧标题了喵：答完就往前走，卡住反而更糟喵
    const wantName = st.list[st.idx];
    const clickable = canClickAnswer();
    if (!clickable.ok) {
      pipeStatus(`「${wantName}」的答题按钮${clickable.reason}，判定已完成，直接下一个喵`);
      markDoneAndAdvance(st, clickable.reason);
      return;
    }
    clickEl(clickable.el);
    st.phase = 'left-answer';
    st.answerClickedAt = Date.now();
    savePipe(st);
    pipeStatus('已点「答题」，等题目加载…');
  }

  async function pipeNext(st) {
    // 记下"这个做完了"，避免页面兜圈时又被重做一遍喵
    st.done = st.done || [];
    const finished = st.list[st.idx];
    if (finished && st.done.indexOf(finished) < 0) st.done.push(finished);
    st.idx += 1;
    if (st.idx >= st.list.length) {
      st.active = false;
      st.phase = 'done';
      savePipe(st);
      pipeStatus(`🎉 流水线跑完啦喵！共处理 ${st.list.length} 个实验喵～\n（如果哪题分数低，用「缓存管理」或补充资料改进喵）`);
      return;
    }
    st.phase = 'pick';
    savePipe(st);
    await sleep(800);
    pipeTick();
  }

  const TASKLIST_URL = 'https://ec.jhsirui.com/index/taskList.html';

  /** 直接跳回实验列表（比 history.back() 可靠：视频页会自己重定向，history 里会多一条） */
  function goTaskList(delay) {
    const jump = () => {
      try { location.replace(TASKLIST_URL); } catch (e) { location.href = TASKLIST_URL; }
    };
    if (delay) setTimeout(jump, delay); else jump();
  }

  /** 视频页：等一会儿直接跳回列表 */
  function pipeHandleVideoPage() {
    const st = loadPipe();
    if (!st || !st.active || st.phase !== 'left-study') return;
    st.phase = 'backed-study';
    st.studyDoneAt = Date.now();
    st.returnAt = Date.now() + 3000;
    savePipe(st);

    setTimeout(() => {
      if (pageKind() === 'video') goTaskList();
    }, 3000);

    // 看门狗：万一还没跳走，再补一刀喵
    setTimeout(() => {
      if (pageKind() === 'video') goTaskList();
    }, 7000);
  }

  /** 答题页：答完（并提交）后回到列表继续 */
  function pipeReturnToList() {
    const st = loadPipe();
    if (!st || !st.active || st.phase !== 'left-answer') return;
    st.phase = 'backed-answer';
    savePipe(st);
    setTimeout(() => goTaskList(), 2000);
    setTimeout(() => { if (pageKind() === 'answer') goTaskList(); }, 8000);   // 看门狗
  }

  /* ============================ 7. 面板 UI ============================ */

  let panel = null;
  let statusEl = null;
  let answersEl = null;
  let runBtn = null;
  let stopBtn = null;

  function setStatus(msg) { if (statusEl) statusEl.textContent = msg; }

  /** 全局停止：答题循环 + 流水线状态 一起停喵 */
  function stopEverything(msg) {
    stopped = true;
    try {
      const st = loadPipe();
      if (st) { st.active = false; st.phase = 'stopped'; st.stoppedBy = 'user'; savePipe(st); }
    } catch (e) { /* ignore */ }
    clearPipe();
    if (runBtn) runBtn.disabled = false;
    setStatus(msg || '已全部停止喵～答题和流水线都停了喵\n（想继续就再点一次「开始答题」或「从当前实验开始连跑」）');
    console.log('[咩咩答题] 用户点了全局停止');
  }

  function buildPanel(mode) {
    injectStyleOnce();

    panel = document.createElement('div');
    panel.id = 'miao-panel';
    panel.innerHTML = `
      <div class="miao-head">
        <span>🐱</span><span class="grow">咩咩 AI 答题助手</span>
        <button id="miao-gear" title="设置">⚙</button>
        <button id="miao-min" title="收起">－</button>
      </div>
      <div id="miao-body">
        <div id="miao-status">喵～ 等你点击「开始答题」</div>
        <div class="miao-row" id="miao-main-row">
          <button id="miao-run" class="primary">开始答题</button>
          <button id="miao-stop" class="ghost">停止</button>
        </div>
        <div id="miao-pipe" style="display:none">
          <div class="miao-row">
            <button id="miao-pipe-all" class="primary">🚀 从当前实验开始连跑</button>
          </div>
          <div class="miao-row">
            <button id="miao-pipe-run" class="ghost">只跑当前这一个</button>
            <button id="miao-pipe-stop" class="ghost">停止</button>
          </div>
          <div class="miao-row">
            <button id="miao-pipe-probe" class="ghost">🔍 探测列表结构</button>
          </div>
          <div class="chk"><input id="miao-pipe-auto" type="checkbox"><span>答题完成后自动提交</span></div>
        </div>
        <div class="miao-row">
          <button id="miao-cache" class="ghost">📚 缓存管理（搜索 / 改答案 / 导入导出）</button>
        </div>
        <div class="miao-row">
          <button id="miao-import-page" class="ghost">📥 抓取本页答案入库</button>
        </div>
        <div class="miao-row">
          <button id="miao-dump" class="ghost">探测题目结构</button>
          <button id="miao-clear" class="ghost">清缓存</button>
        </div>
        <div id="miao-answers"></div>
        <div id="miao-set">
          <label>DeepSeek API Key</label>
          <input id="miao-key" type="password" placeholder="sk-xxxxxxxx">
          <label>接口地址（中转站改这里，要带 /chat/completions）</label>
          <input id="miao-endpoint" type="text">
          <label>模型（deepseek-flash 便宜 / deepseek-v4-pro 更准）</label>
          <input id="miao-model" type="text" placeholder="deepseek-flash">
          <button id="miao-models" class="mini">拉取可用模型列表</button>
          <div id="miao-model-list"></div>
          <div class="chk"><input id="miao-thinking" type="checkbox"><span>思考模式（先内部推理再作答，更准、稍慢）</span></div>
          <label>思考强度（reasoning_effort）</label>
          <select id="miao-effort">
            <option value="low">low — 快、省 token</option>
            <option value="high">high — 默认，推荐</option>
            <option value="max">max — 最准、最慢</option>
          </select>
          <label>课程补充资料（可选：把课本/课件要点贴这里，命中率会明显提高）</label>
          <textarea id="miao-extra" rows="3" placeholder="例：市场规模的常用指标是……；反爬虫机制包括……"></textarea>
          <div class="chk"><input id="miao-selfcheck" type="checkbox"><span>双通道自检（打乱选项再答一次，有分歧再仲裁；更准但更慢、token×2~3）</span></div>
          <div class="chk"><input id="miao-autosubmit" type="checkbox"><span>答完自动提交（答错也照交，慎用喵）</span></div>
          <div class="chk"><input id="miao-opentab" type="checkbox"><span>弹窗被拦时补开实操页（实测点击就记分，一般不用开）</span></div>
          <div class="chk"><input id="miao-autorun" type="checkbox"><span>打开答题页自动开始</span></div>
          <div class="chk"><input id="miao-usecache" type="checkbox"><span>使用答案缓存（同类题不重复花 token）</span></div>
        </div>
      </div>
    `;
    document.body.appendChild(panel);

    statusEl = panel.querySelector('#miao-status');
    answersEl = panel.querySelector('#miao-answers');
    runBtn = panel.querySelector('#miao-run');
    stopBtn = panel.querySelector('#miao-stop');

    // 位置回填
    if (cfg.panelPos && typeof cfg.panelPos.left === 'number') {
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      panel.style.left = cfg.panelPos.left + 'px';
      panel.style.top = cfg.panelPos.top + 'px';
    }

    // 回填配置
    panel.querySelector('#miao-key').value = cfg.apiKey || '';
    panel.querySelector('#miao-endpoint').value = cfg.endpoint;
    panel.querySelector('#miao-model').value = cfg.model;
    panel.querySelector('#miao-autorun').checked = !!cfg.autoRun;
    panel.querySelector('#miao-usecache').checked = !!cfg.useCache;
    panel.querySelector('#miao-selfcheck').checked = !!cfg.selfCheck;
    panel.querySelector('#miao-extra').value = cfg.customPrompt || '';
    panel.querySelector('#miao-thinking').checked = !!cfg.thinking;
    panel.querySelector('#miao-effort').value = cfg.effort || 'high';
    panel.querySelector('#miao-autosubmit').checked = !!cfg.autoSubmit;
    panel.querySelector('#miao-opentab').checked = !!cfg.openPracticeIfBlocked;

    panel.querySelector('#miao-gear').onclick = () => {
      const el = panel.querySelector('#miao-set');
      el.style.display = el.style.display === 'block' ? 'none' : 'block';
    };
    panel.querySelector('#miao-min').onclick = () => panel.classList.toggle('miao-min');

    panel.querySelector('#miao-key').onchange = (e) => { cfg.apiKey = e.target.value.trim(); saveCfg(); };
    panel.querySelector('#miao-endpoint').onchange = (e) => {
      cfg.endpoint = e.target.value.trim() || DEFAULTS.endpoint; saveCfg();
    };
    panel.querySelector('#miao-model').onchange = (e) => {
      cfg.model = e.target.value.trim() || DEFAULTS.model; saveCfg();
    };
    panel.querySelector('#miao-autorun').onchange = (e) => { cfg.autoRun = e.target.checked; saveCfg(); };
    panel.querySelector('#miao-usecache').onchange = (e) => { cfg.useCache = e.target.checked; saveCfg(); };
    panel.querySelector('#miao-selfcheck').onchange = (e) => { cfg.selfCheck = e.target.checked; saveCfg(); };
    panel.querySelector('#miao-extra').onchange = (e) => { cfg.customPrompt = e.target.value; saveCfg(); };
    panel.querySelector('#miao-thinking').onchange = (e) => { cfg.thinking = e.target.checked; saveCfg(); };
    panel.querySelector('#miao-autosubmit').onchange = (e) => {
      cfg.autoSubmit = e.target.checked;
      saveCfg();
      const p = panel.querySelector('#miao-pipe-auto');
      if (p) p.checked = e.target.checked;
    };
    panel.querySelector('#miao-effort').onchange = (e) => { cfg.effort = e.target.value; saveCfg(); };
    panel.querySelector('#miao-opentab').onchange = (e) => { cfg.openPracticeIfBlocked = e.target.checked; saveCfg(); };
    panel.querySelector('#miao-models').onclick = () => loadModelList();

    runBtn.onclick = () => runAll(false);
    if (mode === 'answers') {
      runBtn.disabled = true;
      runBtn.textContent = '本页不能答题';
      runBtn.title = '本页没有可勾选的选项喵，用「抓取本页答案入库」吧';
    }
    if (mode === 'list') {
      // 列表页只留流水线自己的按钮，别再出现第二个「停止」喵
      const mainRow = panel.querySelector('#miao-main-row');
      if (mainRow) mainRow.style.display = 'none';
      const pipeBox0 = panel.querySelector('#miao-pipe');
      pipeBox0.style.display = 'block';
      panel.querySelector('#miao-pipe-auto').checked = !!cfg.autoSubmit;
      panel.querySelector('#miao-pipe-auto').onchange = (e) => {
        cfg.autoSubmit = e.target.checked;
        saveCfg();
        const s = panel.querySelector('#miao-autosubmit');
        if (s) s.checked = e.target.checked;
      };
      panel.querySelector('#miao-pipe-run').onclick = () => {
        const cur = currentExperiment();
        if (!cur) { setStatus('没认出当前实验喵，先在左边点一下某个实验喵'); return; }
        pipeStart([cur.text], 0, true);   // 单个实验：就算显示已完成也照跑
      };
      panel.querySelector('#miao-pipe-all').onclick = () => {
        const cur = currentExperiment();
        const built = buildQueue(cur ? cur.text : null);
        if (!built.all.length) { setStatus('左栏没识别出实验列表喵'); return; }
        if (!built.seq.length) { setStatus('没有未完成的实验喵～'); return; }

        const msg = `从「${cur ? cur.text : built.all[0].text}」开始，依次跑 ${built.seq.length} 个未完成实验吗喵？\n` +
          `每个：学习 → 实操 → 答题${cfg.autoSubmit ? ' → 提交' : ''}\n` +
          `（左栏标 learned 的已完成实验会自动跳过喵）`;
        if (!confirm(msg)) return;
        pipeStart(built.seq, 0);
      };
      panel.querySelector('#miao-pipe-stop').onclick = () => stopEverything('流水线已停止喵～\n（已在答题页勾选的选项会保留，想继续就再点一次「从当前实验开始连跑」）');
      panel.querySelector('#miao-pipe-probe').onclick = dumpListStructure;
    }
    if (mode === 'video') {
      // 视频学习页：这里没有题目，但要让主人知道脚本还活着喵
      runBtn.textContent = '返回实验列表';
      runBtn.disabled = false;
      runBtn.onclick = () => goTaskList();
      stopBtn.textContent = '留在本页';
      stopBtn.onclick = () => setStatus('好，主人慢慢看喵～看完点「返回实验列表」喵');
      panel.querySelector('#miao-cache').style.display = 'none';
      panel.querySelector('#miao-import-page').style.display = 'none';
      panel.querySelector('#miao-dump').style.display = 'none';
      panel.querySelector('#miao-clear').style.display = 'none';
    }
    // 全局停止：答题 + 流水线一起停喵（视频页那个按钮是「留在本页」，不覆盖）
    if (mode !== 'video') {
      stopBtn.onclick = () => stopEverything();
    }
    panel.querySelector('#miao-clear').onclick = () => { safeSave(CACHE_KEY, {}); setStatus('答案缓存已清空喵～'); };
    panel.querySelector('#miao-dump').onclick = dumpStructure;
    panel.querySelector('#miao-cache').onclick = openCacheManager;
    panel.querySelector('#miao-import-page').onclick = () => {
      const r = importFromCurrentPage();
      if (r.needPage) {
        setStatus('这个页面没找到「正确答案」喵～\n请在错题解析 / 课程题库 / 已提交试卷这类有答案的页面点这个按钮喵');
        return;
      }
      setStatus(`已从本页抓取 ${r.parsed} 道题：新增 ${r.added} 条，更新 ${r.updated} 条喵～\n以后这些题会直接读缓存，不再花 token 喵`);
    };

    makeDraggable();
  }

  /** 点「拉取可用模型列表」：显示接口返回的模型，点一下就切换 */
  async function loadModelList() {
    if (!panel) return;
    const box = panel.querySelector('#miao-model-list');
    const btn = panel.querySelector('#miao-models');
    btn.disabled = true;
    btn.textContent = '拉取中…';
    box.textContent = '';
    try {
      const list = await fetchModels();
      if (!list.length) { box.textContent = '（接口没有返回模型）'; return; }
      const chips = document.createElement('div');
      chips.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px';
      list.forEach((m) => {
        const chip = document.createElement('span');
        chip.className = 'chip' + (m.id === cfg.model ? ' active' : '');
        chip.textContent = m.id;
        chip.title = (m.name || '') +
          (m.ctx ? `｜上下文 ${Math.round(m.ctx / 1000)}K` : '') +
          (m.efforts ? `｜effort: ${m.efforts.join('/')}` : '');
        chip.onclick = () => {
          cfg.model = m.id;
          saveCfg();
          panel.querySelector('#miao-model').value = m.id;
          chips.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
          chip.classList.add('active');
          setStatus('已切换模型：' + m.id + (m.name ? `（${m.name}）` : ''));
        };
        chips.appendChild(chip);
      });
      box.appendChild(chips);
    } catch (e) {
      box.textContent = '拉取失败：' + (e && e.message ? e.message : e);
    } finally {
      btn.disabled = false;
      btn.textContent = '拉取可用模型列表';
    }
  }

  function makeDraggable() {
    const head = panel.querySelector('.miao-head');
    let dragging = false, sx = 0, sy = 0, sl = 0, st = 0;

    const onMove = (e) => {
      if (!dragging) return;
      panel.style.left = Math.max(0, sl + e.clientX - sx) + 'px';
      panel.style.top = Math.max(0, st + e.clientY - sy) + 'px';
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      const r = panel.getBoundingClientRect();
      cfg.panelPos = { left: Math.round(r.left), top: Math.round(r.top) };
      saveCfg();
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };

    head.addEventListener('mousedown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      dragging = true;
      const r = panel.getBoundingClientRect();
      sx = e.clientX; sy = e.clientY; sl = r.left; st = r.top;
      panel.style.right = 'auto'; panel.style.bottom = 'auto';
      panel.style.left = sl + 'px'; panel.style.top = st + 'px';
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      e.preventDefault();
    });
  }

  function addAnswerRow(q, letters, ok, reason) {
    const div = document.createElement('div');
    div.className = 'ans';
    const b = document.createElement('b');
    const typeName = q.type === 'multi' ? '多选' : q.type === 'judge' ? '判断' : q.type === 'other' ? '其他' : '单选';
    b.textContent = `${q.index}. ${letters}${ok ? '' : ' ⚠'}`;
    const span = document.createElement('span');
    span.textContent = `[${typeName}] ` + q.stem.slice(0, 46) +
      (reason ? `　—　${reason}` : '');
    div.appendChild(b);
    div.appendChild(span);
    div.title = q.stem + (reason ? '\n\n依据：' + reason : '');
    answersEl.appendChild(div);
  }

  /* ============================ 8. 主流程 ============================ */

  let running = false;
  let stopped = false;

  async function runAll(isAuto) {
    if (running) return;
    running = true;
    stopped = false;
    runBtn.disabled = true;
    answersEl.innerHTML = '';

    try {
      setStatus('正在扫描题目…');
      await sleep(200);
      const qs = extractQuestions();

      if (!qs.length) {
        setStatus('没找到题目喵 😿\n确认已经进入答题页；如果确实是答题页，点「探测题目结构」把结果发给咩咩');
        const st0 = loadPipe();
        if (st0 && st0.active && st0.phase === 'left-answer') pipeReturnToList();
        return;
      }

      // 漏题提醒
      const est = estimateQuestionCount();
      const maybeMiss = est - qs.length >= 2;

      setStatus(`找到 ${qs.length} 道题${maybeMiss ? `（页面控件数量看起来像 ${est} 道，可能漏识别）` : ''}，正在问 AI 喵…`);
      qs.forEach((q) => {
        q.blockEl.classList.add('miao-hint');
        setTimeout(() => q.blockEl.classList.remove('miao-hint'), 2500);
      });

      // 查缓存
      let cache = loadCache();
      const needAI = [];
      const resolved = {};
      const reasons = {};
      qs.forEach((q) => {
        const hit = cfg.useCache ? lookupCache(cache, q) : null;
        if (hit) { resolved[q.index] = hit; reasons[q.index] = '缓存命中'; }
        else needAI.push(q);
      });

      if (needAI.length) {
        setStatus(`找到 ${qs.length} 道题，其中 ${needAI.length} 道要问 AI（${cfg.model}）…`);
        const res = await askAI(needAI, (msg) => setStatus(msg));
        needAI.forEach((q) => {
          const a = res.answers[q.index];
          if (a) {
            resolved[q.index] = a;
            if (res.reasons[q.index]) reasons[q.index] = res.reasons[q.index];
            if (cfg.useCache) cache = cacheSet(cache, q.key, a, q);
          }
        });
        if (cfg.useCache) saveCache(cache);
      } else {
        setStatus('全部命中缓存喵～ 这次不花 token');
      }

      // 勾选
      let fail = 0;
      let skipped = 0;
      for (const q of qs) {
        if (stopped) { setStatus('已停止喵（已勾选的部分保留）'); return; }
        if (q.type === 'other') {
          skipped++;
          addAnswerRow(q, '手动', false, '非选择题');
          continue;
        }
        const a = resolved[q.index];
        if (!a) {
          fail++;
          addAnswerRow(q, '（AI 没给答案）', false, '');
          continue;
        }
        const ok = await applyAnswer(q, a);
        if (!ok) fail++;
        addAnswerRow(q, a, ok, reasons[q.index] || '');
        await sleep(cfg.clickDelay);
      }

      const pipeNow = loadPipe();
      const inPipeline = !!(pipeNow && pipeNow.active && pipeNow.phase === 'left-answer');
      const shouldSubmit = cfg.autoSubmit || inPipeline;   // 流水线里必须提交，否则下一题会重新问 AI喵

      const lines = [
        `${isAuto ? '自动' : '手动'}答题完成：${qs.length} 道题`,
        fail ? `⚠️ ${fail} 道题没勾上，可能需要手动点一下（把「探测题目结构」结果发给咩咩）` : '✅ 全部勾选完成',
        skipped ? `（${skipped} 道非选择题已跳过，请手动作答）` : '',
        maybeMiss ? `🔍 疑似漏题：控件数≈${est} 道，只识别到 ${qs.length} 道` : '',
        shouldSubmit ? '' : '检查一遍再自己点「提交任务」喵～',
      ].filter(Boolean);
      setStatus(lines.join('\n'));

      // ---- 自动提交 ----
      if (shouldSubmit && !stopped) {
        if (fail > 0 || skipped > 0) {
          setStatus(lines.join('\n') + '\n\n⚠️ 有题目没勾上，为安全起见不自动提交喵');
        } else {
          setStatus(lines.join('\n') + '\n\n正在点「提交任务」…');
          try {
            await submitAnswers();
            setStatus(lines.join('\n') + '\n\n✅ 已自动提交喵～');
          } catch (e) {
            setStatus(lines.join('\n') + '\n\n⚠️ 自动提交失败：' + (e && e.message ? e.message : e));
          }
        }
      }

      // ---- 流水线：回到列表，继续下一个实验 ----
      const pipe = loadPipe();
      if (pipe && pipe.active && pipe.phase === 'left-answer') {
        pipeReturnToList();
      }
    } catch (err) {
      setStatus('出错啦喵：' + (err && err.message ? err.message : String(err)));
      console.error('[咩咩答题]', err);
      const st1 = loadPipe();
      if (st1 && st1.active && st1.phase === 'left-answer') {
        // 出错也回到列表，免得流水线卡死喵
        setTimeout(() => pipeReturnToList(), 1500);
      }
    } finally {
      running = false;
      if (runBtn) runBtn.disabled = false;
    }
  }

  /** 调试：把识别到的题目结构打印出来（可复制发给咩咩） */
  function dumpStructure() {
    const qs = extractQuestions();
    const brief = qs.map((q) => ({
      序号: q.index,
      题型: q.type,
      题干: q.stem,
      选项: q.options.map((o) => o.letter + '.' + o.text),
      字母序列: q.letters,
      输入数: q.inputs.length,
      输入类型: q.inputs.map((i) => i.type),
    }));
    console.log('%c[咩咩答题] 结构探测', 'color:#e0508b;font-weight:bold', brief);

    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483001;' +
      'width:min(760px,92vw);max-height:80vh;background:#fff;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.3);' +
      'padding:16px;display:flex;flex-direction:column;gap:10px;font:12px/1.5 monospace;color:#333';
    const title = document.createElement('div');
    title.style.cssText = 'font:600 14px system-ui;color:#c2467a';
    title.textContent = `🐱 识别到 ${qs.length} 道题（全选复制这段发给咩咩）`;
    const ta = document.createElement('textarea');
    ta.readOnly = true;
    ta.style.cssText = 'flex:1;min-height:340px;border:1px solid #eee;border-radius:8px;padding:8px;resize:vertical';
    ta.value = JSON.stringify(brief, null, 2);
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const copy = document.createElement('button');
    copy.textContent = '复制';
    copy.style.cssText = 'border:0;border-radius:8px;padding:6px 14px;background:#ffd2e3;color:#c2467a;cursor:pointer';
    const close = document.createElement('button');
    close.textContent = '关闭';
    close.style.cssText = 'border:0;border-radius:8px;padding:6px 14px;background:#eee;color:#555;cursor:pointer';
    bar.appendChild(copy); bar.appendChild(close);
    box.appendChild(title); box.appendChild(ta); box.appendChild(bar);
    document.body.appendChild(box);

    copy.onclick = () => {
      ta.select();
      try { document.execCommand('copy'); } catch (e) { /* ignore */ }
      copy.textContent = '已复制 ✓';
    };
    close.onclick = () => box.remove();
  }

  /** 通用「复制用」弹窗 */
  function showCopyModal(title, text) {
    const old = document.getElementById('miao-copy-modal');
    if (old) old.remove();

    const box = document.createElement('div');
    box.id = 'miao-copy-modal';
    box.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483001;' +
      'width:min(780px,94vw);max-height:82vh;background:#fff;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.3);' +
      'padding:16px;display:flex;flex-direction:column;gap:10px;font:12px/1.5 monospace;color:#333';

    const h = document.createElement('div');
    h.style.cssText = 'font:600 14px system-ui;color:#c2467a';
    h.textContent = '🐱 ' + title;

    const ta = document.createElement('textarea');
    ta.readOnly = true;
    ta.style.cssText = 'flex:1;min-height:340px;border:1px solid #eee;border-radius:8px;padding:8px;resize:vertical';
    ta.value = text;

    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const copy = document.createElement('button');
    copy.textContent = '全选并复制';
    copy.style.cssText = 'border:0;border-radius:8px;padding:6px 14px;background:#ffd2e3;color:#c2467a;cursor:pointer';
    const close = document.createElement('button');
    close.textContent = '关闭';
    close.style.cssText = 'border:0;border-radius:8px;padding:6px 14px;background:#eee;color:#555;cursor:pointer';
    bar.appendChild(copy);
    bar.appendChild(close);

    box.appendChild(h); box.appendChild(ta); box.appendChild(bar);
    document.body.appendChild(box);

    copy.onclick = () => {
      ta.select();
      try { document.execCommand('copy'); } catch (e) { /* ignore */ }
      copy.textContent = '已复制 ✓';
    };
    close.onclick = () => box.remove();
  }

  /** 探测：实验列表页的真实结构，方便改成精确选择器 */
  function dumpListStructure() {
    const rows = [];
    document.querySelectorAll('div,li,a,span,p,td').forEach((el) => {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t.length < 4 || t.length > 60) return;
      if (!/实验|实训项目/.test(t)) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      rows.push({
        标签: el.tagName,
        class: String(el.className || '').slice(0, 90),
        id: el.id || '',
        文字: t.slice(0, 44),
        x: Math.round(r.left), y: Math.round(r.top),
        w: Math.round(r.width), h: Math.round(r.height),
      });
    });

    const btns = [];
    document.querySelectorAll('a,button,div,span,i').forEach((el) => {
      const t = (el.textContent || '').replace(/\s+/g, '').trim();
      if (!/^(学习|实操|答题)[✓✔√]?$/.test(t)) return;
      btns.push({
        标签: el.tagName,
        class: String(el.className || '').slice(0, 90),
        文字: t,
        html: el.outerHTML.slice(0, 260),
      });
    });

    const statusTexts = [];
    document.querySelectorAll('span,div,em,i,p').forEach((el) => {
      const t = (el.textContent || '').replace(/\s+/g, '').trim();
      if (t.length > 24) return;
      if (!/当前状态|已完成|未完成|进行中/.test(t)) return;
      statusTexts.push({ 标签: el.tagName, class: String(el.className || '').slice(0, 70), 文字: t });
    });

    showCopyModal('实验列表结构（全选复制发给咩咩）', JSON.stringify({
      url: location.href,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      识别到的条目: listExperiments().map((x) => x.text),
      候选DOM: rows.slice(0, 40),
      按钮: btns,
      状态文字: statusTexts.slice(0, 12),
    }, null, 2));
  }

  /* ============================ 9. 启动 ============================ */

  /**
   * 判断当前页面的类型：
   *  'answer'  —— 能勾选的答题页（有 radio / checkbox + 题型标记）
   *  'answers' —— 有「正确答案」的页面（错题解析 / 课程题库 / 已提交试卷），用来抓答案入库
   *  null      —— 其它页面
   */
  function detectPageMode() {
    const kind = pageKind();
    if (kind === 'list') return 'list';

    const inputCount = visibleInputs(document).length;
    const text = document.body ? document.body.innerText.slice(0, 40000) : '';
    const hasType = TYPE_RE.test(text);
    const hasAnswerKey = /(正确答案|参考答案|标准答案)\s*[:：]/.test(text);

    if (inputCount >= 2 && hasType) return 'answer';
    if (kind === 'answers' && hasAnswerKey) return 'answers';
    if (hasAnswerKey) return 'answers';
    if (kind === 'answer' && inputCount >= 2) return 'answer';
    if (kind === 'video') return 'video';        // 视频学习页也挂面板，方便看进度/自动返回
    return null;
  }

  function isAnswerPage() { return detectPageMode() === 'answer'; }

  function init() {
    try {
      const mode = detectPageMode();
      if (!mode) return;
      if (document.getElementById('miao-panel')) return;
      if (!document.body) return;
      buildPanel(mode);
      if (mode === 'answers') {
        const stA = loadPipe();
        if (stA && stA.active && stA.phase === 'left-answer') {
          // 提交后平台会跳到成绩/错题页，这里当成"答题结束"，回列表继续喵
          stA.phase = 'backed-answer';
          stA.retry = 0;
          savePipe(stA);
          setStatus('流水线：本页是答题结果页，2 秒后回实验列表继续喵…');
          setTimeout(() => goTaskList(), 2000);
          return;
        }
        setStatus('本页有「正确答案」喵～\n点「📥 抓取本页答案入库」就能把答案抄进缓存喵\n（本页没有可勾选控件，所以「开始答题」用不了喵）');
        return;
      }
      if (mode === 'list') {
        const stL = loadPipe();

        // ① 从答题页/视频页回来时，可能还挂着"已离开"的状态，这里兜底纠正喵
        if (stL && stL.active && stL.phase === 'left-study') {
          stL.phase = 'backed-study';
          savePipe(stL);
          setStatus('流水线：回到列表了，继续实操喵…');
          setTimeout(() => { try { pipeTick(); } catch (e) { console.error(e); } }, 1200);
          return;
        }
        if (stL && stL.active && stL.phase === 'left-answer') {
          const sinceClick = Date.now() - (stL.answerClickedAt || 0);
          if (stL.answerClickedAt && sinceClick < 7000) {
            // 刚点完，可能还在跳转，给它一点时间喵
            setStatus('流水线：正在等答题页跳转喵…');
            setTimeout(() => {
              const s = loadPipe();
              if (s && s.active && s.phase === 'left-answer') {
                markDoneAndAdvance(s, '答题页没跳过去');
              }
            }, 6000);
            return;
          }
          // 不是刚点的 = 已经答完回来了，直接下一个喵
          markDoneAndAdvance(stL, '答题已完成');
          return;
        }

        setStatus('这里是实验列表喵～\n点「🚀 从当前实验开始连跑」就会自动一个个往下做喵');
        setTimeout(() => { try { pipeTick(); } catch (e) { console.error(e); } }, 1200);
        return;
      }

      if (mode === 'video') {
        const st = loadPipe();
        if (st && st.active && st.phase === 'backed-study') {
          let left = Math.max(1, Math.round(((st.returnAt || 0) - Date.now()) / 1000)) || 3;
          setStatus(`流水线：正在"学习"喵，${left} 秒后自动返回列表…`);
          const timer = setInterval(() => {
            left -= 1;
            if (left > 0) {
              setStatus(`流水线：正在"学习"喵，${left} 秒后自动返回列表…`);
            } else {
              clearInterval(timer);
              setStatus('返回中…');
            }
          }, 1000);
          return;
        }
        setStatus('这里是视频学习页喵～\n看完点「返回实验列表」，想继续看就点「留在本页」喵');
        return;
      }

      // 流水线到达答题页：不管 autoRun 有没有开，都要答喵
      const pipeNow = loadPipe();
      const pipeAnswer = !!(pipeNow && pipeNow.active && pipeNow.phase === 'left-answer');
      if (pipeAnswer) {
        const h = parseAnswerHeader();
        const want = pipeNow.list[pipeNow.idx];
        const wantNo = want ? experimentNo(want) : 0;

        // ① 这题已经答过了 → 不再作答，直接跳过喵
        if (h.answered >= 1 || h.left === 0) {
          pipeNow.done = pipeNow.done || [];
          if (want && pipeNow.done.indexOf(want) < 0) pipeNow.done.push(want);
          pipeNow.idx += 1;
          pipeNow.phase = 'pick';
          pipeNow.answerMismatch = 0;
          savePipe(pipeNow);
          setStatus(`「${want || h.name}」已答题 ${h.answered || 1} 次` +
            (h.best != null ? `（最高 ${h.best} 分）` : '') + '，跳过喵…');
          setTimeout(() => goTaskList(), 1500);
          return;
        }

        // ② 平台自动跳到下面某个实验了 → 把队列指针同步过去，接着答喵
        if (h.no && wantNo && h.no !== wantNo) {
          const idx = pipeNow.list.findIndex((x) => experimentNo(x) === h.no);
          if (idx < 0) {
            pipeNow.active = false;
            savePipe(pipeNow);
            setStatus(`流水线：当前答题页是「${h.name}」，不在本轮队列里，已停止喵`);
            return;
          }
          pipeNow.idx = idx;
          pipeNow.retry = 0;
          pipeNow.answerMismatch = 0;
          savePipe(pipeNow);
          setStatus(`平台自动跳到「${pipeNow.list[idx]}」喵，已同步，继续作答喵…`);
        } else {
          pipeNow.answerMismatch = 0;
          savePipe(pipeNow);
          setStatus('流水线：正在作答本页喵…');
        }
      }
      if (cfg.autoRun || pipeAnswer) {
        setTimeout(() => {
          if (stopped) return;                    // 刚点过停止，就别再自动开跑了喵
          if (!running && extractQuestions().length) runAll(true);
        }, pipeAnswer ? 1600 : 1500);
      }
    } catch (e) {
      console.error('[咩咩答题] 初始化失败', e);
    }
  }

  /** 实操弹出的 dssj 页面：确认是从实训平台点开的，就自己关掉 */
  function handlePracticeTab() {
    if (!cfg.closePracticeTab) return;
    const fromSite = /jhsirui\.com/i.test(document.referrer || '');
    let openedByScript = false;
    try { openedByScript = !!window.opener; } catch (e) { openedByScript = false; }
    if (!fromSite && !openedByScript) return;
    setTimeout(() => {
      try { window.close(); } catch (e) { /* ignore */ }
      // 如果 400ms 后还活着，说明浏览器不允许脚本关这个标签页，给个提示
      setTimeout(() => {
        const tip = document.createElement('div');
        tip.textContent = '🐱 实操已完成，可以关掉本页喵（浏览器不让脚本直接关）';
        tip.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;' +
          'background:#ff6fa3;color:#fff;padding:8px 16px;border-radius:10px;font:600 13px system-ui;' +
          'box-shadow:0 8px 24px rgba(255,111,163,.4)';
        if (document.body) document.body.appendChild(tip);
      }, 400);
    }, 1200);
  }

  function boot() {
    if (/dssj\.jhsirui\.com/i.test(location.hostname)) {
      handlePracticeTab();
      return;
    }

    // 从「学习」跳到视频页 → 等一会儿自动后退
    if (pageKind() === 'video') pipeHandleVideoPage();

    setTimeout(init, 600);
    // SPA 换页 / 页面重渲染后自愈
    let lastUrl = location.href;
    setInterval(() => {
      const changed = location.href !== lastUrl;
      if (changed) {
        lastUrl = location.href;
        const old = document.getElementById('miao-panel');
        if (old) old.remove();
        panel = null; statusEl = null; answersEl = null;
        setTimeout(init, 800);
        return;
      }
      if (!document.getElementById('miao-panel') && detectPageMode()) {
        panel = null;
        init();
      }
    }, 1500);
  }

  // 测试钩子：单元测试页面会先设置 window.__MIAO_TEST__ 再加载本脚本
  if (typeof window !== 'undefined' && window.__MIAO_TEST__) {
    window.__miaoDebug = {
      extractQuestions, parseAIJson, isAnswerPage, applyAnswer,
      normCacheEntry, parseImportText, buildExportText, cacheSet, cacheGet, hash,
      openCacheManager, closeCacheManager,
      parseAnswersFromPage, importFromCurrentPage, normalizeStemKey, lookupCache, detectPageMode,
      pageKind, listExperiments, findByText, loadPipe, savePipe, clearPipe,
      experimentNo, buildQueue, parseAnswerHeader,
    };
    return;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
