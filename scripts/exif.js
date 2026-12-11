'use strict';

const fs = require('fs');

const TAG_MAKE = 0x010f;
const TAG_MODEL = 0x0110;
const TAG_ORIENTATION = 0x0112;
const TAG_DATETIME = 0x0132;
const TAG_EXIF_IFD = 0x8769;
const TAG_DATETIME_ORIGINAL = 0x9003;
const TAG_DATETIME_DIGITIZED = 0x9004;

const TYPE_SIZES = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8
};

function readMeta(file) {
  const empty = {
    width: 0, height: 0, orientation: 1,
    make: '', model: '', dateTime: '', dateTimeOriginal: '', exifDate: null
  };
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    const size = Math.min(stat.size, 768 * 1024);
    const buf = Buffer.alloc(size);
    fs.readSync(fd, buf, 0, size, 0);
    if (buf.length < 4) return empty;
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      const meta = Object.assign({}, empty);
      parseJpegSegments(buf, meta);
      const exifDate = parseExifDate(meta.dateTimeOriginal || meta.dateTime);
      meta.exifDate = exifDate ? exifDate.getTime() : null;
      return meta;
    }
    if (isPng(buf)) {
      const meta = Object.assign({}, empty);
      parsePng(buf, meta);
      return meta;
    }
    if (isWebp(buf)) {
      const meta = Object.assign({}, empty);
      parseWebp(buf, meta);
      return meta;
    }
    return empty;
  } catch (_) {
    return empty;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (_) {}
    }
  }
}

function isPng(buf) {
  return buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
}

function isWebp(buf) {
  return buf.length >= 12 &&
    buf.toString('latin1', 0, 4) === 'RIFF' &&
    buf.toString('latin1', 8, 12) === 'WEBP';
}

function parsePng(buf, meta) {
  let pos = 8;
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    if (type === 'IHDR') {
      if (pos + 16 > buf.length) return;
      const w = buf.readUInt32BE(pos + 8);
      const h = buf.readUInt32BE(pos + 12);
      if (w > 0 && h > 0) { meta.width = w; meta.height = h; }
      return;
    }
    if (len > buf.length - pos - 8) return;
    pos += 12 + len;
  }
}

function parseWebp(buf, meta) {
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const fourcc = buf.toString('latin1', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const data = pos + 8;
    if (fourcc === 'VP8X' && data + 10 <= buf.length) {
      const w = buf.readUIntLE(data + 4, 3) + 1;
      const h = buf.readUIntLE(data + 7, 3) + 1;
      if (w > 0 && h > 0) { meta.width = w; meta.height = h; return; }
    } else if (fourcc === 'VP8 ' && data + 10 <= buf.length) {
      if (buf[data + 3] === 0x9d && buf[data + 4] === 0x01 && buf[data + 5] === 0x2a) {
        const w = buf.readUInt16LE(data + 6) & 0x3fff;
        const h = buf.readUInt16LE(data + 8) & 0x3fff;
        if (w > 0 && h > 0) { meta.width = w; meta.height = h; return; }
      }
    } else if (fourcc === 'VP8L' && data + 5 <= buf.length) {
      if (buf[data] === 0x2f) {
        const bits = buf.readUInt32LE(data + 1);
        const w = (bits & 0x3fff) + 1;
        const h = ((bits >> 14) & 0x3fff) + 1;
        if (w > 0 && h > 0) { meta.width = w; meta.height = h; return; }
      }
    }
    pos = data + size + (size & 1);
  }
}

function parseJpegSegments(buf, meta) {
  let pos = 2;
  while (pos + 4 <= buf.length) {
    if (buf[pos] !== 0xff) { pos++; continue; }
    let marker = buf[pos + 1];
    while (marker === 0xff && pos + 2 < buf.length) {
      pos++;
      marker = buf[pos + 1];
    }
    pos += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) break;
    if (pos + 2 > buf.length) break;
    const len = buf.readUInt16BE(pos);
    if (len < 2 || pos + len > buf.length) break;
    const payloadStart = pos + 2;
    const payloadEnd = pos + len;
    if (marker === 0xe1) {
      parseApp1(buf, payloadStart, payloadEnd, meta);
    } else if (isSof(marker) && payloadEnd - payloadStart >= 5) {
      const h = buf.readUInt16BE(payloadStart + 1);
      const w = buf.readUInt16BE(payloadStart + 3);
      if (w > 0 && h > 0) { meta.width = w; meta.height = h; }
    }
    pos += len;
  }
}

function isSof(marker) {
  return marker >= 0xc0 && marker <= 0xcf &&
    marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function parseApp1(buf, start, end, meta) {
  if (end - start < 6) return;
  if (buf.toString('latin1', start, start + 6) !== 'Exif\0\0') return;
  const tiff = start + 6;
  if (tiff + 8 > end) return;
  const order = buf.toString('latin1', tiff, tiff + 2);
  const le = order === 'II';
  if (!le && order !== 'MM') return;
  if (readU16(buf, tiff + 2, le) !== 42) return;
  const ifd0 = tiff + readU32(buf, tiff + 4, le);
  const tags = readIfd(buf, tiff, ifd0, end, le);
  if (!tags) return;
  meta.make = ascii(tags[TAG_MAKE]) || meta.make;
  meta.model = ascii(tags[TAG_MODEL]) || meta.model;
  meta.orientation = short(tags[TAG_ORIENTATION]) || meta.orientation;
  meta.dateTime = ascii(tags[TAG_DATETIME]) || meta.dateTime;
  if (tags[TAG_EXIF_IFD]) {
    const exifOffset = long(tags[TAG_EXIF_IFD]);
    if (exifOffset) {
      const sub = readIfd(buf, tiff, tiff + exifOffset, end, le);
      if (sub) {
        meta.dateTimeOriginal = ascii(sub[TAG_DATETIME_ORIGINAL]) || meta.dateTimeOriginal;
        if (!meta.dateTime) meta.dateTime = ascii(sub[TAG_DATETIME_DIGITIZED]) || '';
      }
    }
  }
}

function readIfd(buf, tiff, ifdOffset, end, le) {
  if (ifdOffset + 2 > end) return null;
  const count = readU16(buf, ifdOffset, le);
  if (count <= 0 || count > 1024) return null;
  const tags = {};
  for (let i = 0; i < count; i++) {
    const entry = ifdOffset + 2 + i * 12;
    if (entry + 12 > end) break;
    const tag = readU16(buf, entry, le);
    const type = readU16(buf, entry + 2, le);
    const n = readU32(buf, entry + 4, le);
    const unit = TYPE_SIZES[type];
    if (!unit) continue;
    const total = unit * n;
    let valueOffset;
    if (total <= 4) valueOffset = entry + 8;
    else valueOffset = tiff + readU32(buf, entry + 8, le);
    if (valueOffset < 0 || valueOffset + total > end) continue;
    tags[tag] = { buf, offset: valueOffset, type, count: n, le };
  }
  return tags;
}

function ascii(entry) {
  if (!entry || entry.type !== 2) return '';
  const end = entry.offset + entry.count;
  let s = entry.buf.toString('latin1', entry.offset, end);
  const nul = s.indexOf('\0');
  if (nul >= 0) s = s.slice(0, nul);
  return s.trim();
}

function short(entry) {
  if (!entry) return 0;
  if (entry.type === 3) return readU16(entry.buf, entry.offset, entry.le);
  if (entry.type === 4) return readU32(entry.buf, entry.offset, entry.le);
  return 0;
}

function long(entry) {
  if (!entry) return 0;
  if (entry.type === 4) return readU32(entry.buf, entry.offset, entry.le);
  if (entry.type === 3) return readU16(entry.buf, entry.offset, entry.le);
  return 0;
}

function readU16(buf, offset, le) {
  return le ? buf.readUInt16LE(offset) : buf.readUInt16BE(offset);
}

function readU32(buf, offset, le) {
  return le ? buf.readUInt32LE(offset) : buf.readUInt32BE(offset);
}

function parseExifDate(value) {
  if (!value) return null;
  const m = String(value).match(/^(\d{4}):(\d{2}):(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  const h = m[4] !== undefined ? Number(m[4]) : 0;
  const mi = m[5] !== undefined ? Number(m[5]) : 0;
  const s = m[6] !== undefined ? Number(m[6]) : 0;
  const d = new Date(y, mo - 1, da, h, mi, s);
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
  return d;
}

module.exports = { readMeta, parseExifDate };
