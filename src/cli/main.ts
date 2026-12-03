#!/usr/bin/env bun
import { demoView, runCenter } from '../center/index.ts';

const [command] = process.argv.slice(2);

if (command === 'demo') {
  await runCenter(demoView());
  process.exit(0);
}

console.error('usage: igor demo');

console.error('the other commands arrive with Task 10');

process.exit(2);
