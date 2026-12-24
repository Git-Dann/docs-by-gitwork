#!/usr/bin/env node
/** The deploy gate. It lives in public/ so any repository's CI can fetch it from Foundry (docs/pulse-ci.md). */
import { main } from "../public/pulse-gate.mjs";

process.exitCode = await main();
