import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  batch,
  computed,
  renderEffect,
  effectScope,
  errorBoundary,
  flush,
  getOwner,
  onCleanup,
  effect,
  runWithOwner,
  signal,
  untracked,
} from "./index";

// Run what a test left queued, so it does not reach the next one.
afterEach(() => {
  try {
    flush();
  } catch {
    // a leftover throwing effect must not fail the hook
  }
});

describe("errors on recompute", () => {
  // A getter that throws surfaces from flush; the scheduler keeps running.

  type User = { id: number };

  /** An effect whose apply step runs untracked. */
  function applyEffect<T>(compute: () => T, apply: (v: T) => void) {
    return renderEffect(() => {
      const v = compute();
      untracked(() => apply(v));
    });
  }

  it("the error surfaces from flush; later writes still flush", () => {
    const log: string[] = [];
    const users = signal<User[]>([{ id: 1 }]);
    const beat = signal(0);
    effectScope(() => {
      applyEffect(beat, (v) => {
        log.push(`beat=${v}`);
      });
      const selected = computed(() => {
        const u = users()[0];
        return u!.id; // throws on undefined
      });
      applyEffect(
        () => `sel=${selected()}`,
        (v) => {
          log.push(v);
        },
      );
    });
    expect(log).toEqual(["beat=0", "sel=1"]);
    log.length = 0;

    users([]);
    expect(() => flush()).toThrow("Cannot read properties of undefined");

    beat(1);
    flush();
    expect(log).toEqual(["beat=1"]);
  });

  it("an effect reading the errored computed doesn't run with a bogus value", () => {
    const values: unknown[] = [];
    const users = signal<User[]>([{ id: 1 }]);
    effectScope(() => {
      const selected = computed(() => users().find((u) => u.id === 1)!.id);
      applyEffect(selected, (v) => {
        values.push(v);
      });
    });
    expect(values).toEqual([1]);
    users([]);
    expect(() => flush()).toThrow("Cannot read properties of undefined");
    expect(values).toEqual([1]);
  });
});

describe("effect error phases", () => {
  /** An effect whose apply step runs untracked. */
  function applyEffect<T>(compute: () => T, apply: (v: T) => void) {
    return renderEffect(() => {
      const v = compute();
      untracked(() => apply(v));
    });
  }

  let errorSpy!: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
  });

  it("a throw before the apply step surfaces from flush, is never logged, and skips the apply", () => {
    const log: string[] = [];
    const beat = signal(0);
    const armed = signal(false);

    effectScope(() => {
      applyEffect(beat, (v) => {
        log.push(`beat=${v}`);
      });
      applyEffect(
        () => {
          if (armed()) throw new Error("boom-compute");
          return 0;
        },
        () => {
          log.push("effect ran");
        },
      );
    });
    expect(log).toEqual(["beat=0", "effect ran"]);
    log.length = 0;

    armed(true);
    expect(() => flush()).toThrow("boom-compute");
    expect(errorSpy).not.toHaveBeenCalled();
    expect(log).toEqual([]);

    beat(1);
    flush();
    expect(log).toEqual(["beat=1"]);
  });

  it("an error fixed within the same batch never surfaces", () => {
    const source = signal(0);
    const ran: number[] = [];

    effectScope(() => {
      applyEffect(
        () => {
          const v = source();
          if (v === 1) throw new Error("transient");
          return v;
        },
        (v) => {
          ran.push(v);
        },
      );
    });
    expect(ran).toEqual([0]);

    batch(() => {
      source(1);
      source(2);
    });
    flush();
    expect(ran).toEqual([0, 2]);

    source(1);
    expect(() => flush()).toThrow("transient");
    expect(ran).toEqual([0, 2]);
  });

  it("a throw in the apply step surfaces from flush; other effects keep running", () => {
    const log: string[] = [];
    const beat = signal(0);
    const armed = signal(false);

    effectScope(() => {
      applyEffect(beat, (v) => {
        log.push(`beat=${v}`);
      });
      applyEffect(armed, (on) => {
        if (on) throw new Error("boom-effect");
      });
    });
    log.length = 0;
    armed(true);
    expect(() => flush()).toThrow("boom-effect");
    beat(1);
    flush();
    expect(log).toEqual(["beat=1"]);
    // The throwing effect is still subscribed and recovers.
    armed(false);
    flush();
    armed(true);
    expect(() => flush()).toThrow("boom-effect");
  });

});

describe("uncaught effect errors", () => {
  // An uncaught effect error surfaces from flush; scheduling continues.

  const applyEffect = <T>(compute: () => T, apply: (v: T) => void) =>
    renderEffect(() => {
      const v = compute();
      untracked(() => apply(v));
    });

  it("a throwing effect still reacts to later writes", () => {
    const a = signal(0);
    const seen: number[] = [];
    const stop = effectScope(() => {
      applyEffect(a, (v) => {
        if (v === 1) throw new Error("boom");
        seen.push(v);
      });
    });
    a(1);
    expect(() => flush()).toThrow("boom");
    a(2);
    flush();
    expect(seen).toEqual([0, 2]);
    stop();
  });

  it("after an effect throws, other effects keep reacting to later writes", () => {
    const a = signal(0);
    const c = signal(0);
    const seenC: number[] = [];
    const stop = effectScope(() => {
      renderEffect(() => {
        if (a() === 1) throw new Error("tracked boom");
      });
      applyEffect(c, (v) => void seenC.push(v));
    });
    seenC.length = 0;
    a(1);
    expect(() => flush()).toThrow("tracked boom");
    c(3);
    flush();
    expect(seenC).toEqual([3]);
    stop();
  });

  it("a throw on the first run reaches the creator", () => {
    expect(() =>
      effectScope(() => {
        renderEffect(() => {
          throw new Error("first-run boom");
        });
      }),
    ).toThrow("first-run boom");
  });
});

describe("falsy thrown values", () => {
  // The exact thrown value reaches a try/catch reader and flush.

  function isInternalWrapper(v: unknown): boolean {
    return v instanceof Error && "source" in v;
  }

  describe("a try/catch computed receives the exact thrown value", () => {
    function throwSync(thrown: unknown) {
      let observed: unknown = "NOT_CALLED";
      let result: unknown;
      const stop = effectScope(() => {
        const memo = computed(() => {
          throw thrown;
        });
        const b = computed(() => {
          try {
            return memo();
          } catch (err) {
            observed = err;
            return "errored";
          }
        });
        renderEffect(() => void (result = b()));
      });
      expect(result).toBe("errored");
      stop();
      return observed;
    }

    it("throw undefined → catches undefined", () => {
      const observed = throwSync(undefined);
      expect(isInternalWrapper(observed)).toBe(false);
      expect(observed).toBe(undefined);
    });

    it("throw null → catches null", () => {
      const observed = throwSync(null);
      expect(isInternalWrapper(observed)).toBe(false);
      expect(observed).toBe(null);
    });

    it.each([0, "", false, NaN])(
      "throw %s (falsy primitive) → catches it",
      (v) => {
        expect(Object.is(throwSync(v), v)).toBe(true);
      },
    );

    it("an error with its own .cause isn't unwrapped", () => {
      const inner = new Error("inner");
      const outer = new Error("outer", { cause: inner });
      const observed = throwSync(outer);
      expect(observed).toBe(outer);
      expect((observed as Error).cause).toBe(inner);
    });

    it("a custom error class keeps instanceof", () => {
      class MyError extends Error {}
      const boom = new MyError("custom");
      const observed = throwSync(boom);
      expect(observed).toBe(boom);
      expect(observed).toBeInstanceOf(MyError);
    });
  });

  describe("flush rethrows the exact value an effect threw", () => {
    function throwInCompute(thrown: unknown) {
      const armed = signal(false);
      let received: unknown = "NOT_CALLED";
      const stop = effectScope(() => {
        renderEffect(() => {
          if (armed()) throw thrown;
        });
      });
      armed(true);
      try {
        flush();
      } catch (err) {
        received = err;
      }
      stop();
      return received;
    }

    it("throw undefined → flush throws undefined", () => {
      const received = throwInCompute(undefined);
      expect(isInternalWrapper(received)).toBe(false);
      expect(received).toBe(undefined);
    });

    it("throw null → flush throws null", () => {
      const received = throwInCompute(null);
      expect(isInternalWrapper(received)).toBe(false);
      expect(received).toBe(null);
    });

    it("throw 0 → flush throws 0", () => {
      expect(throwInCompute(0)).toBe(0);
    });
  });
});

describe("error handling", () => {

  it("effect() that writes then throws during creation throws to its creator; other effects see the write", () => {
    const s = signal(0);
    const seen: number[] = [];
    renderEffect(() => {
      seen.push(s());
    });
    expect(() =>
      renderEffect(() => {
        s(1);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    flush();
    expect(seen).toEqual([0, 1]);
    s(2);
    flush();
    expect(seen).toEqual([0, 1, 2]);
  });

  it("a getter that writes its dep and throws keeps its own error", () => {
    const s = signal(0);
    const c = computed(() => {
      const v = s();
      untracked(() => s(v + 1));
      throw new Error("original");
    });
    expect(() => c()).toThrow("original");
  });
});

const tick = () => new Promise<void>((done) => setTimeout(done));

describe("after an uncaught error", () => {
  it("the first error is thrown, the waiting effects skip that flush, and run on their next change", () => {
    const n = signal(0);
    const log: string[] = [];
    renderEffect(() => {
      if (n() === 1) throw new Error("A");
      log.push(`a${n()}`);
    });
    renderEffect(() => {
      if (n() === 1) throw new Error("B");
    });
    const tens = computed(() => n() * 10);
    renderEffect(() => void log.push(`c${tens()}`));
    effect(() => void log.push(`p${n()}`));
    flush();
    log.length = 0;

    n(1);
    expect(flush).toThrow("A");
    flush();
    expect(log).toEqual([]);

    n(2);
    flush();
    expect(log).toEqual(["a2", "c20", "p2"]);
  });

  it("effects in separate scopes run on their next change", () => {
    const n = signal(0);
    const log: string[] = [];
    effectScope(() => void effect(() => {
      if (n() === 1) throw new Error("A");
    }));
    effectScope(() => void effect(() => {
      if (n() === 1) throw new Error("B");
    }));
    effectScope(() => void effect(() => void log.push(`c${n()}`)));
    flush();
    log.length = 0;

    n(1);
    expect(flush).toThrow("A");
    n(2);
    flush();
    expect(log).toEqual(["c2"]);
  });

  it("an effect that throws at creation leaves other effects alone", () => {
    const n = signal(0);
    const seen: number[] = [];
    renderEffect(() => void seen.push(n()));
    n(1);
    expect(() =>
      renderEffect(() => {
        throw new Error("x");
      })
    ).toThrow("x");
    flush();
    expect(seen).toEqual([0, 1]);
  });

  it("an effect that throws at creation is stopped, and what it made ends", () => {
    const n = signal(0);
    const log: string[] = [];
    expect(() =>
      renderEffect(() => {
        log.push(`run ${n()}`);
        onCleanup(() => log.push("cleanup"));
        renderEffect(() => void log.push(`inner ${n()}`));
        throw new Error("x");
      }),
    ).toThrow("x");
    n(1);
    flush();
    expect(log).toEqual(["run 0", "inner 0", "cleanup"]);
  });

  it("a flush() inside a computed subscribes it to nothing", () => {
    const n = signal(0);
    const double = computed(() => n() * 2);
    renderEffect(() => {
      if (n() === 1) throw new Error("bad");
    });
    renderEffect(() => void double());
    let runs = 0;
    const flusher = computed(() => {
      runs++;
      try {
        flush();
      } catch {
        // only the subscriptions matter here
      }
      return 0;
    });
    n(1);
    flusher();
    n(2);
    flusher();
    expect(runs).toBe(1);
  });

  it("a cleanup error from the same flush is reported next, once", async () => {
    await tick();
    const tasks: (() => void)[] = [];
    const spy = vi.spyOn(globalThis, "queueMicrotask").mockImplementation(
      (task) => void tasks.push(task),
    );
    try {
      const n = signal(0);
      const stop = effectScope(() => {
        renderEffect(() => {
          n();
          onCleanup(() => {
            throw new Error("cleanup");
          });
        });
        renderEffect(() => {
          if (n() === 1) throw new Error("effect");
        });
      });
      n(1);
      expect(tasks.shift()!).toThrow("effect");
      expect(tasks.shift()!).toThrow("cleanup");
      while (tasks.length) tasks.shift()!();
      expect(stop).toThrow("cleanup");
      while (tasks.length) tasks.shift()!();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("effects that never settle", () => {
  const message = "An effect keeps changing what it reads";

  it("an effect writing what it reads is stopped; it works again after", () => {
    const n = signal(0);
    const on = signal(false);
    renderEffect(() => {
      if (on()) n(n() + 1);
    });
    on(true);
    expect(flush).toThrow(message);
    on(false);
    flush();

    const before = n();
    on(true);
    expect(flush).toThrow(message);
    expect(n()).toBeGreaterThan(before);
    on(false);
    flush();
  });

  it("two effects feeding each other through a computed are stopped", () => {
    const go = signal(false);
    const a = signal(0);
    const b = signal(0);
    const next = computed(() => a() + 1);
    const seen: number[] = [];
    renderEffect(() => {
      if (go()) b(next());
    });
    renderEffect(() => {
      if (go()) a(b());
    });
    renderEffect(() => void seen.push(a()));
    go(true);
    expect(flush).toThrow(message);
    go(false);
    flush();
    a(-1);
    flush();
    expect(seen.at(-1)).toBe(-1);
  });

  it("many effects that each write once are fine", () => {
    const s = signal(0);
    let seen = 0;
    const stop = effectScope(() => {
      for (let i = 0; i < 5000; i++) {
        const w = signal(0);
        renderEffect(() => void w());
        effect(() => {
          w(s());
          seen++;
        });
      }
    });
    flush();
    seen = 0;
    s(1);
    flush();
    expect(seen).toBe(5000);
    stop();
  });

  it("5000 effects that write one shared signal are fine", () => {
    const s = signal(0);
    const total = signal(0);
    let shown = 0;
    const stop = effectScope(() => {
      renderEffect(() => void (shown = total()));
      for (let i = 0; i < 5000; i++) {
        effect(() => void (s(), total(untracked(total) + 1)));
      }
    });
    flush();
    s(1);
    flush();
    expect(shown).toBe(10_000);
    stop();
  });
});

describe("nothing outlives a failed setup or a disposed owner", () => {
  it("a scope whose setup throws disposes what it created", () => {
    const s = signal(0);
    let runs = 0;
    let cleaned = 0;
    expect(() =>
      effectScope(() => {
        renderEffect(() => void (s(), runs++));
        onCleanup(() => cleaned++);
        throw new Error("setup");
      }),
    ).toThrow("setup");
    expect(cleaned).toBe(1);
    s(1);
    flush();
    expect(runs).toBe(1);
  });

  it("what is created under a disposed owner is disposed right after", () => {
    const s = signal(0);
    let owner: ReturnType<typeof getOwner>;
    effectScope(() => void (owner = getOwner()))();
    let runs = 0;
    let late = 0;
    let cleaned = 0;
    runWithOwner(owner, () => {
      renderEffect(() => void (s(), runs++));
      effect(() => void late++);
      onCleanup(() => cleaned++);
    });
    s(1);
    flush();
    expect([runs, late, cleaned]).toEqual([1, 0, 1]);
  });

  it("every cleanup error is reported", async () => {
    const reported: unknown[] = [];
    const queue = vi
      .spyOn(globalThis, "queueMicrotask")
      .mockImplementation((fn) => {
        void Promise.resolve()
          .then(fn)
          .catch((e) => reported.push(e.message));
      });
    try {
      const stop = effectScope(() => {
        onCleanup(() => {
          throw new Error("second");
        });
        onCleanup(() => {
          throw new Error("first");
        });
      });
      expect(stop).toThrow("first");
      await Promise.resolve();
      await Promise.resolve();
      expect(reported).toEqual(["second"]);
    } finally {
      queue.mockRestore();
    }
  });
});

describe("no lost updates or endless flushes", () => {
  it("a boundary's reset survives another effect's error", () => {
    const boom = signal(false);
    let broken = true;
    let retry!: () => void;
    let shown = "";
    renderEffect(() => {
      if (boom()) throw new Error("other");
    });
    const view = errorBoundary(
      () => {
        renderEffect(() => {
          signal(0)();
          if (broken) throw new Error("mine");
        });
        return "content";
      },
      (_error, reset) => {
        retry = reset;
        return "fallback";
      },
    );
    renderEffect(() => void (shown = view()));
    flush();
    expect(shown).toBe("fallback");
    broken = false;
    boom(true);
    retry();
    expect(flush).toThrow("other");
    flush();
    expect(shown).toBe("content");
  });

  for (const reads of [true, false]) {
    it(`a fallback that always resets is stopped (effect ${reads ? "reads" : "has no source"})`, () => {
      const s = signal(0);
      let runs = 0;
      const view = errorBoundary(
        () => {
          for (let i = 0; i < 2; i++) {
            renderEffect(() => {
              if (reads) s();
              throw new Error(`run ${runs++}`);
            });
          }
          return "content";
        },
        (error, reset) => {
          error();
          reset();
          return "fallback";
        },
      );
      renderEffect(() => void view());
      expect(flush).toThrow("keeps changing");
      const after = runs;
      flush();
      expect(runs).toBe(after);
    });
  }

  it("an owner re-run through its child counts toward the limit", () => {
    const s = signal(0);
    let on = true;
    let runs = 0;
    const stop = effectScope(() => {
      effect(() => {
        s();
        renderEffect(() => {
          if (++runs > 300_000) on = false;
          if (on) s(s() + 1);
        });
      });
    });
    expect(flush).toThrow("keeps changing");
    expect(runs).toBeLessThan(300_000);
    stop();
  });

  it("a computed owner counts too", () => {
    const s = signal(0);
    let on = true;
    let runs = 0;
    const stop = effectScope(() => {
      computed(() => {
        renderEffect(() => {
          if (++runs > 300_000) on = false;
          if (on) s(s() + 1);
        });
        return s();
      })();
    });
    expect(flush).toThrow("keeps changing");
    expect(runs).toBeLessThan(300_000);
    stop();
  });

  it("a computed's cleanup can write what the effect read before it", () => {
    const s = signal(0);
    const busy = signal(0);
    let n = 0;
    const same = computed(() => {
      s();
      onCleanup(() => busy(++n));
      return "same";
    });
    const seen: number[] = [];
    renderEffect(() => {
      seen.push(busy());
      same();
    });
    s(1);
    flush();
    expect(seen).toEqual([0, 1]);
  });

  // `side` is read before the computed whose cleanup writes it.
  for (const [shape, between] of [
    ["directly", 0],
    ["through a computed", 1],
    ["through a chain", 3],
  ] as const) {
    it(`a computed is not left stale when a cleanup writes what it read ${shape}`, () => {
      const s = signal(0);
      const side = signal(0);
      const chain = (read: () => unknown) => {
        for (let i = 0; i < between; i++) {
          const from = read;
          read = computed(() => from());
        }
        return read;
      };
      const first = chain(side);
      const second = chain(
        computed(() => {
          s();
          onCleanup(() => side(1));
          return "same";
        }),
      );
      let runs = 0;
      const label = computed(() => {
        runs++;
        const v = first();
        second();
        return v;
      });
      const seen: unknown[] = [];
      effect(() => {
        seen.push(label());
      });
      flush();
      s(1);
      flush();
      expect(seen).toEqual([0, 1]);
      expect(runs).toBe(2);
      side(50);
      flush();
      expect(seen).toEqual([0, 1, 50]);
    });
  }

  it("a computed is not left stale when a cleanup resets a boundary", () => {
    const s = signal(0);
    let broken = true;
    let reset = () => {};
    const flaky = computed(() => {
      if (broken) throw new Error("x");
      return "ok";
    });
    const view = errorBoundary(
      () => {
        effect(() => void flaky());
        return "content";
      },
      (_error, r) => {
        reset = r;
        return "fallback";
      },
    );
    const same = computed(() => {
      s();
      onCleanup(() => {
        broken = false;
        reset();
      });
      return "same";
    });
    const state = computed(() => {
      let v = "failed";
      try {
        v = flaky();
      } catch {
        // stays "failed"
      }
      same();
      return v;
    });
    const seen: string[] = [];
    effect(() => void view());
    effect(() => void seen.push(state()));
    flush();
    expect(view()).toBe("fallback");
    s(1);
    flush();
    expect(seen).toEqual(["failed", "ok"]);
    expect(view()).toBe("content");
  });

  for (const where of ["getter", "cleanup"]) {
    it(`flush() in a computed's ${where} loses nothing`, () => {
      const s = signal(0);
      const c = computed(() => {
        const v = s();
        if (where === "getter") flush();
        else onCleanup(flush);
        return v;
      });
      const seen: number[] = [];
      renderEffect(() => void seen.push(c()));
      s(1);
      c();
      flush();
      expect(seen).toEqual([0, 1]);
    });
  }

  it("flush() in a cleanup does not run an effect that is being stopped", () => {
    const s = signal(0);
    const inside: number[] = [];
    const outside: number[] = [];
    renderEffect(() => void outside.push(s()));
    const stop = effectScope(() => {
      renderEffect(() => void inside.push(s()));
      renderEffect(() =>
        onCleanup(() => {
          s(1);
          flush();
        }),
      );
    });
    stop();
    expect([inside, outside]).toEqual([[0], [0]]);
    flush();
    expect([inside, outside]).toEqual([[0], [0, 1]]);
  });

  it("a computed can stop the effect that reads it through another computed", () => {
    const s = signal(0);
    let stop!: () => void;
    let runs = 0;
    let other = 0;
    const inner = computed(() => {
      if (s() === 1) stop();
      return s();
    });
    const outer = computed(() => inner() * 2);
    stop = renderEffect(() => void (outer(), runs++));
    renderEffect(() => void (other = s()));
    s(1);
    flush();
    expect([runs, other]).toEqual([1, 1]);
  });
});

describe("stopping something in the middle of an update", () => {
  it("a loop that creates a new effect each time is not started again", async () => {
    const open = signal(false);
    let on = true;
    let errors = 0;
    const queue = vi
      .spyOn(globalThis, "queueMicrotask")
      .mockImplementation((fn) => {
        void Promise.resolve()
          .then(fn)
          .catch(() => {
            if (++errors > 3) on = false;
          });
      });
    const stop = renderEffect(() => {
      open();
      effect(() => {
        if (on) open(!open());
      });
    });
    try {
      await new Promise((resolve) => setTimeout(resolve));
      expect(errors).toBe(1);
    } finally {
      stop();
      queue.mockRestore();
    }
  });

  it("the other readers of a computed that stops one still update", () => {
    const id = signal(0);
    const tick = signal(0);
    let stop!: () => void;
    const selected = computed(() => {
      if (id() === 1) stop();
      return id();
    });
    const row = computed(() => selected() + tick());
    const seen: number[] = [];
    renderEffect(() => void seen.push(selected()));
    stop = renderEffect(() => void row());
    tick(1);
    id(1);
    flush();
    expect(seen).toEqual([0, 1]);
  });

  it("a signal keeps notifying after a cleanup stopped its reader mid-run", () => {
    const s = signal(0);
    const open = signal(true);
    let stop!: () => void;
    const c = computed(() => {
      onCleanup(() => stop());
      return s();
    });
    stop = renderEffect(() => {
      if (open()) {
        c();
        s();
      }
    });
    open(false);
    flush();
    const seen: number[] = [];
    renderEffect(() => void seen.push(s()));
    s(1);
    flush();
    expect(seen).toEqual([0, 1]);
  });

  it("a computed can stop its reader and then write", () => {
    const s = signal(0);
    const other = signal(0);
    const seen: number[] = [];
    let stop!: () => void;
    renderEffect(() => void seen.push(other()));
    const c = computed(() => {
      if (s()) {
        stop();
        other(1);
      }
      return 0;
    });
    stop = renderEffect(() => void c());
    s(1);
    flush();
    expect(seen).toEqual([0, 1]);
  });

  it("an earlier cleanup's error does not cut a later cleanup short", () => {
    let stopped = false;
    const stopA = effectScope(() => {});
    const stopB = effectScope(() => onCleanup(() => (stopped = true)));
    const stop = effectScope(() => {
      onCleanup(() => {
        stopA();
        stopB();
      });
      onCleanup(() => {
        throw new Error("first");
      });
    });
    expect(stop).toThrow("first");
    expect(stopped).toBe(true);
  });

  it("a computed's cleanup can read the computed", () => {
    const s = signal(0);
    const seen: number[] = [];
    renderEffect(() => void s());
    const c: () => number = computed(() => {
      onCleanup(() => void c());
      return s();
    });
    renderEffect(() => void seen.push(c()));
    s(1);
    flush();
    expect(seen).toEqual([0, 1]);
  });

  it("a computed whose cleanup stops its last reader leaves no effect running", () => {
    const s = signal(0);
    const inner = signal(0);
    let stop!: () => void;
    let runs = 0;
    const c = computed(() => {
      renderEffect(() => void (inner(), runs++));
      onCleanup(() => stop());
      return s();
    });
    stop = renderEffect(() => void c());
    s(1);
    flush();
    const before = runs;
    inner(1);
    flush();
    expect(runs).toBe(before);
  });
});
