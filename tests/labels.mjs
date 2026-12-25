// node tests/labels.mjs : Keyspace에서 지정한 키가 옵시디언의 모든 곳에 표시되는지 실제 마우스와 키 신호로 시험한다.
process.env.KS_TEST ||= '.test-labels'; process.env.KS_PORT ||= '9399';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
const { S, connect, sleep, start, stop } = await import('./lib.mjs');

const V = `${S}/vault`, own = `${V}/.obsidian/plugins/keyspace`, root = new URL('..', import.meta.url).pathname.slice(1);
mkdirSync(own, { recursive: true });
for (const f of ['main.js', 'manifest.json', 'styles.css']) copyFileSync(root + f, `${own}/${f}`);
const old = (label, key) => ({ space: 'any', command: `button:${label}`, key, on: true, button: { label, tag: 'div', classes: ['clickable-icon', 'side-dock-ribbon-action'], data: [] } });
writeFileSync(`${own}/data.json`, JSON.stringify({ rules: [old('새 베이스 생성하기', { mods: 'Ctrl', key: 'W' })] }));
for (const [f, t] of [['hotkeys', '{}'], ['workspace', '{}'], ['community-plugins', '[]']]) writeFileSync(`${V}/.obsidian/${f}.json`, t);
writeFileSync(`${V}/a.md`, '본문'); writeFileSync(`${V}/b.canvas`, '{"nodes":[{"id":"n","type":"text","text":"카드","x":-150,"y":-60,"width":300,"height":120}],"edges":[]}');

let c, n = 0; const failed = [], CA = 3;
const ok = (name, got, want) => { n++; const good = JSON.stringify(got) === JSON.stringify(want); if (!good) failed.push(name); console.log(good ? '통과' : '실패', name, good ? '' : `→ ${JSON.stringify(got)} (기대 ${JSON.stringify(want)})`); };
const mouse = async (find, button = 'left') => {
  let at; for (let i = 0; i < 40 && !at; i++) { at = await c.run(`(()=>{const e=${find};if(!e)return null;const r=e.getBoundingClientRect();return r.width?[r.left+r.width/2,r.top+r.height/2]:null})()`); if (!at) await sleep(50); }
  if (!at) throw Error(`안 보임: ${find}`);
  const [x, y] = at; await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 });
  await sleep(150);
};
const item = (text) => `[...document.querySelectorAll('.menu-item')].find(e=>e.textContent.includes('${text}'))`;
const menu = () => c.run(`[...document.querySelectorAll('.menu .menu-item')].map(e=>e.textContent).filter(t=>t.includes('단축키'))`);
const last = () => c.run(`(()=>{const r=P().settings.rules.at(-1);return r&&[r.space,r.command,r.key.mods,r.key.key]})()`);
const chip = () => c.run(`document.querySelector('.modal .keyspace-wait')?.textContent`);
const okButton = `[...document.querySelectorAll('.modal button')].find(e=>e.textContent.includes('확정'))`;
const hold = async (type, key, modifiers) => { await c.send('Input.dispatchKeyEvent', { type, key, code: `${key}Left`, windowsVirtualKeyCode: { Control: 17, Shift: 16, Alt: 18 }[key], modifiers }); await sleep(60); return chip(); };
const enter = async () => { await c.key('Enter', 0, { vk: 13 }); await sleep(120); await skip(); };
// 교체 뒤에 이어서 뜨는 창을 건너뛴다
const skip = async () => { for (let i = 0; i < 9 && await c.run(`[...document.querySelectorAll('.modal button')].some(e=>e.textContent==='건너뛰기')`); i++) { await c.key('Escape', 0, { vk: 27 }); await sleep(120); } };
const esc = async () => { await c.key('Escape', 0, { vk: 27 }); await sleep(120); };

setTimeout(() => { console.log('실패 75초 안에 끝나지 않음'); stop(); process.exit(2); }, 75000).unref();
try {
  await start(); c = await connect(); await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.run(`(async()=>{window.sleep=ms=>new Promise(r=>setTimeout(r,ms));window.P=()=>app.plugins.plugins.keyspace;await app.plugins.setEnable(true);await app.plugins.loadManifests();await app.plugins.enablePlugin('keyspace');
    for(let i=0;i<20;i++){([...document.querySelectorAll('.mod-trust-folder button')].at(-1))?.click();document.querySelectorAll('.modal-close-button').forEach(b=>b.click());await sleep(100)}app.setting.close();
    window.l1=app.workspace.getLeaf(false);await l1.openFile(app.vault.getAbstractFileByPath('a.md'),{state:{mode:'preview'}});window.l2=app.workspace.getLeaf('split');await l2.openFile(app.vault.getAbstractFileByPath('b.canvas'));app.workspace.leftSplit.expand();
    window.N=0;l1.view.addAction('star','시험 단추',()=>{N++});await sleep(500)})()`);

  const reset = () => c.run(`(()=>{const p=P(),s=p.settings;s.rules.length=0;s.base={};p.save();document.querySelectorAll('.notice').forEach(n=>n.remove())})()`);
  const add = (space, command, mods, key) => c.run(`P().assign({space:'${space}',command:'${command}',key:{mods:'${mods}',key:'${key}'},move:true})`);
  const pills = () => c.run(`Object.fromEntries([...l3.view.containerEl.querySelectorAll('.empty-state-action')].map(e=>[e.querySelector('.text-button-label').textContent,e.querySelector('.empty-state-hotkey')?.textContent.trim()||'']))`);
  const palette = async (q) => { await c.run(`app.commands.executeCommandById('command-palette:open')`); await sleep(250); await c.send('Input.insertText', { text: q }); await sleep(200); const got = await c.run(`[...document.querySelectorAll('.prompt .suggestion-item')].slice(0,1).map(e=>[...e.querySelectorAll('.suggestion-hotkey')].map(k=>k.textContent))[0]`); return got; };
  const hover = async (el) => { await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500, y: 790 }); await sleep(150); const [x, y] = await c.run(`(()=>{const r=${el}.getBoundingClientRect();return[r.left+r.width/2,r.top+r.height/2]})()`); await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(1000); return c.run(`[document.querySelector('.tooltip')?.firstChild?.textContent,document.querySelector('.tooltip .keyspace-tooltip-key')?.textContent]`); };
  const ribbon = (name) => `[...document.querySelectorAll('.side-dock-ribbon-action')].find(e=>e.getAttribute('aria-label').includes('${name}'))`;
  const plain = await c.run(`(async()=>{window.l3=app.workspace.getLeaf('tab');await sleep(300);return JSON.stringify(P().settings.rules)})()`);

  // 새 탭: 캡처의 상황
  ok('단추로 저장한 예전 설정이 같은 일을 하는 명령으로 바뀐다', JSON.parse(plain), [{ space: 'any', command: 'bases:new-file', key: { mods: 'Ctrl', key: 'W' }, on: true }]);
  ok('새 탭에 베이스의 키가 보인다', await pills(), { '새 노트': 'Ctrl + N', '새 베이스': 'Ctrl + W', '새 캔버스': '', '파일로 이동하기': 'Ctrl + O' }); await c.shot(`${S}/newtab.png`);
  await add('any', 'canvas:new-file', 'Alt,Ctrl', 'C'); ok('열려 있는 새 탭도 바로 바뀐다', (await pills())['새 캔버스'], 'Ctrl + Alt + C');
  await add('any', 'app:reload', 'Ctrl', 'N'); ok('빼앗긴 키는 사라진다', (await pills())['새 노트'], ''); await c.run(`void P().settings.rules.pop();P().save()`); ok('돌려주면 다시 나온다', (await pills())['새 노트'], 'Ctrl + N');
  await add('canvas', 'app:reload', 'Ctrl', 'N'); ok('캔버스에서만 다르게 쓰면 새 탭은 그대로', (await pills())['새 노트'], 'Ctrl + N');
  const pill = (n) => `[...l3.view.containerEl.querySelectorAll('.empty-state-action')].find(e=>e.textContent.includes('${n}'))`;
  await reset(); await mouse(pill('새 캔버스'), 'right'); await mouse(item('단축키 지정')); await c.key('m', CA); await enter(); ok('새 탭의 단추를 오른쪽 클릭해 지정해도 이어진다', [await last(), (await pills())['새 캔버스']], [['any', 'canvas:new-file', 'Alt,Ctrl', 'M'], 'Ctrl + Alt + M']);
  await mouse(ribbon('새 캔버스'), 'right'); ok('리본의 같은 단추도 이미 지정된 것으로 나온다', await menu(), ['단축키 바꾸기… (Ctrl + Alt + M)', '단축키 지우기']); await esc();
  await reset(); await c.run(`P().settings.base['file-explorer:new-file|Ctrl+N']={on:false};P().save()`); ok('꺼 둔 키도 사라진다', (await pills())['새 노트'], ''); await reset();

  await c.run(`(()=>{P().settings.rules.push({space:'any',command:'bases:new-file',key:{mods:'Ctrl',key:'W'},on:true},{space:'any',command:'button:새 베이스',key:{mods:'Ctrl,Shift',key:'B'},on:true,button:{label:'새 베이스',tag:'div',classes:['text-icon-button','mod-pill','empty-state-action'],data:[]}});P().save()})()`);
  ok('새 탭 단추로 저장한 예전 설정도 이어지고 키가 둘 다 보인다', [await last(), (await pills())['새 베이스']], [['any', 'bases:new-file', 'Ctrl,Shift', 'B'], 'Ctrl + W, Ctrl + Shift + B']); await c.shot(`${S}/two.png`); await reset();

  // 명령 팔레트
  await add('any', 'bases:new-file', 'Ctrl', 'W'); await add('canvas', 'bases:new-file', 'Alt,Ctrl', 'B');
  ok('명령 팔레트에 키와 공간이 보인다', await palette('새 베이스 생성'), ['Ctrl + W', 'Ctrl + Alt + B (캔버스)']); await c.shot(`${S}/palette.png`); await esc();
  ok('팔레트에서 빼앗긴 키는 빠진다', await palette('현재 탭 닫기'), []); await esc();
  await add('any', 'workspace:close', 'Alt,Ctrl', 'W'); ok('새로 준 키가 대신 나온다', await palette('현재 탭 닫기'), ['Ctrl + Alt + W']); await esc();
  ok('건드리지 않은 명령은 그대로', await palette('빠른 전환기 열기'), ['Ctrl + O']); await esc();

  // 노트의 / 명령 목록
  await c.run(`(async()=>{await app.internalPlugins.plugins['slash-command'].enable(true);await l1.setViewState({type:'markdown',state:{file:'a.md',mode:'source',source:false}});app.workspace.setActiveLeaf(l1,{focus:true});l1.view.editor.setValue('');l1.view.editor.focus();await sleep(300)})()`);
  await c.key('/', 0, { text: '/', vk: 191 }); await c.send('Input.insertText', { text: '닫기' }); await sleep(400);
  ok('/ 명령 목록', await c.run(`(()=>{const e=[...document.querySelectorAll('.suggestion-container .suggestion-item')].find(e=>e.textContent.includes('현재 탭 닫기'));return e&&[...e.querySelectorAll('.suggestion-hotkey')].map(k=>k.textContent)})()`), ['Ctrl + Alt + W']); await c.shot(`${S}/slash.png`); await esc(); await c.run(`l1.view.editor.setValue('본문')`);

  // 도움말과 메뉴
  await reset(); await add('any', 'bases:new-file', 'Ctrl', 'W'); ok('리본 단추의 도움말', await hover(ribbon('새 베이스')), ['새 베이스 생성하기', 'Ctrl + W']); await c.shot(`${S}/tooltip.png`);
  ok('지정하지 않은 단추의 도움말은 그대로', await hover(ribbon('그래프')), ['그래프 뷰 열기', null]);
  await c.run('app.workspace.setActiveLeaf(l2,{focus:true})'); await sleep(300);
  const zoom = `l2.view.containerEl.querySelectorAll('.canvas-control-item')[1]`; await mouse(zoom, 'right'); await mouse(item('단축키 지정')); await c.key('z', CA); await enter(); ok('캔버스 단추의 도움말', (await hover(zoom))[1], 'Ctrl + Alt + Z');
  const file = `[...document.querySelectorAll('.nav-file-title')].find(e=>e.textContent.trim().startsWith('a'))`, inMenu = (text) => `[...document.querySelectorAll('.menu-item')].filter(e=>e.querySelector(':scope > .menu-item-title')?.textContent==='${text}').at(-1)`;
  await mouse(file, 'right'); await mouse(inMenu('이름 변경'), 'right'); await mouse(item('단축키 지정')); await c.key('e', CA); await enter(); await mouse(file, 'right');
  ok('메뉴 항목 옆에 키가 보인다', await c.run(`[...document.querySelectorAll('.menu .keyspace-menu-key')].map(e=>[e.parentElement.querySelector('.menu-item-title').textContent,e.textContent])`), [['이름 변경', 'Ctrl + Alt + E']]); await c.shot(`${S}/menu.png`); await esc();
  await mouse(`l1.tabHeaderEl`, 'right'); ok('다른 곳의 같은 이름에는 나오지 않는다', await c.run(`document.querySelectorAll('.menu .keyspace-menu-key').length`), 0); await esc();

  // 옵시디언 단축키 설정 화면
  await reset(); await add('any', 'bases:new-file', 'Ctrl', 'W'); await add('canvas', 'app:go-back', 'Alt,Ctrl', 'B');
  await c.run(`(()=>{window.H=app.setting.settingTabs.find(t=>t.id==='hotkeys');window.B=document.body.createDiv({attr:{style:'position:fixed;inset:40px 120px;z-index:5;background:var(--background-primary);overflow:auto'}});B.append(H.containerEl);H.containerEl.show();H.display()})()`); await sleep(300);
  const chips = (id) => c.run(`(()=>{const r=[...B.querySelectorAll('.setting-item')].find(r=>r.querySelector('.setting-item-name')?.textContent===P().commandName('${id}'));r.scrollIntoView({block:'center'});return[...r.querySelectorAll('.setting-hotkey')].filter(e=>e.isShown()).map(e=>[e.textContent.trim(),e.className.match(/keyspace-(own|taken)/)?.[1]||''])})()`);
  ok('옵시디언 설정: Keyspace의 키', await chips('bases:new-file'), [['Ctrl + W', 'own']]); await c.shot(`${S}/settings.png`); ok('옵시디언 설정: 빼앗긴 키', await chips('workspace:close'), [['Ctrl + W', 'taken']]);
  ok('옵시디언 설정: 공간이 있는 키', (await chips('app:go-back')).at(-1), ['Ctrl + Alt + B (캔버스)', 'own']); ok('옵시디언 설정: 나머지는 그대로', await chips('switcher:open'), [['Ctrl + O', '']]);
  ok('옵시디언의 저장된 설정은 바뀌지 않는다', await c.run(`JSON.stringify(app.hotkeyManager.customKeys)`), '{}'); await c.run('H.containerEl.remove();B.remove()');

  // 앱 메뉴 막대
  const bar = () => c.run(`(()=>{const all=(l)=>l.flatMap(i=>[i,...(i.submenu?all(i.submenu):[])]),m=all(app.appMenuBarManager.buildMenu());return['workspace:close','app:toggle-left-sidebar','switcher:open','file-explorer:new-file'].map(id=>m.find(i=>i.appCommand===id)?.accelerator)})()`);
  await c.run(`(()=>{const m=app.appMenuBarManager;window.R=0;const o=m.requestRender;m.requestRender=function(...a){R++;return o.apply(this,a)}})()`);
  await add('any', 'app:toggle-left-sidebar', 'Alt,Ctrl', 'L'); const barOn = await bar();
  ok('앱 메뉴 막대에 키를 다시 보낸다', await c.run('R>0'), true);
  ok('앱 메뉴 막대: 새 키와 그대로인 키', [barOn[1], barOn[3]], ['Ctrl+Alt+L', 'CommandOrControl+N']);
  await add('any', 'app:reload', 'Ctrl', 'N'); ok('앱 메뉴 막대: 빼앗긴 키', (await bar())[3], ''); await c.run(`void P().settings.rules.pop();P().save()`);

  // 끄면 원래대로
  await c.run(`app.plugins.disablePlugin('keyspace')`); await sleep(200); ok('끄면 새 탭이 원래대로', await pills(), { '새 노트': 'Ctrl + N', '새 베이스': '', '새 캔버스': '', '파일로 이동하기': 'Ctrl + O' });
  ok('끄면 팔레트가 원래대로', await palette('현재 탭 닫기'), ['Ctrl + W']); await esc();
  ok('끄면 앱 메뉴 막대가 원래대로', (await bar())[1], '');
  await c.run(`(async()=>{await app.plugins.enablePlugin('keyspace');await sleep(200)})()`); ok('다시 켜면 다시 보인다', (await pills())['새 베이스'], 'Ctrl + W');
} catch (err) { failed.push('멈춤'); console.error(err); try { await c?.shot(`${S}/stuck.png`); } catch { /* 창이 닫힘 */ } } finally { try { c?.close(); stop(); } catch { /* 이미 꺼짐 */ } }
console.log(`\n${n - failed.length}/${n} 통과`, failed.join(' / '));
process.exit(failed.length ? 1 : 0);
