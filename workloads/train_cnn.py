"""ResNet-50 training on random data, for SECONDS seconds.

Usage: python train_cnn.py SECONDS

Batch 64, fp16 autocast, channels_last, SGD with momentum. Images, labels, and initial
weights are random, so nothing is downloaded. cuDNN picks its algorithms by timing them
(cudnn.benchmark), so the algorithms can differ from run to run.
"""

import sys
import time

import torch
import torchvision

seconds = float(sys.argv[1])
torch.manual_seed(0)
torch.backends.cudnn.benchmark = True
dev = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"

model = torchvision.models.resnet50().to(dev).to(memory_format=torch.channels_last)
opt = torch.optim.SGD(model.parameters(), lr=0.01, momentum=0.9)
scaler = torch.amp.GradScaler()
x = torch.randn(64, 3, 224, 224, device=dev).to(memory_format=torch.channels_last)
y = torch.randint(0, 1000, (64,), device=dev)


def step():
    with torch.autocast(dev, dtype=torch.float16):
        loss = torch.nn.functional.cross_entropy(model(x), y)
    opt.zero_grad(set_to_none=True)
    scaler.scale(loss).backward()
    scaler.step(opt)
    scaler.update()


t0 = time.monotonic()
while time.monotonic() - t0 < seconds:
    step()
getattr(torch, dev).synchronize()
