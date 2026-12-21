# Workloads

The programs behind runs whose command names them, pinned so a run on another GPU runs the same thing.

## Training

Python 3.12 with `torch==2.14.1+cu130`, `torchvision==0.29.1+cu130` and `numpy==2.5.2`, from `https://download.pytorch.org/whl/cu130`. On a Mac, `torch==2.14.1` and `torchvision==0.29.1` from PyPI, on MPS. From this folder:

- `diescope run --report out -- python train_cnn.py 30`
- `diescope run --report out -- python train_transformer.py 30`

## Inference

`llama-bench` from llama.cpp 0.5.0 (commit `7fe450e19305b828c199d602c23a8337aaa1f03b`), built with `-DGGML_CUDA=ON`. The model is `Qwen2.5-7B-Instruct-Q4_K_M.gguf` from `bartowski/Qwen2.5-7B-Instruct-GGUF` at revision `8911e8a47f92bac19d6f5c64a2e2095bd2f7d031`, SHA-256 `65b8fcd92af6b4fefa935c625d1ac27ea29dcb6ee14589c55a8f115ceaaa1423`.

- Prompt processing: `diescope run --report out -- llama-bench -m Qwen2.5-7B-Instruct-Q4_K_M.gguf -ngl 99 -sm none -p 512 -n 0 -r 185`
- Generation: `diescope run --report out -- llama-bench -m Qwen2.5-7B-Instruct-Q4_K_M.gguf -ngl 99 -sm none -p 0 -n 128 -r 18`

`-sm none` keeps the model on one GPU when there are several.
