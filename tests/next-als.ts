// Next's server modules read globalThis.AsyncLocalStorage when they load (next start sets it). A
// test that imports pages or components (which pull in next/link and next/navigation) imports this
// first, right after ./setup, so a route handler's connection() still works there.
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
