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

interface EffectScopeNode extends OwnerNode {
}

interface EffectNode extends OwnerNode {
	fn(): (() => void) | void;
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
let batchDepth = 0;
let notifyIndex = 0;
let queuedLength = 0;
let scheduled = false;
let flushing = false;
// Set by an effect error no boundary took: queued effects stop running.
let halted = false;
let failedCount = 0;
let parked = false;
let parkedError: unknown;
let activeSub: ReactiveNode | undefined;
// What new effects, scopes, computeds and cleanups attach to. Unlike
// activeSub it is not cleared by untracked().
let activeOwner: OwnerNode | undefined;

const queued: (EffectNode | undefined)[] = [];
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
	notify(effect: EffectNode) {
		queued[queuedLength++] = effect;
		effect.flags &= ~ReactiveFlags.Watching;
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
	if (!--batchDepth && (parked || notifyIndex < queuedLength)) {
		schedule();
	}
}

export function isSignal(fn: () => void): boolean {
	return fn.name === 'bound ' + signalOper.name;
}

export function isComputed(fn: () => void): boolean {
	return fn.name === 'bound ' + computedOper.name;
}

export function isEffect(fn: () => void): boolean {
	return fn.name === 'bound ' + effectOper.name;
}

export function isEffectScope(fn: () => void): boolean {
	return fn.name === 'bound ' + effectScopeOper.name;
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

export function effect(fn: () => void | (() => void)): () => void {
	const e: EffectNode = {
		fn,
		owner: undefined,
		lastChild: undefined,
		prevSibling: undefined,
		nextSibling: undefined,
		cleanup: undefined,
		subs: undefined,
		subsTail: undefined,
		deps: undefined,
		depsTail: undefined,
		flags: ReactiveFlags.Watching | ReactiveFlags.RecursedCheck,
	};
	if (activeOwner !== undefined) {
		attach(e, activeOwner);
	}
	const prevSub = setActiveSub(e);
	const prevOwner = activeOwner;
	activeOwner = e;
	let failed = false;
	let error: unknown;
	try {
		++runDepth;
		const cleanup = e.fn();
		if (cleanup !== undefined) {
			addCleanup(e, cleanup);
		}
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
		}
	}
	if (e.flags & ReactiveFlags.Recursed) {
		requeue(e, failed);
	}
	// With no boundary this halts, and the creator gets the error.
	if (failed && !fail(e, error, prevOwner)) {
		halted = true;
		throw error;
	}
	return effectOper.bind(e);
}

/** Owns what `fn` creates; reads inside `fn` are not tracked. */
export function effectScope(fn: () => void): () => void {
	const e: EffectScopeNode = {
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
	try {
		fn();
	} finally {
		activeSub = prevSub;
		activeOwner = prevOwner;
		if (e.flags & Disposed) {
			releaseLate(e);
		}
	}
	return effectScopeOper.bind(e);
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
	const content = computed(fn);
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

/**
 * Lets effects run again after an error that no boundary took. The effects
 * that were waiting are dropped: each runs again on its next change.
 */
export function resetHalt(): void {
	if (halted) {
		// Still halted while catching up: what fails here is met by its reader.
		const prevSub = activeSub;
		activeSub = undefined;
		while (notifyIndex < queuedLength) {
			const effect = queued[notifyIndex]!;
			queued[notifyIndex++] = undefined;
			if (!(effect.flags & Disposed)) {
				// Bring what it reads up to date, as its run would have, so later changes reach it.
				for (let link = effect.deps; link !== undefined; link = link.nextDep) {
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
				if (!(effect.flags & Disposed)) {
					effect.flags = ReactiveFlags.Watching;
				}
			}
		}
		activeSub = prevSub;
		notifyIndex = 0;
		queuedLength = 0;
		halted = false;
		if (parked && !batchDepth) {
			schedule();
		}
	}
}

export function trigger(fn: () => void) {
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
				propagate(subs, !!runDepth);
				shallowPropagate(subs);
			}
		}
		if (!batchDepth) {
			schedule();
		}
	}
}

/** `hasReader`: the caller subscribes to `c` right after this returns. */
function updateComputed(c: ComputedNode, hasReader: boolean): boolean {
	if (c.lastChild !== undefined || c.cleanup !== undefined) {
		cleanParked(c);
	}
	const flags = c.flags;
	if (flags & Disposed) {
		// Released by the dependency check or by one of its own cleanups.
		return false;
	}
	const watched = c.subs !== undefined;
	let errored = 0;
	c.depsTail = undefined;
	c.flags = ReactiveFlags.Mutable | ReactiveFlags.RecursedCheck;
	const prevSub = setActiveSub(c);
	const prevOwner = activeOwner;
	activeOwner = c;
	try {
		++cycle;
		const oldValue = c.value;
		// Coming out of an error counts as a change.
		return oldValue !== (c.value = c.getter(oldValue)) || (flags & Errored) !== 0;
	} catch (error) {
		// Kept for its readers: each one that reads it gets the error.
		errors.set(c, error);
		errored = Errored;
		return true;
	} finally {
		activeSub = prevSub;
		activeOwner = prevOwner;
		if (c.flags & Disposed) {
			releaseLate(c);
			c.flags |= errored;
		} else if (watched && !hasReader && c.subs === undefined) {
			// Lost its last subscriber while it ran, and no reader is waiting to subscribe.
			c.flags = (c.flags & ~ReactiveFlags.RecursedCheck) | errored;
			sleep(c);
		} else {
			c.flags = (c.flags & ~ReactiveFlags.RecursedCheck) | errored;
			purgeDeps(c);
		}
	}
}

function updateSignal(s: SignalNode): boolean {
	s.flags = ReactiveFlags.Mutable;
	return s.currentValue !== (s.currentValue = s.pendingValue);
}

function run(e: EffectNode): void {
	const flags = e.flags;
	if (
		flags & ReactiveFlags.Dirty
		|| (
			flags & ReactiveFlags.Pending
			&& checkDirty(e.deps!, e)
		)
	) {
		if (e.lastChild !== undefined || e.cleanup !== undefined) {
			cleanParked(e);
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
	e.depsTail = undefined;
	e.flags = ReactiveFlags.Watching | ReactiveFlags.RecursedCheck;
	const prevSub = setActiveSub(e);
	const prevOwner = activeOwner;
	// Kept: stopping itself in its body clears the field.
	const owner = e.owner;
	activeOwner = e;
	let failed = false;
	let error: unknown;
	try {
		++cycle;
		++runDepth;
		const cleanup = e.fn();
		if (cleanup !== undefined) {
			addCleanup(e, cleanup);
		}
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
	if (failed) {
		if (!fail(e, error, owner)) {
			halted = true;
			throw error;
		}
	} else if (failedCount) {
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
	const dirty = !!(flags & ReactiveFlags.Dirty) || (e.deps !== undefined && checkDirty(e.deps, e));
	if (e.flags & Disposed) {
		return;
	}
	if (dirty && !failed) {
		// Queued, so not watching.
		e.flags = ReactiveFlags.Dirty;
		queued[queuedLength++] = e;
		if (!batchDepth) {
			schedule();
		}
	} else {
		e.flags = ReactiveFlags.Watching;
	}
}

/** Gives an effect's error to the nearest boundary above it. False when there is none. */
function fail(e: OwnerNode, error: unknown, owner: OwnerNode | undefined): boolean {
	for (let node = owner; node !== undefined; node = node.owner) {
		if ('failed' in node) {
			const b = node as BoundaryNode;
			if (!(e.flags & Disposed) && failedNodes.get(e) !== b) {
				failedNodes.set(e, b);
				++failedCount;
				b.failed.add(e);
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
	if (!this.failed.size) {
		// Only a stopped effect failed: nothing to run again.
		this.failing(false);
		this.error(undefined);
	}
	for (const node of this.failed) {
		invalidate(node);
		// Already queued when not watching: it only needs the mark.
		const flags = node.flags;
		node.flags = (flags & ~ReactiveFlags.Watching) | ReactiveFlags.Dirty;
		if (flags & ReactiveFlags.Watching) {
			queued[queuedLength++] = node as EffectNode;
		}
	}
	// Its only child is the content.
	const c = this.lastChild;
	if (c !== undefined && c.flags & Errored) {
		invalidate(c);
		stale(c);
	}
	if (!batchDepth) {
		schedule();
	}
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
			&& checkDirty(node.deps!, node)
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
 * Runs queued effects now; writes schedule this on a microtask.
 * Does nothing inside a batch or an effect, while already flushing, or while halted.
 */
export function flush(): void {
	if (flushing || batchDepth || runDepth || halted) {
		return;
	}
	flushing = true;
	try {
		while (notifyIndex < queuedLength) {
			const effect = queued[notifyIndex]!;
			if (effect.owner !== undefined && effect.flags & (ReactiveFlags.Dirty | ReactiveFlags.Pending)) {
				// Owners first: one that re-runs disposes this effect, which then must not run.
				refresh(effect.owner);
			}
			queued[notifyIndex++] = undefined;
			run(effect);
		}
		notifyIndex = 0;
		queuedLength = 0;
	} finally {
		flushing = false;
	}
	if (parked) {
		unpark();
	}
}

function schedule(): void {
	if (!scheduled && !flushing && !halted) {
		scheduled = true;
		queueMicrotask(scheduledFlush);
	}
}

function scheduledFlush(): void {
	scheduled = false;
	flush();
}

function computedOper<T>(this: ComputedNode<T>): T {
	const flags = this.flags;
	if (flags & Disposed) {
		if (flags & ReactiveFlags.Dirty) {
			// The one run a never-read computed is owed: untracked and unowned.
			const prevSub = activeSub;
			const prevOwner = activeOwner;
			activeSub = activeOwner = undefined;
			try {
				this.value = this.getter();
				this.flags = Disposed;
			} finally {
				activeSub = prevSub;
				activeOwner = prevOwner;
			}
		} else if (flags & Errored) {
			throw errors.get(this);
		}
		return this.value!;
	}
	if (
		flags & ReactiveFlags.Dirty
		|| (
			flags & ReactiveFlags.Pending
			&& (
				checkDirty(this.deps!, this)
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
	} else if (!flags) {
		this.flags = ReactiveFlags.Mutable | ReactiveFlags.RecursedCheck;
		const prevSub = setActiveSub(this);
		const prevOwner = activeOwner;
		activeOwner = this;
		let errored = 0;
		try {
			this.value = this.getter();
		} catch (error) {
			errors.set(this, error);
			errored = Errored;
		} finally {
			activeSub = prevSub;
			activeOwner = prevOwner;
			if (this.flags & Disposed) {
				releaseLate(this);
				this.flags |= errored;
			} else {
				this.flags = (this.flags & ~ReactiveFlags.RecursedCheck) | errored;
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
				propagate(subs, !!runDepth);
				if (!batchDepth) {
					schedule();
				}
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

// effectOper and effectScopeOper are the disposers effect() and effectScope()
// return. They stay separate so isEffect() and isEffectScope() can tell them apart.
function effectOper(this: EffectNode): void {
	dispose(this);
}

function effectScopeOper(this: EffectScopeNode): void {
	dispose(this);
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
	if (owner !== undefined) {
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
		node.owner = node.prevSibling = node.nextSibling = undefined;
	}
}

function dispose(node: OwnerNode): void {
	detach(node);
	// Never computed: its first read still runs it, once.
	node.flags = 'getter' in node && !node.flags ? Disposed | ReactiveFlags.Dirty : Disposed | (node.flags & Errored);
	releaseParked(node);
	if (parked && !flushing && !runDepth) {
		unpark();
	}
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

function cleanParked(node: OwnerNode): void {
	try {
		clean(node);
	} catch (error) {
		park(error);
	}
}

function releaseParked(node: OwnerNode): void {
	try {
		release(node);
	} catch (error) {
		park(error);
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
	let failed = false;
	let error: unknown;
	// A cleanup that throws does not stop the rest; the first error is rethrown at the end.
	for (;;) {
		// Re-read each step: a cleanup can stop a sibling, which changes the list.
		const child: OwnerNode | undefined = node.lastChild;
		if (child !== undefined) {
			detach(child);
			// Never computed: its first read still runs it, once.
			const flags = child.flags;
			child.flags = 'getter' in child && !flags ? Disposed | ReactiveFlags.Dirty : Disposed | (flags & Errored);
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
			for (let i = typeof cleanup === 'function' ? 0 : cleanup.length - 1; i >= 0; i--) {
				try {
					if (typeof cleanup === 'function') {
						cleanup();
					} else {
						cleanup[i]();
					}
				} catch (e) {
					if (!failed) {
						failed = true;
						error = e;
					}
				}
			}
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
	if (failed) {
		throw error;
	}
}

/** For a computed nothing subscribes to any more: drops what it holds; the next read recomputes. */
function sleep(node: ComputedNode): void {
	cleanParked(node);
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
	releaseParked(node);
}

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

/** Drops what a disposed node's last run left, then its dependencies; a throw in the first does not skip the second. */
function release(node: OwnerNode): void {
	if (failedCount) {
		settle(node);
	}
	try {
		clean(node);
	} finally {
		dropDeps(node);
	}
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
	let failed = false;
	let error: unknown;
	// Re-read each step: unlinking can run cleanups that dispose this node again.
	// One that throws does not stop the rest; the first error is rethrown at the end.
	do {
		try {
			do {
				unlink(link, sub);
			} while ((link = sub.depsTail) !== undefined);
		} catch (e) {
			if (!failed) {
				failed = true;
				error = e;
			}
			link = sub.depsTail;
		}
	} while (link !== undefined);
	if (failed) {
		throw error;
	}
}

function purgeDeps(sub: ReactiveNode) {
	const depsTail = sub.depsTail;
	let dep = depsTail !== undefined ? depsTail.nextDep : sub.deps;
	while (dep !== undefined) {
		dep = unlink(dep, sub);
	}
}
