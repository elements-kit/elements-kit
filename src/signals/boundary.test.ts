import { afterEach, describe, expect, it } from "vitest";
import {
  batch,
  computed,
  effect,
  renderEffect,
  effectScope,
  errorBoundary,
  flush,
  getOwner,
  isComputed,
  onCleanup,
  runWithOwner,
  signal,
  type OwnerNode,
} from "./index";

afterEach(() => {
  flush();
});

const message = (error: () => unknown) => (error() as Error).message;

describe("errorBoundary", () => {
  it("takes a signal as its content and never writes to it", () => {
    const s = signal(5);
    const view = errorBoundary(s, message);
    expect([view(), s()]).toEqual([5, 5]);
  });

  it("is a computed over what the content returns", () => {
    const view = errorBoundary(() => "ok", message);
    expect(isComputed(view)).toBe(true);
    expect(view()).toBe("ok");
  });

  it("shows the fallback when an effect inside throws, and recovers on its own", () => {
    const step = signal(0);
    const other = signal(0);
    let runs = 0;
    const view = errorBoundary(() => {
      renderEffect(() => {
        if (step() === 1) throw new Error("bad step");
      });
      return "ready";
    }, message);
    const seen: unknown[] = [];
    const stop = effectScope(() => {
      renderEffect(() => void seen.push(view()));
      renderEffect(() => {
        other();
        runs++;
      });
    });
    step(1);
    flush();
    other(1);
    flush();
    step(2);
    flush();
    expect(seen).toEqual(["ready", "bad step", "ready"]);
    expect(runs).toBe(2);
    stop();
  });

  it("shows the fallback when the content throws; reset() builds it again", () => {
    let broken = true;
    let retry!: () => void;
    const view = errorBoundary(
      () => {
        if (broken) throw new Error("no content");
        return "content";
      },
      (error, reset) => {
        retry = reset;
        return message(error);
      },
    );
    const seen: unknown[] = [];
    const stop = renderEffect(() => void seen.push(view()));
    broken = false;
    retry();
    flush();
    expect(seen).toEqual(["no content", "content"]);
    stop();
  });

  it("the nearest boundary takes the error", () => {
    const bad = signal(false);
    const outer = errorBoundary(
      () =>
        errorBoundary(() => {
          renderEffect(() => {
            if (bad()) throw new Error("boom");
          });
          return "fine";
        }, () => "inner"),
      () => "outer",
    );
    let shown: unknown;
    const stop = renderEffect(() => {
      const inner = outer();
      shown = typeof inner === "function" ? inner() : inner;
    });
    bad(true);
    flush();
    expect(shown).toBe("inner");
    stop();
  });

  for (const [name, make] of [
    ["effect", effect],
    ["renderEffect", renderEffect],
  ] as const) {
    describe(`an ${name} that stops itself, then throws`, () => {
      // `renderEffect` runs before its stop function is returned.
      const failing = (text: string, broken: () => boolean = () => true) => {
        const go = signal(false);
        const stop = make(() => {
          if (!go() || !broken()) return;
          stop();
          throw new Error(text);
        });
        go(true);
      };

      it("recovers when its owner runs again", () => {
        const page = signal("A");
        const view = errorBoundary(
          () => {
            make(() => {
              const p = page();
              failing(p, () => p !== "B");
            });
            return "content";
          },
          (error) => message(error),
        );
        const seen: string[] = [];
        renderEffect(() => void seen.push(view()));
        flush();
        expect(view()).toBe("A");
        page("B");
        flush();
        expect(view()).toBe("content");
        page("C");
        flush();
        expect(view()).toBe("C");
        page("B");
        flush();
        expect(seen).toEqual(["content", "A", "content", "C", "content"]);
      });

      it("recovers when its owner is stopped", () => {
        let stopOwner = () => {};
        const view = errorBoundary(
          () => {
            stopOwner = effectScope(() => failing("x"));
            return "content";
          },
          () => "fallback",
        );
        renderEffect(() => void view());
        flush();
        expect(view()).toBe("fallback");
        stopOwner();
        flush();
        expect(view()).toBe("content");
      });

      it("keeps the fallback until reset() when nothing replaces it", () => {
        const other = signal(true);
        let reset = () => {};
        const view = errorBoundary(
          () => {
            failing("a");
            make(() => {
              if (other()) throw new Error("b");
            });
            return "content";
          },
          (_error, r) => {
            reset = r;
            return "fallback";
          },
        );
        renderEffect(() => void view());
        flush();
        expect(view()).toBe("fallback");
        other(false); // the other failure recovers
        flush();
        expect(view()).toBe("fallback");
        reset();
        flush();
        expect(view()).toBe("content");
      });
    });
  }
});

describe("uncaught errors", () => {
  it("a computed that fails while the queues are dropped does not stop effects", () => {
    const a = signal(0);
    const bad = signal(false);
    const other = signal(0);
    let runs = 0;
    const c = computed(() => {
      if (a() === 1) {
        renderEffect(() => {
          throw new Error("inner");
        });
      }
      return a();
    });
    const stop = effectScope(() => {
      renderEffect(() => {
        if (bad()) throw new Error("first");
      });
      renderEffect(() => {
        try {
          c();
        } catch {
          // met here
        }
      });
      renderEffect(() => {
        other();
        runs++;
      });
    });
    bad(true);
    a(1);
    expect(flush).toThrow("first");
    bad(false);
    other(1);
    flush();
    expect(runs).toBe(2);
    stop();
  });

  it("a cleanup error inside batch() doesn't surface from a later, unrelated stop", () => {
    const on = signal(true);
    const inner = computed(() => {
      onCleanup(() => {
        throw new Error("cleanup");
      });
      return 1;
    });
    const outer = computed(() => (on() ? inner() : 0));
    outer();
    batch(() => {
      on(false);
      outer();
    });
    expect(flush).toThrow("cleanup");
    expect(effectScope(() => {})).not.toThrow();
  });
});

describe("getOwner / runWithOwner", () => {
  it("getOwner is what is running, and nothing outside", () => {
    const seen: (OwnerNode | undefined)[] = [];
    expect(getOwner()).toBeUndefined();
    const stop = effectScope(() => {
      seen.push(getOwner());
      renderEffect(() => void seen.push(getOwner()));
    });
    expect(seen.every(Boolean)).toBe(true);
    expect(seen[0]).not.toBe(seen[1]);
    expect(getOwner()).toBeUndefined();
    stop();
  });

  it("creates under the given owner, untracked, and restores after a throw", () => {
    const a = signal(0);
    const unread = signal(0);
    let owner: OwnerNode | undefined;
    let runs = 0;
    let outerRuns = 0;
    const stop = effectScope(() => {
      owner = getOwner();
    });
    const stopOuter = renderEffect(() => {
      outerRuns++;
      runWithOwner(owner, () => {
        unread();
        renderEffect(() => {
          a();
          runs++;
        });
      });
    });
    unread(1);
    stopOuter();
    a(1);
    flush();
    expect([outerRuns, runs]).toEqual([1, 2]);
    stop();
    a(2);
    flush();
    expect(runs).toBe(2);

    expect(() =>
      runWithOwner(owner, () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(getOwner()).toBeUndefined();
  });

  it("with no owner, what it creates outlives the effect around it", () => {
    const a = signal(0);
    let runs = 0;
    let end!: () => void;
    const stop = renderEffect(() => {
      end = runWithOwner(undefined, () =>
        renderEffect(() => {
          a();
          runs++;
        }),
      );
    });
    stop();
    a(1);
    flush();
    expect(runs).toBe(2);
    end();
  });

  it("a cleanup can still read what its owner depended on", () => {
    const log: string[] = [];
    const resource = computed(() => {
      log.push("open");
      onCleanup(() => log.push("close"));
      return 1;
    });
    const stop = renderEffect(() => {
      resource();
      renderEffect(() => {
        onCleanup(() => log.push(`child ${resource()}`));
      });
    });
    stop();
    expect(log).toEqual(["open", "child 1", "close"]);
  });
});
