'use strict';

const fs = require('fs');
const path = require('path');
const { walkFiles, formatTimestamp, log } = require('./util');
const { readMeta } = require('./exif');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp', '.bmp', '.tif', '.tiff']);

const DEFAULT_QUARK_RES = [
  '4032x3024',
  '4096x3072',
  '4009x2255',
  '2586x2193',
  '2586x2463',
  '2151x2175',
  '1474x1105',
  '1022x1156'
];

const SCREENSHOT_RE = [
  /screenshot/i,
  /screen[ _-]?shot/i,
  /截屏/,
  /截图/,
  /_snapshot_/i
];

function isImageName(name) {
  return IMAGE_EXTS.has(path.extname(name).toLowerCase());
}

function isScreenshotName(name) {
  const s = String(name || '');
  return SCREENSHOT_RE.some((re) => re.test(s));
}

function normalizeStem(name) {
  let s = path.basename(name, path.extname(name));
  let prev = null;
  while (prev !== s) {
    prev = s;
    s = s.replace(/\s*\(\d+\)$/, '');
    s = s.replace(/_(?:roll|pitch|c)$/i, '');
    s = s.replace(/_(?:roll_pitch|pitch_roll)$/i, '');
    s = s.replace(/_+$/, '');
  }
  return s.toLowerCase();
}

function parseNameTime(name) {
  const s = String(name || '');
  const patterns = [
    { re: /(?:IMG|VID)[_-](\d{8})[_-](\d{6})/i, kind: 'compact' },
    { re: /(?:^|[^0-9])(\d{8})[_-](\d{6})(?:[^0-9]|$)/, kind: 'compact' },
    { re: /(?:^|[^0-9])(\d{14})\d{0,6}(?:[^0-9]|$)/, kind: 'compact14' },
    { re: /(?:^|[^0-9])(\d{14})(?:[^0-9]|$)/, kind: 'compact14' },
    { re: /(?:^|[^0-9])(\d{4})[_-](\d{2})[_-](\d{2})[ _T-]+(\d{2})[.:_-](\d{2})[.:_-](\d{2})(?:[^0-9]|$)/, kind: 'ymdhms' },
    { re: /(?:^|[^0-9])(\d{4})[_-](\d{2})[_-](\d{2})[ _T-]+(\d{2})[.:_-](\d{2})(?:[^0-9]|$)/, kind: 'ymdhm' },
    { re: /(?:^|[^0-9])(\d{4})[_-](\d{2})[_-](\d{2})(?:[^0-9]|$)/, kind: 'ymd' },
    { re: /(?:^|[^0-9])(\d{8})(?:[^0-9]|$)/, kind: 'ymdcompact' }
  ];
  for (const item of patterns) {
    const m = item.re.exec(s);
    if (!m) continue;
    const d = buildDate(item.kind, m);
    if (d) return { date: d, source: 'filename', dateOnly: item.kind === 'ymd' || item.kind === 'ymdcompact' };
  }
  return null;
}

function buildDate(kind, m) {
  let y, mo, da, h, mi, se;
  if (kind === 'compact') {
    y = +m[1].slice(0, 4); mo = +m[1].slice(4, 6); da = +m[1].slice(6, 8);
    h = +m[2].slice(0, 2); mi = +m[2].slice(2, 4); se = +m[2].slice(4, 6);
  } else if (kind === 'compact14') {
    const s = m[1];
    y = +s.slice(0, 4); mo = +s.slice(4, 6); da = +s.slice(6, 8);
    h = +s.slice(8, 10); mi = +s.slice(10, 12); se = +s.slice(12, 14);
  } else if (kind === 'ymdhms') {
    y = +m[1]; mo = +m[2]; da = +m[3]; h = +m[4]; mi = +m[5]; se = +m[6];
  } else if (kind === 'ymdhm') {
    y = +m[1]; mo = +m[2]; da = +m[3]; h = +m[4]; mi = +m[5]; se = 0;
  } else if (kind === 'ymd') {
    y = +m[1]; mo = +m[2]; da = +m[3]; h = 0; mi = 0; se = 0;
  } else if (kind === 'ymdcompact') {
    const s = m[1];
    y = +s.slice(0, 4); mo = +s.slice(4, 6); da = +s.slice(6, 8);
    h = 0; mi = 0; se = 0;
  } else {
    return null;
  }
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || da < 1 || da > 31 ||
      h > 23 || mi > 59 || se > 59) return null;
  const d = new Date(y, mo - 1, da, h, mi, se);
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
  return d;
}

function normalizeEpoch(value) {
  let n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n > 1e15) n = Math.floor(n / 1000);
  else if (n > 1e12) { /* milliseconds */ }
  else if (n > 1e9) n = Math.floor(n * 1000);
  else return null;
  const d = new Date(n);
  const y = d.getFullYear();
  if (y < 1990 || y > 2100) return null;
  return d;
}

function resolutionKey(width, height) {
  return `${width}x${height}`;
}

function classifyDevice(meta, width, height, options) {
  const opts = options || {};
  const mode = opts.deviceMode || 'quark';
  const whitelist = new Set(opts.deviceRes || DEFAULT_QUARK_RES);
  const make = String(meta.make || '').trim();
  const model = String(meta.model || '').trim();
  const shootDevice = String(meta.shootDevice || '').trim();
  const deviceText = `${make} ${model} ${shootDevice}`.toLowerCase();
  if (deviceText.includes('quark') || deviceText.includes('alibaba')) {
    return { device: 'quark', reason: `exif:${[make, model, shootDevice].filter(Boolean).join(' ')}` };
  }
  if (make || model || shootDevice) {
    return { device: 'other', reason: `exif:${[make, model, shootDevice].filter(Boolean).join(' ')}` };
  }
  if (mode === 'any') return { device: 'unknown', reason: 'any' };
  if (mode === 'strict') return { device: 'unknown', reason: 'no-exif' };
  const key = resolutionKey(width, height);
  if (whitelist.has(key)) return { device: 'quark', reason: `resolution:${key}` };
  return { device: 'other', reason: `resolution:${key}` };
}

function chooseTime(meta, name, mtimeMs, quarkEntry) {
  const exifMs = meta && meta.exifDate;
  if (exifMs) {
    const d = new Date(exifMs);
    const y = d.getFullYear();
    if (y >= 1990 && y <= 2100) return { date: d, source: 'exif', estimated: false };
  }
  const fromName = parseNameTime(name);
  if (fromName) return { date: fromName.date, source: 'filename', estimated: fromName.dateOnly };
  if (quarkEntry) {
    const shot = normalizeEpoch(quarkEntry.l_shot_at || quarkEntry.lShotAt);
    if (shot) return { date: shot, source: 'quark', estimated: false };
    const created = normalizeEpoch(quarkEntry.created_at || quarkEntry.createdAt);
    if (created) return { date: created, source: 'upload', estimated: true };
  }
  if (mtimeMs) {
    const d = new Date(mtimeMs);
    const y = d.getFullYear();
    if (y >= 1990 && y <= 2100) return { date: d, source: 'mtime', estimated: true };
  }
  return null;
}

function inRange(ms, startMs, endMs) {
  return ms >= startMs && ms <= endMs;
}

function makeRecord(base, time, device, options) {
  const opts = options || {};
  const rec = Object.assign({}, base);
  rec.capturedMs = time.date.getTime();
  rec.capturedAt = time.date.toISOString();
  rec.timeSource = time.source;
  rec.timeEstimated = !!time.estimated;
  rec.capturedDisplay = formatTimestamp(rec.capturedMs, opts.timestampMode || 'minute');
  rec.device = device.device;
  rec.deviceReason = device.reason;
  rec.kept = false;
  rec.rejectReason = '';
  return rec;
}

function scanLocal(options) {
  const opts = options || {};
  const root = path.resolve(opts.root);
  if (!fs.existsSync(root)) throw new Error(`源目录不存在：${root}`);
  const startMs = opts.startMs;
  const endMs = opts.endMs;
  const excludeRoots = (opts.excludeRoots || []).map((p) => path.resolve(p).toLowerCase());
  const stat = fs.statSync(root);
  let files;
  if (stat.isFile()) {
    files = [{ path: root, name: path.basename(root), size: stat.size, mtimeMs: stat.mtimeMs }];
  } else {
    files = walkFiles(root);
  }

  const candidates = [];
  const skipped = { notImage: 0, outOfRange: 0, screenshot: 0, otherDevice: 0, noTime: 0, outsideRoot: 0, duplicate: 0 };
  const seen = new Map();
  for (const file of files) {
    const lower = file.path.toLowerCase();
    if (excludeRoots.some((x) => lower.startsWith(x + path.sep) || lower === x)) {
      skipped.outsideRoot++;
      continue;
    }
    if (!isImageName(file.name)) { skipped.notImage++; continue; }
    if (opts.excludeScreenshots !== false && isScreenshotName(file.name)) {
      skipped.screenshot++;
      continue;
    }
    const meta = readMeta(file.path);
    const width = meta.width || 0;
    const height = meta.height || 0;
    const time = chooseTime(meta, file.name, file.mtimeMs, null);
    if (!time) { skipped.noTime++; continue; }
    if (!inRange(time.date.getTime(), startMs, endMs)) { skipped.outOfRange++; continue; }
    const device = classifyDevice(meta, width, height, opts);
    if (device.device !== 'quark' && device.device !== 'unknown') {
      skipped.otherDevice++;
      continue;
    }
    const rec = makeRecord({
      source: 'local',
      path: file.path,
      absPath: file.path,
      relPath: path.relative(root, file.path) || file.name,
      name: file.name,
      size: file.size,
      mtimeMs: file.mtimeMs,
      width,
      height,
      orientation: meta.orientation || 1,
      make: meta.make || '',
      model: meta.model || ''
    }, time, device, opts);
    rec.stem = normalizeStem(file.name);
    rec.kept = true;
    const key = rec.stem;
    const old = seen.get(key);
    if (!old) {
      seen.set(key, rec);
    } else if (rec.size > old.size) {
      old.kept = false;
      old.rejectReason = 'duplicate-stem';
      seen.set(key, rec);
      skipped.duplicate++;
    } else {
      rec.kept = false;
      rec.rejectReason = 'duplicate-stem';
      skipped.duplicate++;
    }
  }

  let kept = Array.from(seen.values()).filter((x) => x.kept);
  kept.sort((a, b) => a.capturedMs - b.capturedMs);
  const bySecond = new Map();
  const finalList = [];
  for (const rec of kept) {
    const key = String(rec.capturedMs);
    const old = bySecond.get(key);
    if (!old) {
      bySecond.set(key, rec);
    } else if (rec.size > old.size) {
      old.kept = false;
      old.rejectReason = 'duplicate-second';
      bySecond.set(key, rec);
      skipped.duplicate++;
    } else {
      rec.kept = false;
      rec.rejectReason = 'duplicate-second';
      skipped.duplicate++;
    }
  }
  for (const rec of bySecond.values()) finalList.push(rec);
  finalList.sort((a, b) => a.capturedMs - b.capturedMs);
  for (let i = 0; i < finalList.length; i++) {
    finalList[i].index = i + 1;
    candidates.push(finalList[i]);
  }

  return {
    source: 'local',
    root,
    startMs,
    endMs,
    totalFiles: files.length,
    candidates,
    skipped
  };
}

function scanQuarkEntries(options) {
  const opts = options || {};
  const entries = opts.entries || [];
  const startMs = opts.startMs;
  const endMs = opts.endMs;
  const candidates = [];
  const skipped = { notImage: 0, outOfRange: 0, screenshot: 0, otherDevice: 0, noTime: 0, duplicate: 0, noFid: 0 };
  const seen = new Map();
  for (const entry of entries) {
    const name = entry.filename || entry.name || '';
    if (!entry.fid) { skipped.noFid++; continue; }
    const category = entry.category;
    if (category !== undefined && category !== null && Number(category) !== 3 && !isImageName(name)) {
      skipped.notImage++;
      continue;
    }
    if (!isImageName(name)) { skipped.notImage++; continue; }
    if (opts.excludeScreenshots !== false && isScreenshotName(name)) {
      skipped.screenshot++;
      continue;
    }
    const info = entry.image_info || entry.imageInfo || {};
    let width = Number(info.width || entry.width || 0);
    let height = Number(info.height || entry.height || 0);
    const meta = {
      make: '',
      model: '',
      shootDevice: entry.shoot_device || entry.shootDevice || '',
      exifDate: null
    };
    const time = chooseTime(meta, name, 0, entry);
    if (!time) { skipped.noTime++; continue; }
    if (!inRange(time.date.getTime(), startMs, endMs)) { skipped.outOfRange++; continue; }
    const device = classifyDevice(meta, width, height, opts);
    if (device.device !== 'quark' && device.device !== 'unknown') {
      skipped.otherDevice++;
      continue;
    }
    const rec = makeRecord({
      source: 'quark',
      fid: entry.fid,
      path: '',
      absPath: '',
      relPath: entry.rel_path || entry.relPath || name,
      name,
      size: Number(entry.size || 0),
      mtimeMs: 0,
      width,
      height,
      orientation: 1,
      make: '',
      model: '',
      shootDevice: meta.shootDevice
    }, time, device, opts);
    rec.stem = normalizeStem(name);
    rec.kept = true;
    const old = seen.get(rec.stem);
    if (!old) seen.set(rec.stem, rec);
    else if (rec.size > old.size) {
      old.kept = false;
      old.rejectReason = 'duplicate-stem';
      seen.set(rec.stem, rec);
      skipped.duplicate++;
    } else {
      rec.kept = false;
      rec.rejectReason = 'duplicate-stem';
      skipped.duplicate++;
    }
  }
  const kept = Array.from(seen.values()).filter((x) => x.kept);
  kept.sort((a, b) => a.capturedMs - b.capturedMs);
  const bySecond = new Map();
  for (const rec of kept) {
    const key = String(rec.capturedMs);
    const old = bySecond.get(key);
    if (!old) bySecond.set(key, rec);
    else if (rec.size > old.size) {
      old.kept = false;
      old.rejectReason = 'duplicate-second';
      bySecond.set(key, rec);
      skipped.duplicate++;
    } else {
      rec.kept = false;
      rec.rejectReason = 'duplicate-second';
      skipped.duplicate++;
    }
  }
  const finalList = Array.from(bySecond.values());
  finalList.sort((a, b) => a.capturedMs - b.capturedMs);
  for (let i = 0; i < finalList.length; i++) {
    finalList[i].index = i + 1;
    candidates.push(finalList[i]);
  }
  return {
    source: 'quark',
    root: opts.root || '',
    startMs,
    endMs,
    totalFiles: entries.length,
    candidates,
    skipped
  };
}

function summarizeScan(result) {
  const list = result.candidates || [];
  const byMonth = {};
  const byDevice = {};
  const bySource = {};
  for (const rec of list) {
    const d = new Date(rec.capturedMs);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    byMonth[key] = (byMonth[key] || 0) + 1;
    byDevice[rec.device] = (byDevice[rec.device] || 0) + 1;
    bySource[rec.timeSource] = (bySource[rec.timeSource] || 0) + 1;
  }
  return {
    source: result.source,
    root: result.root,
    totalFiles: result.totalFiles,
    candidates: list.length,
    range: { start: new Date(result.startMs).toISOString(), end: new Date(result.endMs).toISOString() },
    byMonth,
    byDevice,
    byTimeSource: bySource,
    skipped: result.skipped
  };
}

module.exports = {
  IMAGE_EXTS,
  DEFAULT_QUARK_RES,
  isImageName,
  isScreenshotName,
  normalizeStem,
  parseNameTime,
  normalizeEpoch,
  classifyDevice,
  scanLocal,
  scanQuarkEntries,
  summarizeScan
};
