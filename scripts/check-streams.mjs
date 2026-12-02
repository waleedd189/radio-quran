// فحص روابط البث: يقرأ كل url/fallback من index.html ويتأكد أنها ترد بصوت.
// يكتب تقرير markdown في stream-report.md ويخرج بكود 1 فقط لو في محطة متوقفة فعلا
// (الرابط الأساسي ميت ومفيش بديل شغال). مشاكل الاحتياطي لوحدها تحذير بدون فشل.
import { readFileSync, writeFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const entries = [];
let currentName = '';
for (const line of html.split('\n')) {
  const n = line.match(/name:\s*\{\s*ar:\s*"([^"]+)"/);
  if (n) currentName = n[1];
  const u = line.match(/\b(url|fallback):\s*"(https?:\/\/[^"]+)"/);
  if (u) entries.push({ name: currentName, kind: u[1], url: u[2] });
}
const seen = new Map();
for (const e of entries) {
  const k = e.name + '|' + e.kind + '|' + e.url;
  if (!seen.has(k)) seen.set(k, e);
}
const items = [...seen.values()];

async function probe(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: { 'User-Agent': 'Mozilla/5.0 radio-quran-link-check', Range: 'bytes=0-4095', 'Icy-MetaData': '0' },
      });
      if (res.status !== 200 && res.status !== 206) throw new Error('HTTP ' + res.status);
      const type = res.headers.get('content-type') || '';
      if (/text\/html/i.test(type)) throw new Error('صفحة HTML بدل صوت');
      const reader = res.body.getReader();
      const { value } = await reader.read();
      try { await reader.cancel(); } catch {}
      if (!value || value.length === 0) throw new Error('رد فاضي');
      return { ok: true };
    } catch (err) {
      if (attempt === 3) return { ok: false, why: err.name === 'AbortError' ? 'انتهت المهلة' : err.message };
      await new Promise((r) => setTimeout(r, 5000));
    } finally {
      clearTimeout(timer);
    }
  }
}

const results = [];
const queue = [...items];
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const it = queue.shift();
    results.push({ ...it, ...(await probe(it.url)) });
  }
}));

const dead = results.filter((r) => !r.ok);
const byName = (n) => results.filter((r) => r.name === n);
// محطة "مكسورة فعلا" = الرابط الأساسي ميت ومفيش بديل شغال
const broken = dead.filter((d) => d.kind === 'url' && !byName(d.name).some((r) => r.kind === 'fallback' && r.ok));
const degraded = dead.filter((d) => !broken.includes(d));

let md = `# تقرير فحص روابط البث\n\nتم فحص ${results.length} رابط. الميت: ${dead.length}.\n\n`;
if (broken.length) {
  md += '## محطات متوقفة (لا يوجد بديل شغال)\n';
  for (const d of broken) md += `- ${d.name}: ${d.url} (${d.why})\n`;
  md += '\n';
}
if (degraded.length) {
  md += '## تحذير: روابط ميتة لكن الموقع لسه شغال بسبب البديل (مفيش إجراء مطلوب لو مؤقتة)\n';
  for (const d of degraded) md += `- ${d.name} [${d.kind}]: ${d.url} (${d.why})\n`;
  md += '\n';
}
if (!dead.length) md += 'كل الروابط شغالة.\n';
if (!broken.length && degraded.length) md += 'مفيش محطة متوقفة. التحذيرات فوق مش بتأثر على التشغيل.\n';
writeFileSync('stream-report.md', md);
console.log(md);
process.exit(broken.length ? 1 : 0);
