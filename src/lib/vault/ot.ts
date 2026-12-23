import { mergeClock, tick, type VectorClock } from "./clock";

export type InsertOp = {
  kind: "insert";
  pos: number;
  text: string;
  replica: string;
  clock: VectorClock;
};

export type DeleteOp = {
  kind: "delete";
  pos: number;
  len: number;
  replica: string;
  clock: VectorClock;
};

export type TextOp = InsertOp | DeleteOp;

export type DocState = {
  text: string;
  clock: VectorClock;
};

export function freshDoc(): DocState {
  return { text: "", clock: {} };
}

function replicaOrder(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Transform `op` so it can be applied after `against` was already applied. */
export function transform(op: TextOp, against: TextOp): TextOp {
  if (op.kind === "insert" && against.kind === "insert") {
    const shift =
      against.pos < op.pos ||
      (against.pos === op.pos && replicaOrder(against.replica, op.replica) < 0);
    return shift ? { ...op, pos: op.pos + against.text.length } : op;
  }
  if (op.kind === "insert" && against.kind === "delete") {
    const end = against.pos + against.len;
    if (op.pos <= against.pos) return op;
    if (op.pos >= end) return { ...op, pos: op.pos - against.len };
    return { ...op, pos: against.pos };
  }
  if (op.kind === "delete" && against.kind === "insert") {
    if (against.pos >= op.pos + op.len) return op;
    if (against.pos <= op.pos) return { ...op, pos: op.pos + against.text.length };
    return { ...op, len: op.len + against.text.length };
  }
  if (op.kind !== "delete" || against.kind !== "delete") return op;
  const a0 = op.pos;
  const a1 = op.pos + op.len;
  const b0 = against.pos;
  const b1 = against.pos + against.len;
  if (a1 <= b0) return op;
  if (a0 >= b1) return { ...op, pos: op.pos - against.len };
  const left = Math.max(0, Math.min(a1, b0) - a0);
  const right = Math.max(0, a1 - Math.max(a0, b1));
  if (left === 0 && right === 0) return { ...op, pos: b0, len: 0 };
  if (right === 0) return { ...op, pos: a0, len: left };
  if (left === 0) return { ...op, pos: Math.max(a0, b1) - against.len, len: right };
  return { ...op, pos: a0, len: left + right };
}

export function applyOp(doc: DocState, op: TextOp): DocState {
  const text = doc.text;
  let next = text;
  if (op.kind === "insert") {
    const pos = Math.max(0, Math.min(op.pos, text.length));
    next = text.slice(0, pos) + op.text + text.slice(pos);
  } else {
    const pos = Math.max(0, Math.min(op.pos, text.length));
    const len = Math.max(0, Math.min(op.len, text.length - pos));
    next = text.slice(0, pos) + text.slice(pos + len);
  }
  return { text: next, clock: mergeClock(doc.clock, op.clock) };
}

export function applyRemote(doc: DocState, incoming: TextOp, concurrent: TextOp[]): DocState {
  let op = incoming;
  for (const seen of concurrent) op = transform(op, seen);
  return applyOp(doc, op);
}

/** One delete block + one insert block from a common prefix/suffix. */
export function diffBlocks(before: string, after: string, replica: string, clock: VectorClock): TextOp[] {
  if (before === after) return [];
  let start = 0;
  const min = Math.min(before.length, after.length);
  while (start < min && before[start] === after[start]) start++;
  let endB = before.length;
  let endA = after.length;
  while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) {
    endB--;
    endA--;
  }
  const nextClock = tick(clock, replica);
  const ops: TextOp[] = [];
  const removed = endB - start;
  if (removed > 0) {
    ops.push({ kind: "delete", pos: start, len: removed, replica, clock: nextClock });
  }
  const inserted = after.slice(start, endA);
  if (inserted.length > 0) {
    const insertClock = removed > 0 ? tick(nextClock, replica) : nextClock;
    ops.push({
      kind: "insert",
      pos: start,
      text: inserted,
      replica,
      clock: insertClock,
    });
  }
  return ops;
}

export function converge(base: string, aOps: TextOp[], bOps: TextOp[]): { left: string; right: string } {
  let left = freshDoc();
  left.text = base;
  let right = freshDoc();
  right.text = base;
  const appliedLeft: TextOp[] = [];
  const appliedRight: TextOp[] = [];
  for (const op of aOps) {
    left = applyOp(left, op);
    let remote = op;
    for (const seen of appliedRight) remote = transform(remote, seen);
    right = applyOp(right, remote);
    appliedLeft.push(op);
  }
  for (const op of bOps) {
    let remote = op;
    for (const seen of appliedLeft) remote = transform(remote, seen);
    left = applyOp(left, remote);
    right = applyOp(right, op);
    appliedRight.push(op);
  }
  return { left: left.text, right: right.text };
}
