import test from "node:test";
import assert from "node:assert/strict";
const { lesKurs } = await import("../src/eurkurs.ts");

test("leser EUR/NOK fra Norges Banks svar", () => {
  const svar = { data: { dataSets: [{ series: { "0:0:0:0": { observations: { "0": ["11.6525"] } } } }] } };
  assert.equal(lesKurs(svar), 11.6525);
  assert.equal(lesKurs({}), null);
  assert.equal(lesKurs({ data: { dataSets: [{ series: { a: { observations: { "0": ["x"] } } } }] } }), null);
});
