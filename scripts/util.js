'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync, spawn } = require('child_process');

const BOOL_FLAGS = new Set([
  'help', 'json', 'keep-work', 'overwrite', 'verbose', 'no-music',
  'skip-score', 'keep-screenshots', 'dry-run', 'no-upload', 'debug'
]);

const REDACT_PATTERNS = [
  [/(--token\s+)(?:"[^"]*"|'[^']*'|\S+)/gi, '$1***'],
  [/(--share-passcode\s+)(?:"[^"]*"|'[^']*'|\S+)/gi, '$1***'],
  [/(\b(?:share[_-]?passcode|passcode)\s*=\s*)("[^"]*"|'[^']*'|[^\s&;]+)/gi, '$1***'],
  [/(\btoken\s*=\s*)("[^"]*"|'[^']*'|[^\s&;]+)/gi, '$1***'],
  [/(\bcookie\s*[:=]\s*)[^\r\n]*/gi, '$1***'],
  [/(\bauthorization\s*[:=]\s*)[^\r\n]*/gi, '$1***'],
  [/(\bbearer\s+)(?:"[^"]*"|'[^']*'|\S+)/gi, '$1***']
];

function redactSensitive(text) {
  if (text === undefined || text === null) return text;
  let s = String(text);
  for (const [re, replacement] of REDACT_PATTERNS) {
    s = s.replace(re, replacement);
  }
  return s;
}

function parseArgs(argv) {
  const out = { _: [] };
  let command = null;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      if (!command) command = token;
      else out._.push(token);
      continue;
    }
    let key;
    let val;
    if (token.includes('=')) {
      const idx = token.indexOf('=');
      key = token.slice(2, idx);
      val = token.slice(idx + 1);
    } else {
      key = token.slice(2);
      if (BOOL_FLAGS.has(key)) {
        val = true;
      } else {
        val = argv[++i];
        if (val === undefined || (typeof val === 'string' && val.startsWith('--'))) {
          throw new Error(`参数 --${key} 缺少值`);
        }
      }
    }
    out[key] = val;
  }
  out.command = command;
  return out;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatTimestamp(ms, mode) {
  const d = new Date(ms);
  const Y = d.getFullYear();
  const M = pad2(d.getMonth() + 1);
  const D = pad2(d.getDate());
  const h = pad2(d.getHours());
  const m = pad2(d.getMinutes());
  const s = pad2(d.getSeconds());
  if (mode === 'off') return '';
  if (mode === 'clock') return `${h}:00`;
  if (mode === 'hour') return `${Y}.${M}.${D} ${h}:00`;
  if (mode === 'second') return `${Y}.${M}.${D} ${h}:${m}:${s}`;
  return `${Y}.${M}.${D} ${h}:${m}`;
}

function formatDateOnly(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`;
}

function addMonths(date, months) {
  const d = new Date(date.getTime());
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return d;
}

function parseLocalDate(value, endOfDay) {
  if (!value) return null;
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  const h = m[4] !== undefined ? Number(m[4]) : (endOfDay ? 23 : 0);
  const mi = m[5] !== undefined ? Number(m[5]) : (endOfDay ? 59 : 0);
  const se = m[6] !== undefined ? Number(m[6]) : (endOfDay ? 59 : 0);
  const d = new Date(y, mo - 1, da, h, mi, se, endOfDay ? 999 : 0);
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
  return d;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function rmrf(target) {
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch (_) {}
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, data) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function writeText(file, text) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, text, 'utf8');
}

function walkFiles(root, options) {
  const opts = options || {};
  const skipNames = new Set(opts.skipNames || []);
  const result = [];
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        if (skipNames.has(ent.name)) continue;
        if (ent.name === '.year-recap-work' || ent.name === 'node_modules' || ent.name === '@eaDir') continue;
        stack.push(full);
      } else if (ent.isFile()) {
        let stat;
        try {
          stat = fs.statSync(full);
        } catch (_) {
          continue;
        }
        result.push({ path: full, name: ent.name, size: stat.size, mtimeMs: stat.mtimeMs });
      }
    }
  }
  return result;
}

const binCache = new Map();

function findBin(envVar, name, candidates) {
  const cacheKey = `${envVar}\u0000${name}`;
  if (binCache.has(cacheKey)) return binCache.get(cacheKey);
  const resolved = findBinUncached(envVar, name, candidates);
  binCache.set(cacheKey, resolved);
  return resolved;
}

function findBinUncached(envVar, name, candidates) {
  const explicit = process.env[envVar];
  if (explicit && fs.existsSync(explicit)) return explicit;
  const all = [];
  if (explicit) all.push(explicit);
  all.push(...(candidates || []));
  all.push(name);
  for (const candidate of all) {
    const hasSeparator = typeof candidate === 'string' && (candidate.includes('/') || candidate.includes('\\'));
    if (hasSeparator && !fs.existsSync(candidate)) continue;
    try {
      const res = spawnSync(candidate, ['-version'], { encoding: 'utf8', timeout: 8000 });
      if (res.status === 0) return candidate;
    } catch (_) {}
  }
  return null;
}

function findFfmpeg() {
  return findBin('FFMPEG_PATH', 'ffmpeg', [
    'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
    'C:\\Program Files\\FFmpeg\\bin\\ffmpeg.exe',
    'D:\\Program Files\\FFmpeg\\bin\\ffmpeg.exe',
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    '/usr/bin/ffmpeg'
  ]);
}

function findFfprobe() {
  return findBin('FFPROBE_PATH', 'ffprobe', [
    'C:\\Program Files\\ffmpeg\\bin\\ffprobe.exe',
    'C:\\Program Files\\FFmpeg\\bin\\ffprobe.exe',
    'D:\\Program Files\\FFmpeg\\bin\\ffprobe.exe',
    'C:\\ffmpeg\\bin\\ffprobe.exe',
    '/opt/homebrew/bin/ffprobe',
    '/usr/local/bin/ffprobe',
    '/usr/bin/ffprobe'
  ]);
}

function requireFfmpeg() {
  const ffmpeg = findFfmpeg();
  const ffprobe = findFfprobe();
  if (!ffmpeg || !ffprobe) {
    throw new Error(
      '未找到 ffmpeg/ffprobe。请先安装：\n' +
      '  Windows: winget install Gyan.FFmpeg（或从 https://www.gyan.dev/ffmpeg/builds/ 下载并加入 PATH）\n' +
      '  macOS:   brew install ffmpeg\n' +
      '  Linux:   sudo apt install ffmpeg\n' +
      '也可以用环境变量 FFMPEG_PATH / FFPROBE_PATH 指向可执行文件。'
    );
  }
  return { ffmpeg, ffprobe };
}

function run(cmd, args, opts) {
  const options = Object.assign({
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    windowsHide: true
  }, opts || {});
  const res = spawnSync(cmd, args, options);
  if (res.error) throw res.error;
  if (res.status !== 0) {
    const err = (res.stderr || res.stdout || '').toString().trim();
    throw new Error(`${path.basename(cmd)} 执行失败 (exit ${res.status}): ${err.slice(-2000)}`);
  }
  return { stdout: res.stdout || '', stderr: res.stderr || '', status: res.status };
}

function runAsync(cmd, args, opts) {
  return new Promise((resolve) => {
    const options = Object.assign({ windowsHide: true }, opts || {});
    const timeoutMs = Number(options.timeout) || 0;
    delete options.timeout;
    let settled = false;
    let timer = null;
    let stdout = '';
    let stderr = '';
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    const child = spawn(cmd, args, options);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch (_) {}
        finish({ code: -1, stdout, stderr: stderr + '\nTIMEOUT' });
      }, timeoutMs);
    }
    child.on('error', (err) => finish({ code: -1, stdout, stderr: stderr + '\n' + err.message }));
    child.on('close', (code) => finish({ code, stdout, stderr }));
  });
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let index = 0;
  async function worker() {
    while (true) {
      const i = index++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  const workers = [];
  for (let i = 0; i < Math.max(1, Math.min(limit, items.length)); i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

function humanSize(bytes) {
  if (!Number.isFinite(bytes)) return '-';
  if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  if (bytes >= 1024) return (bytes / 1024).toFixed(0) + ' KB';
  return bytes + ' B';
}

function log(msg) {
  process.stderr.write(`[year-recap] ${msg}\n`);
}

function resolveFont(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  candidates.push(
    'C:\\Windows\\Fonts\\arial.ttf',
    'C:\\Windows\\Fonts\\msyh.ttc',
    '/System/Library/Fonts/Supplemental/Arial.ttf',
    '/System/Library/Fonts/Helvetica.ttc',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc'
  );
  for (const c of candidates) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    } catch (_) {}
  }
  return null;
}

function resolveCjkFont(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  candidates.push(
    'C:\\Windows\\Fonts\\msyh.ttc',
    'C:\\Windows\\Fonts\\simhei.ttf',
    '/System/Library/Fonts/PingFang.ttc',
    '/System/Library/Fonts/STHeiti Medium.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf'
  );
  for (const c of candidates) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    } catch (_) {}
  }
  return null;
}

module.exports = {
  parseArgs,
  redactSensitive,
  formatTimestamp,
  formatDateOnly,
  addMonths,
  parseLocalDate,
  ensureDir,
  rmrf,
  readJson,
  writeJson,
  writeText,
  walkFiles,
  findFfmpeg,
  findFfprobe,
  requireFfmpeg,
  run,
  runAsync,
  mapLimit,
  humanSize,
  log,
  resolveFont,
  resolveCjkFont
};
