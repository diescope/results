import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { checkPullRequest, isPublishedOnCrates } from "../scripts/check.mjs";
import { address } from "../scripts/run-folder.mjs";

const FIXTURE = new URL("./fixture/", import.meta.url).pathname;
const FILES = ["report.json", "samples.csv", "gpu_util.csv", "chart.csv"];
const published = async () => true;
const OPTIONS = { isPublished: published, floor: "0.4.4" };

// A temp root holding the fixture at runs/<name>; the name defaults to its address.
function rootWithRun(name = address(readFileSync(join(FIXTURE, "report.json")))) {
  const root = mkdtempSync(join(tmpdir(), "check-"));
  mkdirSync(join(root, "runs", name), { recursive: true });
  cpSync(FIXTURE, join(root, "runs", name), { recursive: true });

  return { root, name };
}

const diff = (entries) => entries.map(([status, path]) => `${status}\0${path}\0`).join("");
const adds = (name) => FILES.map((file) => ["A", `runs/${name}/${file}`]);

const program = (input, fromFork) =>
  spawnSync(process.execPath, ["scripts/check.mjs"], {
    input,
    encoding: "utf8",
    env: { ...process.env, FROM_FORK: String(fromFork) },
  });

test("a fork adding the fixture passes", async () => {
  const { root, name } = rootWithRun();

  assert.deepEqual(
    await checkPullRequest(diff(adds(name)), { fromFork: true, root, ...OPTIONS }),
    [],
  );
});

test("a fork adding a run and editing the README is refused", async () => {
  const { root, name } = rootWithRun();
  const problems = await checkPullRequest(diff([...adds(name), ["M", "README.md"]]), {
    fromFork: true,
    root,
    ...OPTIONS,
  });

  assert.ok(problems.some((p) => p.rule === 1 && p.path === "README.md"));
});

test("a run's problems carry its path", async () => {
  const { root } = rootWithRun("wrong");
  const problems = await checkPullRequest(diff(adds("wrong")), { fromFork: true, root, ...OPTIONS });

  assert.ok(problems.some((p) => p.rule === 3 && p.path === "runs/wrong"));
});

test("the program refuses a fork's README edit", () => {
  const result = program("M\0README.md\0", true);

  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error file=README\.md::/);
});

test("the program passes the repo's README edit", () => {
  const result = program("M\0README.md\0", false);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /0 runs pass/);
});

// Stubs fetch for one test; restored so no test reaches crates.io.
async function withFetch(stub, body) {
  const real = globalThis.fetch;
  globalThis.fetch = stub;

  try {
    await body();
  } finally {
    globalThis.fetch = real;
  }
}

test("crates.io answering 503 is an error, not a pass", async () => {
  await withFetch(async () => ({ status: 503 }), () =>
    assert.rejects(isPublishedOnCrates("0.5.0"), /couldn't reach crates\.io/),
  );
});

test("a network error reaching crates.io is an error, not a pass", async () => {
  await withFetch(
    async () => {
      throw new TypeError("fetch failed");
    },
    () => assert.rejects(isPublishedOnCrates("0.5.0"), /couldn't reach crates\.io/),
  );
});

test("the program refuses an empty diff", () => {
  const result = program("", false);

  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error::/);
});
