#!/usr/bin/env node
'use strict';

const path = require('path');
const { writeTickFile } = require('./sfx-lib');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i++; }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const sampleRate = 44100;
const seconds = Math.max(1, Number(args.seconds || 12));
const interval = Math.max(0.1, Number(args.interval || 0.5));
const out = path.resolve(args.out || path.join(__dirname, '..', 'assets', 'stopwatch-tick.wav'));

const { bytes } = writeTickFile(out, { seconds, interval, sampleRate });
console.log(`已生成音效：${out}`);
console.log(`时长 ${seconds}s，${sampleRate}Hz 单声道，每 ${interval}s 一次滴答，峰值归一化到 0.85，文件 ${(bytes / 1024).toFixed(0)} KB`);
