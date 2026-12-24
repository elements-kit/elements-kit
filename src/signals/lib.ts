import { createReactiveSystem, ReactiveFlags, type ReactiveNode } from './system.js';

/**
 * A node that owns what is created while it runs: effects, scopes, computeds
 * and cleanups. Owners form a tree, separate from the dependency links.
 */
export interface OwnerNode extends ReactiveNode {
	owner: OwnerNode | undefined;
	lastChild: OwnerNode | undefined;
	prevSibling: OwnerNode | undefined;
	nextSibling: OwnerNode | undefined;
	cleanup: (() => void) | (() => void)[] | undefined;
}

interface EffectNode extends OwnerNode {
	fn: () => void;
	type: 0 | 1;
}

interface WatchNode extends ReactiveNode {
	source: () => unknown;
	tell: () => void;
}

interface ComputedNode<T = any> extends OwnerNode {
	value: T | undefined;
	getter: (previousValue?: T) => T;
}

interface BoundaryNode extends OwnerNode {
	// Effects under it that failed and have not run cleanly since.
	failed: Set<OwnerNode>;
	failing: {
		(): boolean;
		(value: boolean): void;
	};
	// The latest error an effect under it gave.
	error: {
		(): unknown;
		(value: unknown): void;
	};
}

interface SignalNode<T = any> extends ReactiveNode {
	currentValue: T;
	pendingValue: T;
}

// Marks a released node. A released computed keeps returning its last value.
// The bit is outside ReactiveFlags' range and never touched by system.ts.
const Disposed: number = 64;
// Marks a computed whose getter threw: reads throw the same error until it recomputes.
const Errored: number = 128;

let cycle = 0;
let runDepth = 0;
// Getters and cleanups running right now: a flush() inside would run effects over half-done work.
let busyDepth = 0;
// Grows with every change to a signal.
let writes = 0;
let batchDepth = 0;
let scheduled = false;
let flushing = false;
// A flush that needs more passes over its queues never settles.
const PASS_LIMIT = 100_000;
let failedCount = 0;
let parked = false;
let parkedError: unknown;
let activeSub: ReactiveNode | undefined;
// What new effects, scopes, computeds and cleanups attach to. Unlike
// activeSub it is not cleared by untracked().
let activeOwner: OwnerNode | undefined;
// Stopped during a run: they keep their owner until it ends, so an error can still reach a boundary.
const stopped: OwnerNode[] = [];

const EFFECT = 0;
export const POST = 1;
// Effects waiting to run, by type: EFFECT is the public `renderEffect`, POST is `effect` and goes last.
const queues: [EffectNode[], EffectNode[]] = [[], []];
// Watches the current write reached.
const reached: WatchNode[] = [];
// How many of them were told. Shared: a `tell` can write, which tells the rest.
let told = 0;
// Failed effects and the boundary that took their error.
const failedNodes = new WeakMap<OwnerNode, BoundaryNode>();
// What the getter of an Errored computed threw.
const errors = new WeakMap<ReactiveNode, unknown>();
const {
	link,
	unlink,
	propagate,
	checkDirty,
	shallowPropagate,
} = createReactiveSystem({
	update(node: SignalNode | ComputedNode): boolean {
		if ('getter' in node) {
			return updateComputed(node, false);
		}
		return updateSignal(node);
	},
	notify(node: EffectNode | WatchNode) {
		if ('tell' in node) {
			reached.push(node);
		} else {
			queues[node.type].push(node);
		}
		node.flags &= ~ReactiveFlags.Watching;
	},
	unwatched(node: SignalNode | ComputedNode) {
		if (
			'getter' in node
			&& !(node.flags & (Disposed | ReactiveFlags.RecursedCheck))
			&& (
				node.depsTail !== undefined
				|| node.lastChild !== undefined
				|| node.cleanup !== undefined
			)
		) {
			sleep(node as ComputedNode);
		}
	},
	writeCount: () => writes,
});

export function getActiveSub(): ReactiveNode | undefined {
	return activeSub;
}

export function setActiveSub(sub?: ReactiveNode) {
	const prevSub = activeSub;
	activeSub = sub;
	return prevSub;
}

export function getOwner(): OwnerNode | undefined {
	return activeOwner;
}

/** Runs `fn` with `owner` as the current owner and tracking off. */
export function runWithOwner<T>(owner: OwnerNode | undefined, fn: () => T): T {
	const prevOwner = activeOwner;
	const prevSub = activeSub;
	activeOwner = owner;
	activeSub = undefined;
	try {
		return fn();
	} finally {
		activeOwner = prevOwner;
		activeSub = prevSub;
		if (owner !== undefined && owner.flags & Disposed) {
			// Nothing would ever stop what `fn` created.
			release(owner);
		}
	}
}

/** Runs `fn` without tracking its reads. The current owner is kept. */
export function untracked<T>(fn: () => T): T {
	const prevSub = activeSub;
	activeSub = undefined;
	try {
		return fn();
	} finally {
		activeSub = prevSub;
	}
}

/**
 * Registers `fn` on the current owner, to run before it re-runs or is disposed.
 * Children are disposed first, then the owner's cleanups, newest first.
 */
export function onCleanup(fn: () => void): void {
	if (activeOwner !== undefined) {
		addCleanup(activeOwner, fn);
	}
}

export function getBatchDepth(): number {
	return batchDepth;
}

export function startBatch() {
	++batchDepth;
}

export function endBatch() {
	--batchDepth;
	changed();
}

export function signal<T>(): {
	(): T | undefined;
	(value: T | undefined): void;
};
export function signal<T>(initialValue: T): {
	(): T;
	(value: T): void;
};
export function signal<T>(initialValue?: T): {
	(): T | undefined;
	(value: T | undefined): void;
} {
	return signalOper.bind({
		currentValue: initialValue,
		pendingValue: initialValue,
		subs: undefined,
		subsTail: undefined,
		flags: ReactiveFlags.Mutable,
	}) as () => T | undefined;
}

export function computed<T>(getter: (previousValue?: T) => T): () => T {
	const c: ComputedNode = {
		value: undefined,
		owner: undefined,
		lastChild: undefined,
		prevSibling: undefined,
		nextSibling: undefined,
		cleanup: undefined,
		subs: undefined,
		subsTail: undefined,
		deps: undefined,
		depsTail: undefined,
		flags: ReactiveFlags.None,
		getter: getter as (previousValue?: unknown) => unknown,
	};
	if (activeOwner !== undefined) {
		attach(c, activeOwner);
	}
	return computedOper.bind(c) as () => T;
}

export function effect(fn: () => void, type: 0 | 1 = EFFECT): () => void {
	const e: EffectNode = {
		fn,
		type,
		owner: undefined,
		lastChild: undefined,
		prevSibling: undefined,
		nextSibling: undefined,
		cleanup: undefined,
		subs: undefined,
		subsTail: undefined,
		deps: undefined,
		depsTail: undefined,
		flags: ReactiveFlags.None,
	};
	if (activeOwner !== undefined) {
		attach(e, activeOwner);
	}
	if (type === POST) {
		// First run: in the flush, once the DOM is built.
		e.flags = ReactiveFlags.Dirty;
		queues[POST].push(e);
		schedule();
		return dispose.bind(undefined, e);
	}
	try {
		execute(e);
	} catch (error) {
		// The caller has no stop function: release it here.
		detach(e);
		releaseLate(e);
		throw error;
	}
	return dispose.bind(undefined, e);
}

/** Owns what `fn` creates; reads inside `fn` are not tracked. */
export function effectScope(fn: () => void): () => void {
	const e: OwnerNode = {
		owner: undefined,
		lastChild: undefined,
		prevSibling: undefined,
		nextSibling: undefined,
		cleanup: undefined,
		flags: ReactiveFlags.None,
	};
	if (activeOwner !== undefined) {
		attach(e, activeOwner);
	}
	const prevSub = setActiveSub(undefined);
	const prevOwner = activeOwner;
	activeOwner = e;
	let done = false;
	try {
		fn();
		done = true;
	} finally {
		activeSub = prevSub;
		activeOwner = prevOwner;
		if (!done || e.flags & Disposed) {
			// After a throw the caller has no stop function: release it here.
			detach(e);
			releaseLate(e);
		}
	}
	return dispose.bind(undefined, e);
}

/**
 * Returns an accessor for what `fn` returns, or for `fallback(error, reset)` while something created in `fn` is failing.
 * `error()` is the latest error; `reset` runs what failed again.
 */
export function errorBoundary<T, U>(fn: () => T, fallback: (error: () => unknown, reset: () => void) => U): () => T | U {
	const b: BoundaryNode = {
		owner: undefined,
		lastChild: undefined,
		prevSibling: undefined,
		nextSibling: undefined,
		cleanup: undefined,
		flags: ReactiveFlags.None,
		failed: new Set(),
		failing: signal(false),
		error: signal<unknown>(),
	};
	const owner = activeOwner;
	if (owner !== undefined) {
		attach(b, owner);
	}
	activeOwner = b;
	// Called with no argument: `fn` can be a signal.
	const content = computed(() => fn());
	activeOwner = owner;
	const reset = retry.bind(b);
	const latest = () => b.error();
	return computed(() => {
		// Read first and every time: the content must stay subscribed while the fallback shows.
		let value: T | undefined;
		let failed = false;
		let error: unknown;
		try {
			value = content();
		} catch (err) {
			failed = true;
			error = err;
		}
		if (b.failing()) {
			return fallback(latest, reset);
		}
		if (failed) {
			return fallback(() => error, reset);
		}
		return value as T;
	});
}

export function trigger<T = void>(fn: () => T): void {
	const sub: ReactiveNode = {
		deps: undefined,
		depsTail: undefined,
		// Not Watching: a write inside fn must not queue this as an effect.
		flags: ReactiveFlags.None,
	};
	const prevSub = setActiveSub(sub);
	try {
		fn();
	} finally {
		activeSub = prevSub;
		sub.flags = ReactiveFlags.None;
		let link = sub.deps;
		while (link !== undefined) {
			const dep = link.dep;
			link = unlink(link, sub);
			const subs = dep.subs;
			if (subs !== undefined) {
				++writes;
				propagate(subs, !!runDepth);
				shallowPropagate(subs);
			}
		}
		changed();
	}
}

/** `hasReader`: the caller subscribes to `c` right after this returns. */
function updateComputed(c: ComputedNode, hasReader: boolean): boolean {
	// Taken first: a cleanup can stop the last reader, or read `c` again.
	const watched = c.subs !== undefined;
	const oldValue = c.value;
	if (c.lastChild !== undefined || c.cleanup !== undefined) {
		clean(c);
	}
	const flags = c.flags;
	if (flags & Disposed) {
		// Released by the dependency check or by one of its own cleanups.
		return false;
	}
	const prevSub = activeSub;
	const prevOwner = activeOwner;
	let errored = 0;
	start(c);
	try {
		// Coming out of an error counts as a change.
		return oldValue !== (c.value = c.getter(oldValue)) || (flags & Errored) !== 0;
	} catch (error) {
		// Kept for its readers: each one that reads it gets the error.
		errors.set(c, error);
		errored = Errored;
		return true;
	} finally {
		--busyDepth;
		activeSub = prevSub;
		activeOwner = prevOwner;
		finish(c, errored);
		if (watched && !hasReader && c.subs === undefined && !(c.flags & Disposed)) {
			// Lost its last subscriber meanwhile, and no reader is waiting to subscribe.
			sleep(c);
		}
	}
}

/** Before a computed's getter runs. */
function start(c: ComputedNode): void {
	c.depsTail = undefined;
	c.flags = ReactiveFlags.Mutable | ReactiveFlags.RecursedCheck;
	activeSub = activeOwner = c;
	++cycle;
	++busyDepth;
}

/** After a computed's getter ran. */
function finish(c: ComputedNode, errored: number): void {
	if (!(c.flags & Disposed)) {
		// Still marked as running: a cleanup here can stop its last subscriber.
		purgeDeps(c);
	}
	if (c.flags & Disposed) {
		releaseLate(c);
		c.flags |= errored;
	} else {
		c.flags = (c.flags & ~ReactiveFlags.RecursedCheck) | errored;
	}
}

function updateSignal(s: SignalNode): boolean {
	s.flags = ReactiveFlags.Mutable;
	return s.currentValue !== (s.currentValue = s.pendingValue);
}

/** Whether something `node` read changed. */
function isStale(node: ReactiveNode): boolean {
	// Again when a cleanup or getter that ran in the check wrote: maybe to a source already passed.
	for (let pass = 0; pass < 2; pass++) {
		const before = writes;
		// Dirty: a cleanup stopped the last reader of `node`, so it went to sleep.
		if (node.deps === undefined) {
			return !!(node.flags & ReactiveFlags.Dirty);
		}
		if (checkDirty(node.deps, node)) {
			return true;
		}
		if (writes === before) {
			return !!(node.flags & ReactiveFlags.Dirty);
		}
	}
	// Still writing: running the reader brings all it reads up to date.
	return node.deps !== undefined;
}

function run(e: EffectNode): void {
	const flags = e.flags;
	if (
		flags & ReactiveFlags.Dirty
		|| (
			flags & ReactiveFlags.Pending
			&& isStale(e)
		)
	) {
		if (e.lastChild !== undefined || e.cleanup !== undefined) {
			clean(e);
		}
	} else {
		if (!(e.flags & Disposed)) {
			e.flags = ReactiveFlags.Watching;
		}
		return;
	}
	if (e.flags & Disposed) {
		// Stopped by an owner, the dependency check or one of its own cleanups.
		return;
	}
	execute(e);
}

/** Runs the effect's function. With no boundary its error goes to the caller. */
function execute(e: EffectNode): void {
	e.depsTail = undefined;
	e.flags = ReactiveFlags.Watching | ReactiveFlags.RecursedCheck;
	const prevSub = setActiveSub(e);
	const prevOwner = activeOwner;
	const fn = e.fn;
	// Kept: stopping itself in its body clears the field.
	const owner = e.owner;
	activeOwner = e;
	let failed = false;
	let error: unknown;
	try {
		++cycle;
		++runDepth;
		addCleanup(e, fn());
	} catch (err) {
		failed = true;
		error = err;
	} finally {
		--runDepth;
		activeSub = prevSub;
		activeOwner = prevOwner;
		if (e.flags & Disposed) {
			releaseLate(e);
		} else {
			e.flags &= ~ReactiveFlags.RecursedCheck;
			purgeDeps(e);
		}
	}
	if (e.flags & ReactiveFlags.Recursed) {
		requeue(e, failed);
	}
	const caught = failed && fail(e, error, owner);
	while (stopped.length && !runDepth && !busyDepth) {
		stopped.pop()!.owner = undefined;
	}
	if (failed && !caught) {
		throw error;
	}
	if (!failed && failedCount) {
		settle(e);
	}
}

/**
 * After a run that wrote something it read: queues `e` again if a source really changed.
 * A failed run is not queued; what it wrote still counts as seen.
 */
function requeue(e: EffectNode, failed: boolean): void {
	const flags = e.flags;
	if (
		(flags & (ReactiveFlags.Recursed | ReactiveFlags.Watching | Disposed))
		!== (ReactiveFlags.Recursed | ReactiveFlags.Watching)
	) {
		return;
	}
	// RecursedCheck: the check below must not queue `e`.
	e.flags = (flags & ~ReactiveFlags.Recursed) | ReactiveFlags.RecursedCheck;
	const dirty = !!(flags & ReactiveFlags.Dirty) || (e.deps !== undefined && isStale(e));
	if (e.flags & Disposed) {
		return;
	}
	if (dirty && !failed) {
		// Queued, so not watching.
		e.flags = ReactiveFlags.Dirty;
		queues[e.type].push(e);
		if (!batchDepth) {
			schedule();
		}
	} else {
		e.flags = ReactiveFlags.Watching;
	}
}

/** Gives an effect's error to the nearest boundary above it. False when there is none. */
function fail(e: OwnerNode, error: unknown, owner: OwnerNode | undefined): boolean {
	if (e.flags & Disposed) {
		// Stopped, maybe with owners above it: start from the first one still in place.
		while (owner !== undefined && owner.flags & Disposed) {
			owner = owner.owner;
		}
	}
	for (let node = owner; node !== undefined && !(node.flags & Disposed); node = node.owner) {
		if ('failed' in node) {
			const b = node as BoundaryNode;
			if (failedNodes.get(e) !== b) {
				failedNodes.set(e, b);
				++failedCount;
				b.failed.add(e);
				if (e.flags & Disposed) {
					// It won't run again: its owner's next run replaces it.
					addCleanup(owner!, () => settle(e));
				}
			}
			b.error(error);
			b.failing(true);
			return true;
		}
	}
	return false;
}

/** For a failed effect that ran cleanly or was released: its boundary recovers once none are left. */
function settle(node: OwnerNode): void {
	const b = failedNodes.get(node);
	if (b !== undefined) {
		failedNodes.delete(node);
		--failedCount;
		b.failed.delete(node);
		if (!b.failed.size) {
			b.failing(false);
			b.error(undefined);
		}
	}
}

/** Runs again what failed under the boundary. */
function retry(this: BoundaryNode): void {
	for (const node of this.failed) {
		if (node.flags & Disposed) {
			// Stopped: nothing to run again.
			settle(node);
			continue;
		}
		invalidate(node);
		// Already queued when not watching: it only needs the mark.
		const flags = node.flags;
		node.flags = (flags & ~ReactiveFlags.Watching) | ReactiveFlags.Dirty;
		if (flags & ReactiveFlags.Watching) {
			queues[(node as EffectNode).type].push(node as EffectNode);
		}
	}
	// Its only child is the content.
	const c = this.lastChild;
	if (c !== undefined && c.flags & Errored) {
		invalidate(c);
		stale(c);
	}
	changed();
}

/** Marks the failed computeds `sub` depends on, at any depth, to recompute. */
function invalidate(sub: ReactiveNode): void {
	for (let link = sub.deps; link !== undefined; link = link.nextDep) {
		const dep = link.dep;
		if (dep.flags & Errored && !(dep.flags & (ReactiveFlags.Dirty | Disposed))) {
			invalidate(dep);
			stale(dep);
		}
	}
}

function stale(c: ReactiveNode): void {
	c.flags |= ReactiveFlags.Dirty;
	const subs = c.subs;
	if (subs !== undefined) {
		++writes;
		propagate(subs, !!runDepth);
	}
}

/** Brings the owners from `node` upwards up to date, outermost first. */
function refresh(node: OwnerNode | undefined): void {
	// Collect the ones that may need to run, innermost first. A loop, so depth does not use the call stack.
	let nearest: OwnerNode | undefined;
	let outer: OwnerNode[] | undefined;
	for (; node !== undefined; node = node.owner) {
		if (node.flags & (ReactiveFlags.Dirty | ReactiveFlags.Pending) && !(node.flags & Disposed)) {
			if (nearest === undefined) {
				nearest = node;
			} else {
				(outer ??= []).push(node);
			}
		}
	}
	if (outer !== undefined) {
		for (let i = outer.length - 1; i >= 0; i--) {
			refreshOne(outer[i]);
		}
	}
	if (nearest !== undefined) {
		refreshOne(nearest);
	}
}

function refreshOne(node: OwnerNode): void {
	if ('fn' in node) {
		run(node as EffectNode);
		return;
	}
	// An owner that ran just before may have released or updated this one.
	const flags = node.flags;
	if (flags & Disposed) {
		return;
	}
	if (
		flags & ReactiveFlags.Dirty
		|| (
			flags & ReactiveFlags.Pending
			&& isStale(node)
		)
	) {
		if (updateComputed(node as ComputedNode, false)) {
			const subs = node.subs;
			if (subs !== undefined) {
				shallowPropagate(subs);
			}
		}
	} else if (flags & ReactiveFlags.Pending) {
		node.flags &= ~ReactiveFlags.Pending;
	}
}

/**
 * Runs queued effects now, post effects last; writes schedule this on a microtask.
 * Does nothing while a flush, a batch, an effect, a computed or a cleanup is running.
 * An error no boundary takes ends the flush: the effects still waiting run on their next change.
 */
export function flush(): void {
	if (flushing || batchDepth || runDepth || busyDepth) {
		return;
	}
	flushing = true;
	let passes = 0;
	try {
		while (queues[EFFECT].length || queues[POST].length) {
			if (++passes > PASS_LIMIT) {
				throw new Error('An effect keeps changing what it reads');
			}
			runQueue(queues[EFFECT].length ? EFFECT : POST);
		}
	} catch (error) {
		// After a loop no retry is kept: it could be what loops.
		dropQueued(passes <= PASS_LIMIT);
		throw error;
	} finally {
		flushing = false;
		// What a failed flush still owes: first runs, and a cleanup's error.
		// Not after a loop: a first run could start it again.
		if (passes <= PASS_LIMIT && (parked || queues[EFFECT].length || queues[POST].length)) {
			schedule();
		}
	}
	if (parked) {
		unpark();
	}
}

/** Runs the effects of one type waiting now; what they queue waits for its turn. */
function runQueue(type: 0 | 1): void {
	const effects = queues[type];
	if (effects.length === 1) {
		// The usual case: a new array for each flush would cost more than the rest of it.
		const e = effects[0];
		refreshOwner(e);
		// First, not last: its owner may have queued more.
		effects.length === 1 ? effects.pop() : effects.shift();
		run(e);
		return;
	}
	queues[type] = [];
	let i = 0;
	try {
		while (i < effects.length) {
			const e = effects[i];
			refreshOwner(e);
			++i;
			run(e);
		}
	} finally {
		// Left by an uncaught error: dropQueued() takes care of them.
		if (i < effects.length) {
			queues[type] = effects.slice(i).concat(queues[type]);
		}
	}
}

/** Owners first: one that re-runs disposes this effect, which then must not run. */
function refreshOwner(e: EffectNode): void {
	if (e.owner !== undefined && e.flags & (ReactiveFlags.Dirty | ReactiveFlags.Pending)) {
		refresh(e.owner);
	}
}

/** After an error: empties the queues, except for effects still owed a first run and, with `keepRetries`, a retry. */
function dropQueued(keepRetries: boolean): void {
	const owed: typeof queues = [[], []];
	for (let e; (e = queues[EFFECT].pop() ?? queues[POST].pop()) !== undefined;) {
		if (e.flags & ReactiveFlags.Dirty && (failedNodes.has(e) ? keepRetries : e.deps === undefined)) {
			owed[e.type].unshift(e);
		} else if (!(e.flags & Disposed)) {
			// Bring what it reads up to date, as its run would have, so later changes reach it.
			for (let link = e.deps; link !== undefined; link = link.nextDep) {
				const dep = link.dep as SignalNode | ComputedNode;
				if ('getter' in dep) {
					try {
						computedOper.call(dep);
					} catch {
						// a failed computed: the effect meets the error when it next runs
					}
				} else if (dep.flags & ReactiveFlags.Dirty && updateSignal(dep)) {
					shallowPropagate(dep.subs!);
				}
			}
			if (!(e.flags & Disposed)) {
				e.flags = ReactiveFlags.Watching;
			}
		}
	}
	[queues[EFFECT], queues[POST]] = owed;
}

/** Runs `fn` once, after the pending flush. */
export function onFlush(fn: () => void): void {
	schedule();
	queueMicrotask(() => {
		// If it throws, the flush its writes scheduled still runs, and reports its own errors.
		fn();
		flush();
	});
}

/**
 * Calls `tell` at the end of each write that reaches `source`, also in an effect. In a batch: once, when it ends.
 * For a host that must hear of a change at once; it should only ask for the new value.
 */
export function watch(source: () => unknown, tell: () => void): () => void {
	const w: WatchNode = { source, tell, deps: undefined, depsTail: undefined, flags: ReactiveFlags.None };
	follow(w);
	return () => {
		w.depsTail = undefined;
		w.flags = ReactiveFlags.None;
		purgeDeps(w);
	};
}

/** Reads the source again, so the next change reaches the watch. */
function follow(w: WatchNode): void {
	w.depsTail = undefined;
	w.flags = ReactiveFlags.Watching | ReactiveFlags.RecursedCheck;
	runWithOwner(undefined, () => {
		// It tracks but owns nothing.
		activeSub = w;
		++cycle;
		try {
			w.source();
		} catch {
			// The host meets the error when it reads the source.
		}
	});
	w.flags = ReactiveFlags.Watching;
	purgeDeps(w);
}

/** After a write or a batch: effects wait for the flush, watches are told now. */
function changed(): void {
	if (batchDepth) {
		return;
	}
	schedule();
	while (told < reached.length) {
		const w = reached[told++];
		// No deps: stopped meanwhile.
		if (w.deps !== undefined) {
			follow(w);
			runWithOwner(undefined, w.tell);
		}
	}
	// Only when needed: this runs on every write.
	if (told) {
		reached.length = told = 0;
	}
}

function schedule(): void {
	if (!scheduled && !flushing) {
		scheduled = true;
		queueMicrotask(scheduledFlush);
	}
}

function scheduledFlush(): void {
	scheduled = false;
	flush();
}

/** Reads a released computed: its last value. One never read before runs once, untracked and unowned. */
function readDisposed<T>(c: ComputedNode<T>): T {
	if (c.flags & ReactiveFlags.Dirty) {
		const prevSub = activeSub;
		const prevOwner = activeOwner;
		activeSub = activeOwner = undefined;
		++busyDepth;
		try {
			c.value = c.getter();
			c.flags = Disposed;
		} finally {
			--busyDepth;
			activeSub = prevSub;
			activeOwner = prevOwner;
		}
	} else if (c.flags & Errored) {
		throw errors.get(c);
	}
	return c.value!;
}

function computedOper<T>(this: ComputedNode<T>): T {
	const flags = this.flags;
	if (flags & Disposed) {
		return readDisposed(this);
	}
	if (
		!flags
		|| (
			flags & ReactiveFlags.Dirty
			&& this.deps === undefined
			&& this.subs === undefined
			&& this.lastChild === undefined
			&& this.cleanup === undefined
		)
	) {
		// Never computed, or asleep: nothing to clean, so the getter runs from here.
		// One call less for each computed, so a longer chain fits in the call stack.
		const prevSub = activeSub;
		const prevOwner = activeOwner;
		let errored = 0;
		start(this);
		try {
			this.value = this.getter(this.value);
		} catch (error) {
			errors.set(this, error);
			errored = Errored;
		} finally {
			--busyDepth;
			activeSub = prevSub;
			activeOwner = prevOwner;
			finish(this, errored);
		}
		// Something it read has read it back, before it had this value.
		if (this.subs !== undefined) {
			shallowPropagate(this.subs);
		}
	} else if (
		flags & ReactiveFlags.Dirty
		|| (
			flags & ReactiveFlags.Pending
			&& (
				isStale(this)
				|| (this.flags &= ~ReactiveFlags.Pending, false)
			)
		)
	) {
		if (updateComputed(this, activeSub !== undefined)) {
			const subs = this.subs;
			if (subs !== undefined) {
				shallowPropagate(subs);
			}
		}
	}
	const sub = activeSub;
	if (sub !== undefined) {
		link(this, sub, cycle);
	}
	if (this.flags & Errored) {
		throw errors.get(this);
	}
	return this.value!;
}

function signalOper<T>(this: SignalNode<T>, ...value: [T]): T | void {
	if (value.length) {
		if (this.pendingValue !== (this.pendingValue = value[0])) {
			this.flags = ReactiveFlags.Mutable | ReactiveFlags.Dirty;
			const subs = this.subs;
			if (subs !== undefined) {
				++writes;
				propagate(subs, !!runDepth);
				changed();
			}
		}
	} else {
		if (this.flags & ReactiveFlags.Dirty) {
			if (updateSignal(this)) {
				const subs = this.subs;
				if (subs !== undefined) {
					shallowPropagate(subs);
				}
			}
		}
		const sub = activeSub;
		if (sub !== undefined) {
			link(this, sub, cycle);
		}
		return this.currentValue;
	}
}

function attach(node: OwnerNode, owner: OwnerNode): void {
	const last = owner.lastChild;
	if (last !== undefined) {
		last.nextSibling = node;
		node.prevSibling = last;
	}
	node.owner = owner;
	owner.lastChild = node;
}

function detach(node: OwnerNode): void {
	const owner = node.owner;
	if (owner !== undefined && !(node.flags & Disposed)) {
		const prev = node.prevSibling;
		const next = node.nextSibling;
		if (next !== undefined) {
			next.prevSibling = prev;
		} else {
			owner.lastChild = prev;
		}
		if (prev !== undefined) {
			prev.nextSibling = next;
		}
		node.prevSibling = node.nextSibling = undefined;
		if (runDepth || busyDepth) {
			stopped.push(node);
		} else {
			node.owner = undefined;
		}
	}
}

function dispose(node: OwnerNode): void {
	detach(node);
	node.flags = disposedFlags(node);
	release(node);
	if (parked && !flushing && !runDepth && !busyDepth) {
		unpark();
	}
}

function disposedFlags(node: OwnerNode): number {
	// A computed never computed: its first read still runs it, once.
	return 'getter' in node && !node.flags ? Disposed | ReactiveFlags.Dirty : Disposed | (node.flags & Errored);
}

function unpark(): never {
	const error = parkedError;
	parked = false;
	parkedError = undefined;
	throw error;
}

/** Keeps a cleanup's error for the end of the flush; a later one is thrown on its own. */
function park(error: unknown): void {
	if (!parked) {
		parked = true;
		parkedError = error;
		if (!batchDepth) {
			schedule();
		}
	} else {
		queueMicrotask(() => {
			throw error;
		});
	}
}

/**
 * Disposes what the node's last run left: children newest first, then its cleanups.
 * Each keeps its dependencies until its own cleanups ran: they can still read them.
 */
function clean(root: OwnerNode): void {
	let node = root;
	// Owners above `node` on the way down; a loop, so depth does not use the call stack.
	let path: OwnerNode[] | undefined;
	for (;;) {
		// Re-read each step: a cleanup can stop a sibling, which changes the list.
		const child: OwnerNode | undefined = node.lastChild;
		if (child !== undefined) {
			detach(child);
			child.flags = disposedFlags(child);
			if (failedCount) {
				settle(child);
			}
			if (child.lastChild !== undefined || child.cleanup !== undefined) {
				(path ??= []).push(node);
				node = child;
			} else {
				dropDeps(child);
			}
			continue;
		}
		const cleanup = node.cleanup;
		if (cleanup !== undefined) {
			node.cleanup = undefined;
			const prevSub = activeSub;
			const prevOwner = activeOwner;
			activeSub = activeOwner = undefined;
			++busyDepth;
			for (let i = typeof cleanup === 'function' ? 0 : cleanup.length - 1; i >= 0; i--) {
				try {
					if (typeof cleanup === 'function') {
						cleanup();
					} else {
						cleanup[i]();
					}
				} catch (error) {
					// It does not stop the rest.
					park(error);
				}
			}
			--busyDepth;
			activeSub = prevSub;
			activeOwner = prevOwner;
			if (node.lastChild !== undefined || node.cleanup !== undefined) {
				continue; // a cleanup gave this node something new
			}
		}
		if (node === root) {
			break;
		}
		dropDeps(node);
		node = path!.pop()!;
	}
}

/** For a computed nothing subscribes to any more: drops what it holds; the next read recomputes. */
function sleep(node: ComputedNode): void {
	clean(node);
	if (node.flags & Disposed) {
		return;
	}
	if (node.subs !== undefined) {
		// One of its cleanups subscribed to it again.
		if (updateComputed(node, true)) {
			shallowPropagate(node.subs);
		}
		return;
	}
	node.flags = ReactiveFlags.Mutable | ReactiveFlags.Dirty | (node.flags & Errored);
	disposeAllDepsInReverse(node);
}

/** For a node released while it ran: drops what it picked up after that. */
function releaseLate(node: OwnerNode): void {
	node.flags = Disposed;
	release(node);
}

/** Anything but a function is ignored: an effect's returned value comes here as is. */
function addCleanup(node: OwnerNode, fn: (() => void) | void): void {
	if (typeof fn !== 'function') {
		return;
	}
	const cleanup = node.cleanup;
	if (cleanup === undefined) {
		node.cleanup = fn;
	} else if (typeof cleanup === 'function') {
		node.cleanup = [cleanup, fn];
	} else {
		cleanup.push(fn);
	}
}

/** Drops what a disposed node's last run left, then its dependencies. */
function release(node: OwnerNode): void {
	if (failedCount) {
		settle(node);
	}
	clean(node);
	dropDeps(node);
}

function dropDeps(node: OwnerNode): void {
	if (node.deps !== undefined) {
		// A write during the cleanups can have marked it.
		node.flags = Disposed | (node.flags & Errored);
		disposeAllDepsInReverse(node);
	}
}

function disposeAllDepsInReverse(sub: ReactiveNode): void {
	let link = sub.depsTail !== undefined ? sub.depsTail : sub.deps;
	if (link === undefined) {
		return;
	}
	// During a run depsTail marks only the part tracked so far: start from the real end.
	while (link.nextDep !== undefined) {
		link = link.nextDep;
	}
	sub.depsTail = link;
	// Re-read each step: unlinking can run cleanups that dispose this node again.
	do {
		unlink(link, sub);
	} while ((link = sub.depsTail) !== undefined);
}

function purgeDeps(sub: ReactiveNode) {
	// Re-read each step: unlinking can run cleanups that dispose this node.
	let dep;
	while ((dep = sub.depsTail !== undefined ? sub.depsTail.nextDep : sub.deps) !== undefined) {
		unlink(dep, sub);
	}
}
