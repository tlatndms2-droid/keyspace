// node tests/menu.mjs : 오른쪽 클릭 메뉴의 항목에 단축키를 지정하는 기능을 실제 마우스와 키 신호로 시험한다.
process.env.KS_TEST ||= '.test-menu'; process.env.KS_PORT ||= '9398';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
const { S, connect, sleep, start, stop } = await import('./lib.mjs');

const V = `${S}/vault`, own = `${V}/.obsidian/plugins/keyspace`, root = new URL('..', import.meta.url).pathname.slice(1);
mkdirSync(own, { recursive: true });
for (const f of ['main.js', 'manifest.json', 'styles.css']) copyFileSync(root + f, `${own}/${f}`);
writeFileSync(`${own}/data.json`, '{}');
for (const [f, t] of [['hotkeys', '{}'], ['workspace', '{}'], ['community-plugins', '[]']]) writeFileSync(`${V}/.obsidian/${f}.json`, t);
for (const f of ['a', 'c', 'd']) writeFileSync(`${V}/${f}.md`, '본문'); mkdirSync(`${V}/폴더`, { recursive: true }); writeFileSync(`${V}/b.canvas`, '{"nodes":[{"id":"n","type":"text","text":"카드","x":-150,"y":-60,"width":300,"height":120}],"edges":[]}');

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

  const file = (n) => `[...document.querySelectorAll('.nav-file-title, .nav-folder-title')].find(e=>e.textContent.trim().startsWith('${n}'))`;
  const canvas = `l2.view.containerEl.querySelector('.canvas-wrapper')`, node = `l2.view.containerEl.querySelector('.canvas-node')`;
  const inMenu = (text) => `[...document.querySelectorAll('.menu-item')].filter(e=>e.querySelector(':scope > .menu-item-title')?.textContent==='${text}').at(-1)`;
  const hover = async (el) => { const [x, y] = await c.run(`(()=>{const r=${el}.getBoundingClientRect();return[r.left+Math.min(30,r.width/2),r.top+r.height/2]})()`); await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(60); };
  const assign = async (el, path, ...key) => { await mouse(el, 'right'); for (const p of path.slice(0, -1)) await mouse(inMenu(p)); await mouse(inMenu(path.at(-1)), 'right'); const seen = await menu(); await mouse(item('단축키 지정')); await c.key(...key); await enter(); return seen; };
  const press = async (...key) => { await c.key(...key); await sleep(350); };
  const open = () => c.run(`document.querySelectorAll('.menu').length`), notices = () => c.run(`(()=>{const t=[...document.querySelectorAll('.notice')].map(n=>n.textContent);document.querySelectorAll('.notice').forEach(n=>n.remove());return t})()`);
  const reset = async () => { await c.run(`P().settings.rules.length=0`); await notices(); };
  const quiet = async () => (await notices()).filter((x) => x.startsWith('여기의')).length;

  await c.run(`(async()=>{for(const f of app.vault.getMarkdownFiles())if(f.path.startsWith('무제'))await app.vault.delete(f)})()`); // 이전 시험이 만든 노트

  // 사용자가 겪은 그대로: 파일 목록의 이름 변경
  await mouse(file('c'), 'right'); await mouse(inMenu('이름 변경'), 'right'); ok('메뉴 항목을 오른쪽 클릭하면 단축키 메뉴가 나온다', [await menu(), await open()], [['단축키 지정…'], 1]); await c.shot(`${S}/item.png`);
  await mouse(item('단축키 지정')); ok('공간은 파일 목록', await c.run(`document.querySelector('.modal select').value`), 'file-explorer'); await c.shot(`${S}/assign.png`); await c.key('e', CA); await enter();
  ok('지정된다', await last(), ['file-explorer', 'menu:이름 변경', 'Alt,Ctrl', 'E']);
  await hover(file('d')); await press('e', CA); ok('마우스가 올라간 파일의 이름을 바꾼다', [await c.run(`document.querySelector('.is-being-renamed')?.textContent`), await open()], ['d', 0]);
  await c.send('Input.insertText', { text: 'd2' }); await c.key('Enter', 0, { vk: 13 }); await sleep(300); ok('실제로 바뀐다', await c.run(`['d.md','d2.md'].map(f=>!!app.vault.getAbstractFileByPath(f))`), [false, true]);
  await hover(file('폴더')); await press('e', CA); ok('폴더에서도 된다', await c.run(`document.querySelector('.is-being-renamed')?.textContent.trim()`), '폴더'); await esc();
  await hover(canvas); await press('e', CA); ok('다른 공간에서는 아무 일도 없다', [await c.run(`!!document.querySelector('.is-being-renamed')`), await quiet()], [false, 0]);
  await notices(); await hover(`document.querySelector('.nav-buttons-container')`); await press('e', CA); ok('파일 위가 아니면 알려 주기만 한다', [await c.run(`!!document.querySelector('.is-being-renamed')`), await quiet()], [false, 1]);
  await mouse(file('c'), 'right'); await mouse(inMenu('이름 변경'), 'right'); ok('이미 있으면 바꾸기와 지우기', await menu(), ['단축키 바꾸기… (Ctrl + Alt + E)', '단축키 지우기']); await mouse(item('단축키 지우기')); ok('지우기', await c.run('P().settings.rules.length'), 0);

  // 삭제: 대상이 맞는지
  await mouse(file('c'), 'right'); await mouse(inMenu('삭제'), 'right'); await mouse(item('단축키 지정')); ok('지우는 항목은 주의를 보여 준다', await c.run(`document.querySelector('.keyspace-aim').textContent.includes('지우는 항목')`), true); await c.shot(`${S}/danger.png`); await c.key('d', CA); await enter();
  await hover(file('d2')); await press('d', CA); if (await c.run(`!!document.querySelector('.modal')`)) await mouse(`document.querySelector('.modal button.mod-warning, .modal button.mod-cta')`); await sleep(400);
  ok('마우스가 올라간 파일만 지운다', await c.run(`app.vault.getMarkdownFiles().map(f=>f.path).sort()`), ['a.md', 'c.md']);

  // 하위 메뉴
  await reset(); await c.run(`(()=>{window.CP=null;navigator.clipboard.writeText=async t=>{CP=t}})()`); await assign(file('a'), ['경로 복사', '보관함 폴더에서'], 'p', CA); ok('하위 메뉴의 항목', await last(), ['file-explorer', 'menu:경로 복사 › 보관함 폴더에서', 'Alt,Ctrl', 'P']);
  await mouse(file('c'), 'right'); await mouse(inMenu('경로 복사')); await mouse(inMenu('보관함 폴더에서')); const byHand = await c.run('CP'); await c.run('CP=null'); await hover(file('c')); await press('p', CA); ok('하위 메뉴 항목이 메뉴로 한 것과 똑같이 실행된다', [byHand?.startsWith('c'), await c.run('CP')], [true, byHand]);
  await mouse(file('a'), 'right'); await mouse(inMenu('경로 복사'), 'right'); ok('하위 메뉴를 여는 항목에는 넣지 않는다', await menu(), []); await esc(); await esc();

  // 탭
  await reset(); await assign(`l1.tabHeaderEl`, ['고정'], 'g', CA); ok('탭 메뉴는 어디서나에 들어간다', await last(), ['any', 'menu:탭 › 고정', 'Alt,Ctrl', 'G']);
  await hover(`l2.tabHeaderEl`); await press('g', CA); ok('마우스가 올라간 탭에 한다', await c.run('[!!l1.pinned,!!l2.pinned]'), [false, true]);
  await hover(canvas); await press('g', CA); ok('탭 위가 아니면 안 한다', await c.run('[!!l1.pinned,!!l2.pinned]'), [false, true]);

  // 캔버스와 카드
  await reset(); await assign(node, ['제거'], 'r', CA); ok('카드 메뉴는 캔버스에 들어간다', (await last())[0], 'canvas'); ok('카드가 남아 있다', await c.run('l2.view.canvas.nodes.size'), 1);
  await hover(node); await c.run(`${node}`); const [nx, ny] = await c.run(`(()=>{const r=${node}.getBoundingClientRect();return[r.left+r.width/2,r.top+r.height/2]})()`); await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: nx, y: ny }); await press('r', CA); ok('마우스가 올라간 카드를 지운다', await c.run('l2.view.canvas.nodes.size'), 0);
  await notices(); await press('r', CA); ok('카드가 없으면 알려 준다', await quiet(), 1);

  // 왼쪽 클릭으로 여는 메뉴(⋮)
  await reset(); await c.run(`l1.setViewState({type:'markdown',state:{file:'a.md',mode:'source',source:true}})`); await sleep(300);
  const more = `[...l1.view.containerEl.querySelectorAll('.view-action')].filter(e=>e.isShown()).at(-1)`;
  await mouse(more); await mouse(inMenu('읽기 화면'), 'right'); await mouse(item('단축키 지정')); ok('단추로 연 메뉴는 마우스 안내가 없다', await c.run(`!!document.querySelector('.keyspace-aim')`), false); await c.key('v', CA); await enter();
  await hover(`l1.view.containerEl.querySelector('.cm-content')`); await press('v', CA); ok('단추로 연 메뉴의 항목이 실행된다', [await c.run('l1.view.getMode()'), await open()], ['preview', 0]);

  // 노트 편집 메뉴
  await reset(); await c.run(`l1.setViewState({type:'markdown',state:{file:'a.md',mode:'source',source:true}})`); await sleep(300);
  await assign(`l1.view.containerEl.querySelector('.cm-line')`, ['단락', '제목 2'], 'h', CA); await hover(`l1.view.containerEl.querySelector('.cm-line')`); await press('h', CA); ok('노트 편집 메뉴의 하위 항목', await c.run('l1.view.editor.getValue()'), '## 본문');

  // 글을 쓰던 중에 마우스를 다른 공간으로 옮긴 경우
  const F2 = ['F2', 0, { vk: 113 }], renaming = () => c.run(`document.querySelector('.is-being-renamed')?.textContent.trim()||document.activeElement.className.split(' ')[0]`), space = () => c.run('P().spaces.now(document).chain[0]');
  const nudge = async (dx) => { const [x, y] = await c.run('P().spaces.pointer.get(document)'); await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx, y }); await sleep(60); };
  await reset(); await assign(file('c'), ['이름 변경'], ...F2); await mouse(`document.querySelector('.nav-buttons-container .clickable-icon')`); await sleep(500);
  ok('새 노트를 만들면 제목을 쓰는 중이다', [await renaming(), await space()], ['inline-title', 'edit']);
  await nudge(4); ok('마우스가 조금 흔들린 것은 세지 않는다', await space(), 'edit');
  await hover(file('c')); await press(...F2); ok('새 노트 뒤 파일 목록에서 F2는 그 파일의 이름을 바꾼다', await renaming(), 'c'); await esc();
  const line = `l1.view.containerEl.querySelector('.cm-content')`, text = () => c.run('l1.view.editor.getValue()');
  await c.run(`(async()=>{await l1.setViewState({type:'markdown',state:{file:'a.md',mode:'source',source:true}});app.workspace.setActiveLeaf(l1,{focus:true});l1.view.editor.setValue('글');})()`); await sleep(300);
  await mouse(line); await hover(file('c')); ok('마우스를 옮기면 파일 목록', await space(), 'file-explorer');
  await c.key('x', 0, { text: 'x' }); ok('이어서 글자를 치면 다시 노트', [await space(), (await text()).includes('x')], ['edit', true]);
  await press(...F2); ok('그때의 F2는 노트의 이름 변경', await renaming(), 'inline-title');
  await c.run(`P().settings.rules.push({space:'file-explorer',command:'app:reload',key:{mods:'',key:'H'},on:true})`); await mouse(line); await hover(file('c')); await c.key('h', 0, { text: 'h' }); ok('글자 키는 언제나 글자로 써진다', (await text()).includes('h'), true);
  await mouse(line); await hover(`document.querySelector('.side-dock-ribbon')`); ok('공간이 아닌 곳을 가리키면 커서가 있는 곳', await space(), 'edit');
  await hover(file('c')); await c.run(`P().settings.basis='active'`); ok('기준이 마지막으로 누른 곳이면 커서가 있는 곳', await space(), 'edit'); await c.run(`P().settings.basis='hover'`);
  await c.run(`void l2.view.canvas.createTextNode({pos:{x:-150,y:-60},size:{width:300,height:120},text:'카드',focus:false})`); await sleep(200);
  await c.run(`(()=>{const n=[...l2.view.canvas.nodes.values()][0];app.workspace.setActiveLeaf(l2,{focus:true});n.startEditing()})()`); await sleep(500); ok('카드 안에서 쓰는 중', await space(), 'card');
  // 실제 마우스처럼 카드에서 파일까지 이어서 움직인다
  const glide = async (el) => { const [x, y] = await c.run(`(()=>{const r=${el}.getBoundingClientRect();return[r.left+30,r.top+r.height/2]})()`); for (let i = 20; i >= 0; i--) await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + i * 30, y: y + i * 10 }); await sleep(60); };
  await glide(file('c')); ok('카드에서 파일 목록으로', await space(), 'file-explorer'); await c.key('k', 0, { text: 'k' }); ok('카드에 글자를 치면 다시 카드', await space(), 'card'); await esc(); await mouse(canvas);

  // 겹침과 설정 화면, 저장
  await reset();
  await mouse(file('a'), 'right'); await mouse(inMenu('이름 변경'), 'right'); await mouse(item('단축키 지정')); await c.key('f', 2); ok('메뉴 항목도 겹침을 알린다', await c.run(`document.querySelector('.keyspace-overlaps').textContent.includes('현재 파일 내 검색')`), true); await esc();
  await reset(); await assign(file('a'), ['이름 변경'], 'n', CA); await c.run(`(async()=>{await app.plugins.disablePlugin('keyspace');await app.plugins.enablePlugin('keyspace');await sleep(200)})()`);
  await hover(file('a')); await press('n', CA); ok('껐다 켜도 작동한다', await c.run(`document.querySelector('.is-being-renamed')?.textContent`), 'a'); await esc();
  await mouse(file('a'), 'right'); ok('평소 메뉴는 그대로다', [await menu(), await c.run(`document.querySelectorAll('.menu-item').length>8`)], [[], true]); await mouse(inMenu('이름 변경')); ok('왼쪽 클릭도 그대로다', await c.run(`!!document.querySelector('.is-being-renamed')`), true); await esc();
  await c.run(`app.plugins.disablePlugin('keyspace')`); await sleep(150); await mouse(file('a'), 'right'); await mouse(inMenu('이름 변경'), 'right'); ok('끄면 원래대로', await menu(), []);
} catch (err) { failed.push('멈춤'); console.error(err); try { await c?.shot(`${S}/stuck.png`); } catch { /* 창이 닫힘 */ } } finally { try { c?.close(); stop(); } catch { /* 이미 꺼짐 */ } }
console.log(`\n${n - failed.length}/${n} 통과`, failed.join(' / '));
process.exit(failed.length ? 1 : 0);
