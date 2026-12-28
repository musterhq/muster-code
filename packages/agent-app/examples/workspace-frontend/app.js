'use strict';

const ui = id => document.getElementById(id);
const host = window.musterFrontend;
const widgets = ['activity', 'queue', 'team'];
let order = [...widgets], hidden = new Set();
let data, busy = false, view = 'chats', day = '', limit = 6, rosterLimit = 6;
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
const month = new Intl.DateTimeFormat(undefined, { month: 'short' });
function element(tag, text, style) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (style) el.className = style;
  return el;
}
function localDay(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');
}
function dateOf(chat) {
  const date = new Date(chat.updated);
  return Number.isFinite(date.getTime()) ? date : null;
}
function selectDay(date) {
  day = day === localDay(date) ? '' : localDay(date);
  ui('day-filter').textContent = shortDate.format(date) + ' ×';
  ui('day-filter').ariaLabel = 'Clear date filter for ' + fullDate.format(date);
  hidden.delete('queue');
  ui('queue').hidden = false;
  choose('chats');
  ui('queue').scrollIntoView({block: 'nearest'});
}
function calendar() {
  // Use local calendar days, including on either side of a daylight-saving change.
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7 - 25 * 7);
  const counts = new Map();
  let count = 0;
  for (const chat of data.chats) {
    const at = dateOf(chat);
    if (!at || at < first || at > now) continue;
    const key = localDay(at);
    counts.set(key, (counts.get(key) || 0) + 1);
    count++;
  }
  ui('count').textContent = count;
  ui('count-label').textContent = count === 1 ? 'chat updated' : 'chats updated';
  ui('period').textContent = counts.size + (counts.size === 1 ? ' active day' : ' active days') + ' in the last 26 weeks';
  const cells = [];
  const weeks = ui('weeks');
  weeks.replaceChildren();
  ui('day-info').textContent = '';
  for (let w = 0; w < 26; w++) {
    const column = element('div', undefined, 'week');
    const monday = new Date(first.getFullYear(), first.getMonth(), first.getDate() + w * 7);
    column.append(element('span', monday.getDate() <= 7 && w < 24 ? month.format(monday) : ''));
    for (let i = 0; i < 7; i++) {
      const date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      if (date > now) { column.append(element('i', undefined, 'cell future')); continue; }
      const key = localDay(date), n = counts.get(key) || 0;
      const label = fullDate.format(date) + ' · ' + n + (n === 1 ? ' chat' : ' chats');
      const cell = element('button', undefined, 'cell v' + Math.min(4, n));
      cell.tabIndex = -1;
      cell.dataset.day = key;
      cell.title = label;
      cell.ariaLabel = label;
      cell.addEventListener('click', () => selectDay(date));
      const describe = () => { ui('day-info').textContent = shortDate.format(date) + ' · ' + n + (n === 1 ? ' chat' : ' chats'); };
      cell.onmouseenter = describe;
      cell.onfocus = describe;
      column.append(cell);
      cells.push(cell);
    }
    weeks.append(column);
  }
  cells.at(-1).tabIndex = 0;
  weeks.onkeydown = event => {
    const delta = {ArrowUp:-1, ArrowDown:1, ArrowLeft:-7, ArrowRight:7}[event.key];
    if (!delta) return;
    event.preventDefault();
    const next = cells[cells.indexOf(event.target) + delta];
    if (next) {
      for (const cell of cells) cell.tabIndex = cell === next ? 0 : -1;
      next.focus();
    }
  };
}
function choose(next) {
  view = next;
  limit = 6;
  ui('query').value = '';
  if (view !== 'chats') day = '';
  queue();
}
function queue() {
  const chats = view === 'chats', input = ui('query');
  input.ariaLabel = input.placeholder = chats ? 'Search chats' : 'Search tasks';
  ui('chats').ariaPressed = String(chats);
  ui('tasks').ariaPressed = String(!chats);
  ui('day-filter').hidden = !day;
  for (const cell of ui('weeks').querySelectorAll('button')) cell.ariaPressed = String(day === cell.dataset.day);
  const term = input.value.trim().toLocaleLowerCase();
  const rows = data[view].filter(row => {
    const at = chats && dateOf(row);
    return (!day || (at && localDay(at) === day)) &&
      [row.title, row.status].join(' ').toLocaleLowerCase().includes(term);
  });
  const list = ui('work');
  list.replaceChildren();
  if (!rows.length) list.append(element('li', term || day ? 'No matches' : 'No ' + view + ' to show yet.', 'empty'));
  for (const row of rows.slice(0, limit)) {
    const line = element(chats ? 'button' : 'div', undefined, 'work-row');
    const name = element('span', row.title || (chats ? 'Untitled chat' : 'Untitled task'), 'row-name');
    name.title = name.textContent;
    if (chats) {
      const at = dateOf(row);
      line.append(element('i', undefined, 'chat-icon'), name);
      if (at) line.append(element('span', shortDate.format(at), 'time'));
      line.onclick = () => action(() => host.openChat(row.id));
    } else {
      line.append(name, element('span', row.status || 'No status', 'pill'));
    }
    const item = element('li');
    item.append(line);
    list.append(item);
  }
  ui('more').hidden = limit >= rows.length;
}
function agents() {
  const list = ui('agents');
  list.replaceChildren();
  ui('team-count').textContent = data.agents.length;
  for (const person of data.agents.slice(0, rosterLimit)) {
    const item = element('li', undefined, 'agent-row');
    const name = person.name || 'Unnamed agent';
    const initials = name.trim().split(/\s+/).slice(0,2).map(word => Array.from(word)[0]).join('').toUpperCase();
    const icon = element('span', initials, 'avatar');
    icon.ariaHidden = 'true';
    item.append(icon, element('span', name, 'row-name'));
    item.title = name;
    list.append(item);
  }
  if (!data.agents.length) list.append(element('li', 'No agents to show yet.', 'empty'));
  ui('more-agents').hidden = rosterLimit >= data.agents.length;
}
function layout() {
  const list = ui('widgets');
  list.replaceChildren();
  order.forEach((id, index) => {
    const widget = ui(id), title = ui(id + '-title').textContent;
    widget.hidden = hidden.has(id);
    ui('board').append(widget);
    const item = element('li'), label = element('label'), check = element('input');
    check.type = 'checkbox';
    check.checked = !widget.hidden;
    check.onchange = () => {
      if (check.checked) hidden.delete(id); else hidden.add(id);
      widget.hidden = !check.checked;
      ui('empty').hidden = hidden.size !== widgets.length;
    };
    label.append(check, title);
    item.append(label);
    for (const delta of [-1, 1]) {
      const direction = delta < 0 ? 'up' : 'down';
      const move = element('button', delta < 0 ? '↑' : '↓', 'icon');
      move.ariaLabel = 'Move ' + title + ' ' + direction;
      const target = index + delta;
      move.disabled = !order[target];
      move.onclick = () => {
        [order[index], order[target]] = [order[target], order[index]];
        layout();
        const destination = list.children[target];
        (destination.querySelector('button[aria-label$="' + direction + '"]:enabled') || destination.querySelector('button:enabled')).focus();
      };
      item.append(move);
    }
    list.append(item);
  });
  ui('empty').hidden = hidden.size !== widgets.length;
}
function controls() {
  for (const id of ['refresh','new','restore','customize']) ui(id).disabled = busy || !host || (!data && id === 'customize');
}
async function action(fn) {
  if (busy || !host) return;
  busy = true;
  controls();
  ui('status').textContent = '';
  try { await fn(); }
  catch { ui('status').textContent = 'Couldn’t complete that action. Refresh the workspace and try again.'; }
  finally { busy = false; controls(); }
}
async function load(refresh) {
  data = null;
  ui('board').hidden = ui('empty').hidden = true;
  ui('work').replaceChildren();
  ui('agents').replaceChildren();
  ui('weeks').replaceChildren();
  ui('workspace').textContent = 'Workspace';
  ui('mode').textContent = '';
  ui('status').textContent = 'Loading workspace…';
  if (refresh) await host.refresh();
  const snapshot = await host.snapshot();
  if (!snapshot || !['personal','enterprise'].includes(snapshot.mode) ||
      ![snapshot.chats,snapshot.tasks,snapshot.agents].every(Array.isArray)) throw Error();
  data = {...snapshot, chats:[...snapshot.chats].sort((a,b) => (dateOf(b)?.getTime() || 0) - (dateOf(a)?.getTime() || 0))};
  ui('workspace').textContent = data.workspace || data.name || 'Workspace';
  ui('mode').textContent = data.mode === 'enterprise' ? 'Enterprise' : 'Personal';
  ui('date').textContent = fullDate.format(new Date());
  day = '';
  calendar();
  choose(view);
  agents();
  layout();
  ui('status').textContent = '';
  ui('board').hidden = false;
}
ui('refresh').onclick = () => action(() => load(true));
ui('new').onclick = () => action(() => host.newChat());
ui('restore').onclick = () => action(() => host.restore());
ui('query').oninput = () => { limit = 6; queue(); };
ui('chats').onclick = () => choose('chats');
ui('tasks').onclick = () => choose('tasks');
ui('day-filter').onclick = () => { day = ''; queue(); };
ui('more').onclick = () => { limit += 6; queue(); };
ui('more-agents').onclick = () => { rosterLimit += 6; agents(); };
ui('customize').onclick = () => ui('editor').showModal();
ui('reset').onclick = () => { order = [...widgets]; hidden.clear(); layout(); };
ui('close').onclick = ui('done').onclick = () => ui('editor').close();
controls();
if (host) action(() => load(false));
else ui('status').textContent = 'In Muster, choose Use Custom Frontend from the View menu and select this folder.';
