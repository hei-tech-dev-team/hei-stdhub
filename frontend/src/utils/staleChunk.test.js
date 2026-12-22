/* global describe, it */
import { expect } from "chai";
import { shouldReloadForChunk } from "./staleChunk.js";

const memory = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
};
const stale = new TypeError("Failed to fetch dynamically imported module: https://x/assets/HomePage-old.js");

describe("shouldReloadForChunk", () => {
  it("reloads once, then waits a minute before allowing another reload", () => {
    const storage = memory();
    const now = Date.now();
    expect(shouldReloadForChunk(stale, storage, now)).to.equal(true);
    expect(shouldReloadForChunk(stale, storage, now + 5_000)).to.equal(false);
    expect(shouldReloadForChunk(stale, storage, now + 61_000)).to.equal(true);
  });

  it("ignores other errors and unavailable storage", () => {
    expect(shouldReloadForChunk(new Error("x is undefined"), memory())).to.equal(false);
    expect(shouldReloadForChunk(stale, { getItem() { throw new Error("denied"); } })).to.equal(false);
  });
});
