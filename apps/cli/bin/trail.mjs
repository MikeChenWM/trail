#!/usr/bin/env node
// Node >= 23.6 runs the TypeScript sources directly (type stripping). The sources only export: running
// a command starts here, which is also where the bundle starts (scripts/build.mjs).
import { run } from "../src/cli.ts";

run(process.argv.slice(2));
