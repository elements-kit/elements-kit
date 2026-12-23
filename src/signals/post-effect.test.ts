import { afterEach, describe, expect, it, vi } from "vitest";
import {
  batch,
  postEffect,
  effectScope,
  errorBoundary,
  flush,
  isEffect,
  onCleanup,
  onFlush,
  effect,
  signal,
} from "./index";
import { setInertEffects } from "./mode";

afterEach(() => {
  flush();
});

const tick = () => new Promise<void>((done) => setTimeout(done));

describe("effect and postEffect", () => {
  it("runs at creation, then on the flush; the stop function stops it", () => {
    const s = signal(0);
    const seen: number[] = [];
    const stop = effect(() => void seen.push(s()));
    expect(isEffect(stop)).toBe(true);
    expect(seen).toEqual([0]);
    s(1);
    s(2);
    expect(seen).toEqual([0]);
    flush();
    expect(seen).toEqual([0, 2]);
    stop();
    s(3);
    flush();
    expect(seen).toEqual([0, 2]);
  });

  it("runs before every postEffect, whatever the creation order", () => {
    const s = signal(0);
    const log: string[] = [];
    postEffect(() => void log.push(`e1:${s()}`));
    effect(() => void log.push(`r1:${s()}`));
    postEffect(() => void log.push(`e2:${s()}`));
    effect(() => void log.push(`r2:${s()}`));
    flush();
    log.length = 0;
    s(1);
    flush();
    expect(log).toEqual(["r1:1", "r2:1", "e1:1", "e2:1"]);
  });

  it("effects queued by an effect also run before post effects", () => {
    const a = signal(0);
    const b = signal(0);
    const log: string[] = [];
    effect(() => void log.push(`rb:${b()}`));
    postEffect(() => void log.push(`e:${a()}`));
    effect(() => {
      log.push(`ra:${a()}`);
      b(a());
    });
    flush();
    log.length = 0;
    a(1);
    flush();
    expect(log).toEqual(["ra:1", "rb:1", "e:1"]);
  });

  it("what a post effect queues waits for the post effects already waiting, then effects go first", () => {
    const a = signal(0);
    const b = signal(0);
    const log: string[] = [];
    postEffect(() => {
      log.push(`e1:${a()}`);
      b(a());
    });
    postEffect(() => void log.push(`e2:${a()}`));
    postEffect(() => void log.push(`eb:${b()}`));
    effect(() => void log.push(`rb:${b()}`));
    flush();
    log.length = 0;
    a(1);
    flush();
    expect(log).toEqual(["e1:1", "e2:1", "rb:1", "eb:1"]);
  });

  it("runs on a microtask after a batch, with no post effect waiting", async () => {
    const s = signal(0);
    const seen: number[] = [];
    effect(() => void seen.push(s()));
    batch(() => s(1));
    await tick();
    expect(seen).toEqual([0, 1]);
  });

  it("cleans up before it runs again, and settles its own writes", () => {
    const s = signal(0);
    const log: string[] = [];
    const stop = effect(() => {
      const v = s();
      log.push(`run ${v}`);
      onCleanup(() => log.push(`clean ${v}`));
      if (v === 1) s(2);
    });
    s(1);
    flush();
    stop();
    expect(log).toEqual(["run 0", "clean 0", "run 1", "clean 1", "run 2", "clean 2"]);
  });

  it("one inside a post effect that re-runs is replaced, not run twice", () => {
    const s = signal(0);
    const log: string[] = [];
    postEffect(() => {
      log.push(`parent:${s()}`);
      effect(() => void log.push(`child:${s()}`));
    });
    effect(() => void log.push(`dom:${s()}`));
    flush();
    log.length = 0;
    s(1);
    flush();
    expect(log).toEqual(["dom:1", "parent:1", "child:1"]);
  });

  it("one inside a post effect that has no reason to run still runs, once", () => {
    const s = signal(0);
    const log: string[] = [];
    postEffect(() => {
      effect(() => void log.push(`child:${s()}`));
    });
    postEffect(() => void log.push(`e:${s()}`));
    flush();
    log.length = 0;
    s(1);
    flush();
    expect(log).toEqual(["child:1", "e:1"]);
  });

  it("an error goes to the boundary and the post effects still run", () => {
    const s = signal(0);
    const seen: number[] = [];
    const view = errorBoundary(
      () => {
        effect(() => {
          if (s() === 1) throw new Error("bad");
        });
        return "ok";
      },
      (error) => (error() as Error).message,
    );
    postEffect(() => void seen.push(s()));
    flush();
    s(1);
    flush();
    expect(view()).toBe("bad");
    expect(seen).toEqual([0, 1]);
    s(2);
    flush();
    expect(view()).toBe("ok");
  });

  it("an uncaught error drops what waits in both queues; each runs on its next change", () => {
    const s = signal(0);
    const log: string[] = [];
    effect(() => {
      if (s() === 1) throw new Error("bad");
    });
    effect(() => void log.push(`r:${s()}`));
    postEffect(() => void log.push(`e:${s()}`));
    flush();
    log.length = 0;
    s(1);
    expect(flush).toThrow("bad");
    flush();
    expect(log).toEqual([]);
    s(2);
    flush();
    expect(log).toEqual(["r:2", "e:2"]);
  });

  it("does not run during a server render", () => {
    const body = vi.fn();
    const prev = setInertEffects(true);
    try {
      effect(body)();
    } finally {
      setInertEffects(prev);
    }
    expect(body).not.toHaveBeenCalled();
  });
});

describe("postEffect, first run", () => {
  it("waits for the flush, after what was created with it", async () => {
    const log: string[] = [];
    postEffect(() => void log.push("post"));
    effect(() => void log.push("effect"));
    log.push("created");
    expect(log).toEqual(["effect", "created"]);
    await tick();
    expect(log).toEqual(["effect", "created", "post"]);
  });

  it("sees an element filled and mounted", () => {
    const text = signal("hi");
    let seen: unknown;
    const el = document.createElement("p");
    postEffect(() => void (seen = [el.textContent, el.isConnected]));
    effect(() => void (el.textContent = text()));
    document.body.append(el);
    flush();
    el.remove();
    expect(seen).toEqual(["hi", true]);
  });

  it("runs once, with the latest value", () => {
    const s = signal(0);
    const seen: number[] = [];
    postEffect(() => void seen.push(s()));
    s(1);
    s(2);
    flush();
    expect(seen).toEqual([2]);
    s(3);
    flush();
    expect(seen).toEqual([2, 3]);
  });

  it("never comes when stopped, or when its scope is, before the flush", () => {
    const body = vi.fn();
    postEffect(body)();
    effectScope(() => void postEffect(body))();
    flush();
    expect(body).not.toHaveBeenCalled();
  });

  it("created in a post effect, runs later in the same flush", () => {
    const log: string[] = [];
    postEffect(() => {
      log.push("outer");
      postEffect(() => void log.push("inner"));
      log.push("outer end");
    });
    flush();
    expect(log).toEqual(["outer", "outer end", "inner"]);
  });

  it("created in a batch, waits for the batch", () => {
    const body = vi.fn();
    batch(() => {
      postEffect(body);
      flush();
      expect(body).not.toHaveBeenCalled();
    });
    flush();
    expect(body).toHaveBeenCalledTimes(1);
  });

  it("throws from the flush, not from postEffect()", () => {
    postEffect(() => {
      throw new Error("bad");
    });
    expect(flush).toThrow("bad");
  });

  it("an error goes to the boundary it was created in", () => {
    const s = signal(0);
    const view = errorBoundary(
      () => {
        postEffect(() => {
          if (s() === 0) throw new Error("bad");
        });
        return "ok";
      },
      (error) => (error() as Error).message,
    );
    expect(view()).toBe("ok");
    flush();
    expect(view()).toBe("bad");
    s(1);
    flush();
    expect(view()).toBe("ok");
  });

  it("still comes on its own, in order, after an error ended its flush", async () => {
    const s = signal(0);
    const log: string[] = [];
    postEffect(() => {
      throw new Error("bad");
    });
    postEffect(() => void log.push(`a:${s()}`));
    expect(flush).toThrow("bad");
    postEffect(() => void log.push(`b:${s()}`));
    expect(log).toEqual([]);
    await tick();
    expect(log).toEqual(["a:0", "b:0"]);
    s(1);
    flush();
    expect(log).toEqual(["a:0", "b:0", "a:1", "b:1"]);
  });
});

describe("postEffect, up-to-date DOM", () => {
  it("onFlush sees the DOM after a post effect's write", async () => {
    const open = signal(false);
    const text = signal("");
    let box = "";
    const log: string[] = [];
    effect(() => void (box = text()));
    postEffect(() => {
      if (!open()) return;
      text("Hello");
      onFlush(() => void log.push(`${text()} ${box}`));
    });
    flush();
    open(true);
    await tick();
    expect(log).toEqual(["Hello Hello"]);
  });

  it("does not run during a server render", () => {
    const body = vi.fn();
    const prev = setInertEffects(true);
    try {
      postEffect(body);
    } finally {
      setInertEffects(prev);
    }
    flush();
    expect(body).not.toHaveBeenCalled();
  });

  it("runs on a microtask after a batch, with no effect waiting", async () => {
    const s = signal(0);
    const seen: number[] = [];
    postEffect(() => void seen.push(s()));
    await tick();
    batch(() => s(1));
    await tick();
    expect(seen).toEqual([0, 1]);
  });

  it("one that writes what it read lets the effects go first", () => {
    const s = signal(0);
    const log: string[] = [];
    postEffect(() => {
      log.push(`p${s()}`);
      if (s() === 1) s(2);
    });
    effect(() => void log.push(`e${s()}`));
    flush();
    log.length = 0;
    s(1);
    flush();
    expect(log).toEqual(["e1", "p1", "e2", "p2"]);
  });

  it("a retried one still comes after the effects", () => {
    let bad = true;
    let retry = () => {};
    const s = signal(0);
    const log: string[] = [];
    const view = errorBoundary(
      () => {
        postEffect(() => {
          if (bad) throw new Error("bad");
          log.push("post");
        });
        return "ok";
      },
      (_error, reset) => {
        retry = reset;
        return "failed";
      },
    );
    expect(view()).toBe("ok");
    effect(() => void log.push(`e${s()}`));
    flush();
    expect(view()).toBe("failed");
    log.length = 0;
    bad = false;
    retry();
    s(1);
    flush();
    expect(log).toEqual(["e1", "post"]);
  });

  it("an effect retried in a failed flush goes before the post effects", () => {
    let bad = true;
    let retry = () => {};
    const s = signal(0);
    const log: string[] = [];
    const view = errorBoundary(
      () => {
        effect(() => {
          if (bad) throw new Error("bad");
          log.push("effect");
        });
        return "ok";
      },
      (_error, reset) => {
        retry = reset;
        return "failed";
      },
    );
    expect(view()).toBe("failed");
    effect(() => {
      if (s()) throw new Error("other");
    });
    postEffect(() => void log.push("post"));
    bad = false;
    s(1);
    retry();
    expect(flush).toThrow("other");
    flush();
    expect(log).toEqual(["effect", "post"]);
  });
});

describe("an effect inside a postEffect", () => {
  it("runs after its owner re-ran, never with the old values", () => {
    const a = signal(0);
    const b = signal(0);
    const log: string[] = [];
    const stop = postEffect(() => {
      const seen = a();
      log.push(`post ${seen}`);
      effect(() => {
        b();
        log.push(`inner ${seen}`);
      });
    });
    flush();
    log.length = 0;
    a(1);
    b(1);
    flush();
    expect(log).toEqual(["post 1", "inner 1"]);
    stop();
  });
});

describe("onFlush", () => {
  it("runs once, after the pending effects", async () => {
    const s = signal(0);
    const log: string[] = [];
    postEffect(() => void log.push(`e:${s()}`));
    flush();
    s(1);
    onFlush(() => void log.push("after"));
    log.push("sync");
    await tick();
    s(2);
    await tick();
    expect(log).toEqual(["e:0", "sync", "e:1", "after", "e:2"]);
  });

  it("runs with nothing pending", async () => {
    const fn = vi.fn();
    onFlush(fn);
    expect(fn).not.toHaveBeenCalled();
    await tick();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("called in an effect, runs after the whole flush; flush() works inside", async () => {
    const a = signal(0);
    const b = signal(0);
    const log: string[] = [];
    effect(() => void log.push(`dom:${b()}`));
    postEffect(() => {
      if (!a()) return;
      onFlush(() => {
        log.push("after");
        b(1);
        flush();
        log.push("flushed");
      });
    });
    postEffect(() => void log.push(`e:${a()}`));
    flush();
    log.length = 0;
    a(1);
    flush();
    await tick();
    expect(log).toEqual(["e:1", "after", "dom:1", "flushed"]);
  });

  it("each callback sees the effects of the one before it", async () => {
    const s = signal(0);
    const log: string[] = [];
    postEffect(() => void log.push(`e:${s()}`));
    onFlush(() => s(1));
    onFlush(() => void log.push("second"));
    await tick();
    expect(log).toEqual(["e:0", "e:1", "second"]);
  });

  it("in a batch, runs after the batch's effects", async () => {
    const s = signal(0);
    const log: string[] = [];
    postEffect(() => void log.push(`e:${s()}`));
    flush();
    await tick();
    batch(() => {
      s(1);
      onFlush(() => void log.push("after"));
    });
    await tick();
    expect(log).toEqual(["e:0", "e:1", "after"]);
  });

  it("still runs after an uncaught error", async () => {
    const s = signal(0);
    effect(() => {
      if (s()) throw new Error("bad");
    });
    s(1);
    expect(flush).toThrow("bad");
    const fn = vi.fn();
    onFlush(fn);
    await tick();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("outlives the scope that asked for it", async () => {
    const fn = vi.fn();
    effectScope(() => onFlush(fn))();
    await tick();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does not run during a server render", async () => {
    const fn = vi.fn();
    const prev = setInertEffects(true);
    onFlush(fn);
    setInertEffects(prev);
    await tick();
    expect(fn).not.toHaveBeenCalled();
  });
});
