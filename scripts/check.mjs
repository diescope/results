import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { addedRuns, changeProblems, parseChanges } from "./changes.mjs";
import { runProblems } from "./run-folder.mjs";

export async function checkPullRequest(diffText, { fromFork, root, isPublished, floor }) {
  const changes = parseChanges(diffText);
  const runs = await Promise.all(
    addedRuns(changes).map((run) => runProblems(join(root, run), { isPublished, floor })),
  );

  return [...changeProblems(changes, { fromFork, root }), ...runs.flat()];
}

// A lookup that can't answer must fail the check: passing an unverified version would defeat rule 4.
export async function isPublishedOnCrates(version) {
  const unreachable = (why) => new Error(`couldn't reach crates.io: ${why}`);
  const response = await fetch(`https://crates.io/api/v1/crates/diescope/${version}`, {
    headers: { "User-Agent": "diescope-results-check" },
  }).catch((error) => {
    throw unreachable(error.message);
  });

  if (response.status === 200) return true;
  if (response.status === 404) return false;

  throw unreachable(`HTTP ${response.status}`);
}

const escapeData = (text) => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (text) => escapeData(text).replace(/:/g, "%3A").replace(/,/g, "%2C");

const annotation = ({ path, message }) =>
  `::error file=${escapeProperty(path)}::${escapeData(message)}`;

async function main() {
  const diffText = readFileSync(0, "utf8");
  const changes = parseChanges(diffText);

  try {
    // Every real pull request changes something, so an empty diff means git diff failed or read nothing.
    if (changes.length === 0) throw new Error("the diff is empty, so there is nothing to check; re-run the check.");

    const problems = await checkPullRequest(diffText, {
      fromFork: process.env.FROM_FORK === "true",
      root: process.cwd(),
      isPublished: isPublishedOnCrates,
    });

    if (problems.length > 0) {
      console.log(problems.map(annotation).join("\n"));
      process.exit(1);
    }

    console.log(`${addedRuns(changes).length} runs pass`);
  } catch (error) {
    console.log(`::error::${escapeData(error.message)}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
