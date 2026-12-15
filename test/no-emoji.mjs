// 扫描项目文本文件，确保没有 emoji
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, extname } from 'node:path';

const roots = ['src', 'test', 'docs', 'bridge', 'scripts', 'index.html', 'styles.css', 'README.md', 'server.mjs', 'package.json', '.gitignore'];
const exts = new Set(['.js', '.mjs', '.html', '.css', '.md', '.json', '.py', '.vbs', '.txt']);
const skip = new Set(['node_modules', 'vendor', 'models', 'assets', 'shots', '.git']);
const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/u;
const files = [];

async function walk(p) {
  const st = await stat(p);
  if (st.isDirectory()) {
    for (const name of await readdir(p)) {
      if (skip.has(name)) continue;
      await walk(join(p, name));
    }
  } else if (exts.has(extname(p).toLowerCase())) files.push(p);
}
for (const r of roots) { try { await walk(r); } catch {} }

let bad = 0;
for (const f of files) {
  const text = await readFile(f, 'utf8');
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    const m = line.match(emoji);
    if (m) { bad++; console.log(`${f}:${i + 1}  ${JSON.stringify(m[0])}  ${line.trim().slice(0, 80)}`); }
  });
}
console.log(bad ? `发现 ${bad} 处 emoji` : `OK：扫描 ${files.length} 个文本文件，未发现 emoji`);
process.exitCode = bad ? 1 : 0;
