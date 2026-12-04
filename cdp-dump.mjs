// 用 Chrome 调试端口(CDP) 读取网页结构，不需要任何第三方依赖
// 用法：
//   1) 先双击 启动调试Chrome.bat（Chrome 会用 9222 端口带调试模式启动）
//   2) node cdp-dump.mjs <URL包含的关键字> <要执行的JS文件>
//   例：node cdp-dump.mjs taskList probe-list.js
// 说明：脚本会把页面里执行结果以 JSON 打印出来

import fs from 'node:fs';

const PORT = process.env.CDP_PORT || 9222;
const needle = process.argv[2] || '';
const exprFile = process.argv[3];

if (!exprFile) {
  console.error('用法: node cdp-dump.mjs <URL关键字> <JS文件>');
  process.exit(1);
}

const code = fs.readFileSync(exprFile, 'utf8');

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const tabs = list.filter((t) => t.type === 'page');
  const tab = needle ? tabs.find((t) => t.url.includes(needle)) : tabs[0];

  if (!tab) {
    console.error('没有找到匹配的标签页。当前标签页：');
    tabs.forEach((t) => console.error(' - ' + t.url));
    process.exit(2);
  }

  console.log('目标标签页:', tab.url);
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  let seq = 1;
  const send = (method, params) => new Promise((resolve) => {
    const id = seq++;
    const onMsg = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id === id) {
        ws.removeEventListener('message', onMsg);
        resolve(m);
      }
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id, method, params }));
  });

  const r = await send('Runtime.evaluate', {
    expression: `(function(){ ${code} })()`,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });

  if (r.error) {
    console.error('CDP 错误:', JSON.stringify(r.error));
  } else if (r.result?.exceptionDetails) {
    console.error('页面抛异常:', JSON.stringify(r.result.exceptionDetails, null, 2));
  } else {
    console.log(JSON.stringify(r.result?.result?.value ?? null, null, 2));
  }
  ws.close();
}

main().catch((e) => {
  console.error('失败:', e.message);
  console.error('（确认 Chrome 是用 启动调试Chrome.bat 启动的喵）');
  process.exit(1);
});
