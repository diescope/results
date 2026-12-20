"""A GPT-2-small-shaped decoder trained on random tokens, for SECONDS seconds.

Usage: python train_transformer.py SECONDS

12 layers, width 768, 12 heads, vocabulary 50257, sequence 1024, batch 4: 124M parameters
with the output layer tied to the embedding. bf16 autocast, AdamW. Tokens and initial
weights are random, so nothing is downloaded.
"""

import sys
import time

import torch
from torch import nn

seconds = float(sys.argv[1])
torch.manual_seed(0)
dev = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"

VOCAB, WIDTH, HEADS, LAYERS, SEQ, BATCH = 50257, 768, 12, 12, 1024, 4


class Decoder(nn.Module):
    def __init__(self):
        super().__init__()
        self.tokens = nn.Embedding(VOCAB, WIDTH)
        self.positions = nn.Embedding(SEQ, WIDTH)
        layer = nn.TransformerEncoderLayer(
            WIDTH,
            HEADS,
            dim_feedforward=4 * WIDTH,
            dropout=0.0,
            activation="gelu",
            batch_first=True,
            norm_first=True,
        )
        self.layers = nn.TransformerEncoder(layer, LAYERS, enable_nested_tensor=False)
        self.norm = nn.LayerNorm(WIDTH)
        self.out = nn.Linear(WIDTH, VOCAB, bias=False)
        self.out.weight = self.tokens.weight
        self.register_buffer(
            "mask", nn.Transformer.generate_square_subsequent_mask(SEQ), persistent=False
        )

    def forward(self, x):
        pos = torch.arange(x.shape[1], device=x.device)
        h = self.tokens(x) + self.positions(pos)
        h = self.layers(h, mask=self.mask, is_causal=True)
        return self.out(self.norm(h))


model = Decoder().to(dev)
opt = torch.optim.AdamW(model.parameters(), lr=3e-4)
x = torch.randint(0, VOCAB, (BATCH, SEQ), device=dev)
y = torch.randint(0, VOCAB, (BATCH, SEQ), device=dev)


def step():
    with torch.autocast(dev, dtype=torch.bfloat16):
        logits = model(x)
        loss = nn.functional.cross_entropy(logits.view(-1, VOCAB), y.view(-1))
    opt.zero_grad(set_to_none=True)
    loss.backward()
    opt.step()


t0 = time.monotonic()
while time.monotonic() - t0 < seconds:
    step()
getattr(torch, dev).synchronize()
