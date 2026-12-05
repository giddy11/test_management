// The same cases as the server's featureAgent.service.spec.ts, so the two
// copies of the score can't drift apart unnoticed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeFit, demandFrom } from "./score";

const all = (n: number) => ({ value: n, fit: n, ease: n, safety: n, reuse: n, clarity: n });
const none = { votes: 0, comments: 0, duplicates: 0 };

test("demand comes from votes, comments and similar requests, on a log scale", () => {
  assert.equal(demandFrom(none), 1);
  assert.equal(demandFrom({ votes: 1, comments: 0, duplicates: 0 }), 2);
  assert.equal(demandFrom({ votes: 3, comments: 0, duplicates: 0 }), 3);
  assert.equal(demandFrom({ votes: 5, comments: 4, duplicates: 0 }), 4);
  assert.equal(demandFrom({ votes: 0, comments: 0, duplicates: 8 }), 5);
  assert.equal(demandFrom({ votes: 500, comments: 0, duplicates: 0 }), 5);
});

test("the score runs from 0 to 100", () => {
  assert.equal(computeFit(all(1), none).score, 0);
  assert.equal(computeFit(all(5), { votes: 20, comments: 0, duplicates: 0 }).score, 100);
  assert.equal(computeFit(all(3), { votes: 3, comments: 0, duplicates: 0 }).score, 50);
});

test("verdicts follow the score; a vague request needs more detail whatever it scores", () => {
  assert.equal(computeFit(all(5), none).verdict, "build_now"); // 90
  assert.equal(computeFit({ ...all(4), value: 5 }, none).verdict, "worth_it");
  assert.equal(computeFit(all(3), none).verdict, "maybe_later"); // 45
  assert.equal(computeFit({ ...all(2), clarity: 4 }, none).verdict, "not_now");
  assert.equal(computeFit({ ...all(5), clarity: 2 }, none).verdict, "needs_info");
});

test("quadrants: value and demand against ease and safety", () => {
  assert.equal(computeFit({ ...all(4), ease: 5 }, none).quadrant, "quick_win");
  assert.equal(computeFit({ ...all(5), ease: 1, safety: 2 }, none).quadrant, "big_bet");
  assert.equal(computeFit({ ...all(5), value: 1 }, none).quadrant, "fill_in");
  assert.equal(computeFit({ ...all(1), clarity: 5 }, none).quadrant, "money_pit");
});

test("ratings out of range are clamped, not trusted", () => {
  assert.deepEqual(computeFit({ value: 9, fit: 9, ease: 9, safety: 9, reuse: 9, clarity: 9 }, none), computeFit(all(5), none));
  assert.deepEqual(computeFit({ value: -3, fit: 0, ease: 0, safety: 0, reuse: 0, clarity: 0 }, none), computeFit(all(1), none));
});
