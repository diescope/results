# diescope results

Measurement runs from [diescope](https://crates.io/crates/diescope). Each pull request adds one or more runs.

To run a published workload on your own GPU, [workloads/](workloads/) has its program and pins.

## Submit a run

1. Run `diescope run --report out -- <command>`.
2. Fork this repo and copy `out` to `runs/<address>/`. A run's address is the first 12 hex digits of its `report.json`'s SHA-256: `sha256sum out/report.json | cut -c1-12`.
3. Open a pull request. If the folder's name isn't the address, the check names the right one.

The check refuses a `report.json` whose fields aren't as diescope writes them, so record runs again rather than edit the file.

A run re-recorded after a failure lands in a new folder, because its `report.json`, and so its name, changes. Delete the old folder from the pull request.

## What a run needs

- diescope 0.5.0 or later, published on crates.io.
- A command that exited 0 on its own.
- A command that ran long enough for the chip counters to sample. If the run's notes say the counters stopped, fix that first.
- The four files exactly as `run` wrote them: `report.json`, `samples.csv`, `gpu_util.csv` and `chart.csv`.

A `samples.csv` over 50 MB goes in gzipped: `gzip runs/<address>/samples.csv`.

## What becomes public

Everything in the run: the command (folders already cut to `…/`), the GPU and its driver. Read the command before you submit.

## Review

A maintainer reviews and merges. A merged run never changes. To have one removed, open an issue.
