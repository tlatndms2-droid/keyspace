// node tests/run.mjs : 시험 보관함을 켜고, 실제 키 신호로 시험하고, 직접 켠 창만 끈다.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { S, connect, sleep, start, stop } from './lib.mjs';

const V = `${S}/vault`, HOTKEYS = `${V}/.obsidian/hotkeys.json`, root = new URL('..', import.meta.url).pathname.slice(1);
const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
const mine = JSON.stringify({ 't:editor': [{ modifiers: ['Alt', 'Mod'], key: 'K' }], 't:canvas': [{ modifiers: ['Alt', 'Mod'], key: 'K' }], 't:any': [{ modifiers: ['Alt', 'Mod'], key: 'L' }] }, null, 2);
mkdirSync(`${V}/.obsidian/plugins/keyspace`, { recursive: true });
writeFileSync(HOTKEYS, mine);
// 앞선 실행의 탭 배치와 켜 둔 플러그인이 남으면 결과가 흔들린다
writeFileSync(`${V}/.obsidian/workspace.json`, '{}'); writeFileSync(`${V}/.obsidian/community-plugins.json`, '[]');
writeFileSync(`${V}/a.md`, '본문'); writeFileSync(`${V}/p.pdf`, pdf);
writeFileSync(`${V}/b.canvas`, '{"nodes":[{"id":"n","type":"text","text":"카드","x":0,"y":0,"width":200,"height":100}],"edges":[]}');
for (const f of ['main.js', 'manifest.json', 'styles.css']) copyFileSync(root + f, `${V}/.obsidian/plugins/keyspace/${f}`);
writeFileSync(`${V}/.obsidian/plugins/keyspace/data.json`, '{}');

let c, n = 0; const failed = [];
const ok = (name, got, want) => { n++; const good = JSON.stringify(got) === JSON.stringify(want); if (!good) failed.push(name); console.log(good ? '통과' : '실패', name, good ? '' : `→ ${JSON.stringify(got)} (기대 ${JSON.stringify(want)})`); };
const CA = 3; // Ctrl+Alt
const took = async (key, mod, o) => { await c.key(key, mod, o); return c.run('L.splice(0)'); };
const over = async (el) => { const [x, y] = await c.run(`(()=>{const r=(${el}).getBoundingClientRect();return[r.left+r.width/2,r.top+r.height*.8]})()`); await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(60); };
const rules = (list, more = {}) => c.run(`(()=>{Object.assign(P().settings,{basis:'hover',skipUnavailable:false,base:{},rules:${JSON.stringify(list.map(([space, command, k, on = true]) => ({ space, command, on, key: { mods: k.length > 1 ? 'Alt,Ctrl' : '', key: k.at(-1) } })))}},${JSON.stringify(more)})})()`);
const show = (which, file, mode) => c.run(`(async()=>{await ${which}.openFile(app.vault.getAbstractFileByPath('${file}'),{state:{mode:'${mode || 'source'}'}});await sleep(250)})()`);
const focus = (which) => c.run(`(async()=>{app.workspace.setActiveLeaf(${which},{focus:true});await sleep(80)})()`);

try {
  await start(); c = await connect();
  await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.run(`(async()=>{window.L=[];window.sleep=ms=>new Promise(r=>setTimeout(r,ms));window.P=()=>app.plugins.plugins.keyspace;const W=app.workspace;
    const type=()=>W.activeLeaf?.view.getViewType();const only=(id,t)=>app.commands.addCommand({id:'t:'+id,name:'시험 '+id,checkCallback:k=>{const good=type()===t;if(good&&!k)L.push(id);return good}});
    app.commands.addCommand({id:'t:editor',name:'시험 editor',editorCallback:()=>{L.push('editor')}});only('canvas','canvas');only('pdf','pdf');only('files','file-explorer');only('mine','my-view');
    for(const id of['any','any2'])app.commands.addCommand({id:'t:'+id,name:'시험 '+id,callback:()=>{L.push(id)}});
    await app.plugins.setEnable(true);await sleep(300);document.querySelector('.modal-close-button')?.click();
    window.l1=W.getLeaf(false);await l1.openFile(app.vault.getAbstractFileByPath('a.md'));window.l2=W.getLeaf('split');await l2.openFile(app.vault.getAbstractFileByPath('b.canvas'));W.leftSplit.expand();await sleep(600)})()`);
  const note = 'l1.view.containerEl', canvas = 'l2.view.containerEl', files = `app.workspace.getLeavesOfType('file-explorer')[0].view.containerEl`;

  // 설치 전과, 설치만 하고 아무것도 지정하지 않았을 때가 같은가
  const usual = async () => { const out = []; for (const leaf of ['l1', 'l2']) for (const k of ['k', 'l']) { await focus(leaf); await over(leaf === 'l1' ? canvas : note); out.push(await took(k, CA)); } await focus('l1'); await c.run('l1.view.editor.focus()'); await c.key('e', 2); await sleep(150); out.push(await c.run('l1.view.getMode()')); await c.key('e', 2); await sleep(150); out.push(await c.run('l1.view.getMode()')); await focus('l2'); await c.key('p', 2); await sleep(150); out.push(await c.run(`!!document.querySelector('.prompt')`)); await c.key('Escape', 0, { vk: 27 }); await sleep(80); return out; };
  // 신뢰 확인 창이 떠 있으면 키가 막혀 기준을 잘못 잰다
  for (let i = 0; i < 20; i++) { await c.run(`document.querySelectorAll('.modal-close-button').forEach(b=>b.click())`); await sleep(100); }
  const before = await usual();
  ok('설치 전 기준이 제대로 재졌다', before, [['editor'], ['any'], [], ['any'], 'preview', 'source', true]);
  await c.run(`(async()=>{await app.plugins.loadManifests();await app.plugins.enablePluginAndSave('keyspace');await sleep(200);document.querySelector('.modal-close-button')?.click()})()`);
  ok('플러그인이 켜지고 메뉴가 생긴다', await c.run(`[P()?.attached,app.setting.pluginTabs.some(t=>t.id==='keyspace')]`), [true, true]);
  ok('지정하지 않으면 원래 단축키가 설치 전과 같다', await usual(), before);

  // 공간별로 나누기
  await rules([['canvas', 't:canvas', '^J'], ['edit', 't:editor', '^J'], ['file-explorer', 't:files', '^J'], ['any', 't:any2', '^J']]);
  await focus('l1'); await over(note); await c.run('document.activeElement.blur()');
  ok('노트 위', await took('j', CA), ['editor']);
  await over(canvas); ok('마우스만 캔버스로', await took('j', CA), ['canvas']);
  await focus('l1'); await c.run('document.activeElement.blur()'); await over(files); ok('마우스만 파일 목록으로', await took('j', CA), ['files']);
  await over(canvas); await focus('l1'); ok('글 쓰는 중이면 커서가 있는 곳', await took('j', CA), ['editor']);
  await over(note); await over(canvas); ok('글 쓰는 중이라도 마우스를 옮기면 그곳', await took('j', CA), ['canvas']); await focus('l1');
  await rules([['canvas', 't:canvas', '^J'], ['edit', 't:editor', '^J']], { basis: 'active' });
  await c.run('document.activeElement.blur()'); ok('누른 곳 기준이면 마우스는 상관없다', await took('j', CA), ['editor']);

  await rules([['canvas', 't:editor', '^J'], ['canvas', 't:canvas', '^J'], ['any', 't:any', '^J']]);
  await focus('l2'); await over(canvas); ok('쓸 수 없는 명령은 건너뛴다', await took('j', CA), ['canvas']);
  await rules([['canvas', 't:canvas', '^J', false], ['any', 't:any', '^J']]); ok('끈 항목은 건너뛰고 넓은 공간으로', await took('j', CA), ['any']);
  await rules([['canvas', 't:pdf', '^L']]); ok('쓸 것이 없으면 원래 단축키', await took('l', CA), ['any']);
  await focus('l1'); await c.run('document.activeElement.blur()'); await rules([['canvas', 't:pdf', '^J']]); await took('j', CA);
  ok('쓸 수 없으면 활성 화면을 되돌린다', await c.run('app.workspace.activeLeaf===l1'), true);
  await rules([['canvas', 't:canvas', '^L']]); await focus('l1'); await over(note); ok('다른 공간의 원래 단축키는 그대로', await took('l', CA), ['any']);
  await show('l1', 'a.md', 'preview'); await rules([['read', 't:any2', 'H'], ['note', 't:any', '^J']]); await focus('l1'); await over(note);
  ok('읽기에서 글자 키', await took('h'), ['any2']); ok('읽기에 없으면 노트 전체', await took('j', CA), ['any']);
  await show('l1', 'p.pdf'); await sleep(300); await rules([['pdf', 't:pdf', '^J']]); await focus('l1'); await over(note); ok('PDF', await took('j', CA), ['pdf']);
  await show('l1', 'a.md');

  // 글 쓰는 중과 한글
  await rules([['canvas', 't:canvas', 'H'], ['card', 't:any2', '^J'], ['canvas', 't:canvas', '^J']]);
  await focus('l2'); await over(canvas); ok('캔버스에서 글자 키', await took('h'), ['canvas']);
  ok('한글 상태의 같은 자리', await took('h', 0, { key: 'ㅗ' }), ['canvas']);
  ok('한글 조합 중에는 끼어들지 않는다', await took('h', 0, { key: 'Process', vk: 229 }), []);
  await c.run(`[...l2.view.canvas.nodes.values()][0].startEditing()`);
  for (let i = 0; i < 40 && !(await c.run('P().spaces.now().typing')); i++) await sleep(50);
  ok('카드 안에서 글자 키는 글자로', [await took('h', 0, { text: 'h' }), await c.run(`[...l2.view.canvas.nodes.values()][0].child.editor?.getValue()??[...l2.view.canvas.nodes.values()][0].child.editMode.editor.getValue()`)], [[], 'h카드']);
  ok('카드 안 단축키', await took('j', CA), ['any2']);
  await focus('l1'); await c.run('l1.view.editor.focus()'); await rules([['any', 't:any', 'H']]); await took('h', 0, { text: 'h' });
  ok('노트에 글자가 들어간다', await c.run(`l1.view.editor.getValue().includes('h')`), true);

  // 창이 떠 있을 때
  await rules([['any', 't:any', '^J']]); await focus('l2'); await c.run(`app.commands.executeCommandById('command-palette:open')`); await sleep(250);
  ok('명령 팔레트에서는 끼어들지 않는다', await took('j', CA), []); await c.key('Escape', 0, { vk: 27 }); await sleep(80);

  // 옵시디언 기본 단축키 끄기, 바꾸기, 건너뛰기
  const idL = 't:any|Ctrl+Alt+L';
  await rules([], { base: { [idL]: { on: false } } }); ok('기본 단축키 끄기', await took('l', CA), []);
  await rules([]); ok('되돌리면 원래대로', await took('l', CA), ['any']);
  await focus('l2'); await rules([], { skipUnavailable: true }); ok('겹친 기본 단축키 건너뛰기', await took('k', CA), ['canvas']);

  // 다른 플러그인 화면
  await c.run(`(async()=>{await l1.setViewState({type:'bookmarks'});await sleep(200)})()`); await rules([['bookmarks', 't:any2', '^J']]);
  await focus('l2'); await over(note); ok('다른 화면을 공간으로 쓰기', await took('j', CA), ['any2']); await show('l1', 'a.md');

  // 고장이 나도 원래 단축키는 살아 있어야 한다
  await rules([['any', 't:any2', '^L']]); await c.run(`P().spaces.now=()=>{throw Error('일부러')}`);
  ok('오류가 나면 원래 단축키로', await took('l', CA), ['any']); await c.run('delete P().spaces.now;document.querySelectorAll(".notice").forEach(x=>x.click())');

  // 설정 화면: 새 창을 띄우지 않도록 본 창 안에 그려서 시험한다
  await rules([['canvas', 't:canvas', '^J'], ['canvas', 't:editor', 'H'], ['file-explorer', 't:files', '^L']]);
  await c.run(`(()=>{const t=window.T=app.setting.pluginTabs.find(t=>t.id==='keyspace');const box=window.B=document.body.createDiv();box.style.cssText='position:fixed;inset:40px 120px;z-index:99;overflow:auto;background:var(--background-primary);padding:24px';box.append(t.containerEl);t.display()})()`);
  const click = (sel, text = '') => c.run(`(()=>{const b=[...B.querySelectorAll('${sel}')].find(b=>b.textContent.includes('${text}'));b.click();return !!b})()`);
  const row = (name, sel) => c.run(`[...B.querySelectorAll('.mod-hotkeys .setting-item')].find(r=>r.querySelector('.setting-item-name').textContent==='${name}').querySelector('${sel}').click()`);
  const chips = (name) => c.run(`[...[...B.querySelectorAll('.mod-hotkeys .setting-item')].find(r=>r.querySelector('.setting-item-name').textContent==='${name}').querySelectorAll('.setting-hotkey')].map(x=>x.textContent)`);
  await click('.ks-tab', '캔버스');
  ok('캔버스 탭에 지정한 키와 이어받은 키가 보인다', [await chips('시험 canvas'), await chips('시험 any'), await chips('시험 pdf')], [['Ctrl + Alt + K', 'Ctrl + Alt + J'].reverse(), ['Ctrl + Alt + L'], ['미할당됨']]);
  await click('.setting-group-filter', '내가 할당한'); ok('내가 할당한 단축키만', await c.run(`[...B.querySelectorAll('.mod-hotkeys .setting-item-name')].map(x=>x.textContent)`), ['시험 canvas', '시험 editor']); await c.shot(`${S}/tab.png`);
  await click('.setting-group-filter', '전체'); await click('.ks-sub', '카드 안 글쓰기');
  await row('시험 pdf', '.setting-add-hotkey-button'); await c.key('h'); await sleep(60); ok('글 쓰는 공간은 글자 키를 받지 않는다', await c.run(`P().settings.rules.length`), 3);
  await c.run(`document.querySelectorAll('.notice').forEach(x=>x.click())`);
  await row('시험 pdf', '.setting-add-hotkey-button'); await c.key('h', CA); await sleep(60); ok('⊕로 단축키 추가', await c.run('P().settings.rules.at(-1)'), { space: 'card', command: 't:pdf', key: { mods: 'Alt,Ctrl', key: 'H' }, on: true });
  await row('시험 pdf', '.setting-delete-hotkey'); ok('✕로 지우기', await c.run('P().settings.rules.length'), 3);
  await click('.input-right-decorator'); await c.key('l', CA); await sleep(60);
  ok('키를 눌러 찾기', await c.run(`[...B.querySelectorAll('.ks-section')].map(x=>x.textContent)`), ['파일 목록', '옵시디언 단축키']); await c.shot(`${S}/find.png`);
  await click('.hotkey-filter-clear'); await click('.ks-tab', '어디서나'); await row('시험 any', '.setting-delete-hotkey');
  ok('화면에서 기본 단축키 끄기', await c.run('P().settings.base'), { [idL]: { on: false } }); await row('시험 any', '.setting-restore-hotkey-button');
  ok('화면에서 기본값으로', await c.run('P().settings.base'), {});
  await c.run('B.remove()'); await sleep(200);
  ok('저장된다', JSON.parse(readFileSync(`${V}/.obsidian/plugins/keyspace/data.json`, 'utf8')).rules.length, 3);

  await c.run(`(async()=>{await app.plugins.disablePlugin('keyspace');await app.plugins.enablePlugin('keyspace');await sleep(150)})()`);
  ok('다시 켜도 지정한 키가 남는다', await c.run('P().settings.rules.map(r=>r.key.key)'), ['J', 'H', 'L']);

  // 끄고 나서
  await c.run(`(async()=>{await app.plugins.disablePluginAndSave('keyspace');await sleep(100)})()`); await c.run(`document.activeElement.blur()`);
  ok('가로채기가 남지 않는다', await c.run(`Object.hasOwn(app.workspace.scope,'handleKey')`), false);
  await show('l1', 'a.md'); ok('끄면 설치 전과 같다', await usual(), before);
  ok('단축키 설정 파일이 한 글자도 안 바뀐다', readFileSync(HOTKEYS, 'utf8') === mine, true);
} catch (err) { failed.push('멈춤'); console.error(err); } finally { try { c?.close(); stop(); } catch { /* 이미 꺼짐 */ } }
console.log(`\n${n - failed.length}/${n} 통과`, failed.join(' / '));
process.exit(failed.length ? 1 : 0);
