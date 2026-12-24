"""
Test for cnn/fast_cores.py.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import sys

from cnn import fast_cores


def test_windows_accepts_the_request():
    assert fast_cores.use_fast_cores() == (sys.platform == "win32")


def test_nothing_happens_on_other_systems(monkeypatch):
    monkeypatch.setattr(fast_cores.sys, "platform", "linux")
    assert fast_cores.use_fast_cores() is False
