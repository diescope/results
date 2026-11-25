import { existsSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const parseChanges = (text) => {
  const fields = text.split("\0").filter((field) => field !== "");

  return Array.from({ length: fields.length / 2 }, (_, i) => ({
    status: fields[2 * i],
    path: fields[2 * i + 1],
  }));
};

const runName = (path) => path.split("/")[1];

export const addedRuns = (changes) =>
  [
    ...new Set(
      changes
        .filter(({ status, path }) => status === "A" && path.split("/").length > 2 && path.startsWith("runs/"))
        .map(({ path }) => `runs/${runName(path)}`),
    ),
  ].sort();

const problem = (path, message) => ({ path, rule: 1, message });

const onDisk = (root, name) => {
  const dir = join(root, "runs", name);

  return existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => !entry.isDirectory())
        .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"))
    : [];
};

const runProblem = ({ status, path }, { fromFork, root }, added) => {
  const depth = path.split("/").length;
  const name = runName(path);

  if (depth > 3) {
    const file = path.split("/").at(-1);

    return problem(path, `${path} is nested too deep. A run's files sit directly in runs/${name}/, which is why the check can't find them there. Move it up: git mv ${path} runs/${name}/${file}`);
  }

  if (depth < 3) {
    return problem(path, "A run is a folder of files directly under runs/<name>/. Put the files in a folder under runs/.");
  }

  if (status !== "A" && status !== "D") {
    return problem(path, "This changes a run that is already merged, and merged runs never change. Revert this file and submit a new run instead.");
  }

  if (status === "A") {
    return onDisk(root, name).every((file) => added.has(file))
      ? null
      : problem(path, `runs/${name} is a merged run and never changes. Remove this file from the pull request; a new run goes in its own new folder.`);
  }

  if (fromFork) {
    return problem(path, "A pull request from a fork only adds runs, so it cannot delete or rename one. Restore this file.");
  }

  return existsSync(join(root, "runs", name))
    ? problem(path, `This deletes part of runs/${name}. Delete the whole folder or none of it.`)
    : null;
};

export const changeProblems = (changes, options) => {
  const added = new Set(changes.filter(({ status }) => status === "A").map(({ path }) => path));

  return changes
    .map((change) => {
      if (change.path.startsWith("runs/")) return runProblem(change, options, added);

      return options.fromFork
        ? problem(change.path, "A pull request from a fork only adds runs. Revert this change and keep to new folders under runs/.")
        : null;
    })
    .filter(Boolean);
};
