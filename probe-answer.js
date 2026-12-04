// 探测「答题页 testDetail.html」结构（配合 cdp-dump.mjs 使用）
const out = { url: location.href };

const inputs = [...document.querySelectorAll('input[type=radio],input[type=checkbox]')];
out.inputCount = inputs.length;
out.visibleInputCount = inputs.filter((i) => i.getClientRects().length).length;

// 每个 input 的 name / class / 外层结构
out.inputSamples = inputs.slice(0, 8).map((i) => {
  const box = i.closest('label') || i.parentElement;
  return {
    type: i.type,
    name: i.name,
    value: i.value,
    checked: i.checked,
    inputCls: String(i.className || ''),
    boxTag: box ? box.tagName : '',
    boxCls: box ? String(box.className || '') : '',
    boxHtml: box ? box.outerHTML.slice(0, 260) : '',
  };
});

// 找题块：含有 2 个以上 input 的最外层容器
const blocks = [];
inputs.forEach((i) => {
  let cur = i.parentElement;
  let best = null;
  while (cur && cur !== document.body) {
    const n = cur.querySelectorAll('input[type=radio],input[type=checkbox]').length;
    if (n > 8) break;
    if (n >= 2) best = cur;
    cur = cur.parentElement;
  }
  if (best && !blocks.includes(best)) blocks.push(best);
});
out.blockCount = blocks.length;
out.blocks = blocks.slice(0, 2).map((b) => ({
  tag: b.tagName,
  cls: String(b.className || ''),
  html: b.outerHTML.slice(0, 1200),
}));

// 提交按钮
const submit = [];
document.querySelectorAll('a,button,div,span').forEach((el) => {
  const t = (el.textContent || '').replace(/\s+/g, '').trim();
  if (!/^(提交任务|提交试卷|交卷|提交)$/.test(t)) return;
  submit.push({ tag: el.tagName, cls: String(el.className || ''), html: el.outerHTML.slice(0, 320) });
});
out.submitButtons = submit.slice(0, 5);

return out;
