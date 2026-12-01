import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { address, runProblems, versionAtLeast } from "../scripts/run-folder.mjs";

const FIXTURE = new URL("./fixture/", import.meta.url).pathname;
const FIXTURE_ADDRESS = address(readFileSync(join(FIXTURE, "report.json")));
const published = async () => true;
const OK = { isPublished: published, floor: "0.4.4" };

// A copy of the fixture at <tmp>/runs/<its address>; `change(dir)` may return a new dir.
function run(change = () => {}) {
  const dir = join(mkdtempSync(join(tmpdir(), "run-folder-")), "runs", FIXTURE_ADDRESS);
  mkdirSync(dir, { recursive: true });
  cpSync(FIXTURE, dir, { recursive: true });

  return change(dir) ?? dir;
}

const rules = (problems) => new Set(problems.map((p) => p.rule));
const edit = (dir, file, f) => writeFileSync(join(dir, file), f(readFileSync(join(dir, file), "utf8")));
const editReport = (dir, f) =>
  edit(dir, "report.json", (text) => JSON.stringify(f(JSON.parse(text))));

test("the fixture passes", async () => {
  assert.deepEqual(await runProblems(run(), OK), []);
});

test("address is the first 12 hex digits of report.json's SHA-256", () => {
  const bytes = readFileSync(join(FIXTURE, "report.json"));

  assert.equal(address(bytes), createHash("sha256").update(bytes).digest("hex").slice(0, 12));
  assert.match(address(bytes), /^[0-9a-f]{12}$/);
});

test("versionAtLeast compares numerically", () => {
  assert.equal(versionAtLeast("0.5.0", "0.5.0"), true);
  assert.equal(versionAtLeast("0.10.0", "0.5.0"), true);
  assert.equal(versionAtLeast("0.4.4", "0.5.0"), false);
  assert.equal(versionAtLeast("1.0.0-rc.1", "0.5.0"), false);
  assert.equal(versionAtLeast(undefined, "0.5.0"), false);
});

test("a version under the floor is refused without asking crates.io", async () => {
  const isPublished = async () => {
    throw new Error("must not be asked");
  };

  assert(rules(await runProblems(run(), { isPublished, floor: "0.5.0" })).has(4));
});

test("an unpublished version is refused", async () => {
  assert(rules(await runProblems(run(), { ...OK, isPublished: async () => false })).has(4));
});

test("crates.io trouble fails the check", async () => {
  const isPublished = async () => {
    throw new Error("503");
  };

  await assert.rejects(runProblems(run(), { ...OK, isPublished }));
});

test("a wrong folder name names the address", async () => {
  const dir = run((d) => {
    const wrong = join(d, "..", "wrong");
    renameSync(d, wrong);

    return wrong;
  });
  const problems = await runProblems(dir, OK);

  assert.deepEqual([...rules(problems)], [3]);
  assert(problems[0].message.includes(`runs/${FIXTURE_ADDRESS}`));
});

test("a stray file is named", async () => {
  const problems = await runProblems(run((d) => writeFileSync(join(d, ".DS_Store"), "x")), OK);

  assert.deepEqual([...rules(problems)], [2]);
  assert(problems.some((p) => p.message.includes(".DS_Store")));
});

test("a nested folder is named", async () => {
  const dir = run((d) => {
    mkdirSync(join(d, "out"));
    writeFileSync(join(d, "out", "report.json"), "{}");
  });
  const problems = await runProblems(dir, OK);

  assert.deepEqual([...rules(problems)], [2]);
  assert(problems.some((p) => p.message.includes("out")));
});

test("a missing file is named", async () => {
  const problems = await runProblems(run((d) => rmSync(join(d, "chart.csv"))), OK);

  assert.deepEqual([...rules(problems)], [2]);
  assert(problems.some((p) => p.message.includes("chart.csv")));
});

test("both samples files are refused", async () => {
  const dir = run((d) =>
    writeFileSync(join(d, "samples.csv.gz"), gzipSync(readFileSync(join(d, "samples.csv")))),
  );

  assert.deepEqual([...rules(await runProblems(dir, OK))], [2]);
});

test("a .gz that isn't gzip is refused", async () => {
  const problems = await runProblems(
    run((d) => renameSync(join(d, "samples.csv"), join(d, "samples.csv.gz"))),
    OK,
  );

  assert.deepEqual([...rules(problems)], [2]);
  assert(problems.some((p) => p.message.includes("gzip")));
});

test("gzipped samples pass", async () => {
  const dir = run((d) => {
    writeFileSync(join(d, "samples.csv.gz"), gzipSync(readFileSync(join(d, "samples.csv"))));
    rmSync(join(d, "samples.csv"));
  });

  assert.deepEqual(await runProblems(dir, OK), []);
});

test("Windows line endings are named", async () => {
  const dir = run((d) => edit(d, "gpu_util.csv", (t) => t.replaceAll("\n", "\r\n")));
  const problems = await runProblems(dir, OK);

  assert.deepEqual([...rules(problems)], [2]);
  assert(problems.some((p) => p.message.includes("line endings")));
});

test("a wrong chart header is refused", async () => {
  const dir = run((d) =>
    edit(d, "chart.csv", (t) => t.replace(/^.*\n/, "t_start_s,t_end_s,gpu,die\n")),
  );

  assert.deepEqual([...rules(await runProblems(dir, OK))], [2]);
});

test("a cell that isn't a number is refused", async () => {
  const dir = run((d) => edit(d, "chart.csv", (t) => t.replace(/\n0,0\.5,0,/, "\n0,0.5,NaN,")));

  assert.deepEqual([...rules(await runProblems(dir, OK))], [2]);
});

test("a short row is refused", async () => {
  const dir = run((d) =>
    edit(d, "chart.csv", (t) =>
      t
        .split("\n")
        .map((line, i) => (i === 1 ? line.split(",").slice(0, -1).join(",") : line))
        .join("\n"),
    ),
  );

  assert.deepEqual([...rules(await runProblems(dir, OK))], [2]);
});

test("report.json that isn't JSON is refused", async () => {
  const dir = run((d) => writeFileSync(join(d, "report.json"), "{"));

  assert(rules(await runProblems(dir, OK)).has(4));
});

test("another schema is refused", async () => {
  const dir = run((d) => editReport(d, (r) => ({ ...r, schema: 2 })));

  assert(rules(await runProblems(dir, OK)).has(4));
});

test("a failed command is refused", async () => {
  for (const change of [{ exit_code: 1 }, { killed_by_signal: 9 }, { stopped_by_signal: 15 }]) {
    const dir = run((d) => editReport(d, (r) => ({ ...r, ...change })));

    assert(rules(await runProblems(dir, OK)).has(4), JSON.stringify(change));
  }
});

test("a file over the limit is refused", async () => {
  assert.deepEqual([...rules(await runProblems(run(), { ...OK, maxBytes: 10 }))], [5]);
});

for (const [name, command] of [
  ["a home path is refused", ["…/q", "/home/ana/x"]],
  ["an IP address is refused", ["curl", "10.0.0.5"]],
  ["a UUID is refused", ["x", "123e4567-e89b-12d3-a456-426614174000"]],
]) {
  test(name, async () => {
    const dir = run((d) => editReport(d, (r) => ({ ...r, command })));

    assert(rules(await runProblems(dir, OK)).has(6));
  });
}

test("a samples header that only starts with the right text is refused", async () => {
  const dir = run((d) => edit(d, "samples.csv", (t) => t.replace("die_util_pct,", "die_util_pctX,")));

  assert.deepEqual([...rules(await runProblems(dir, OK))], [2]);
});

// Re-addressed so that only the edited report's own rules can speak.
const readdressed = (change) =>
  run((d) => {
    editReport(d, change);
    const moved = join(d, "..", address(readFileSync(join(d, "report.json"))));
    renameSync(d, moved);

    return moved;
  });

test("a command that is no list of strings does not break the check", async () => {
  const dir = readdressed((r) => ({ ...r, command: [{ toString: 1 }] }));

  assert.deepEqual((await runProblems(dir, OK)).filter((p) => p.rule !== 7), []);
});

test("a signal that is no number is refused, not thrown on", async () => {
  const dir = readdressed((r) => ({ ...r, killed_by_signal: { toString: 1 } }));

  assert(rules(await runProblems(dir, OK)).has(4));
});

test("rule 7 names a missing field", async () => {
  const dir = run((d) => editReport(d, (r) => { delete r.results.units; return r; }));
  const p = (await runProblems(dir, OK)).filter((x) => x.rule === 7);

  assert.equal(p.length, 1);
  assert.match(p[0].message, /^report\.json's results\.units is missing/);
});

test("rule 7 names a wrong type, inside arrays too", async () => {
  const dir = run((d) => editReport(d, (r) => { r.command = "sleep 3"; r.results.units[0].pct = "0"; return r; }));
  const messages = (await runProblems(dir, OK)).filter((x) => x.rule === 7).map((x) => x.message);

  assert.ok(messages.some((m) => m.startsWith("report.json's command is a string")));
  assert.ok(messages.some((m) => m.startsWith("report.json's results.units[0].pct is a string")));
});

// What diescope writes when no chip sample was usable: every summary field null, arrays included,
// and GPU-Util over no chip-sampled time.
const NO_CHIP_SAMPLES = {
  gpu_util_pct: null, gpu_util_coverage: 0, die_util_pct: null, compute_util_pct: null, memory_util_pct: null,
  engine_util_pct: null, limiting_unit: null, limiting_class: null, gap_points: null, chip_coverage: null,
  units: null, diagnostics: null, rates: null,
};

test("rule 4 refuses a run with no chip samples; rule 7 accepts the shape as the tool writes it", async () => {
  const dir = run((d) => editReport(d, (r) => ({ ...r, results: { ...r.results, ...NO_CHIP_SAMPLES } })));
  const problems = await runProblems(dir, OK);

  assert.deepEqual(problems.filter((x) => x.rule === 7), []);
  assert.deepEqual(problems.filter((x) => x.rule === 4).map((x) => x.message), [
    "the chip counters took no usable sample, so the run has no DIE-Util or GPU-Util to publish; the command must run long enough for the counters to sample, and if the run's notes say the counters stopped, fix that first. Then record the run again with `diescope run --report`.",
  ]);
});

test("rule 7 is skipped when report.json isn't JSON", async () => {
  const dir = run((d) => writeFileSync(join(d, "report.json"), "{"));

  assert.ok(!rules(await runProblems(dir, OK)).has(7));
});
