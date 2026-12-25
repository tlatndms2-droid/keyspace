'use strict';
const { Menu, Modal, Notice, Plugin, PluginSettingTab, Scope, Setting, SettingGroup, prepareFuzzySearch, setIcon, setTooltip } = require('obsidian');

const SPACES = [
  { id: 'any', name: '어디서나', icon: 'globe' },
  { id: 'note', name: '노트', icon: 'file-text' },
  { id: 'edit', name: '편집', parent: 'note' },
  { id: 'read', name: '읽기', parent: 'note' },
  { id: 'canvas', name: '캔버스', icon: 'layout-dashboard' },
  { id: 'card', name: '카드 안 글쓰기', parent: 'canvas' },
  { id: 'pdf', name: 'PDF', icon: 'book-open' },
  { id: 'file-explorer', name: '파일 목록', icon: 'folder' },
];
const TYPING_SPACES = ['edit', 'card'];
const BUILTIN_VIEWS = ['markdown', 'canvas', 'pdf', 'file-explorer', 'empty'];
const DEFAULTS = { basis: 'hover', skipUnavailable: false, rules: [], base: {}, views: [] };
const TYPING = 'input, textarea, select, [contenteditable="true"], .cm-content';

// ---------- 키 ----------
// 키는 { mods: 'Alt,Ctrl', key: 'E' } 꼴이다. mods는 옵시디언과 같은 정렬 순서를 쓴다.
const keyText = (k, sep = '+') => (k ? [...['Ctrl', 'Meta', 'Alt', 'Shift'].filter((m) => k.mods.split(',').includes(m)).map((m) => (m === 'Meta' ? 'Win' : m)), k.key === ' ' ? 'Space' : k.key].join(sep) : '');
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

    // 2) 옵시디언 기본 단축키: 여기서 끈 키만 대신 처리하고 나머지는 원래 함수에 맡긴다.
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
    const same = this.plugin.baseHotkeys().filter((h) => matches(h.key, ctx));
    if (!same.some((h) => base[h.id]) && !(skipUnavailable && same.length > 1)) return null;

    let found = false;
    for (const h of same) {
      if (base[h.id]) continue;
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
// 옵시디언 단축키 화면과 같은 부품(setting-group, setting-hotkey 등)을 써서 테마까지 그대로 따른다.
class Confirm extends Modal {
  constructor(app, title, text, action, run) {
    super(app);
    this.setTitle(title);
    this.contentEl.createEl('p', { text });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText('취소').onClick(() => this.close()))
      .addButton((b) => b.setButtonText(action).setWarning().onClick(() => { this.close(); run(); }));
  }
}

const FILTERS = [['all', '전체'], ['assigned', '할당됨'], ['mine', '내가 할당한 단축키들'], ['none', '미할당됨']];

class KeyspaceTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.icon = 'keyboard';
    this.space = 'any';
    this.filter = 'all';
    this.query = '';
    this.keyFilter = null;
  }

  get settings() { return this.plugin.settings; }

  display() {
    const root = this.containerEl;
    root.empty();
    root.addClass('keyspace');
    if (this.plugin.attached === false) root.createEl('p', { cls: 'mod-warning', text: '이 옵시디언 버전에서는 Keyspace가 작동하지 않습니다. 원래 단축키는 그대로 작동합니다.' });
    if (!this.plugin.allSpaces().some((s) => s.id === this.space)) this.space = 'any';

    new SettingGroup(root)
      .addSetting((s) => s.setName('공간 기준').setDesc('어느 공간의 단축키를 쓸지 정합니다. 글을 쓰는 중에는 항상 커서가 있는 곳을 따릅니다.')
        .addDropdown((d) => d.addOption('hover', '마우스가 있는 곳').addOption('active', '마지막으로 누른 곳').setValue(this.settings.basis).onChange((v) => { this.settings.basis = v; this.plugin.save(); })))
      .addSetting((s) => s.setName('쓸 수 없는 명령 건너뛰기').setDesc('옵시디언 단축키끼리 겹치면 지금 쓸 수 있는 명령을 찾아 실행합니다.')
        .addToggle((t) => t.setValue(this.settings.skipUnavailable).onChange((v) => { this.settings.skipUnavailable = v; this.plugin.save(); })));

    const group = new SettingGroup(root).addClass('mod-list', 'mod-hotkeys');
    this.listEl = group.listEl;
    group.addSearchControl((el) => { this.spacesEl = el; el.addClass('ks-spaces'); });
    group.addSearch((search) => {
      search.setPlaceholder('필터...').setValue(this.query).onChange((v) => { this.query = v; this.drawList(); });
      search.containerEl.addClass('mod-hotkey');
      this.keyFilterEl = search.containerEl.createDiv('input-right-decorator');
    });
    group.addSearchControl((el) => { this.filtersEl = el.createDiv('setting-group-filters'); });
    this.draw();
  }

  hide() { this.stopListening(); super.hide(); }

  draw() { this.drawSpaces(); this.drawKeyFilter(); this.drawFilters(); this.drawList(); }

  // 저장을 기다렸다 그리면 그 사이 시작한 키 받기가 취소되므로 먼저 그린다.
  commit() { this.draw(); return this.plugin.save(); }

  // --- 공간 고르기 ---
  drawSpaces() {
    const el = this.spacesEl, spaces = this.plugin.allSpaces();
    const now = spaces.find((s) => s.id === this.space), top = now.parent ? spaces.find((s) => s.id === now.parent) : now;
    const count = (s) => this.settings.rules.filter((r) => r.space === s.id || spaces.find((x) => x.id === r.space)?.parent === s.id).length;
    el.empty();

    const tabs = el.createDiv({ cls: 'ks-tabs', attr: { role: 'tablist', 'aria-label': '공간' } });
    for (const s of spaces.filter((x) => !x.parent)) {
      const tab = this.press(tabs.createDiv({ cls: 'ks-tab', attr: { role: 'tab' } }), () => this.pickSpace(s.id));
      setIcon(tab.createSpan('ks-tab-icon'), s.icon || 'app-window');
      tab.createSpan({ text: s.name });
      if (count(s)) tab.createSpan({ cls: 'ks-count', text: String(count(s)) });
      const on = !this.keyFilter && s === top;
      tab.toggleClass('is-active', on);
      tab.setAttribute('aria-selected', String(on));
    }
    const add = this.press(tabs.createDiv({ cls: 'clickable-icon' }), (e) => this.addView(e));
    setIcon(add, 'plus');
    setTooltip(add, '다른 화면 추가');

    const line = el.createDiv('ks-line');
    if (this.keyFilter) { line.createSpan({ cls: 'ks-hint', text: `${keyText(this.keyFilter)} 키를 쓰는 곳을 좁은 공간부터 보여 줍니다.` }); return; }
    const children = spaces.filter((s) => s.parent === top.id);
    if (children.length) for (const s of [top, ...children]) {
      this.press(line.createDiv({ cls: 'ks-tab ks-sub', text: s === top ? `${s.name} 전체` : s.name }), () => this.pickSpace(s.id)).toggleClass('is-active', s === now);
    }
    line.createSpan({ cls: 'ks-hint', text: this.spaceHint(now) });
    if (now.custom) this.lineIcon(line, 'trash-2', '이 화면 빼기', () => new Confirm(this.app, '화면 빼기', `‘${now.name}’에 지정한 단축키도 함께 지워집니다.`, '빼기', () => {
      this.settings.views = this.settings.views.filter((v) => v.id !== now.id);
      this.clearSpace(now.id); this.space = 'any'; this.commit();
    }).open());
    else if (this.isChanged(now.id)) this.lineIcon(line, 'rotate-ccw', '이 공간 되돌리기', () => new Confirm(this.app, '이 공간 되돌리기', `‘${now.name}’에 지정한 단축키를 모두 지웁니다.`, '되돌리기', () => { this.clearSpace(now.id); this.commit(); }).open());
  }

  spaceHint(space) {
    if (space.id === 'any') return '모든 공간에서 씁니다. 옵시디언 단축키도 여기서 끌 수 있습니다.';
    const parent = this.plugin.allSpaces().find((s) => s.id === space.parent);
    return `여기에 없는 키는 ${parent ? `${parent.name} 전체, ` : ''}어디서나, 옵시디언 단축키 순서로 찾습니다.`;
  }

  press(el, run) {
    el.setAttribute('tabindex', '0');
    el.addEventListener('click', run);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); run(e); } });
    return el;
  }

  lineIcon(parent, icon, label, run) {
    const el = this.press(parent.createDiv('clickable-icon'), run);
    setIcon(el, icon);
    setTooltip(el, label);
  }

  pickSpace(id) { this.space = id; this.keyFilter = null; this.draw(); }
  isChanged(space) { return this.settings.rules.some((r) => r.space === space) || (space === 'any' && Object.keys(this.settings.base).length > 0); }
  clearSpace(space) {
    this.settings.rules = this.settings.rules.filter((r) => r.space !== space);
    if (space === 'any') this.settings.base = {};
  }

  addView(e) {
    const known = new Set([...BUILTIN_VIEWS, ...this.settings.views.map((v) => v.id)]), open = new Map();
    this.app.workspace.iterateAllLeaves(({ view }) => { const id = view.getViewType(); if (!known.has(id)) open.set(id, { id, name: view.getDisplayText(), icon: view.getIcon() }); });
    const menu = new Menu();
    menu.addItem((i) => i.setTitle(open.size ? '지금 열려 있는 화면' : '원하는 화면을 먼저 열어 두세요').setIsLabel(true));
    for (const v of open.values()) menu.addItem((i) => i.setTitle(v.name).setIcon(v.icon).onClick(() => { this.settings.views.push(v); this.space = v.id; this.keyFilter = null; this.commit(); }));
    const r = e.currentTarget.getBoundingClientRect();
    menu.showAtPosition({ x: r.left, y: r.bottom }, e.currentTarget.ownerDocument);
  }

  // --- 키로 거르기 ---
  drawKeyFilter() {
    const el = this.keyFilterEl;
    el.empty();
    el.className = `input-right-decorator ${this.keyFilter ? 'mod-active-hotkey-filter' : 'clickable-icon'}`;
    el.onclick = null;
    if (this.keyFilter) {
      el.createSpan({ text: keyText(this.keyFilter) });
      const clear = el.createSpan('hotkey-filter-clear');
      setIcon(clear, 'x');
      setTooltip(clear, '키 거름 지우기');
      clear.onclick = () => this.setKeyFilter(null);
      return;
    }
    setIcon(el, 'keyboard');
    setTooltip(el, '키를 눌러 찾기');
    el.onclick = () => {
      el.className = 'input-right-decorator setting-hotkey mod-active';
      el.setText('키를 누르세요…');
      this.listen((key) => this.setKeyFilter(key), () => this.drawKeyFilter());
    };
  }

  setKeyFilter(key) { this.keyFilter = key; this.draw(); }

  drawFilters() {
    this.filtersEl.empty();
    this.filtersEl.parentElement.toggle(!this.keyFilter);
    for (const [id, name] of FILTERS) this.press(this.filtersEl.createDiv({ cls: 'setting-group-filter', text: name }), () => { this.filter = id; this.drawFilters(); this.drawList(); }).toggleClass('is-active', this.filter === id);
  }

  // --- 키 받기: 옵시디언 단축키 화면과 같은 방식으로 scope를 잠시 얹는다 ---
  listen(done, cancel) {
    this.stopListening();
    const scope = new Scope();
    this.stop = () => { this.app.keymap.popScope(scope); this.stop = null; cancel(); };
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

  // --- 명령 목록 ---
  /** 이 공간에서 키를 눌렀을 때 살펴보는 순서대로 늘어놓은 모든 단축키 */
  hotkeysIn(space) {
    const spaces = this.plugin.allSpaces(), parent = spaces.find((s) => s.id === space)?.parent;
    const chain = [...new Set([space, parent, 'any'].filter(Boolean))];
    return [
      ...chain.flatMap((id) => this.settings.rules.filter((r) => r.space === id).map((rule) => ({ rule, from: id, command: rule.command, key: rule.key, on: rule.on }))),
      ...this.plugin.baseHotkeys().map((h) => ({ base: h.id, from: 'obsidian', command: h.command, key: h.key, on: !this.settings.base[h.id] })),
    ].filter((h) => h.command && h.key);
  }

  commandName(id) { return this.app.commands.commands[id]?.name || `${id} (지금 없는 명령)`; }
  spaceName(id) { return id === 'obsidian' ? '옵시디언 단축키' : this.plugin.allSpaces().find((s) => s.id === id)?.name || id; }

  drawList() {
    this.stopListening();
    const scroller = this.containerEl, top = scroller.scrollTop;
    this.listEl.empty();
    if (this.keyFilter) this.drawByKey(); else this.drawCommands();
    if (!this.listEl.childElementCount) new Setting(this.listEl).setName('찾은 명령이 없습니다.').settingEl.addClass('mod-empty-state');
    scroller.scrollTop = top;
  }

  drawCommands() {
    const all = this.hotkeysIn(this.space), byCommand = new Map();
    for (const h of all) byCommand.set(h.command, [...(byCommand.get(h.command) || []), h]);
    const isMine = (h) => (h.rule ? h.from === this.space : this.space === 'any' && !h.on);
    const ids = new Set([...Object.keys(this.app.commands.commands), ...all.filter((h) => h.rule).map((h) => h.command)]);
    const rows = [...ids].map((id) => ({ id, name: this.commandName(id), keys: byCommand.get(id) || [] })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const search = this.query.trim() ? prepareFuzzySearch(this.query.trim()) : null;
    for (const row of rows) {
      if (search && !search(row.name) && !search(row.id)) continue;
      if (this.filter === 'assigned' && !row.keys.length) continue;
      if (this.filter === 'mine' && !row.keys.some(isMine)) continue;
      if (this.filter === 'none' && row.keys.length) continue;
      this.drawCommand(row, all);
    }
  }

  drawCommand({ id, name, keys }, all) {
    const setting = new Setting(this.listEl).setName(name), control = setting.controlEl;
    const chips = control.createDiv('setting-command-hotkeys');
    for (const h of keys) this.drawChip(chips, h, all, h.rule ? h.from === this.space : this.space === 'any');
    if (!keys.length) chips.createSpan({ cls: 'setting-hotkey mod-empty', text: '미할당됨' });

    if (this.space === 'any' && keys.some((h) => h.base && !h.on)) this.rowIcon(control, 'setting-restore-hotkey-button', 'rotate-ccw', '기본값으로 되돌리기', () => {
      for (const h of keys) delete this.settings.base[h.base];
      this.commit();
    });
    const add = this.rowIcon(control, 'setting-add-hotkey-button', 'plus-circle', `${this.spaceName(this.space)}에 단축키 추가`, () => this.askKey(chips, add, (key) => this.addRule(id, key)));
  }

  rowIcon(parent, cls, icon, label, run) {
    const el = this.press(parent.createSpan(`clickable-icon ${cls}`), run);
    setIcon(el, icon);
    setTooltip(el, label);
    return el;
  }

  askKey(chips, button, done) {
    chips.querySelector('.mod-empty')?.hide();
    const wait = chips.createSpan({ cls: 'setting-hotkey mod-active ks-wait', text: '키를 누르세요…' });
    button?.addClass('mod-active');
    this.listen(done, () => { wait.remove(); button?.removeClass('mod-active'); chips.querySelector('.mod-empty')?.show(); });
  }

  drawChip(parent, h, all, editable) {
    const first = h.on && all.find((x) => x.on && sameKey(x.key, h.key));
    const waits = first && first.command !== h.command;
    const chip = parent.createSpan({ cls: 'setting-hotkey', text: keyText(h.key, ' + ') });
    chip.toggleClass('ks-mine', !!h.rule && editable);
    chip.toggleClass('ks-inherited', !editable);
    chip.toggleClass('ks-waits', !!waits);
    chip.toggleClass('ks-off', !h.on);
    const notes = [];
    if (!h.on) notes.push('꺼 둔 단축키입니다.');
    if (waits) notes.push(`‘${this.commandName(first.command)}’이(가) 먼저입니다.`);
    if (!editable) notes.push(`${this.spaceName(h.from)}에서 이어받았습니다.`);
    if (h.rule && isPlain(h.key)) notes.push('글을 쓰는 중에는 작동하지 않습니다.');
    notes.push('누르면 이 키를 쓰는 곳을 모두 봅니다.');
    setTooltip(chip, notes.join('\n'));
    chip.addEventListener('click', (e) => { if (!e.defaultPrevented) this.setKeyFilter(h.key); });
    if (!editable) return;
    chip.addEventListener('contextmenu', (e) => { e.preventDefault(); this.chipMenu(h, parent).showAtMouseEvent(e); });
    if (h.base && !h.on) return;
    const remove = chip.createSpan('setting-hotkey-icon setting-delete-hotkey');
    setIcon(remove, 'x');
    setTooltip(remove, h.rule ? '단축키 지우기' : 'Keyspace에서 이 단축키 끄기');
    remove.addEventListener('click', (e) => { e.preventDefault(); this.removeKey(h); });
  }

  chipMenu(h, chips) {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle('키 바꾸기').setIcon('keyboard').onClick(() => this.askKey(chips, null, (key) => this.changeKey(h, key))));
    menu.addItem((i) => i.setTitle(h.on ? '잠시 끄기' : '다시 켜기').setIcon(h.on ? 'toggle-left' : 'toggle-right').onClick(() => { this.turn(h, !h.on); this.commit(); }));
    if (h.rule) menu.addItem((i) => i.setTitle('지우기').setIcon('trash-2').setWarning(true).onClick(() => this.removeKey(h)));
    return menu;
  }

  turn(h, on) {
    if (h.rule) h.rule.on = on;
    else if (on) delete this.settings.base[h.base];
    else this.settings.base[h.base] = { on: false };
  }

  removeKey(h) {
    if (h.rule) this.settings.rules.remove(h.rule); else this.turn(h, false);
    this.commit();
  }

  /** 옵시디언 단축키는 고칠 수 없으므로 끄고 새 키를 ‘어디서나’에 넣는다. */
  changeKey(h, key) {
    if (h.base) { if (this.addRule(h.command, key)) { this.turn(h, false); this.commit(); } return; }
    if (this.isAllowed(h.rule.space, key)) { h.rule.key = key; this.commit(); }
  }

  isAllowed(space, key) {
    if (!TYPING_SPACES.includes(space) || !isPlain(key)) return true;
    new Notice('글을 쓰는 공간에는 Ctrl이나 Alt를 섞은 키와 F1~F12만 넣을 수 있습니다.');
    return false;
  }

  addRule(command, key) {
    if (!this.isAllowed(this.space, key)) return false;
    const same = this.settings.rules.find((r) => r.space === this.space && r.command === command && sameKey(r.key, key));
    if (same) same.on = true; else this.settings.rules.push({ space: this.space, command, key, on: true });
    if (isPlain(key) && /delete|trash|remove/.test(command)) new Notice(`‘${this.commandName(command)}’에 글자 키를 지정했습니다. 글을 쓰지 않을 때 누르면 바로 실행되니 주의하세요.`, 8000);
    this.commit();
    return true;
  }

  /** 한 키가 공간마다 하는 일 */
  drawByKey() {
    const spaces = this.plugin.allSpaces(), depth = (s) => (s.id === 'any' ? 2 : s.parent ? 0 : 1);
    const search = this.query.trim() ? prepareFuzzySearch(this.query.trim()) : null;
    const shown = (h) => sameKey(h.key, this.keyFilter) && (!search || search(this.commandName(h.command)));
    const section = (title, list) => {
      if (!list.length) return;
      this.listEl.createDiv({ cls: 'ks-section', text: title });
      for (const h of list) this.drawChip(new Setting(this.listEl).setName(this.commandName(h.command)).controlEl.createDiv('setting-command-hotkeys'), h, list, true);
    };
    for (const s of [...spaces].sort((a, b) => depth(a) - depth(b))) {
      section((s.parent ? `${this.spaceName(s.parent)} › ` : '') + s.name, this.hotkeysIn(s.id).filter((h) => h.rule && h.from === s.id && shown(h)));
    }
    section(this.spaceName('obsidian'), this.hotkeysIn('any').filter((h) => h.base && shown(h)));
  }
}
