/**
 * The browser for tests that need a real one: PUPPETEER_EXECUTABLE_PATH, or Chrome where a Mac
 * keeps it. CI has neither, so there these tests are skipped. The path is put where
 * launchHeadlessBrowser reads it; without that, Pulse starts its Linux build, which a Mac refuses
 * (ENOEXEC). Open the browser with launchHeadlessBrowser, as production does (§493).
 */
import { existsSync } from "node:fs";
import { describe } from "vitest";

const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const executable = process.env.PUPPETEER_EXECUTABLE_PATH || (existsSync(MAC_CHROME) ? MAC_CHROME : "");
if (executable) process.env.PUPPETEER_EXECUTABLE_PATH = executable;

export const describeInChrome = describe.skipIf(!executable);
