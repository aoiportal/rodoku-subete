// 朗読番組の置き場で動く係。GitHub Actions から呼ばれる。
//   node build.mjs setmp3 <id> <url> <bytes>  … 回の mp3 の住所と大きさを episodes.json に書く
//   node build.mjs build                      … 放送日が来た回だけで、お知らせ板（feed.xml）と見本のページを _site に作る
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const read = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const write = (f, o) => fs.writeFileSync(path.join(ROOT, f), JSON.stringify(o, null, 2) + '\n');

const [cmd, ...args] = process.argv.slice(2);

if (cmd === 'setmp3') {
  const [id, url, bytes] = args;
  const data = read('episodes.json');
  const ep = data.episodes.find(e => e.id === id);
  if (!ep) { console.log(`episodes.json に ${id} がないので、mp3 だけ棚に置きました`); process.exit(0); }
  ep.mp3 = url; ep.bytes = Number(bytes);
  write('episodes.json', data);
  console.log(`${id} の mp3 を棚に移しました（${(ep.bytes / 1048576).toFixed(1)}MB）`);
}
else if (cmd === 'build') build();
else { console.error('使い方：node build.mjs build | setmp3 <id> <url> <bytes>'); process.exit(1); }

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function rfc822(date, hour) {
  // date は 'YYYY-MM-DD'（日本の日付）。その日の hour 時（日本時間）にする
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, hour - 9, 0, 0));
  return t.toUTCString().replace('GMT', '+0000');
}
function hms(sec) {
  sec = Math.round(sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return (h ? h + ':' : '') + String(m).padStart(h ? 2 : 1, '0') + ':' + String(s).padStart(2, '0');
}
// 説明文の改行をアプリでも見えるように、段落（空行）は <p>、ふつうの改行は <br> にした HTML も添える
export function descHtml(t) {
  const h = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return String(t).replace(/\r/g, '').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
    .map(p => '<p>' + p.split('\n').map(h).join('<br>') + '</p>').join('');
}
export function episodeTitle(e) {
  const head = [e.bu, e.sho].filter(Boolean).join(' ');
  return [head, e.title].filter(Boolean).join('　');
}

function build() {
  const ch = read('channel.json');
  const all = read('episodes.json').episodes;
  const repo = process.env.GITHUB_REPOSITORY || 'owner/repo';
  const [owner, name] = repo.split('/');
  const site = (ch.siteUrl || `https://${owner.toLowerCase()}.github.io/${name}/`).replace(/\/?$/, '/');
  const hour = ch.publishHourJST ?? 6;

  // いまの日本の日時
  const now = new Date(Date.now() + 9 * 3600e3);
  const todayJST = now.toISOString().slice(0, 10);
  const hourJST = now.getUTCHours();
  const due = e => e.date < todayJST || (e.date === todayJST && hourJST >= hour);

  const ready = all.filter(e => /^https?:/.test(e.mp3 || '') && e.date && due(e))
                   .sort((a, b) => (b.date + String(b.no).padStart(4, '0')).localeCompare(a.date + String(a.no).padStart(4, '0')));
  const waiting = all.filter(e => !ready.includes(e));

  const out = path.join(ROOT, '_site');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'img'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'img'))) fs.copyFileSync(path.join(ROOT, 'img', f), path.join(out, 'img', f));

  const items = ready.map(e => {
    const desc = [e.bu && e.butitle ? `${e.bu}　${e.butitle}` : '', e.sho && e.title ? `${e.sho}　${e.title}` : '', '', e.desc || ''].join('\n').trim();
    return `    <item>
      <title>${esc(episodeTitle(e))}</title>
      <description>${esc(desc)}</description>
      <itunes:summary>${esc(desc)}</itunes:summary>
      <content:encoded>${esc(descHtml(desc))}</content:encoded>
      <enclosure url="${esc(e.mp3)}" length="${e.bytes || 0}" type="audio/mpeg"/>
      <guid isPermaLink="false">${esc(repo + '/' + e.id)}</guid>
      <pubDate>${rfc822(e.date, hour)}</pubDate>
      <itunes:duration>${hms(e.duration)}</itunes:duration>
      ${e.no ? `<itunes:episode>${Number(e.no)}</itunes:episode>` : ''}
      <itunes:episodeType>full</itunes:episodeType>
      <itunes:explicit>${ch.explicit ? 'true' : 'false'}</itunes:explicit>
      ${ch.episodeImages && e.image ? `<itunes:image href="${esc(site + e.image)}"/>` : ''}
    </item>`;
  }).join('\n');

  const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>${esc(ch.title)}</title>
    <link>${esc(site)}</link>
    <atom:link href="${esc(site + 'feed.xml')}" rel="self" type="application/rss+xml"/>
    <language>${esc(ch.language || 'ja')}</language>
    <description>${esc(ch.description)}</description>
    <itunes:summary>${esc(ch.description)}</itunes:summary>
    <itunes:author>${esc(ch.author)}</itunes:author>
    <itunes:owner><itunes:name>${esc(ch.author)}</itunes:name><itunes:email>${esc(ch.email)}</itunes:email></itunes:owner>
    <itunes:image href="${esc(site + ch.cover)}"/>
    <image><url>${esc(site + ch.cover)}</url><title>${esc(ch.title)}</title><link>${esc(site)}</link></image>
    <itunes:category text="${esc(ch.category)}">${ch.subcategory ? `<itunes:category text="${esc(ch.subcategory)}"/>` : ''}</itunes:category>
    <itunes:explicit>${ch.explicit ? 'true' : 'false'}</itunes:explicit>
    <itunes:type>episodic</itunes:type>
${items}
  </channel>
</rss>
`;
  fs.writeFileSync(path.join(out, 'feed.xml'), feed);

  // 見本のページ（ミキさんが確かめる用）
  const li = ready.map(e => `<li><img src="${esc(e.image || ch.cover)}" alt=""><div><p class="t">${esc(episodeTitle(e))}</p><p class="d">${esc(e.date)}　${esc(hms(e.duration))}</p><audio controls preload="none" src="${esc(e.mp3)}"></audio></div></li>`).join('\n');
  const wait = waiting.length ? `<h2>これから出る回</h2><ul class="w">${waiting.sort((a, b) => a.date.localeCompare(b.date)).map(e => `<li>${esc(e.date)}　${esc(episodeTitle(e))}${/^https?:/.test(e.mp3 || '') ? '' : '（mp3 を準備中）'}</li>`).join('')}</ul>` : '';
  const html = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(ch.title)}</title><link rel="alternate" type="application/rss+xml" href="feed.xml">
<style>
body{margin:0;background:#F4ECDC;color:#2B231F;font-family:"Noto Serif JP","Yu Mincho","Hiragino Mincho ProN",serif;line-height:1.8}
main{max-width:760px;margin:0 auto;padding:32px 20px 60px}
header{display:flex;gap:24px;align-items:center;flex-wrap:wrap}header img{width:200px;height:200px;border-radius:8px}
h1{font-size:26px;margin:0 0 8px;font-weight:600}h2{font-size:18px;margin:40px 0 10px;border-bottom:1px solid #C9A35B}
p{margin:0;white-space:pre-line}ul{list-style:none;padding:0}
li{display:flex;gap:16px;margin:18px 0;align-items:center}li img{width:192px;aspect-ratio:16/9;object-fit:cover;border-radius:6px}
.t{font-weight:600}.d{font-size:14px;color:#6E4F33}audio{width:100%;max-width:420px}
.w li{display:block;margin:4px 0}a{color:#6E4F33}
</style></head><body><main>
<header><img src="${esc(ch.cover)}" alt=""><div><h1>${esc(ch.title)}</h1><p>${esc(ch.description)}</p><p><a href="feed.xml">お知らせ板（RSS）</a></p></div></header>
<h2>聞ける回</h2><ul>${li || '<li>まだありません</li>'}</ul>${wait}
</main></body></html>
`;
  fs.writeFileSync(path.join(out, 'index.html'), html);
  console.log(`お知らせ板を作りました：聞ける回 ${ready.length} 本、これから出る回 ${waiting.length} 本（日本の今日 ${todayJST}）`);
}
