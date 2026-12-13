/* 노래방 곡 인덱스 생성기
   api.manana.kr 의 월별 곡목록(release/YYYYMM)을 전부 받아 TJ·금영 곡만 압축 저장.
   실행: node tools/build-db.mjs [--from 1990] [--brands tj,kumyoung]
   결과: data/db.json  → 앱에서 로컬 검색에 사용 */

const BASE = 'https://api.manana.kr/karaoke/release/';
const FROM = Number(process.env.FROM_YEAR || 1990);
const TO = new Date().getFullYear();
const BRANDS = (process.env.BRANDS || 'tj,kumyoung').split(',');
const CONCURRENCY = Number(process.env.CONC || 8);

const months = [];
for (let y = FROM; y <= TO; y++) {
  for (let m = 1; m <= 12; m++) {
    if (y === TO && m > new Date().getMonth() + 1) break;
    months.push(`${y}${String(m).padStart(2, '0')}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getMonth(month, attempt = 0) {
  try {
    const res = await fetch(BASE + month + '.json', {
      headers: { 'user-agent': 'karaoke-songbook-indexer/1.0' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    if (attempt < 3) {
      await sleep(600 * (attempt + 1));
      return getMonth(month, attempt + 1);
    }
    console.warn('fail', month, err.message);
    return [];
  }
}

const byKey = new Map(); // brand|no -> [no, title, singer, brand]
let fetched = 0;
let entries = 0;

async function worker(queue) {
  for (;;) {
    const month = queue.shift();
    if (!month) return;
    const rows = await getMonth(month);
    fetched++;
    for (const it of rows) {
      if (!it || !it.title || !it.no) continue;
      if (!BRANDS.includes(it.brand)) continue;
      const key = `${it.brand}|${it.no}`;
      const prev = byKey.get(key);
      entries++;
      // 공백이 있는 제목을 우선 보관 (TJ는 공백이 지워져 오는 경우가 있음)
      if (!prev || (!/\s/.test(prev[1]) && /\s/.test(it.title))) {
        byKey.set(key, [it.no, it.title.trim(), (it.singer || '').trim(), it.brand]);
      }
    }
    if (fetched % 50 === 0) console.log(`  ${fetched}/${months.length} months, ${byKey.size} songs`);
  }
}

const queue = [...months];
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(queue)));

const rows = [...byKey.values()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
const fs = await import('node:fs');
const zlib = await import('node:zlib');
fs.mkdirSync('data', { recursive: true });
const brands = {};
for (const r of rows) brands[r[3]] = (brands[r[3]] || 0) + 1;

const json = JSON.stringify(rows);
const gz = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 });
fs.writeFileSync('data/db.json.gz', gz);
fs.writeFileSync('data/db.meta.json', JSON.stringify({ v: Date.now(), count: rows.length, brands }));
console.log('months:', fetched, '| raw entries:', entries, '| unique:', rows.length, '| brands:', JSON.stringify(brands));
console.log('raw', (json.length/1024/1024).toFixed(2), 'MB → gz', (gz.length/1024/1024).toFixed(2), 'MB (data/db.json.gz)');
