"""
The network: ONE ResNet body shared by two heads.

    input  (batch, PLANES, 15, 15)        my stones, opponent's stones, last move, all ones
    body   3x3 conv -> BLOCKS residual blocks, FILTERS channels all the way
    policy 1x1 conv -> flatten -> dense -> 225 logits, occupied points pushed to -1e9
    value  1x1 conv -> flatten -> dense VALUE_FC, ReLU -> dense 1 -> tanh, in [-1, 1]

logits are raw scores; softmax(logits) gives the move probabilities.
Occupied points get -1e9 instead of -inf: softmax still gives them probability 0, but
0 * log(p) stays 0 in the loss instead of becoming NaN.
"""
import torch
from torch import nn

from cnn import config

N = config.BOARD
MASKED = -1e9


class ResBlock(nn.Module):
    """output = ReLU(x + F(x)), F = conv-BN-ReLU-conv-BN. The block only learns a correction to x."""

    def __init__(self, channels: int) -> None:
        super().__init__()
        # bias=False: BatchNorm right after a conv has its own shift, a conv bias would be redundant
        self.conv1 = nn.Conv2d(channels, channels, 3, padding=1, bias=False)
        self.bn1 = nn.BatchNorm2d(channels)
        self.conv2 = nn.Conv2d(channels, channels, 3, padding=1, bias=False)
        self.bn2 = nn.BatchNorm2d(channels)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        y = torch.relu(self.bn1(self.conv1(x)))
        y = self.bn2(self.conv2(y))
        return torch.relu(x + y)   # the skip connection


class GomokuNet(nn.Module):
    def __init__(self, filters: int = config.FILTERS, blocks: int = config.BLOCKS,
                 policy_ch: int = config.POLICY_CONV_CH, value_ch: int = config.VALUE_CONV_CH,
                 value_fc: int = config.VALUE_FC, planes: int = config.PLANES) -> None:
        super().__init__()
        # body
        self.stem = nn.Sequential(
            nn.Conv2d(planes, filters, 3, padding=1, bias=False),
            nn.BatchNorm2d(filters),
            nn.ReLU(),
        )
        self.blocks = nn.Sequential(*[ResBlock(filters) for _ in range(blocks)])
        # policy head
        self.policy_conv = nn.Sequential(
            nn.Conv2d(filters, policy_ch, 1, bias=False),
            nn.BatchNorm2d(policy_ch),
            nn.ReLU(),
        )
        self.policy_fc = nn.Linear(policy_ch * N * N, N * N)
        # value head
        self.value_conv = nn.Sequential(
            nn.Conv2d(filters, value_ch, 1, bias=False),
            nn.BatchNorm2d(value_ch),
            nn.ReLU(),
        )
        self.value_fc = nn.Sequential(
            nn.Linear(value_ch * N * N, value_fc),
            nn.ReLU(),
            nn.Linear(value_fc, 1),
            nn.Tanh(),
        )

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        """x: (batch, PLANES, 15, 15). Return (logits (batch, 225), value (batch,))."""
        features = self.blocks(self.stem(x))

        logits = self.policy_fc(self.policy_conv(features).flatten(1))
        occupied = (x[:, 0] + x[:, 1]).flatten(1) > 0     # my stone or the opponent's
        logits = logits.masked_fill(occupied, MASKED)

        value = self.value_fc(self.value_conv(features).flatten(1)).squeeze(1)
        return logits, value


def count_parameters(model: nn.Module) -> int:
    return sum(p.numel() for p in model.parameters())
