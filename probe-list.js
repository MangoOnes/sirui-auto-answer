// 探测「实训任务列表页」结构（配合 cdp-dump.mjs 使用）
const out = { url: location.href };

const experiments = [];
document.querySelectorAll('li,a,div,span,p').forEach((el) => {
  const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (!/^实验[一二三四五六七八九十百零\d]+\s*\S/.test(t)) return;
  if (t.length > 42) return;
  const r = el.getBoundingClientRect();
  if (r.width < 50 || r.height < 8) return;
  experiments.push({
    tag: el.tagName,
    cls: String(el.className || ''),
    id: el.id || '',
    text: t.slice(0, 34),
    w: Math.round(r.width),
    h: Math.round(r.height),
    left: Math.round(r.left),
    html: el.outerHTML.slice(0, 260),
  });
});
out.experimentCount = experiments.length;
out.experiments = experiments.slice(0, 12);

const buttons = [];
document.querySelectorAll('a,button,div,span').forEach((el) => {
  const t = (el.textContent || '').replace(/\s+/g, '').trim();
  if (!/^(学习|实操|答题)[✓✔√]?$/.test(t)) return;
  const r = el.getBoundingClientRect();
  buttons.push({
    tag: el.tagName,
    cls: String(el.className || ''),
    text: t,
    left: Math.round(r.left),
    top: Math.round(r.top),
    html: el.outerHTML.slice(0, 320),
  });
});
out.buttons = buttons;

const status = [];
document.querySelectorAll('span,div,em,i,p').forEach((el) => {
  const t = (el.textContent || '').replace(/\s+/g, '').trim();
  if (t.length <= 16 && /^当前状态/.test(t)) {
    status.push({ tag: el.tagName, cls: String(el.className || ''), text: t });
  }
});
out.statusTexts = status.slice(0, 6);

const done = [];
document.querySelectorAll('span,div,em,i,p').forEach((el) => {
  const t = (el.textContent || '').replace(/\s+/g, '').trim();
  if (t.length <= 8 && /[✓✔√]/.test(t)) {
    done.push({ tag: el.tagName, cls: String(el.className || ''), text: t });
  }
});
out.checkMarks = done.slice(0, 8);

return out;
