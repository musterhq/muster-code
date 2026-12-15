const el = id => document.getElementById(id);
async function prepare() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const site = tab?.url && new URL(tab.url);
  const allowed = site && ['https:', 'http:'].includes(site.protocol);
  const cfg = await chrome.storage.local.get({ port: 47832, token: '' });
  el('title').textContent = allowed ? tab.title || site.hostname : 'Open a website to share it';
  el('origin').textContent = allowed ? site.origin : '';
  el('settings').open = !cfg.token;
  el('port').value = cfg.port;
  el('send').disabled = !allowed || !cfg.token;
  document.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    const token = el('token').value.trim();
    if (token.length < 32) return;
    await chrome.storage.local.set({ port: el('port').valueAsNumber, token });
    location.reload();
  };
  el('send').onclick = async () => {
    el('send').disabled = true;
    el('status').textContent = 'Sending…';
    try {
      const response = await fetch('http://127.0.0.1:' + cfg.port + '/browser', {
        method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(5000),
        headers: { 'content-type': 'application/json', 'x-muster-browser-token': cfg.token },
        body: JSON.stringify({ id: crypto.randomUUID(), url: site.origin, title: el('title').textContent }),
      });
      el('status').textContent = response.ok ? 'Queued for review' : 'Check your token and allowed sites.';
      el('send').disabled = response.ok;
    } catch {
      el('status').textContent = 'Could not confirm delivery. Check your local inbox.';
    }
  };
}
void prepare();
