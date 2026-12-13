"""
Training curves as a web page: reads <run>/log.jsonl (one line per epoch) and, if it exists,
<run>/steps.jsonl (one line per 100 batches), and writes <run>/curves.html.
Plain Python + SVG, nothing to install. Safe to run while training is running (it only reads).

Run from the gomoku folder (venv active):
    python -m cnn.plot_log                         data/checkpoints/run1
    python -m cnn.plot_log --run data/checkpoints/subset10k
    python -m cnn.plot_log --watch 60              rewrite the page every 60 s (Ctrl + C stops)
Open curves.html in a browser; it reloads itself every 60 s, so with --watch it stays current.
Hover over a point to see its exact value.
"""
import argparse
import html
import json
import math
import time
from pathlib import Path

W, H = 480, 250                                  # size of one chart
LEFT, RIGHT, TOP, BOTTOM = 52, 96, 16, 34         # margins; RIGHT leaves room for end labels
BLUE, ORANGE = "var(--series-1)", "var(--series-2)"


def read_jsonl(path: Path) -> list[dict]:
    if not path.exists():
        return []
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            rows.append(json.loads(line))
        except json.JSONDecodeError:   # a line being written right now
            pass
    return rows


def nice_ticks(lo: float, hi: float, count: int = 4) -> list[float]:
    """About `count` round numbers covering [lo, hi]."""
    if hi <= lo:
        hi = lo + 1
    raw = (hi - lo) / count
    step = 10 ** math.floor(math.log10(raw))
    for m in (1, 2, 2.5, 5, 10):
        if raw <= m * step:
            step *= m
            break
    first = math.floor(lo / step)
    last = math.ceil(hi / step)          # the top tick is >= hi, so no point is above the plot
    return [round(i * step, 10) for i in range(first, last + 1)]


def chart(title: str, note: str, series: list[tuple], fmt: str, x_max: float, x_name: str,
          markers: bool = True) -> str:
    """
    One line chart as SVG. series: [(name, color, xs, ys)], all on the same y axis.
    fmt: how values are written, e.g. "{:.3f}" or "{:.1%}".
    """
    points = [(x, y) for _, _, xs, ys in series for x, y in zip(xs, ys) if y is not None]
    if not points:
        return ""
    ys_all = [y for _, y in points]
    ticks = nice_ticks(min(ys_all), max(ys_all))
    y_lo, y_hi = ticks[0], ticks[-1]
    if y_hi == y_lo:
        y_hi = y_lo + 1
    x_hi = max(x_max, 1)

    def sx(x):
        return LEFT + (W - LEFT - RIGHT) * x / x_hi

    def sy(y):
        return TOP + (H - TOP - BOTTOM) * (1 - (y - y_lo) / (y_hi - y_lo))

    out = [f'<figure class="chart"><figcaption><b>{html.escape(title)}</b>'
           f'<span>{html.escape(note)}</span></figcaption>']
    if len(series) > 1:
        out.append('<div class="legend">' + "".join(
            f'<span><i style="background:{c}"></i>{html.escape(n)}</span>' for n, c, _, _ in series) + "</div>")
    out.append(f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="{html.escape(title)}">')
    for t in ticks:                                                   # grid + y labels
        out.append(f'<line class="grid" x1="{LEFT}" x2="{W - RIGHT}" y1="{sy(t):.1f}" y2="{sy(t):.1f}"/>'
                   f'<text class="axis" x="{LEFT - 6}" y="{sy(t) + 4:.1f}" text-anchor="end">{fmt.format(t)}</text>')
    x_step = max(1, math.ceil(x_hi / 10))
    for e in range(0, int(x_hi) + 1, x_step):                         # x labels
        out.append(f'<text class="axis" x="{sx(e):.1f}" y="{H - BOTTOM + 16}" text-anchor="middle">{e}</text>')
    out.append(f'<text class="axis" x="{(LEFT + W - RIGHT) / 2:.0f}" y="{H - 4}" text-anchor="middle">'
               f'{html.escape(x_name)}</text>')

    ends = []                                                          # [y, x, text] of the end labels
    for name, color, xs, ys in series:
        pts = [(x, y) for x, y in zip(xs, ys) if y is not None]
        if len(pts) > 1:
            path = " ".join(f"{'M' if i == 0 else 'L'}{sx(x):.1f},{sy(y):.1f}" for i, (x, y) in enumerate(pts))
            out.append(f'<path d="{path}" fill="none" stroke="{color}" stroke-width="2" '
                       f'stroke-linejoin="round" stroke-linecap="round"/>')
        for x, y in pts:
            tip = f"{name}, {x_name} {x:g}: {fmt.format(y)}"
            if markers:
                out.append(f'<circle cx="{sx(x):.1f}" cy="{sy(y):.1f}" r="4" fill="{color}" '
                           f'stroke="var(--surface-1)" stroke-width="2"/>')
            out.append(f'<circle class="hit" cx="{sx(x):.1f}" cy="{sy(y):.1f}" r="9">'
                       f'<title>{html.escape(tip)}</title></circle>')
        lx, ly = pts[-1]                                               # direct label at the end
        ends.append([sy(ly) + 4, sx(lx) + 8, f"{name} {fmt.format(ly)}"])
    ends.sort()
    for i in range(1, len(ends)):                                      # push overlapping labels apart
        ends[i][0] = max(ends[i][0], ends[i - 1][0] + 13)
    for y, x, text in ends:
        out.append(f'<text class="end" x="{x:.1f}" y="{y:.1f}">{html.escape(text)}</text>')
    out.append("</svg></figure>")
    return "".join(out)


def page(run: Path, epochs: list[dict], steps: list[dict], refresh: int) -> str:
    ep = [r["epoch"] + 1 for r in epochs]          # point at the END of each epoch
    x_max = max(ep + [s["progress"] for s in steps] + [1])

    def col(key):
        return [r.get(key) for r in epochs]

    charts = []
    if steps:
        charts.append(chart("Train loss, every 100 batches", "mean of each 100 batches (not since the epoch began)",
                            [("policy", BLUE, [s["progress"] for s in steps], [s["policy"] for s in steps]),
                             ("value", ORANGE, [s["progress"] for s in steps], [s["value"] for s in steps])],
                            "{:.2f}", x_max, "epochs", markers=False))
    charts += [
        chart("Policy loss", "watch val go down; train is higher because of label smoothing",
              [("val", BLUE, ep, col("val_policy_loss")), ("train", ORANGE, ep, col("train_policy"))],
              "{:.2f}", x_max, "epochs"),
        chart("Value loss (MSE)", "lower is better",
              [("val", BLUE, ep, col("val_value_loss")), ("train", ORANGE, ep, col("train_value"))],
              "{:.3f}", x_max, "epochs"),
        chart("Top-1 accuracy (val)", "network's first choice = the move played",
              [("all", BLUE, ep, col("val_top1")), ("Elo ≥ 2200", ORANGE, ep, col("val_strong_top1"))],
              "{:.1%}", x_max, "epochs"),
        chart("Top-3 accuracy (val)", "move played is among the top 3",
              [("all", BLUE, ep, col("val_top3")), ("Elo ≥ 2200", ORANGE, ep, col("val_strong_top3"))],
              "{:.1%}", x_max, "epochs"),
        chart("Value sign accuracy (val)", "predicts the right winner",
              [("val", BLUE, ep, col("val_value_sign"))], "{:.1%}", x_max, "epochs"),
    ]
    best = min(epochs, key=lambda r: r["val_policy_loss"])["epoch"] if epochs else None
    head = ("<tr><th>epoch</th><th>val policy</th><th>val value</th><th>top-1</th><th>top-3</th>"
            "<th>strong top-1</th><th>strong top-3</th><th>sign</th><th>train policy</th><th>minutes</th></tr>")
    body = "".join(
        f"<tr{' class=best' if r['epoch'] == best else ''}><td>{r['epoch']}</td><td>{r['val_policy_loss']:.3f}</td>"
        f"<td>{r['val_value_loss']:.3f}</td><td>{r['val_top1']:.1%}</td><td>{r['val_top3']:.1%}</td>"
        f"<td>{r['val_strong_top1']:.1%}</td><td>{r['val_strong_top3']:.1%}</td><td>{r['val_value_sign']:.1%}</td>"
        f"<td>{r['train_policy']:.3f}</td><td>{r['train_s'] / 60:.1f}</td></tr>" for r in epochs)
    status = (f"{len(epochs)} epochs done" + (f", best = epoch {best}" if best is not None else "")
              + f" · updated {time.strftime('%H:%M:%S')}")
    return f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta http-equiv="refresh" content="{refresh}">
<title>Training curves · {html.escape(run.name)}</title>
<style>
.viz-root {{ color-scheme: light; --surface-1:#ffffff; --text-primary:#191919; --text-secondary:#666666;
  --grid:#e6e6e6; --series-1:#257de0; --series-2:#f47230; --best:#eef5fd; }}
@media (prefers-color-scheme: dark) {{ .viz-root {{ color-scheme: dark; --surface-1:#191919; --text-primary:#efefef;
  --text-secondary:#9c9c9c; --grid:#333333; --series-1:#338ced; --series-2:#e76624; --best:#1d2a3a; }} }}
body {{ margin:0; }}
.viz-root {{ background:var(--surface-1); color:var(--text-primary); font:14px system-ui, sans-serif;
  padding:20px; min-height:100vh; box-sizing:border-box; }}
h1 {{ font-size:18px; margin:0 0 4px; }} .status {{ color:var(--text-secondary); margin-bottom:16px; }}
.grid-wrap {{ display:grid; grid-template-columns:repeat(auto-fill, minmax(440px, 1fr)); gap:20px; }}
.chart {{ margin:0; }} figcaption b {{ display:block; }} figcaption span {{ color:var(--text-secondary); font-size:12px; }}
.legend {{ display:flex; gap:14px; font-size:12px; color:var(--text-secondary); margin:6px 0 2px; }}
.legend i {{ display:inline-block; width:10px; height:10px; border-radius:2px; margin-right:5px; }}
svg {{ width:100%; height:auto; overflow:visible; }}
.grid {{ stroke:var(--grid); stroke-width:1; }}
.axis {{ fill:var(--text-secondary); font-size:11px; }} .end {{ fill:var(--text-primary); font-size:11px; }}
.hit {{ fill:transparent; }} .hit:hover {{ fill:var(--grid); fill-opacity:.6; }}
table {{ border-collapse:collapse; margin-top:24px; font-variant-numeric:tabular-nums; }}
th, td {{ padding:4px 10px; text-align:right; border-bottom:1px solid var(--grid); }}
th {{ color:var(--text-secondary); font-weight:500; }} tr.best td {{ background:var(--best); font-weight:600; }}
</style></head>
<body><div class="viz-root">
<h1>Training curves · {html.escape(str(run))}</h1>
<div class="status">{status} · page reloads every {refresh} s</div>
<div class="grid-wrap">{''.join(charts) or '<p>No finished epoch yet.</p>'}</div>
<table><thead>{head}</thead><tbody>{body}</tbody></table>
</div></body></html>
"""


def write(run: Path, refresh: int) -> Path:
    out = run / "curves.html"
    out.write_text(page(run, read_jsonl(run / "log.jsonl"), read_jsonl(run / "steps.jsonl"), refresh),
                   encoding="utf-8")
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Training curves -> <run>/curves.html")
    parser.add_argument("--run", type=Path, default=Path("data/checkpoints/run1"))
    parser.add_argument("--watch", type=int, default=0, help="rewrite every N seconds (0 = once)")
    args = parser.parse_args()
    refresh = args.watch or 60
    out = write(args.run, refresh)
    print(f"wrote {out.resolve()}")
    while args.watch:
        time.sleep(args.watch)
        write(args.run, refresh)


if __name__ == "__main__":
    main()
