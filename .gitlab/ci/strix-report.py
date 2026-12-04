"""Renders Strix scan results as static HTML.

    strix-report.py run <strix output dir> <destination dir> <title>
        Renders one scan: its summary, the executive report and a page per finding, plus summary.json.
    strix-report.py site <history dir> <public dir>
        Renders the index of every scan under <history dir>/runs and copies the scans into <public dir>.

The reports quote the scanned target and the model's own text, so every value is escaped, Markdown is rendered with raw
HTML disabled, and the pages forbid scripts through their Content Security Policy.
"""

import html
import json
import os
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

from markdown_it import MarkdownIt

SEVERITIES = ["critical", "high", "medium", "low", "info"]
KEEP_RUNS = 200
markdown = MarkdownIt("commonmark", {"html": False}).enable("table")

STYLE = """
:root { color-scheme: light dark; --muted: #6b7280; --line: #d1d5db; }
body { font: 15px/1.55 system-ui, sans-serif; max-width: 1100px; margin: 2rem auto; padding: 0 1rem; }
a { color: #2563eb; }
table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
th, td { border-bottom: 1px solid var(--line); padding: .4rem .6rem; text-align: left; vertical-align: top; }
th { font-weight: 600; }
td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
pre { overflow-x: auto; padding: .8rem; border: 1px solid var(--line); border-radius: 6px; }
code { font: 13px ui-monospace, monospace; }
.muted { color: var(--muted); }
.sev { display: inline-block; min-width: 4.5rem; padding: 0 .4rem; border-radius: 4px; color: #fff; text-align: center;
  font-size: 12px; font-weight: 600; text-transform: uppercase; }
.critical { background: #7f1d1d; } .high { background: #dc2626; } .medium { background: #d97706; }
.low { background: #2563eb; } .info { background: #6b7280; } .unknown { background: #6b7280; }
.zero { color: var(--muted); }
.status-findings { color: #d97706; } .status-clean { color: #16a34a; } .status-failed { color: #dc2626; }
"""


def main():
    command = sys.argv[1]
    if command == "run":
        render_run(Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4])
        return
    if command == "site":
        render_site(Path(sys.argv[2]), Path(sys.argv[3]))
        return
    sys.exit(f"unknown command {command}")


def render_run(output, destination, title):
    run = latest_run(output)
    findings = read_findings(run)
    exit_code = read_exit_code(output)
    status = "failed" if exit_code not in (0, 2) else ("findings" if findings else "clean")
    counts = {severity: sum(1 for f in findings if f["severity"] == severity) for severity in SEVERITIES}
    summary = {
        "title": title,
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "ref": os.environ.get("CI_COMMIT_TAG") or os.environ.get("CI_COMMIT_REF_NAME", ""),
        "commit": os.environ.get("CI_COMMIT_SHORT_SHA", ""),
        "pipeline_url": os.environ.get("CI_PIPELINE_URL", ""),
        "status": status,
        "counts": counts,
        "total": len(findings),
    }

    destination.mkdir(parents=True, exist_ok=True)
    (destination / "findings").mkdir(exist_ok=True)
    for finding in findings:
        # Only an identifier that is already a safe file name is looked up, so it cannot point outside the run.
        page = run / "vulnerabilities" / f"{finding['file']}.md"
        found = finding["file"] == finding["id"] and page.is_file()
        body = markdown.render(page.read_text(encoding="utf-8")) if found else "<p>No details were written.</p>"
        write_page(
            destination / "findings" / f"{finding['file']}.html",
            finding["title"],
            f'<p><a href="../index.html">← {e(title)}</a></p>{body}',
        )

    report = run / "penetration_test_report.md" if run else None
    executive = (
        markdown.render(report.read_text(encoding="utf-8"))
        if report and report.is_file()
        else '<p class="muted">Strix wrote no executive report. The job log shows why.</p>'
    )
    rows = "".join(
        f'<tr><td>{badge(f["severity"])}</td><td><a href="findings/{f["file"]}.html">{e(f["title"])}</a></td>'
        f'<td class="muted">{e(f["target"])}</td></tr>'
        for f in findings
    )
    table = (
        f"<table><tr><th>Severity</th><th>Finding</th><th>Target</th></tr>{rows}</table>"
        if findings
        else "<p>No findings.</p>"
    )
    raw = [name for name in ["vulnerabilities.json", "vulnerabilities.csv", "findings.sarif"] if run and (run / name).is_file()]
    for name in raw:
        shutil.copy(run / name, destination / name)
    downloads = " · ".join(f'<a href="{name}">{name}</a>' for name in raw)
    write_page(
        destination / "index.html",
        title,
        f'<p><a href="../../index.html">← All scans</a></p><h1>{e(title)}</h1>'
        f"{meta(summary)}{counts_table(counts)}<h2>Findings</h2>{table}"
        f'{f"<p class=muted>Raw data: {downloads}</p>" if downloads else ""}'
        f"<h2>Executive report</h2>{executive}",
    )
    (destination / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")


def render_site(history, public):
    runs = sorted((history / "runs").glob("*/summary.json"), reverse=True) if (history / "runs").is_dir() else []
    for stale in runs[KEEP_RUNS:]:
        shutil.rmtree(stale.parent)
    runs = runs[:KEEP_RUNS]
    public.mkdir(parents=True, exist_ok=True)
    if runs:
        shutil.copytree(history / "runs", public / "runs", dirs_exist_ok=True)

    rows = ""
    for path in runs:
        summary = json.loads(path.read_text(encoding="utf-8"))
        cells = "".join(
            f'<td class="n{" zero" if not summary["counts"][s] else ""}">{summary["counts"][s]}</td>' for s in SEVERITIES
        )
        rows += (
            f'<tr><td><a href="runs/{e(path.parent.name)}/index.html">{e(summary["title"])}</a></td>'
            f'<td>{e(summary["date"])}</td><td><code>{e(summary["commit"])}</code></td>'
            f'<td class="status-{e(summary["status"])}">{e(summary["status"])}</td>{cells}</tr>'
        )
    headers = "".join(f'<th class="n">{badge(s)}</th>' for s in SEVERITIES)
    write_page(
        public / "index.html",
        "Strix security scans",
        "<h1>Strix security scans</h1>"
        '<p class="muted">AI penetration tests of OpenCode: a deep scan of every release and a standard scan of the '
        "default branch every night. Findings are the model's claims and need checking before they are acted on.</p>"
        + (
            f"<table><tr><th>Scan</th><th>Date</th><th>Commit</th><th>Result</th>{headers}</tr>{rows}</table>"
            if rows
            else "<p>No scans yet.</p>"
        ),
    )


def latest_run(output):
    runs = [path.parent for path in (output / "strix_runs").glob("*/run.json")]
    return max(runs, key=lambda path: (path / "run.json").stat().st_mtime) if runs else None


def read_findings(run):
    path = run / "vulnerabilities.json" if run else None
    if not path or not path.is_file():
        return []
    findings = [
        {
            "id": str(item.get("id", "")),
            # The identifier names the finding's Markdown file; the page name is restricted to safe characters.
            "file": re.sub(r"[^A-Za-z0-9._-]", "_", str(item.get("id", ""))) or "finding",
            "title": str(item.get("title") or "Untitled finding"),
            "severity": str(item.get("severity", "")).lower() if str(item.get("severity", "")).lower() in SEVERITIES else "unknown",
            "target": str(item.get("target") or item.get("endpoint") or ""),
        }
        for item in json.loads(path.read_text(encoding="utf-8"))
        if isinstance(item, dict)
    ]
    order = SEVERITIES + ["unknown"]
    return sorted(findings, key=lambda f: order.index(f["severity"]))


def read_exit_code(output):
    path = output / "exit-code"
    return int(path.read_text().strip()) if path.is_file() and path.read_text().strip().isdigit() else 1


def meta(summary):
    pipeline = f' · <a href="{e(summary["pipeline_url"])}">pipeline</a>' if summary["pipeline_url"].startswith("http") else ""
    return (
        f'<p class="muted">{e(summary["date"])} · {e(summary["ref"])} <code>{e(summary["commit"])}</code>{pipeline}'
        f' · result: <span class="status-{e(summary["status"])}">{e(summary["status"])}</span></p>'
    )


def counts_table(counts):
    headers = "".join(f'<th class="n">{badge(s)}</th>' for s in SEVERITIES)
    cells = "".join(f'<td class="n{" zero" if not counts[s] else ""}">{counts[s]}</td>' for s in SEVERITIES)
    return f"<table><tr>{headers}</tr><tr>{cells}</tr></table>"


def badge(severity):
    return f'<span class="sev {e(severity)}">{e(severity)}</span>'


def write_page(path, title, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "<!DOCTYPE html><html lang=en><head><meta charset=utf-8>"
        "<meta http-equiv=Content-Security-Policy content=\"default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:\">"
        '<meta name=referrer content=no-referrer><meta name=viewport content="width=device-width,initial-scale=1">'
        f"<title>{e(title)}</title><style>{STYLE}</style></head><body>{body}</body></html>",
        encoding="utf-8",
    )


def e(value):
    return html.escape(str(value), quote=True)


main()
