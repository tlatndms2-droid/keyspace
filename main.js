'use strict';
const { Plugin, PluginSettingTab, Scope, FuzzySuggestModal, Notice } = require('obsidian');

const SPACES = [
  { id: 'any', name: '어디서나' },
  { id: 'note', name: '노트' },
  { id: 'edit', name: '편집', parent: 'note' },
  { id: 'read', name: '읽기', parent: 'note' },
  { id: 'canvas', name: '캔버스' },
  { id: 'card', name: '카드 안 글쓰기', parent: 'canvas' },
  { id: 'pdf', name: 'PDF' },
  { id: 'file-explorer', name: '파일 목록' },
];
const TYPING_SPACES = ['edit', 'card'];
const BUILTIN_VIEWS = ['markdown', 'canvas', 'pdf', 'file-explorer', 'empty'];
const DEFAULTS = { basis: 'hover', skipUnavailable: false, rules: [], base: {}, views: [] };
const TYPING = 'input, textarea, select, [contenteditable="true"], .cm-content';

// ---------- 키 ----------
// 키는 { mods: 'Alt,Ctrl', key: 'E' } 꼴이다. mods는 옵시디언과 같은 정렬 순서를 쓴다.
const keyText = (k) => (k ? [...['Ctrl', 'Meta', 'Alt', 'Shift'].filter((m) => k.mods.split(',').includes(m)).map((m) => (m === 'Meta' ? 'Win' : m)), k.key === ' ' ? 'Space' : k.key].join('+') : '');
/** 글자를 치는 데 쓰는 키인가 (Ctrl, Alt, Win이 없고 F1~F24도 아님) */
const isPlain = (k) => !/Ctrl|Alt|Meta/.test(k.mods) && !/^F\d+$/.test(k.key);
const matches = (k, ctx) => !!k && k.mods === ctx.modifiers && (k.key === ctx.vkey || k.key.toLowerCase() === (ctx.key || '').toLowerCase());
const sameKey = (a, b) => !!a && !!b && a.mods === b.mods && a.key.toLowerCase() === b.key.toLowerCase();

const isAvailable = (cmd) => !cmd.checkCallback || !!cmd.checkCallback(true);

// ---------- 지금 있는 공간 ----------
// 캔버스 카드는 iframe 안에서 편집되므로 안쪽까지 들어가야 글을 쓰는 중인지 안다.
function innerFocus(doc) {
  let el = doc.activeElement;
  while (el && el.tagName === 'IFRAME' && el.contentDocument) el = el.contentDocument.activeElement;
  return el;
}

/** 키를 누른 창의 문서. 활성 창 기록은 창을 막 옮겼을 때 늦을 수 있어 키 신호를 먼저 본다. */
function eventDocument(e) {
  let win = e.view;
  while (win && win.parent !== win) win = win.parent;
  return win?.document || activeDocument;
}

class SpaceFinder {
  constructor(plugin) {
    this.plugin = plugin;
    this.pointer = new WeakMap();
    this.watched = new WeakSet();
  }

  /** 마우스 위치만 적어 둔다. 어느 화면 위인지는 키를 누를 때 계산한다. */
  watch(doc) {
    if (this.watched.has(doc)) return;
    this.watched.add(doc);
    this.plugin.registerDomEvent(doc, 'pointermove', (e) => this.pointer.set(doc, [e.clientX, e.clientY]), { capture: true, passive: true });
    this.plugin.registerDomEvent(doc.documentElement, 'pointerleave', () => this.pointer.delete(doc));
  }

  leafAt(el) {
    let found = null;
    if (el) this.plugin.app.workspace.iterateAllLeaves((leaf) => { if (!found && leaf.view.containerEl.contains(el)) found = leaf; });
    return found;
  }

  /** { leaf, typing, chain }. chain은 좁은 공간부터 넓은 공간 순서다. */
  now(doc = activeDocument) {
    const active = this.plugin.app.workspace.activeLeaf;
    const typing = !!innerFocus(doc)?.closest(TYPING);
    let leaf = active;
    if (typing) leaf = this.leafAt(doc.activeElement) || active;
    else if (this.plugin.settings.basis === 'hover' && this.pointer.has(doc)) leaf = this.leafAt(doc.elementFromPoint(...this.pointer.get(doc))) || active;
    return { leaf, typing, chain: this.chain(leaf?.view, typing, doc) };
  }

  chain(view, typing, doc) {
    const type = view?.getViewType();
    if (type === 'markdown') return [view.getMode() === 'preview' ? 'read' : 'edit', 'note', 'any'];
    if (type === 'canvas') return typing && doc.activeElement.closest('.canvas-node') ? ['card', 'canvas', 'any'] : ['canvas', 'any'];
    return type ? [type, 'any'] : ['any'];
  }
}

// ---------- 키 처리 ----------
class KeyRouter {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.failed = false;
  }

  /** 옵시디언 내부 구조가 예상과 다르면 아무것도 건드리지 않고 false를 돌려준다. */
  attach() {
    const scope = this.app.workspace.scope, hotkeys = this.app.hotkeyManager;
    const entry = this.app.scope?.keys?.find((k) => k.modifiers === null && k.key === null);
    if (typeof scope?.handleKey !== 'function' || typeof hotkeys?.bake !== 'function' || !this.app.commands?.commands || !entry) return false;

    // 1) 공간별 키: 화면이 스스로 쓰는 키보다 먼저 본다. 팔레트나 설정 창이 떠 있으면 이 scope를 거치지 않는다.
    const own = Object.hasOwn(scope, 'handleKey'), before = scope.handleKey;
    const wrapped = (e, ctx) => (this.guard(() => this.runRules(e, ctx)) ? false : before.call(scope, e, ctx));
    scope.handleKey = wrapped;
    this.plugin.register(() => {
      this.off = true;
      if (scope.handleKey !== wrapped) return; // 다른 플러그인이 위에 덧씌웠으면 그대로 두고 통과만 시킨다
      if (own) scope.handleKey = before; else delete scope.handleKey;
    });

    // 2) 옵시디언 기본 단축키: 여기서 끄거나 바꾼 키만 대신 처리하고 나머지는 원래 함수에 맡긴다.
    const original = entry.func;
    const base = (e, ctx) => {
      const result = this.guard(() => this.runBase(e, ctx));
      return result === null ? original(e, ctx) : result;
    };
    entry.func = base;
    this.plugin.register(() => { if (entry.func === base) entry.func = original; });
    return true;
  }

  /** 여기서 오류가 나도 키는 옵시디언으로 넘어가야 한다. */
  guard(run) {
    if (this.off) return null;
    try { return run(); } catch (err) {
      console.error('Keyspace: 키를 처리하지 못해 옵시디언에 넘깁니다', err);
      if (!this.failed) new Notice('Keyspace가 키를 처리하지 못해 원래 단축키로 넘겼습니다.');
      this.failed = true;
      return null;
    }
  }

  /** 실행했으면 true, 맡을 키가 아니면 null */
  runRules(e, ctx) {
    if (e.isComposing || e.keyCode === 229) return null; // 한글 조합 중
    const rules = this.plugin.settings.rules.filter((r) => r.on && r.command && matches(r.key, ctx));
    if (!rules.length) return null;
    const { leaf, typing, chain } = this.plugin.spaces.now(eventDocument(e));
    for (const space of chain) {
      for (const rule of rules) {
        if (rule.space !== space || (typing && isPlain(rule.key))) continue;
        const cmd = this.app.commands.commands[rule.command];
        if (cmd && this.tryCommand(cmd, space === 'any' ? null : leaf, e)) return true;
      }
    }
    return null;
  }

  /** 명령은 활성 화면에서 실행되므로 마우스가 있는 화면을 먼저 활성으로 바꾼다. 쓸 수 없으면 되돌린다. */
  tryCommand(cmd, leaf, e) {
    const workspace = this.app.workspace, previous = workspace.activeLeaf;
    const move = leaf && leaf !== previous;
    if (move) workspace.setActiveLeaf(leaf, { focus: true });
    if (!isAvailable(cmd)) {
      if (move && previous) workspace.setActiveLeaf(previous, { focus: true });
      return false;
    }
    if (!e.repeat || cmd.repeatable) this.app.commands.executeCommand(cmd);
    return true;
  }

  /** false: 처리함, undefined: 다음 처리기로, null: 원래 함수에 맡김 */
  runBase(e, ctx) {
    const { base, skipUnavailable } = this.plugin.settings;
    const all = this.plugin.baseHotkeys();
    const touched = all.some((h) => base[h.id] && (matches(h.key, ctx) || matches(base[h.id].key, ctx)));
    if (!touched && !(skipUnavailable && all.filter((h) => matches(h.key, ctx)).length > 1)) return null;

    const typing = !!innerFocus(eventDocument(e))?.closest(TYPING);
    let found = false;
    for (const h of all) {
      const change = base[h.id];
      if (change?.on === false || !matches(change?.key || h.key, ctx)) continue;
      if (change?.key && isPlain(change.key) && (typing || e.isComposing || e.keyCode === 229)) continue;
      const cmd = this.app.commands.commands[h.command];
      if (!cmd || (e.repeat && !cmd.repeatable)) continue;
      found = true;
      if (skipUnavailable && !isAvailable(cmd)) continue;
      if (this.app.commands.executeCommand(cmd)) return false;
    }
    return found ? false : undefined;
  }
}

// ---------- 플러그인 ----------
module.exports = class Keyspace extends Plugin {
  async onload() {
    this.settings = { ...structuredClone(DEFAULTS), ...(await this.loadData()) };
    this.spaces = new SpaceFinder(this);
    this.addSettingTab(new KeyspaceTab(this.app, this));
    this.app.workspace.onLayoutReady(() => {
      this.spaces.watch(document);
      this.app.workspace.iterateAllLeaves((leaf) => this.spaces.watch(leaf.view.containerEl.ownerDocument));
      this.registerEvent(this.app.workspace.on('window-open', (_, win) => this.spaces.watch(win.document)));
      this.attached = new KeyRouter(this).attach();
      if (!this.attached) new Notice('Keyspace가 이 옵시디언 버전에서 작동하지 않습니다. 원래 단축키는 그대로입니다.');
    });
  }

  /** 옵시디언에 지정된 단축키. 읽기만 한다. id는 명령과 원래 키를 합친 것이다. */
  baseHotkeys() {
    const manager = this.app.hotkeyManager;
    manager.bake();
    return manager.bakedHotkeys.map((h, i) => {
      const key = { mods: h.modifiers || '', key: h.key }, command = manager.bakedIds[i];
      return { id: `${command}|${keyText(key)}`, command, key };
    });
  }

  allSpaces() {
    return [...SPACES, ...this.settings.views.map((v) => ({ ...v, custom: true }))];
  }

  save() { return this.saveData(this.settings); }
};

// ---------- 설정 화면 ----------
class Picker extends FuzzySuggestModal {
  constructor(app, items, onPick) { super(app); this.items = items; this.onPick = onPick; }
  getItems() { return this.items; }
  getItemText(item) { return item.name; }
  onChooseItem(item) { this.onPick(item); }
}

class KeyspaceTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.icon = 'keyboard';
    this.open = new Set(['canvas', 'canvas*']);
    this.query = '';
    this.queryBy = 'name';
  }

  get settings() { return this.plugin.settings; }

  display() {
    const root = this.containerEl;
    root.empty();
    root.addClass('keyspace');
    if (this.plugin.attached === false) root.createEl('p', { cls: 'mod-warning', text: '이 옵시디언 버전에서는 Keyspace가 작동하지 않습니다. 원래 단축키는 그대로 작동합니다.' });

    const find = root.createDiv('ks-bar');
    this.toggle(find, [['name', '이름'], ['key', '키']], () => this.queryBy, (v) => { this.queryBy = v; this.draw(); });
    this.searchEl = find.createEl('input', { type: 'search', placeholder: '찾기', attr: { 'aria-label': '찾기' } });
    this.searchEl.value = this.query;
    this.searchEl.addEventListener('input', () => { this.query = this.searchEl.value; this.draw(); });
    const press = find.createEl('button', { text: '키 눌러 찾기' });
    press.addEventListener('click', () => this.listen(press, (key) => {
      this.queryBy = 'key'; this.query = keyText(key); this.display();
    }));

    const basis = root.createDiv('ks-bar');
    basis.createSpan({ text: '공간 기준' });
    this.toggle(basis, [['hover', '마우스가 있는 곳'], ['active', '마지막으로 누른 곳']], () => this.settings.basis, (v) => { this.settings.basis = v; this.plugin.save(); });
    const skip = basis.createEl('label', { cls: 'ks-skip' });
    const box = skip.createEl('input', { type: 'checkbox' });
    box.checked = this.settings.skipUnavailable;
    box.addEventListener('change', () => { this.settings.skipUnavailable = box.checked; this.plugin.save(); });
    skip.appendText('옵시디언 단축키가 겹치면 지금 쓸 수 없는 명령은 건너뛰기');

    this.treeEl = root.createDiv('ks-tree');
    this.draw();
  }

  hide() { this.stopListening(); super.hide(); }

  toggle(parent, options, get, set) {
    const el = parent.createDiv('ks-seg');
    const paint = () => [...el.children].forEach((b, i) => { b.toggleClass('is-on', options[i][0] === get()); b.setAttribute('aria-pressed', String(options[i][0] === get())); });
    for (const [value, text] of options) el.createEl('button', { text }).addEventListener('click', () => { set(value); paint(); });
    paint();
  }

  // --- 키 받기: 옵시디언 단축키 화면과 같은 방식으로 scope를 잠시 얹는다 ---
  listen(button, done) {
    this.stopListening();
    const scope = new Scope(), text = button.textContent;
    button.setText('키를 누르세요…');
    button.addClass('is-on');
    this.stop = () => { this.app.keymap.popScope(scope); button.setText(text); button.removeClass('is-on'); this.stop = null; };
    scope.register(null, null, (e, ctx) => {
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229) return false;
      this.stopListening();
      if (ctx.vkey !== 'Escape') done({ mods: ctx.modifiers, key: ctx.vkey });
      return false;
    });
    this.app.keymap.pushScope(scope);
  }

  stopListening() { this.stop?.(); }

  // --- 목록 ---
  itemsIn(space) {
    const rules = this.settings.rules.filter((r) => r.space === space).map((rule) => ({ rule, command: rule.command, key: rule.key, on: rule.on }));
    if (space !== 'any' && space !== 'edit') return rules;
    const editor = this.app.commands.editorCommands || {};
    const base = this.plugin.baseHotkeys()
      .filter((h) => this.app.commands.commands[h.command] && (h.command in editor ? 'edit' : 'any') === space)
      .map((h) => ({ base: h, change: this.settings.base[h.id], command: h.command, key: this.settings.base[h.id]?.key || h.key, on: this.settings.base[h.id]?.on !== false }));
    return [...rules, ...base];
  }

  commandName(id) { return this.app.commands.commands[id]?.name || `${id} (지금 없는 명령)`; }

  isHit(item) {
    const q = this.query.trim().toLowerCase();
    if (this.queryBy === 'name') return !!item.command && this.commandName(item.command).toLowerCase().includes(q);
    const parts = keyText(item.key).toLowerCase().split('+'), wanted = q.split(/[+\s]+/).filter(Boolean);
    return wanted.length > 1 ? wanted.length === parts.length && wanted.every((w) => parts.includes(w)) : parts.includes(wanted[0]);
  }

  // 저장을 기다렸다 그리면 그 사이 시작한 키 받기가 취소되므로 먼저 그린다.
  commit() { this.draw(); return this.plugin.save(); }

  draw() {
    this.stopListening();
    this.treeEl.empty();
    const spaces = this.plugin.allSpaces();
    if (this.query.trim()) return this.drawFound(spaces);
    for (const s of spaces.filter((x) => !x.parent)) this.drawGroup(s, spaces, 0);
    this.treeEl.createEl('button', { text: '＋ 다른 화면 추가', cls: 'ks-add' }).addEventListener('click', () => this.addView());
  }

  drawFound(spaces) {
    let any = false;
    for (const s of spaces) {
      const found = this.itemsIn(s.id).filter((x) => this.isHit(x));
      if (!found.length) continue;
      any = true;
      const parent = spaces.find((x) => x.id === s.parent);
      this.treeEl.createDiv({ cls: 'ks-head ks-found', text: (parent ? `${parent.name} › ` : '') + s.name });
      for (const item of found) this.drawItem(item, 1, found);
    }
    if (!any) this.treeEl.createEl('p', { cls: 'setting-item-description', text: '찾은 항목이 없습니다.' });
  }

  drawGroup(space, spaces, depth) {
    if (!this.drawHead(space.id, space.name, depth, space)) return;
    const children = spaces.filter((x) => x.parent === space.id);
    if (!children.length) return this.drawItems(space.id, depth + 1);
    if (this.drawHead(`${space.id}*`, `${space.name} (전체)`, depth + 1)) this.drawItems(space.id, depth + 2);
    for (const child of children) this.drawGroup(child, spaces, depth + 1);
  }

  drawHead(key, name, depth, space) {
    const isOpen = this.open.has(key);
    const head = this.treeEl.createDiv('ks-head');
    head.style.setProperty('--ks-depth', depth);
    const fold = head.createEl('button', { cls: 'ks-fold', text: `${isOpen ? '▾' : '▸'} ${name}`, attr: { 'aria-expanded': String(isOpen) } });
    fold.addEventListener('click', () => { if (isOpen) this.open.delete(key); else this.open.add(key); this.draw(); });
    if (space?.custom) this.twoStep(head, '화면 빼기', () => {
      this.settings.views = this.settings.views.filter((v) => v.id !== space.id);
      this.settings.rules = this.settings.rules.filter((r) => r.space !== space.id);
    });
    else if (space && this.itemsIn(space.id).some((x) => x.rule || x.change)) this.twoStep(head, '되돌리기', () => {
      for (const x of this.itemsIn(space.id)) if (x.base) delete this.settings.base[x.base.id];
      this.settings.rules = this.settings.rules.filter((r) => r.space !== space.id);
    });
    return isOpen;
  }

  /** 추가한 키가 한꺼번에 지워지므로 한 번 더 누르게 한다. */
  twoStep(parent, text, run) {
    const b = parent.createEl('button', { text });
    let armed = false;
    b.addEventListener('click', () => {
      if (armed) { run(); this.commit(); return; }
      armed = true; b.setText(`${text}: 한 번 더 누르세요`); b.addClass('mod-warning');
    });
  }

  drawItems(space, depth) {
    const items = this.itemsIn(space);
    for (const item of items) this.drawItem(item, depth, items);
    const add = this.treeEl.createEl('button', { text: '＋ 새로 추가', cls: 'ks-add' });
    add.style.setProperty('--ks-depth', depth);
    add.addEventListener('click', () => { this.settings.rules.push({ space, command: '', key: null, on: true }); this.commit(); });
  }

  drawItem(item, depth, siblings) {
    const row = this.treeEl.createDiv('ks-item');
    row.style.setProperty('--ks-depth', depth);
    row.toggleClass('is-off', !item.on);
    const box = row.createEl('input', { type: 'checkbox', attr: { 'aria-label': '켜기' } });
    box.checked = item.on;
    box.addEventListener('change', () => { this.change(item, { on: box.checked }); this.commit(); });

    if (item.base) row.createSpan({ cls: 'ks-name', text: this.commandName(item.command) });
    else {
      const pick = row.createEl('button', { cls: 'ks-name', text: item.command ? this.commandName(item.command) : '(지정 안 함)' });
      pick.toggleClass('is-unset', !item.command);
      pick.addEventListener('click', () => new Picker(this.app, Object.values(this.app.commands.commands), (c) => { item.rule.command = c.id; this.commit(); }).open());
    }
    row.createSpan({ cls: 'ks-note', text: this.note(item, siblings) });

    const key = row.createEl('button', { cls: 'ks-key', text: keyText(item.key) || '(키 없음)' });
    key.toggleClass('is-unset', !item.key);
    key.addEventListener('click', () => this.listen(key, (k) => this.setKey(item, k)));

    if (item.rule) this.iconButton(row, '✕', '지우기', () => this.settings.rules.remove(item.rule));
    else if (item.change) this.iconButton(row, '↶', '기본값으로', () => { delete this.settings.base[item.base.id]; });
    else row.createSpan();
  }

  iconButton(row, text, label, run) {
    row.createEl('button', { cls: 'ks-icon', text, attr: { 'aria-label': label } }).addEventListener('click', () => { run(); this.commit(); });
  }

  note(item, siblings) {
    if (item.on && item.key && siblings.some((x) => x !== item && x.on && sameKey(x.key, item.key))) return '같은 키: 위부터 차례로';
    const mine = item.rule || item.change?.key;
    if (mine && item.key && isPlain(item.key)) return /delete|trash|remove/.test(item.command) ? '삭제 명령에 글자 키: 실수 주의' : '글을 쓰지 않을 때만';
    return '';
  }

  change(item, patch) {
    if (item.rule) { Object.assign(item.rule, patch); return; }
    const next = { ...this.settings.base[item.base.id], ...patch };
    if (next.on) delete next.on;
    if (next.key && sameKey(next.key, item.base.key)) delete next.key;
    if (Object.keys(next).length) this.settings.base[item.base.id] = next; else delete this.settings.base[item.base.id];
  }

  setKey(item, key) {
    if (item.rule && TYPING_SPACES.includes(item.rule.space) && isPlain(key)) {
      new Notice('글을 쓰는 공간에는 Ctrl이나 Alt를 섞은 키와 F1~F12만 넣을 수 있습니다.');
      return;
    }
    this.change(item, { key });
    this.commit();
  }

  addView() {
    const known = new Set([...BUILTIN_VIEWS, ...this.settings.views.map((v) => v.id)]), open = new Map();
    this.app.workspace.iterateAllLeaves((leaf) => {
      const type = leaf.view.getViewType();
      if (!known.has(type)) open.set(type, { id: type, name: leaf.view.getDisplayText() });
    });
    if (!open.size) { new Notice('추가할 화면이 없습니다. 원하는 화면을 먼저 열어 두세요.'); return; }
    new Picker(this.app, [...open.values()], (v) => { this.settings.views.push(v); this.open.add(v.id); this.commit(); }).open();
  }
}
