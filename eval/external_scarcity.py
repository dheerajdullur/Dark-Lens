"""Score local scarcity detection on independent shopping-site text. No page content is uploaded."""

import csv
import hashlib
import io
import json
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (
    "https://raw.githubusercontent.com/aruneshmathur/dark-patterns/"
    "f458f19c4814419acd691f2842d7e1123f14097c/data/final-dark-patterns/dark-patterns.csv"
)
DIGEST = "fb2877af3b7bef359abcfb415f3a477df02481300d84f5eb9762b3ca2523bc9b"
TARGETS = {"Low-stock Message", "High-demand Message"}
RUNNER = """
require('./extension/adapters/errors.js');
const { localFindings } = require('./extension/adapters/pageReader.js');
const texts = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const predictions = texts.map(text => localFindings({
  controls: [{id: 'message', text}], lines: []
}, null).some(finding => finding.type === 'stock_claim'));
process.stdout.write(JSON.stringify(predictions));
"""


def main() -> None:
    if len(sys.argv) > 1:
        data = Path(sys.argv[1]).read_bytes()
    else:
        with urllib.request.urlopen(SOURCE, timeout=30) as response:
            data = response.read()
    if hashlib.sha256(data).hexdigest() != DIGEST:
        raise ValueError("Dataset checksum mismatch")
    labels: dict[str, set[bool]] = {}
    for row in csv.DictReader(io.StringIO(data.decode("utf-8-sig"))):
        text = " ".join(row["Pattern String"].split()).casefold()
        if text:
            labels.setdefault(text, set()).add(row["Pattern Type"] in TARGETS)
    examples = {text: next(iter(tags)) for text, tags in labels.items() if len(tags) == 1}
    result = subprocess.run(
        ["node", "-e", RUNNER], cwd=ROOT, check=True, input=json.dumps(list(examples)),
        text=True, capture_output=True,
    )
    pairs = list(zip(examples.values(), json.loads(result.stdout), strict=True))
    tp, fp, fn, tn = (pairs.count(pair) for pair in [(True, True), (False, True), (True, False), (False, False)])
    print(f"Unique messages {len(pairs)}, conflicting labels excluded {len(labels) - len(pairs)}")
    print(f"TP {tp}, FP {fp}, FN {fn}, TN {tn}")
    print(f"Precision {tp / max(1, tp + fp):.1%}, recall {tp / max(1, tp + fn):.1%}")


if __name__ == "__main__":
    main()
