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
    this.wroteAt = new WeakMap();
    this.aimed = new WeakSet();
    this.watched = new WeakSet();
  }

  /** 마우스 위치만 적어 둔다. 어느 화면 위인지는 키를 누를 때 계산한다. */
  watch(doc) {
    if (this.watched.has(doc)) return;
    this.watched.add(doc);
    this.plugin.registerDomEvent(doc, 'pointermove', (e) => this.moved(doc, e.clientX, e.clientY), { capture: true, passive: true });
    this.plugin.registerDomEvent(doc.documentElement, 'pointerleave', () => this.pointer.delete(doc));
    this.plugin.registerDomEvent(doc, 'focusin', () => this.wrote(doc), { capture: true, passive: true });
  }

  /** 손이 스친 정도는 마우스를 옮긴 것으로 세지 않는다. */
  moved(doc, x, y) {
    this.pointer.set(doc, [x, y]);
    const from = this.wroteAt.get(doc);
    if (!from || Math.hypot(x - from[0], y - from[1]) >= 8) this.aimed.add(doc);
  }

  /** 글을 쓰기 시작하거나 글자를 쳤다. 여기서 마우스를 옮겨야 마우스를 따른다. */
  wrote(doc) {
    this.wroteAt.set(doc, this.pointer.get(doc));
    this.aimed.delete(doc);
  }

  /** 글을 쓰던 중에 마우스로 가리킨 화면 */
  aimedLeaf(doc) {
    const at = this.pointer.get(doc);
    return at && this.aimed.has(doc) ? this.leafAt(doc.elementFromPoint(...at)) : null;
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
    let leaf = active, writing = typing;
    if (typing) {
      const cursor = this.leafAt(doc.activeElement) || active;
      leaf = (this.plugin.settings.basis === 'hover' && this.aimedLeaf(doc)) || cursor;
      writing = leaf === cursor;
    } else if (this.plugin.settings.basis === 'hover' && this.pointer.has(doc)) leaf = this.leafAt(doc.elementFromPoint(...this.pointer.get(doc))) || active;
    return { leaf, typing, chain: this.chain(leaf?.view, writing, doc) };
  }

  chain(view, writing, doc) {
    const type = view?.getViewType();
    if (type === 'markdown') return [view.getMode() === 'preview' ? 'read' : 'edit', 'note', 'any'];
    if (type === 'canvas') return writing && doc.activeElement.closest('.canvas-node') ? ['card', 'canvas', 'any'] : ['canvas', 'any'];
    return type ? [type, 'any'] : ['any'];
  }
}

/** 명령이 아니라서 옵시디언 단축키 목록에 없는 기본 편집 키 */
const EDIT_KEYS = { 'Ctrl+C': '복사', 'Ctrl+X': '잘라내기', 'Ctrl+V': '붙여넣기', 'Ctrl+Shift+V': '서식 없이 붙여넣기', 'Ctrl+A': '모두 선택', 'Ctrl+Z': '실행 취소', 'Ctrl+Y': '다시 실행', 'Ctrl+Shift+Z': '다시 실행' };

// ---------- 화면의 단추 ----------
// 명령이 아닌 단추에도 키를 줄 수 있도록 단추의 생김새를 적어 두고, 키를 누르면 찾아서 대신 누른다.
const BUTTONS = 'button, .clickable-icon, .canvas-control-item, [role="button"]';
const NOT_BUTTONS = '.modal, .menu, .prompt, .popover, .workspace-tab-header, .notice';
const STATE_CLASS = /^(is-|has-|mod-active$|on$|active$|selected$|tappable$)/;

function describeButton(el) {
  const label = (el.getAttribute('aria-label') || el.title || el.textContent).trim().slice(0, 60);
  const classes = [...el.classList].filter((c) => !STATE_CLASS.test(c));
  const data = [...el.attributes].filter((a) => a.name.startsWith('data-') && !/^data-(tooltip|state)/.test(a.name) && a.value).map((a) => [a.name, a.value]);
  return label ? { label, tag: el.tagName.toLowerCase(), classes, data } : null;
}

/** 확실히 그 단추일 때만 돌려준다. 이름이 바뀌는 단추는 data 값이나 유일한 생김새로 알아본다. */
function findButton(button, roots) {
  const kind = button.tag + button.classes.map((c) => `.${CSS.escape(c)}`).join('');
  for (const { root, skip } of roots) {
    const same = [...root.querySelectorAll(kind)].filter((el) => !(skip && el.closest(skip)) && el.isShown());
    const byData = button.data.length ? same.filter((el) => button.data.every(([k, v]) => el.getAttribute(k) === v)) : [];
    if (byData.length === 1) return byData[0];
    const byLabel = same.filter((el) => describeButton(el)?.label === button.label);
    if (byLabel.length === 1) return byLabel[0];
    if (same.length === 1) return same[0];
  }
  return null;
}

const titleOf = (item) => item.titleEl.textContent.trim();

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
    const composing = e.isComposing || e.keyCode === 229;
    if (composing || isPlain({ mods: ctx.modifiers, key: ctx.vkey || '' })) this.plugin.spaces.wrote(eventDocument(e));
    if (composing) return null;
    const rules = this.plugin.settings.rules.filter((r) => r.on && r.command && matches(r.key, ctx));
    if (!rules.length) return null;
    const { leaf, typing, chain } = this.plugin.spaces.now(eventDocument(e));
    for (const space of chain) {
      for (const rule of rules) {
        if (rule.space !== space || (typing && isPlain(rule.key))) continue;
        const cmd = rule.button?.path ? this.plugin.rightClick.menuCommand(rule.button, space === 'any' ? null : leaf, eventDocument(e)) : rule.button ? this.buttonCommand(rule.button, leaf) : this.app.commands.commands[rule.command];
        if (cmd && this.tryCommand(cmd, space === 'any' ? null : leaf, e)) return true;
      }
    }
    return null;
  }

  /** 단추를 명령처럼 다룬다. 지금 화면에서 먼저 찾고, 없으면 리본처럼 화면 밖에 있는 단추를 찾는다. */
  buttonCommand(button, leaf) {
    const usable = () => this.usableButton(button, leaf);
    return { id: button.label, checkCallback: (checking) => { const el = usable(); if (el && !checking) el.click(); return !!el; } };
  }

  usableButton(button, leaf) {
    const docs = new Set([leaf?.view.containerEl.ownerDocument || document, document]);
    const roots = [...(leaf ? [{ root: leaf.view.containerEl }] : []), ...[...docs].map((doc) => ({ root: doc.body, skip: `.workspace-leaf-content, ${NOT_BUTTONS}` }))];
    const el = findButton(button, roots);
    return el && !el.disabled && !el.hasClass('is-disabled') ? el : null;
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
      this.attached = (this.router = new KeyRouter(this)).attach();
      if (this.attached) {
        this.joinButtons('side-dock-ribbon-action', (label) => this.ribbonCommand(label));
        (this.labels = new KeyLabels(this)).attach();
        (this.rightClick = new RightClick(this)).attach();
      }
      else new Notice('Keyspace가 이 옵시디언 버전에서 작동하지 않습니다. 원래 단축키는 그대로입니다.');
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

  commandName(id) {
    if (id.startsWith('button:')) return `단추: ${id.slice(7)}`;
    if (id.startsWith('menu:')) return `메뉴: ${id.slice(5)}`;
    return this.app.commands.commands[id]?.name || `${id} (지금 없는 명령)`;
  }

  spaceName(id) { return id === 'obsidian' ? '옵시디언 단축키' : this.allSpaces().find((s) => s.id === id)?.name || id; }

  isAllowed(space, key) {
    if (!TYPING_SPACES.includes(space) || !isPlain(key)) return true;
    new Notice('글을 쓰는 공간에는 Ctrl이나 Alt를 섞은 키와 F1~F12만 넣을 수 있습니다.');
    return false;
  }

  /**
   * 이 키를 넣으면 겹치는 것들. 키를 넣는 모든 길이 이것으로 확인한다.
   * same: 같은 공간이라 하나만 작동한다. over: 상대가 그 키를 쓸 곳이 없어진다.
   * apart: 공간이 달라 서로 방해하지 않는다. under: 더 좁은 공간에서는 상대가 실행된다.
   */
  overlaps({ space, command, key, replace }) {
    const spaces = this.allSpaces(), parentOf = (id) => (id === 'any' ? null : spaces.find((s) => s.id === id)?.parent || 'any');
    const contains = (wide, id) => { for (let p = parentOf(id); p; p = parentOf(p)) if (p === wide) return true; return false; };
    const kind = (other) => (other === space ? 'same' : contains(other, space) ? 'apart' : contains(space, other) ? 'under' : null);
    const found = this.settings.rules
      .filter((r) => r.on && r !== replace && r.command !== command && sameKey(r.key, key) && kind(r.space))
      .map((rule) => ({ kind: kind(rule.space), rule, where: this.spaceName(rule.space), name: this.commandName(rule.command) }));
    for (const h of this.baseHotkeys()) {
      if (h.command !== command && !this.settings.base[h.id] && sameKey(h.key, key)) found.push({ kind: this.leavesNothing(space, h.command) ? 'over' : 'apart', where: '옵시디언', command: h.command, name: this.commandName(h.command) });
    }
    const edit = EDIT_KEYS[keyText(key)];
    if (edit) found.push({ kind: 'over', where: '기본 편집 키', name: edit });
    // 지금 그 키를 실제로 쓰고 있는 것이 앞에 온다: 같은 공간, 가까운 공간, 어디서나, 옵시디언 순서
    const rank = (o) => (o.kind === 'same' ? 0 : o.kind === 'under' ? 4 : !o.rule ? 3 : o.rule.space === 'any' ? 2 : 1);
    return found.sort((x, y) => rank(x) - rank(y));
  }

  /** 이 공간에 키를 넣으면 옵시디언 명령이 그 키를 쓸 곳이 없어지는가. 편집 명령은 노트에서만 쓴다. */
  leavesNothing(space, command) {
    const cmd = this.app.commands.commands[command];
    return space === 'any' || (['note', 'edit'].includes(space) && !!(cmd?.editorCallback || cmd?.editorCheckCallback));
  }

  /** 겹친 것 가운데 이번에 키를 내주게 되는 것. 이미 다른 단축키에 가려져 있던 것은 뺀다. */
  displaced(found) {
    const same = found.filter((o) => o.kind === 'same');
    const first = found.find((o) => o.kind !== 'under');
    const list = same.length ? same : first?.kind === 'over' ? [first] : [];
    return list.map((o) => ({ ...o, command: o.rule?.command || o.command, button: o.rule?.button })).filter((o) => o.command);
  }

  /** 단축키를 넣는다. replace가 있으면 그 단축키를 고친다. 같은 공간에서 겹치면 move일 때만 상대에게서 키를 빼고 넣는다. */
  assign({ space, command, key, button, replace, move }) {
    if (!this.isAllowed(space, key)) return false;
    const { rules } = this.settings;
    const taken = this.overlaps({ space, command, key, replace }).filter((o) => o.kind === 'same');
    if (taken.length && !move) return false;
    for (const { rule } of taken) rules.remove(rule);
    const same = rules.find((r) => r !== replace && r.space === space && r.command === command && sameKey(r.key, key));
    if (same) { same.on = true; if (replace) rules.remove(replace); }
    else if (replace) Object.assign(replace, { space, key, on: true });
    else {
      const known = button || rules.find((r) => r.command === command && r.button)?.button;
      rules.push({ space, command, key, on: true, ...(known && { button: known }) });
    }
    if (isPlain(key) && /delete|trash|remove|삭제|지우기/.test(command)) new Notice(`‘${this.commandName(command)}’에 글자 키를 지정했습니다. 글을 쓰지 않을 때 누르면 바로 실행되니 주의하세요.`, 8000);
    this.save();
    return true;
  }

  /** 왼쪽 리본의 단추와 이름이 같은, 같은 플러그인의 명령. 하나로 딱 떨어질 때만 돌려준다. */
  ribbonCommand(title) {
    const items = this.app.workspace.leftRibbon.items.filter((i) => i.title === title);
    if (items.length !== 1) return null;
    const plugin = items[0].id.slice(0, -title.length - 1), core = this.app.internalPlugins.plugins[plugin]?.instance?.name;
    const same = Object.values(this.app.commands.commands).filter(({ id, name }) => (core ? name === `${core}: ${title}` : id.startsWith(`${plugin}:`) && name.endsWith(`: ${title}`)));
    return same.length === 1 ? same[0].id : null;
  }

  /** 예전에 단추로 지정한 것 가운데 같은 일을 하는 명령이 있으면 명령으로 바꿔 적는다. */
  joinButtons(kind, commandOf) {
    const { rules } = this.settings;
    let changed = false;
    for (const rule of [...rules]) {
      const command = rule.button?.classes?.includes(kind) && commandOf(rule.button.label);
      if (!command) continue;
      changed = true;
      if (rules.some((x) => x !== rule && x.space === rule.space && x.command === command && sameKey(x.key, rule.key))) rules.remove(rule);
      else { rule.command = command; delete rule.button; }
    }
    if (changed) this.save();
  }

  /** Keyspace에서 지정해 실제로 작동하는 키. 같은 공간에서 다른 것에 밀린 키는 뺀다. */
  ownKeys(command) {
    const on = this.settings.rules.filter((x) => x.on);
    return on.filter((x) => x.command === command && on.find((y) => y.space === x.space && sameKey(y.key, x.key)) === x);
  }

  /** 옵시디언 단축키가 Keyspace에 밀리거나 꺼져서 더는 작동하지 않는가. 이유가 되는 것을 돌려준다. */
  takenBy(hotkey) {
    if (this.settings.base[hotkey.id]) return '꺼짐';
    const rule = this.settings.rules.find((x) => x.on && x.command !== hotkey.command && sameKey(x.key, hotkey.key) && this.leavesNothing(x.space, hotkey.command));
    return rule ? this.commandName(rule.command) : null;
  }

  ruleText(rule) { return keyText(rule.key, ' + ') + (rule.space === 'any' ? '' : ` (${this.spaceName(rule.space)})`); }

  save() {
    this.labels?.refresh();
    return this.saveData(this.settings);
  }
};

// ---------- 화면에 키 보여 주기 ----------
/** 옵시디언이 단축키를 적는 곳마다 Keyspace의 키를 함께 적는다. 옵시디언의 설정은 바꾸지 않는다. */
class KeyLabels {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.patches = [];
    this.pills = new WeakMap();
  }

  attach() {
    const { app, plugin } = this;
    this.patch(app.hotkeyManager, 'printHotkeyForCommand', (original) => (id) => {
      this.asked?.push(id);
      return this.guard(() => {
        const mine = plugin.ownKeys(id).filter((x) => x.space === 'any'), key = this.mainKey(id);
        return mine.length ? mine.map((x) => keyText(x.key, ' + ')).join(', ') : key === undefined ? original(id) : key ? keyText(key, ' + ') : '';
      }, () => original(id));
    });
    // 앱 메뉴 막대. 여기 적힌 키는 보여 주기만 하고 눌러도 메뉴가 받지 않는다.
    this.patch(app.appMenuBarManager, 'applyHotkeys', (original) => (items) => {
      original(items);
      this.guard(() => {
        for (const item of items) {
          const key = item.appCommand && this.mainKey(item.appCommand);
          if (key) item.accelerator = app.appMenuBarManager.getAcceleratorFromHotkey({ modifiers: key.mods.split(','), key: key.key });
          else if (key === null) item.accelerator = '';
        }
      });
    });
    const hook = () => this.hook();
    hook();
    plugin.registerEvent(app.workspace.on('layout-change', hook));
    plugin.registerEvent(app.internalPlugins.on('change', hook));

    const watched = new WeakSet();
    const watch = (doc) => {
      if (watched.has(doc)) return;
      watched.add(doc);
      // 도움말은 마우스 위치가 기록되기 전에 뜨기도 하므로 올라간 것을 따로 적어 둔다
      let hovered = null;
      plugin.registerDomEvent(doc, 'pointerover', (e) => { hovered = e.target; }, { capture: true, passive: true });
      const observer = new doc.win.MutationObserver((list) => {
        for (const { addedNodes } of list) for (const el of addedNodes) if (el.classList?.contains('tooltip')) this.guard(() => this.addToTooltip(el, hovered));
      });
      observer.observe(doc.body, { childList: true });
      plugin.register(() => observer.disconnect());
    };
    watch(document);
    app.workspace.iterateAllLeaves((leaf) => watch(leaf.view.containerEl.doc));
    plugin.registerEvent(app.workspace.on('window-open', (_, win) => watch(win.document)));

    plugin.register(() => {
      for (const { target, name, own, original, wrapper } of this.patches) {
        if (target[name] !== wrapper) continue;
        if (own) target[name] = original; else delete target[name];
      }
      this.refresh();
    });
  }

  /** 표시하다 난 오류가 옵시디언의 화면을 막지 않게 한다. */
  guard(run, fallback = () => {}) {
    try { return run(); } catch (err) { console.error('Keyspace: 키를 표시하지 못했습니다', err); return fallback(); }
  }

  patch(target, name, make) {
    if (!target?.[name] || this.patches.some((p) => p.target === target && p.name === name)) return false;
    const own = Object.hasOwn(target, name), original = target[name], wrapper = make(own ? original : original.bind(target));
    target[name] = wrapper;
    this.patches.push({ target, name, own, original, wrapper });
    return true;
  }

  /** 새 탭, 명령 팔레트, / 명령 목록, 옵시디언 단축키 화면은 늦게 생길 수 있어 보일 때마다 확인한다. */
  hook() {
    const { app } = this, self = this, core = app.internalPlugins.plugins;
    app.workspace.iterateAllLeaves(({ view }) => {
      if (view.getViewType() !== 'empty' || !view.updateActions) return;
      const added = this.patch(Object.getPrototypeOf(view), 'updateActions', (original) => function (...args) {
        self.asked = [];
        try { original.apply(this, args); } finally {
          const pills = [...this.actionListEl.querySelectorAll('.empty-state-action')];
          if (pills.length === self.asked.length) pills.forEach((el, i) => self.pills.set(el, self.asked[i]));
          self.asked = null;
          self.guard(() => self.plugin.joinButtons('empty-state-action', (label) => self.pills.get(pills.find((el) => describeButton(el)?.label === label))));
        }
      });
      if (added) this.refresh();
    });
    for (const list of [core['command-palette']?.instance?.modal, core['slash-command']?.instance?.suggest]) {
      if (list) this.patch(Object.getPrototypeOf(list), 'renderSuggestion', (original) => function (match, el) {
        original.call(this, match, el);
        self.guard(() => self.addToSuggestion(match.item.id, el));
      });
    }
    const tab = app.setting.settingTabs.find((t) => t.id === 'hotkeys');
    this.patch(tab, 'renderHotkeyList', (original) => (...args) => { original(...args); this.guard(() => this.addToSettings(tab)); });
  }

  /** 열려 있는 새 탭과 앱 메뉴 막대를 다시 그린다. */
  refresh() {
    this.app.appMenuBarManager?.requestRender();
    this.app.workspace.iterateAllLeaves(({ view }) => { if (view.getViewType() === 'empty') view.updateActions?.(); });
  }

  baseOf(id) { return this.plugin.baseHotkeys().filter((h) => h.command === id); }

  /** 어디서나 통하는 대표 키 하나. 모두 빼앗겼으면 null, 옵시디언이 적던 그대로면 undefined */
  mainKey(id) {
    const { plugin } = this, mine = plugin.ownKeys(id).find((x) => x.space === 'any');
    if (mine) return mine.key;
    const base = this.baseOf(id), index = base.findIndex((h) => !plugin.takenBy(h));
    return index > 0 ? base[index].key : index < 0 && base.length ? null : undefined;
  }

  addToSuggestion(id, el) {
    const aux = el.querySelector('.suggestion-aux'), shown = [...aux.querySelectorAll('.suggestion-hotkey')], base = this.baseOf(id);
    if (shown.length === base.length) base.forEach((h, i) => { if (this.plugin.takenBy(h)) shown[i].remove(); });
    for (const rule of this.plugin.ownKeys(id).reverse()) aux.prepend(createEl('kbd', { cls: 'suggestion-hotkey', text: this.plugin.ruleText(rule) }));
  }

  /** 옵시디언 단축키 화면: 여기서 바꿀 수 없는 Keyspace의 키를 구분해 보여 준다. */
  addToSettings(tab) {
    const { plugin } = this, names = new Map();
    for (const { id, name } of Object.values(this.app.commands.commands)) names.set(name, names.has(name) ? null : id);
    for (const row of tab.hotkeyGroup.listEl.querySelectorAll('.setting-item')) {
      const id = names.get(row.querySelector('.setting-item-name')?.textContent), chips = row.querySelector('.setting-command-hotkeys');
      if (!id || !chips) continue;
      const base = this.baseOf(id), shown = [...chips.querySelectorAll('.setting-hotkey:not(.mod-empty, .mod-active)')];
      if (shown.length === base.length) base.forEach((h, i) => {
        const by = plugin.takenBy(h);
        if (!by) return;
        shown[i].addClass('keyspace-taken-key');
        setTooltip(shown[i], by === '꺼짐' ? 'Keyspace에서 꺼 둔 단축키입니다.' : `Keyspace에서 이 키를 ‘${by}’에 씁니다.`);
      });
      const own = plugin.ownKeys(id);
      if (own.length) chips.querySelector('.mod-empty')?.hide();
      for (const rule of own) setTooltip(chips.createSpan({ cls: 'setting-hotkey keyspace-own-key', text: plugin.ruleText(rule) }), 'Keyspace에서 지정한 단축키입니다. Keyspace 메뉴에서 바꿀 수 있습니다.');
    }
  }

  /** 단추나 메뉴 항목에 지정한 키. 이름이 같은 다른 화면의 것은 뺀다. */
  keysAt(command, home) {
    const spaces = this.plugin.allSpaces(), parent = (id) => spaces.find((s) => s.id === id)?.parent;
    const local = /^(button|menu):/.test(command) && home !== 'any';
    return this.plugin.ownKeys(command).filter((x) => !local || x.space === 'any' || x.space === home || parent(x.space) === home).map((x) => (x.space === home ? keyText(x.key, ' + ') : this.plugin.ruleText(x)));
  }

  addToTooltip(tip, el) {
    const { doc } = tip, target = el?.instanceOf(Element) && this.plugin.rightClick.buttonAt(el);
    const keys = target ? this.keysAt(target.command, target.space.id) : [];
    if (!keys.length || !tip.textContent.trim().startsWith(describeButton(el.closest(BUTTONS)).label)) return;
    const before = tip.getBoundingClientRect();
    tip.createDiv({ cls: 'keyspace-tooltip-key', text: keys.join(', ') });
    Object.assign(tip.style, { width: '', height: '' });
    const after = tip.getBoundingClientRect(), wider = after.width - before.width, taller = after.height - before.height;
    const beside = tip.hasClass('mod-right') || tip.hasClass('mod-left');
    const left = before.left - (tip.hasClass('mod-right') ? 0 : tip.hasClass('mod-left') ? wider : wider / 2), top = before.top - (beside ? taller / 2 : tip.hasClass('mod-top') ? taller : 0);
    tip.style.left = `${Math.max(4, Math.min(left, doc.body.clientWidth - after.width - 4))}px`;
    tip.style.top = `${Math.max(4, top)}px`;
  }

  addToMenu(menu) {
    for (const item of menu.items) {
      if (!item.titleEl) continue;
      item.dom.querySelector('.keyspace-menu-key')?.remove();
      const target = this.plugin.rightClick.describeItem(menu, item), keys = target ? this.keysAt(target.command, target.space.id) : [];
      if (keys.length) item.dom.createSpan({ cls: 'keyspace-menu-key', text: keys.join(', ') });
    }
  }
}

// ---------- 오른쪽 클릭으로 지정 ----------
class AssignModal extends Modal {
  /** replace: 고칠 단축키, key: 미리 누른 키, done: 확정한 뒤 할 일, lost: 방금 키를 내준 사정, queue: 이어서 물을 것들 */
  constructor(plugin, target, { replace, key, done, lost, queue = [] } = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.target = target;
    this.replace = replace;
    this.space = replace?.space || target.space.id;
    this.key = key || replace?.key || null;
    this.done = done;
    this.lost = lost;
    this.queue = queue;
    this.held = '';
    this.setTitle(lost ? '새 단축키 정하기' : replace ? '단축키 바꾸기' : '단축키 지정');
    this.scope.register(null, null, (e, ctx) => {
      e.preventDefault();
      // 앞 창에서 누르고 있던 키가 이어서 뜬 창에 들어오지 않게 반복 입력은 버린다
      if (e.repeat || e.isComposing || e.keyCode === 229) return false;
      // 키를 이미 골랐으면 Enter는 확정이다
      if (ctx.vkey === 'Enter' && !ctx.modifiers && this.key) { this.confirm(); return false; }
      this.key = { mods: ctx.modifiers, key: ctx.vkey };
      this.held = '';
      this.draw();
      return false;
    });
  }

  onOpen() {
    const { plugin, target } = this, spaces = plugin.allSpaces();
    if (!spaces.some((s) => s.id === target.space.id)) spaces.push(target.space);
    this.keyEl = new Setting(this.contentEl).setName(plugin.commandName(target.command)).setDesc(this.lost || '쓸 키를 누르세요. 확정하기 전에는 몇 번이든 다시 누를 수 있습니다.')
      .controlEl.createSpan('setting-hotkey keyspace-wait');
    if (target.button?.path && !target.button.opener) {
      const danger = target.button.danger, line = this.contentEl.createDiv(`keyspace-overlap keyspace-aim ${danger ? 'mod-same' : 'mod-under'}`);
      setIcon(line.createSpan('keyspace-overlap-icon'), danger ? 'alert-triangle' : 'mouse-pointer-2');
      line.createSpan({ text: `키를 누르는 순간 마우스가 올라가 있는 것이 대상이 됩니다.${danger ? ' 지우는 항목이니 주의하세요.' : ''}` });
    }
    this.overlapEl = this.contentEl.createDiv({ cls: 'keyspace-overlaps', attr: { role: 'alert' } });
    new Setting(this.contentEl).setName('공간').addDropdown((d) => {
      for (const s of spaces) d.addOption(s.id, (s.parent ? `${plugin.spaceName(s.parent)} › ` : '') + s.name);
      d.setValue(this.space).onChange((v) => { this.space = v; d.selectEl.blur(); this.draw(); });
    });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText(this.lost ? '건너뛰기' : '취소').onClick(() => this.close()))
      .addButton((b) => { this.okButton = b.setButtonText('확정').setCta().onClick(() => this.confirm()); });
    this.watchModifiers(this.modalEl.win);
    this.draw();
    // 첫 입력칸에 포커스가 가면 목록이 키를 받으므로 비워 둔다
    this.modalEl.win.setTimeout(() => this.modalEl.doc.activeElement?.blur(), 0);
  }

  onClose() {
    this.unwatch?.();
    this.askNext();
  }

  /** 키를 내준 단축키가 있으면 그 지정 창을 이어서 띄운다. */
  askNext() {
    const [next, ...queue] = this.queue;
    if (next) new AssignModal(this.plugin, next.target, { lost: next.lost, done: this.done, queue }).open();
  }

  /** 옵시디언은 Ctrl, Shift만 누른 것을 scope에 알려 주지 않으므로 직접 듣는다. */
  watchModifiers(win) {
    const show = (e) => {
      if (e.repeat || !['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      // 키를 고른 뒤 손을 떼는 것은 고른 키를 지우지 않는다
      if (e.type === 'keyup' && !this.held) return;
      this.held = [e.altKey && 'Alt', e.ctrlKey && 'Ctrl', e.metaKey && 'Meta', e.shiftKey && 'Shift'].filter(Boolean).join(',');
      this.draw();
    };
    const release = () => { this.held = ''; this.draw(); };
    win.addEventListener('keydown', show, true);
    win.addEventListener('keyup', show, true);
    win.addEventListener('blur', release);
    this.unwatch = () => {
      win.removeEventListener('keydown', show, true);
      win.removeEventListener('keyup', show, true);
      win.removeEventListener('blur', release);
    };
  }

  draw() {
    const { held, key, plugin, space, replace } = this;
    const found = key && !held ? plugin.overlaps({ space, command: this.target.command, key, replace }) : [];
    const taken = found.some((o) => o.kind === 'same');
    this.keyEl.setText(held ? keyText({ mods: held, key: '…' }, ' + ') : key ? keyText(key, ' + ') : '키를 누르세요…');
    this.keyEl.toggleClass('mod-active', !!held || !key);
    this.keyEl.toggleClass('keyspace-taken', taken);

    this.overlapEl.empty();
    // 다른 곳에서 실제로 실행되는 것 하나만 알리면 된다
    const apart = found.find((o) => o.kind === 'apart');
    for (const o of found) {
      if (o.kind === 'apart' && (o !== apart || taken)) continue;
      const line = this.overlapEl.createDiv(`keyspace-overlap mod-${o.kind}`);
      if (o.kind !== 'apart') setIcon(line.createSpan('keyspace-overlap-icon'), o.kind === 'under' ? 'info' : 'alert-triangle');
      line.createSpan({ text: {
        same: `같은 공간의 ‘${o.name}’에서 이미 쓰는 키입니다. 확정하면 그쪽의 새 키를 이어서 정합니다.`,
        over: `겹침: ${o.where}의 ‘${o.name}’ 대신 실행됩니다.`,
        apart: `${o.rule && o.rule.space !== 'any' ? `${o.where}의 다른 곳` : '다른 공간'}에서는 ${keyText(key, ' + ')} 키가 그대로 ‘${o.name}’입니다.`,
        under: `${o.where}에서는 이것 대신 ‘${o.name}’ 단축키가 실행됩니다.`,
      }[o.kind] });
    }
    this.okButton.setDisabled(!key).setButtonText(taken ? '옮겨서 확정' : '확정');
    this.okButton.buttonEl.toggleClass('mod-warning', taken);
    this.okButton.buttonEl.toggleClass('mod-cta', !taken);
  }

  lostText(o) {
    const { plugin, space, key, target } = this;
    return `${plugin.spaceName(space)}에서 ${keyText(key, ' + ')} 키를 ‘${plugin.commandName(target.command)}’에 내주었습니다. 대신 쓸 키를 누르세요. 건너뛰면 이 키 없이 둡니다.`;
  }

  confirm() {
    const { plugin, target, space, key } = this;
    const isNew = space === target.space.id && !plugin.allSpaces().some((s) => s.id === space);
    const unchanged = this.replace?.on && this.replace.space === space && sameKey(this.replace.key, key);
    const found = plugin.overlaps({ space, command: target.command, key, replace: this.replace });
    const displaced = plugin.displaced(found).filter((o) => o.kind === 'same' || !unchanged);
    if (!plugin.assign({ space, command: target.command, key, button: target.button, replace: this.replace, move: true })) return;
    if (isNew) { plugin.settings.views.push(target.space); plugin.save(); }
    new Notice(`${plugin.spaceName(space)}: ${keyText(key, ' + ')} → ${plugin.commandName(target.command)}`);
    this.done?.();
    const home = plugin.allSpaces().find((s) => s.id === space);
    this.queue = [...displaced.map((o) => ({ target: { command: o.command, button: o.button, space: home }, lost: this.lostText(o) })), ...this.queue];
    this.close();
  }
}

class RightClick {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.menus = new WeakMap(); }

  attach() {
    const { plugin, app } = this;
    const watched = new WeakSet();
    const watch = (win) => {
      if (watched.has(win)) return;
      watched.add(win);
      plugin.registerDomEvent(win, 'contextmenu', (e) => this.before(e), { capture: true });
      plugin.registerDomEvent(win, 'contextmenu', (e) => this.after(e));
      plugin.registerDomEvent(win, 'click', (e) => this.remember(e), { capture: true });
      // 옵시디언의 리본 단추와 명령 팔레트는 오른쪽 클릭에도 실행되므로 그 둘만 막는다.
      plugin.registerDomEvent(win, 'auxclick', (e) => {
        if (!this.off && e.button === 2 && e.target.instanceOf(Element) && (e.target.closest('.side-dock-ribbon-action') || this.commandAt(e.target))) e.stopImmediatePropagation();
      }, { capture: true });
    };
    watch(window);
    app.workspace.iterateAllLeaves((leaf) => watch(leaf.view.containerEl.win));
    plugin.registerEvent(app.workspace.on('window-open', (_, win) => watch(win)));

    // 이미 오른쪽 클릭 메뉴가 있는 단추라면 그 메뉴 안에 넣는다.
    const self = this, proto = Menu.prototype, original = proto.showAtPosition;
    const patched = function (...args) {
      if (self.pending) return self.runPending(this);
      self.menus.set(this.dom, { menu: this, origin: self.origin });
      try { if (self.target) self.fill(this, self.target); } catch (err) { console.error('Keyspace: 메뉴에 넣지 못했습니다', err); }
      self.target = null;
      plugin.labels.guard(() => plugin.labels.addToMenu(this));
      return original.apply(this, args);
    };
    proto.showAtPosition = patched;
    plugin.register(() => { this.off = true; this.target = this.pending = null; if (proto.showAtPosition === patched) proto.showAtPosition = original; });
  }

  before(e) {
    if (this.off || this.pending) return;
    if (e.target.instanceOf(Element) && e.target.closest('.menu')) { this.target = null; this.askMenuItem(e); return; }
    this.remember(e);
    this.target = this.off || !e.target.instanceOf(Element) ? null : this.commandAt(e.target) || this.buttonAt(e.target);
    if (this.target) e.view.setTimeout(() => { this.target = null; }, 0);
  }

  after(e) {
    if (!this.target || e.defaultPrevented) return;
    e.preventDefault();
    new Menu().addItem((i) => i.setSection('keyspace').setTitle(this.plugin.commandName(this.target.command)).setIsLabel(true)).showAtMouseEvent(e);
  }

  /** 다음에 열릴 메뉴가 어디서 열렸는지 적어 둔다. */
  remember(e) {
    if (!this.pending && e.target.instanceOf(Element) && !e.target.closest('.menu')) this.origin = { el: e.target, byButton: e.type === 'click', time: Date.now() };
  }

  /** 메뉴 안에서 오른쪽 클릭: 그 메뉴를 닫고 항목의 단축키 메뉴를 띄운다. */
  askMenuItem(e) {
    const target = this.menuItemAt(e.target);
    if (!target) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    target.root.hide();
    this.target = target;
    new Menu().addItem((i) => i.setSection('keyspace').setTitle(this.plugin.commandName(target.command)).setIsLabel(true)).showAtMouseEvent(e);
  }

  menuItemAt(el) {
    const { menu } = this.menus.get(el.closest('.menu')) || {}, item = menu?.items.find((i) => i.titleEl && i.dom.contains(el));
    return item ? this.describeItem(menu, item) : null;
  }

  describeItem(menu, item) {
    let origin = this.menus.get(menu.dom)?.origin;
    if (item.submenu || item.section === 'keyspace' || !item.callback) return null;
    const path = [titleOf(item)];
    while (menu.parentMenu) {
      const inner = menu;
      menu = menu.parentMenu;
      path.unshift(titleOf(menu.items.find((i) => i.submenu === inner)));
      origin = this.menus.get(menu.dom)?.origin;
    }
    if (!origin || origin.el.closest('.modal, .keyspace')) return null;

    const at = this.placeOf(origin.el), found = origin.byButton && origin.el.closest(BUTTONS), opener = found ? describeButton(found) : null;
    if (origin.byButton && !opener) return null;
    const from = opener ? [opener.label] : at === 'tab' ? ['탭'] : [];
    const button = { path, at, opener, danger: item.dom.hasClass('is-warning') };
    return { command: `menu:${[...from, ...path].join(' › ')}`, button, root: menu, space: at === 'view' ? this.homeOf(this.plugin.spaces.leafAt(origin.el)) : SPACES[0] };
  }

  placeOf(el) { return el.closest('.workspace-tab-header') ? 'tab' : this.plugin.spaces.leafAt(el) ? 'view' : 'outside'; }

  /** 메뉴 항목을 명령처럼 다룬다. leaf가 있으면 마우스도 그 화면 위에 있어야 한다. */
  menuCommand(button, leaf, doc) {
    const { plugin } = this;
    const find = () => {
      if (button.opener) return plugin.router.usableButton(button.opener, leaf || this.app.workspace.activeLeaf);
      const at = plugin.spaces.pointer.get(doc), el = at && doc.elementFromPoint(...at);
      return el && this.placeOf(el) === button.at && (!leaf || plugin.spaces.leafAt(el) === leaf) ? el : null;
    };
    return { id: button.path.join(' › '), checkCallback: (checking) => { const el = find(); if (el && !checking) this.openHidden(button, el, doc); return !!el; } };
  }

  /** 메뉴를 여는 동작을 그대로 하되, 메뉴가 화면에 나오기 직전에 가로채 항목만 실행한다. */
  openHidden(button, el, doc) {
    const pending = this.pending = { button };
    if (button.opener) el.click();
    else {
      const [clientX, clientY] = this.plugin.spaces.pointer.get(doc);
      el.dispatchEvent(new doc.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, view: doc.win, button: 2, clientX, clientY }));
    }
    // 옵시디언은 메뉴를 조금 늦게 띄우기도 한다
    doc.win.setTimeout(() => { if (this.pending === pending) { this.pending = null; this.missing(button); } }, 200);
  }

  runPending(menu) {
    const { button } = this.pending;
    this.pending = null;
    let items = menu, item;
    for (const title of button.path) {
      items?.sort();
      item = items?.items.find((i) => i.titleEl && !i.disabled && titleOf(i) === title);
      items = item?.submenu;
    }
    const { hideCallback } = menu;
    menu.hideCallback = null;
    if (item?.callback) item.callback(new MouseEvent('click')); else this.missing(button);
    hideCallback?.();
    return menu;
  }

  missing(button) { new Notice(`여기의 메뉴에는 지금 쓸 수 있는 ‘${button.path.join(' › ')}’이(가) 없습니다.`); }

  /** 명령 팔레트의 한 줄 */
  commandAt(el) {
    const modal = this.app.internalPlugins?.plugins['command-palette']?.instance?.modal, row = el.closest('.suggestion-item');
    if (!row || !modal?.modalEl?.contains(row)) return null;
    const id = modal.chooser?.values?.[modal.chooser.suggestions.indexOf(row)]?.item?.id;
    return id && this.app.commands.commands[id] ? { command: id, space: this.homeOf(this.app.workspace.activeLeaf), close: () => modal.close() } : null;
  }

  buttonAt(el) {
    const found = el.closest(BUTTONS);
    if (!found || found.closest(NOT_BUTTONS)) return null;
    const button = describeButton(found);
    if (!button) return null;
    const space = this.homeOf(this.plugin.spaces.leafAt(found));
    const command = this.plugin.labels.pills.get(found) || (found.hasClass('side-dock-ribbon-action') && this.plugin.ribbonCommand(button.label));
    return command ? { command, space } : { command: `button:${button.label}`, button, space };
  }

  /** 단추나 명령이 속한 공간. 모르는 화면이면 새 공간으로 쓸 이름과 아이콘을 함께 준다. */
  homeOf(leaf) {
    const type = leaf?.view.getViewType(), id = type === 'markdown' ? 'note' : type;
    if (!type || type === 'empty') return SPACES[0];
    return this.plugin.allSpaces().find((s) => s.id === id) || { id, name: leaf.view.getDisplayText(), icon: leaf.view.getIcon() };
  }

  fill(menu, target) {
    const { plugin } = this;
    const rule = plugin.settings.rules.find((r) => r.command === target.command && r.space === target.space.id) || plugin.settings.rules.find((r) => r.command === target.command);
    const ask = () => { target.close?.(); new AssignModal(plugin, target, { replace: rule }).open(); };
    menu.addItem((i) => i.setSection('keyspace').setTitle(rule ? `단축키 바꾸기… (${keyText(rule.key, ' + ')})` : '단축키 지정…').setIcon('command').onClick(ask));
    if (rule) menu.addItem((i) => i.setSection('keyspace').setTitle('단축키 지우기').setIcon('x').onClick(() => { plugin.settings.rules.remove(rule); plugin.save(); }));
  }
}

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
      .addSetting((s) => s.setName('공간 기준').setDesc('어느 공간의 단축키를 쓸지 정합니다. 글을 쓰는 중에는 커서가 있는 곳을 따르고, 마우스를 다른 공간으로 옮기면 그곳을 따릅니다.')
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
    if (space.id === 'any') return '모든 공간에서 씁니다. 옵시디언 단축키도 여기서 끌 수 있습니다. 화면의 단추, 메뉴 항목, 명령 팔레트의 명령을 오른쪽 클릭해도 지정됩니다.';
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

  commandName(id) { return this.plugin.commandName(id); }
  spaceName(id) { return this.plugin.spaceName(id); }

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
    // 예전에 같은 공간에 겹쳐 넣은 키는 하나만 작동하므로 눈에 띄게 한다
    const clash = h.rule && h.on && all.find((x) => x.rule && x.on && x.from === h.from && x.command !== h.command && sameKey(x.key, h.key));
    chip.toggleClass('ks-clash', !!clash);
    const notes = [];
    if (!h.on) notes.push('꺼 둔 단축키입니다.');
    if (clash) notes.push(`같은 공간에서 ‘${this.commandName(clash.command)}’ 단축키와 겹칩니다.`);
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
    menu.addItem((i) => i.setTitle(h.on ? '잠시 끄기' : '다시 켜기').setIcon(h.on ? 'toggle-left' : 'toggle-right').onClick(() => this.toggleKey(h)));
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

  /** 다시 켤 때도 그사이 다른 단축키가 같은 키를 쓰게 되었을 수 있다. */
  toggleKey(h) {
    if (h.rule && !h.on) return this.assign({ space: h.rule.space, command: h.command, key: h.key, replace: h.rule });
    this.turn(h, !h.on);
    this.commit();
  }

  /** 옵시디언 단축키는 고칠 수 없으므로 끄고 새 키를 ‘어디서나’에 넣는다. */
  changeKey(h, key) {
    if (h.rule) this.assign({ space: h.rule.space, command: h.command, key, replace: h.rule });
    else this.assign({ space: 'any', command: h.command, key }, () => { this.turn(h, false); this.commit(); });
  }

  addRule(command, key) { this.assign({ space: this.space, command, key }); }

  /** 겹치는 것이 없으면 바로 넣고, 있으면 지정 창에서 보여 주고 확정받는다. */
  assign(rule, done = () => this.draw()) {
    if (!this.plugin.isAllowed(rule.space, rule.key)) return;
    if (this.plugin.overlaps(rule).every((o) => o.kind === 'apart')) { if (this.plugin.assign(rule)) done(); return; }
    const space = this.plugin.allSpaces().find((s) => s.id === rule.space);
    new AssignModal(this.plugin, { command: rule.command, space }, { replace: rule.replace, key: rule.key, done }).open();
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
