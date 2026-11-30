import json
from pathlib import Path
import sys

from letopisec_capture import capture_event


if __name__ == '__main__':
    root = Path(sys.argv[1]).resolve()
    payload = json.load(sys.stdin)
    print(json.dumps(capture_event(root, payload, chronicle_dir=root / '.ally-data' / 'chronicle')))
