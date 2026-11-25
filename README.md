# diescope results

Measurement runs from [diescope](https://crates.io/crates/diescope). Each pull request adds one or more runs.

## Submit a run

1. Run `diescope run --report out -- <command>`.
2. Fork this repo, copy `out` to `runs/<any name>/`, and open a pull request.
3. The check tells you the folder's right name. Rename the folder and push.

A run re-recorded after a failure lands in a new folder, because its `report.json`, and so its name, changes. Delete the old folder from the pull request.

## What a run needs

- diescope 0.5.0 or later, published on crates.io.
- A command that exited 0 on its own.
- The four files exactly as `run` wrote them: `report.json`, `samples.csv`, `gpu_util.csv` and `chart.csv`.

A `samples.csv` over 50 MB goes in gzipped: `gzip runs/<name>/samples.csv`.

## What becomes public

Everything in the run: the command (folders already cut to `…/`), the GPU and its driver. Read the command before you submit.

## Review

A maintainer reviews and merges. A merged run never changes. To have one removed, open an issue.
