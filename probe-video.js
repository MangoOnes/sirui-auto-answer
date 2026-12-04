// 探测「视频学习页 other.html」结构（配合 cdp-dump.mjs 使用）
const out = { url: location.href, referrer: document.referrer };

out.title = document.title;

// 视频元素
const videos = [...document.querySelectorAll('video')].map((v) => ({
  src: (v.currentSrc || v.src || '').slice(0, 120),
  duration: v.duration,
  paused: v.paused,
  w: Math.round(v.getBoundingClientRect().width),
}));
out.videos = videos;

// 返回类按钮
const backs = [];
document.querySelectorAll('a,button,div,span,i').forEach((el) => {
  const t = (el.textContent || '').replace(/\s+/g, '').trim();
  if (!/^(返回|后退|返回列表|上一页|返回上一页|退出)$/.test(t)) return;
  const r = el.getBoundingClientRect();
  backs.push({
    tag: el.tagName,
    cls: String(el.className || ''),
    text: t,
    left: Math.round(r.left),
    top: Math.round(r.top),
    html: el.outerHTML.slice(0, 260),
  });
});
out.backButtons = backs.slice(0, 8);

// 左侧目录里的项目
const items = [];
document.querySelectorAll('li,div,span,a').forEach((el) => {
  const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (!/^实训项目\s*\d+/.test(t)) return;
  if (t.length > 40) return;
  const r = el.getBoundingClientRect();
  if (r.width < 50) return;
  items.push({ tag: el.tagName, cls: String(el.className || ''), text: t.slice(0, 34), html: el.outerHTML.slice(0, 220) });
});
out.projectItems = items.slice(0, 8);

return out;
