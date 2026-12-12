#!/usr/bin/env python3
"""Install the isolated MT5 trading assets.

By default this installs the offline quant EA. Use ``--panel`` to install the
visual trading panel instead.
"""

from __future__ import annotations

import sys

try:
    from . import install_mt5_oneshot, install_offline_agent
except ImportError:  # direct script execution
    import install_mt5_oneshot
    import install_offline_agent


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    panel = '--panel' in args
    args = [item for item in args if item != '--panel']
    module = install_mt5_oneshot if panel else install_offline_agent
    return int(module.main(args))


if __name__ == '__main__':
    raise SystemExit(main())
