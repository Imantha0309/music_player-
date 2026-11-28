const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0;
const pending = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (method, params = {}) => new Promise(r => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({id: n, method, params})); });
const ev = async expression => (await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true})).result.result.value;
await send('Runtime.enable');
await ev(`document.getElementById('dial').click()`);
const result = await ev(`(() => {
  const menu = document.getElementById('dialMenu');
  const labels = [...menu.children];
  return {
    open: !menu.hidden,
    expanded: document.getElementById('dial').getAttribute('aria-expanded'),
    count: labels.length,
    arc: labels.map(l => l.style.getPropertyValue('--dx') + ',' + l.style.getPropertyValue('--dy')),
    hiddenFromAT: labels.every(l => l.getAttribute('aria-hidden') === 'true' && l.tabIndex === -1),
    selectStillThere: !!document.getElementById('view') && !!document.getElementById('view').getAttribute('aria-label')
  };
})()`);
console.log(JSON.stringify(result, null, 2));
const ok = result.open && result.expanded === 'true' && result.count >= 2 && new Set(result.arc).size === result.count && result.hiddenFromAT && result.selectStillThere;
console.log(ok ? 'PASS dial arc + accessible list' : 'FAIL dial arc + accessible list');
ws.close();
process.exit(ok ? 0 : 1);
