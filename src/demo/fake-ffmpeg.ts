#!/usr/bin/env bun
import { readdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const args = Bun.argv.slice(2);

const input = args[args.indexOf('-i') + 1] ?? '';

const frames = readdirSync(dirname(input)).length;

writeFileSync(args.at(-1) ?? '', `gif of ${frames} frames`);
