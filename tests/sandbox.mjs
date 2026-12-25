// 옵시디언에 들어 있는 샌드박스 보관함의 내용을 꺼내 .test-sandbox/vault에 푼다. 사용자의 샌드박스는 건드리지 않는다.
import { closeSync, mkdirSync, openSync, readSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';

export function unpackSandbox(to) {
  const fd = openSync(`${homedir()}/AppData/Roaming/obsidian/obsidian-1.15.1.asar`, 'r');
  const read = (size, at) => { const b = Buffer.alloc(size); if (size) readSync(fd, b, 0, size, at); return b; };
  const head = read(16, 0), base = 8 + head.readUInt32LE(4), tree = JSON.parse(read(head.readUInt32LE(12), 16).toString());
  const walk = (node, path) => {
    mkdirSync(path, { recursive: true });
    for (const [name, x] of Object.entries(node.files)) {
      if (x.files) walk(x, `${path}/${name}`); else writeFileSync(`${path}/${name}`, read(x.size, base + Number(x.offset)));
    }
  };
  walk(tree.files.sandbox, to);
  closeSync(fd);
}
