/* global describe, it, beforeEach, afterEach */
import { expect } from "chai";
import {
  createShakeDetector,
  hasMotionPermission,
  isEditableTarget,
  isShakeEnabled,
  needsMotionPermission,
  onShakeChange,
  requestMotionPermission,
  setShakeEnabled,
} from "./shake.js";

function createStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
    removeItem: (key) => {
      delete data[key];
    },
  };
}

describe("shake helpers", () => {
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;

  afterEach(() => {
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
  });

  describe("preference persistence", () => {
    beforeEach(() => {
      globalThis.localStorage = createStorage();
      globalThis.window = new EventTarget();
    });

    it("is enabled by default", () => {
      expect(isShakeEnabled()).to.equal(true);
    });

    it("persists disabling and notifies listeners", () => {
      let changes = 0;
      const off = onShakeChange(() => {
        changes += 1;
      });
      setShakeEnabled(false);
      expect(isShakeEnabled()).to.equal(false);
      expect(changes).to.equal(1);
      setShakeEnabled(true);
      expect(isShakeEnabled()).to.equal(true);
      expect(changes).to.equal(2);
      off();
      setShakeEnabled(false);
      expect(changes).to.equal(2);
    });

    it("falls back safely when storage is unavailable", () => {
      globalThis.localStorage = {
        getItem: () => {
          throw new Error("blocked");
        },
        setItem: () => {
          throw new Error("blocked");
        },
      };
      expect(isShakeEnabled()).to.equal(true);
      expect(() => setShakeEnabled(false)).to.not.throw();
    });
  });

  describe("motion permission", () => {
    it("does not require permission when DeviceMotionEvent has no requestPermission", () => {
      globalThis.window = {};
      globalThis.localStorage = createStorage();
      expect(needsMotionPermission()).to.equal(false);
      expect(hasMotionPermission()).to.equal(true);
      return requestMotionPermission().then((granted) => {
        expect(granted).to.equal(true);
      });
    });

    it("asks for permission on iOS and stores a grant", async () => {
      let calls = 0;
      globalThis.window = new EventTarget();
      globalThis.window.DeviceMotionEvent = {
        requestPermission: async () => {
          calls += 1;
          return "granted";
        },
      };
      globalThis.localStorage = createStorage();
      expect(needsMotionPermission()).to.equal(true);
      expect(hasMotionPermission()).to.equal(false);
      expect(await requestMotionPermission()).to.equal(true);
      expect(calls).to.equal(1);
      expect(hasMotionPermission()).to.equal(true);
    });

    it("keeps the permission off when denied or request fails", async () => {
      globalThis.window = new EventTarget();
      globalThis.window.DeviceMotionEvent = { requestPermission: async () => "denied" };
      globalThis.localStorage = createStorage();
      expect(await requestMotionPermission()).to.equal(false);
      expect(hasMotionPermission()).to.equal(false);

      globalThis.window.DeviceMotionEvent = {
        requestPermission: async () => {
          throw new Error("not a gesture");
        },
      };
      expect(await requestMotionPermission()).to.equal(false);
    });
  });

  describe("createShakeDetector", () => {
    const shake = (x = 25, y = 0, z = 0) => ({ x, y, z });

    it("ignores normal gravity and non-finite readings", () => {
      const detect = createShakeDetector();
      expect(detect({ x: 0, y: 0, z: 9.81 })).to.equal(false);
      expect(detect({ x: 0, y: 0, z: -9.81 })).to.equal(false);
      expect(detect(null)).to.equal(false);
      expect(detect({ x: Number.NaN, y: 0, z: 0 })).to.equal(false);
    });

    it("triggers after consecutive hits inside the window, then cools down", () => {
      let now = 1000;
      const detect = createShakeDetector({ now: () => now });
      expect(detect(shake())).to.equal(false);
      now += 200;
      expect(detect(shake())).to.equal(true);
      now += 200;
      expect(detect(shake())).to.equal(false);
      expect(detect(shake())).to.equal(false);
      now += 5000;
      expect(detect(shake())).to.equal(false);
      now += 100;
      expect(detect(shake())).to.equal(true);
    });

    it("discards isolated hits outside the window", () => {
      let now = 0;
      const detect = createShakeDetector({ now: () => now, windowMs: 500 });
      expect(detect(shake())).to.equal(false);
      now = 900;
      expect(detect(shake())).to.equal(false);
      now = 1000;
      expect(detect(shake())).to.equal(true);
    });
  });

  describe("isEditableTarget", () => {
    it("detects input, textarea, select and contenteditable elements", () => {
      expect(isEditableTarget({ tagName: "INPUT" })).to.equal(true);
      expect(isEditableTarget({ tagName: "TEXTAREA" })).to.equal(true);
      expect(isEditableTarget({ tagName: "SELECT" })).to.equal(true);
      expect(isEditableTarget({ tagName: "DIV", isContentEditable: true })).to.equal(true);
      expect(isEditableTarget({ tagName: "BUTTON" })).to.equal(false);
      expect(isEditableTarget(null)).to.equal(false);
    });
  });
});
