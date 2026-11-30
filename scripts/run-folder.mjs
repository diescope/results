import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { constants } from "node:os";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";

const NUMBER = /^-?\d+(\.\d+)?$/;
const SAMPLES = ["samples.csv", "samples.csv.gz"];
const WANTED = ["report.json", "gpu_util.csv", "chart.csv"];
const ALLOWED = new Set([...WANTED, ...SAMPLES]);

const HEADERS = {
  "chart.csv": "t_start_s,t_end_s,gpu_util_pct,die_util_pct",
  "gpu_util.csv": "t_start_s,t_end_s,gpu_util_pct,source",
  "samples.csv": "t_start_s,t_end_s,die_util_pct",
};

// Rules that name nothing private; the private ones stay in the site's check.
const PUBLIC_DETAIL = [
  [/\/home\/[a-z]/i, "a home directory path"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i, "a UUID"],
  [/(?:\b(?:issue|issues|PR|pull)\s*#?\d+\b(?!\.\d))|(?:(?:^|[\s(])#\d{1,4}\b)|github\.com\/diescope\/diescope\/(?:issues|pull)\/\d/i, "an issue or PR number"],
  [/\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b(?!\.\d)/, "an IP address"],
];

const problem = (path, rule, message) => ({ path, rule, message });

export const address = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 12);

export function versionAtLeast(version, floor) {
  const parse = (v) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split(".").map(Number) : null);
  const have = typeof version === "string" ? parse(version) : null;
  const want = parse(floor);

  if (!have) return false;

  const differing = have.findIndex((n, i) => n !== want[i]);

  return differing === -1 || have[differing] > want[differing];
}

function csvError(name, text, header, prefix) {
  if (text.includes("\r")) return `${name} has Windows line endings; save it with Unix (LF) line endings.`;

  const lines = text.split("\n");
  const [head, ...rows] = lines.at(-1) === "" ? lines.slice(0, -1) : lines;
  const columns = head?.split(",") ?? [];
  const found = prefix ? columns.slice(0, header.split(",").length).join(",") : head;

  if (found !== header) {
    return `${name}'s ${prefix ? "first three columns are" : "header is"} "${found}"; ${prefix ? "they" : "it"} must be "${header}".`;
  }

  for (const [i, row] of rows.entries()) {
    const cells = row.split(",");

    if (cells.length !== columns.length) {
      return `${name} row ${i + 2} has ${cells.length} columns, the header has ${columns.length}.`;
    }

    const bad = cells.findIndex((c, j) => columns[j] !== "source" && c !== "" && !NUMBER.test(c));
    if (bad !== -1) return `${name} row ${i + 2}, column ${columns[bad]}: "${cells[bad]}" is not a number.`;
  }

  return null;
}

function csvText(path) {
  const bytes = readFileSync(path);

  if (!path.endsWith(".gz")) return { text: bytes.toString("utf8") };

  try {
    return { text: gunzipSync(bytes).toString("utf8") };
  } catch {
    return { error: "samples.csv.gz isn't gzip; compress samples.csv with gzip or submit it uncompressed." };
  }
}

function fileProblems(rel, entries) {
  const names = entries.map((e) => e.name);
  const samples = SAMPLES.filter((s) => names.includes(s));

  return [
    ...WANTED.filter((n) => !names.includes(n)).map((n) => problem(`${rel}/${n}`, 2, `${n} is missing; every run folder needs it.`)),
    ...(samples.length === 0 ? [problem(rel, 2, "samples.csv (or samples.csv.gz) is missing; every run folder needs one.")] : []),
    ...(samples.length === 2 ? [problem(rel, 2, "has both samples.csv and samples.csv.gz; keep only one.")] : []),
    ...entries
      .filter((e) => !ALLOWED.has(e.name) || !e.isFile())
      .map((e) => problem(`${rel}/${e.name}`, 2, e.isDirectory()
        ? `${e.name} is a folder, and a run folder holds only files. If it holds the run's files, move them up into ${rel}/; otherwise delete it.`
        : `${e.name} doesn't belong in a run folder; remove it.`)),
  ];
}

const csvProblems = (dir, rel, entries) =>
  entries
    .filter((e) => e.isFile() && ALLOWED.has(e.name))
    .map((e) => ({ name: e.name, header: HEADERS[e.name.replace(/\.gz$/, "")] }))
    .filter(({ header }) => header)
    .flatMap(({ name, header }) => {
      const { text, error } = csvText(join(dir, name));
      const reason = error ?? csvError(name, text, header, name.startsWith("samples"));

      return reason ? [problem(`${rel}/${name}`, 2, reason)] : [];
    });

const megabytes = (bytes) => `${Math.round((bytes / 1048576) * 10) / 10} MB`;

function sizeProblems(dir, rel, entries, maxBytes) {
  return entries
    .map((e) => ({ e, size: e.isFile() ? statSync(join(dir, e.name)).size : 0 }))
    .filter(({ size }) => size > maxBytes)
    .map(({ e, size }) =>
      problem(
        `${rel}/${e.name}`,
        5,
        `${e.name} is ${megabytes(size)}; the limit is ${megabytes(maxBytes)}.${e.name === "samples.csv" ? ` Run \`gzip ${rel}/samples.csv\` (it replaces the file with samples.csv.gz).` : ""}`,
      ),
    );
}

const signalNames = new Map(Object.entries(constants.signals).map(([name, n]) => [n, name]));
const show = (v) => (typeof v === "string" ? v : JSON.stringify(v));
const signalLabel = (n) => `${signalNames.get(n) ?? "signal"} (${show(n)})`;
const commandLabel = (c) => `\`${Array.isArray(c) && c.every((a) => typeof a === "string") ? c.join(" ") : show(c)}\``;
const isSet = (v) => v !== null && v !== undefined;

function exitFaults({ command, killed_by_signal: killed, stopped_by_signal: stopped, exit_code: code } = {}) {
  const signaled = isSet(killed) || isSet(stopped);

  return [
    ...(killed === null ? [] : [`${commandLabel(command)} was killed by ${signalLabel(killed)}; run it again so the command ends on its own.`]),
    ...(stopped === null ? [] : [`diescope's run of ${commandLabel(command)} was stopped by ${signalLabel(stopped)} before the command finished; run it again and let it finish.`]),
    ...(code === 0 || signaled
      ? []
      : [`${commandLabel(command)} exited with code ${show(code)}; make the command exit 0, then run \`diescope run --report\` again.`]),
  ];
}

async function reportProblems(text, path, { isPublished, floor }) {
  let report;

  try {
    report = JSON.parse(text);
  } catch {
    return [problem(path, 4, "report.json isn't valid JSON.")];
  }

  const version = report?.diescope?.version;
  const versionProblem = !versionAtLeast(version, floor)
    ? `diescope version ${JSON.stringify(version)} is below ${floor}; run \`cargo install diescope\` to get the latest release, then record the run again with \`diescope run --report\`.`
    : (await isPublished(version)) ? null : `diescope ${version} isn't published on crates.io; run with a released version.`;

  return [
    ...(report?.schema === 1 ? [] : [`report.json ${report?.schema === undefined ? "has no schema" : `has schema ${JSON.stringify(report.schema)}`}; only schema 1 is accepted. Don't edit the number, since the folder name is the file's hash and it must be as diescope wrote it: record the run again with \`diescope run --report\` from a diescope that writes schema 1.`]),
    ...(versionProblem ? [versionProblem] : []),
    ...exitFaults(report ?? {}),
  ].map((m) => problem(path, 4, m));
}

const publicDetailProblems = (text, path) =>
  PUBLIC_DETAIL.filter(([re]) => re.test(text)).map(([, what]) =>
    problem(path, 6, `report.json contains ${what}; remove it before submitting.`),
  );

export async function runProblems(dir, { isPublished, floor = "0.5.0", maxBytes = 52428800 }) {
  const rel = `runs/${basename(dir)}`;
  const entries = readdirSync(dir, { withFileTypes: true });
  const reportPath = `${rel}/report.json`;
  const reportBytes = entries.some((e) => e.name === "report.json" && e.isFile())
    ? readFileSync(join(dir, "report.json"))
    : null;

  const right = reportBytes && address(reportBytes);
  const reportText = reportBytes?.toString("utf8");
  const reportRules = reportBytes
    ? [
        ...(right === basename(dir) ? [] : [problem(rel, 3, `the folder name isn't the address of report.json; rename it to runs/${right}.`)]),
        ...(await reportProblems(reportText, reportPath, { isPublished, floor })),
        ...publicDetailProblems(reportText, reportPath),
      ]
    : [];

  return [
    ...fileProblems(rel, entries),
    ...csvProblems(dir, rel, entries),
    ...reportRules,
    ...sizeProblems(dir, rel, entries, maxBytes),
  ];
}
