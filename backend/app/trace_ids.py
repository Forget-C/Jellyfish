"""SDK-independent allowlist for business identifiers in development traces."""

import re

REQUEST_UUID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")


def safe_id(value):
    """Allow compact or hyphenated lower-case UUIDs, never caller-defined labels."""
    return isinstance(value, str) and bool(REQUEST_UUID.fullmatch(value) or re.fullmatch("[a-f0-9]{32}", value))
