import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { addedRuns, changeProblems, parseChanges } from "../scripts/changes.mjs";

const tree = (paths) => {
  const root = mkdtempSync(join(tmpdir(), "changes-"));

  for (const path of paths) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), "x");
  }

  return root;
};

const RUN_FILES = ["report.json", "samples.csv", "gpu_util.csv", "chart.csv"];
const change = (status, path) => ({ status, path });
const problemsAt = (problems) => problems.map(({ rule, path }) => ({ rule, path }));

test("parseChanges reads name-status -z output", () => {
  assert.deepEqual(parseChanges("A\0runs/abc/report.json\0D\0README.md\0"), [
    { status: "A", path: "runs/abc/report.json" },
    { status: "D", path: "README.md" },
  ]);
});

test("a fork adding a new run folder passes", () => {
  const paths = RUN_FILES.map((file) => `runs/x/${file}`);
  const root = tree(paths);

  assert.deepEqual(
    changeProblems(paths.map((path) => change("A", path)), { fromFork: true, root }),
    [],
  );
});

test("a fork touching a file outside runs is refused", () => {
  const problems = changeProblems([change("M", "README.md")], { fromFork: true, root: tree([]) });

  assert.deepEqual(problemsAt(problems), [{ rule: 1, path: "README.md" }]);
});

test("nobody changes a merged run's file", () => {
  const problems = changeProblems([change("M", "runs/x/chart.csv")], {
    fromFork: false,
    root: tree(["runs/x/chart.csv"]),
  });

  assert.deepEqual(problemsAt(problems), [{ rule: 1, path: "runs/x/chart.csv" }]);
});

test("a fork adding to a merged run is refused", () => {
  const root = tree(["runs/x/chart.csv", "runs/x/report.json"]);
  const problems = changeProblems([change("A", "runs/x/chart.csv")], { fromFork: true, root });

  assert.deepEqual(problemsAt(problems), [{ rule: 1, path: "runs/x/chart.csv" }]);
});

test("a fork renaming a run folder is refused", () => {
  const root = tree(["runs/new/report.json"]);
  const problems = changeProblems(
    [change("D", "runs/old/report.json"), change("A", "runs/new/report.json")],
    { fromFork: true, root },
  );

  assert.deepEqual(problemsAt(problems), [{ rule: 1, path: "runs/old/report.json" }]);
});

test("the repo may delete a whole run", () => {
  const problems = changeProblems([change("D", "runs/x/report.json")], {
    fromFork: false,
    root: tree([]),
  });

  assert.deepEqual(problems, []);
});

test("the repo may not delete part of a run", () => {
  const root = tree(["runs/x/report.json"]);
  const problems = changeProblems([change("D", "runs/x/chart.csv")], { fromFork: false, root });

  assert.deepEqual(problemsAt(problems), [{ rule: 1, path: "runs/x/chart.csv" }]);
});

test("the repo may change files outside runs", () => {
  const problems = changeProblems([change("M", "README.md"), change("A", "scripts/check.mjs")], {
    fromFork: false,
    root: tree(["README.md", "scripts/check.mjs"]),
  });

  assert.deepEqual(problems, []);
});

test("a run file is one level deep", () => {
  const root = tree(["runs/x/out/report.json"]);
  const problems = changeProblems([change("A", "runs/x/out/report.json")], { fromFork: true, root });

  assert.deepEqual(problemsAt(problems), [{ rule: 1, path: "runs/x/out/report.json" }]);
});

test("addedRuns lists the folders a PR adds", () => {
  assert.deepEqual(
    addedRuns([
      change("A", "runs/b/report.json"),
      change("A", "runs/a/report.json"),
      change("D", "runs/c/report.json"),
    ]),
    ["runs/a", "runs/b"],
  );
});

test("a same-repo PR adding a non-ASCII file to a merged run is refused", () => {
  const path = "runs/aaaaaaaaaaaa/notes\u2013draft.txt";
  const [parsed] = parseChanges(`A\0${path}\0`);
  const root = tree(["runs/aaaaaaaaaaaa/report.json", path]);

  assert.deepEqual(problemsAt(changeProblems([parsed], { fromFork: false, root })), [{ rule: 1, path }]);
});

test("a type change gets the problem a modification gets", () => {
  const options = { fromFork: true, root: tree(["runs/x/chart.csv"]) };
  const [typed] = changeProblems([change("T", "runs/x/chart.csv")], options);
  const [modified] = changeProblems([change("M", "runs/x/chart.csv")], options);

  assert.deepEqual(typed, modified);
  assert.deepEqual(problemsAt([typed]), [{ rule: 1, path: "runs/x/chart.csv" }]);
});

test("addedRuns ignores a file added directly under runs", () => {
  assert.deepEqual(addedRuns([change("A", "runs/report.json"), change("A", "runs/a/report.json")]), ["runs/a"]);
});

test("a nested file in a new run is the only problem", () => {
  const paths = [...RUN_FILES.map((file) => `runs/b/${file}`), "runs/b/out/extra.csv"];
  const problems = changeProblems(paths.map((path) => change("A", path)), {
    fromFork: true,
    root: tree(paths),
  });

  assert.deepEqual(problemsAt(problems), [{ rule: 1, path: "runs/b/out/extra.csv" }]);
});

test("the repo swapping a run's files for a gitlink is refused", () => {
  const root = tree([]);
  mkdirSync(join(root, "runs/aaaaaaaaaaaa/sub"), { recursive: true });
  const files = RUN_FILES.map((file) => `runs/aaaaaaaaaaaa/${file}`);
  const changes = [...files.map((path) => change("D", path)), change("A", "runs/aaaaaaaaaaaa/sub")];

  assert.deepEqual(
    problemsAt(changeProblems(changes, { fromFork: false, root })),
    files.map((path) => ({ rule: 1, path })),
  );
});
