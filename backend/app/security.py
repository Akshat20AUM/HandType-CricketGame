import hashlib
import hmac
import re
import secrets

from app.config import settings

NICKNAME_PATTERN = re.compile(r"^[A-Za-z0-9 _]{3,16}$")


def generate_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def verify_token_hash(token: str, expected_hash: str) -> bool:
    return hmac.compare_digest(hash_token(token), expected_hash)


def load_blocklist() -> set[str]:
    path = settings.resolved_blocklist_path
    if not path.exists():
        return set()
    words: set[str] = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        word = line.strip().lower()
        if word and not word.startswith("#"):
            words.add(word)
    return words


def validate_nickname(raw_nickname: str) -> str:
    nickname = " ".join(raw_nickname.strip().split())
    if not NICKNAME_PATTERN.match(nickname):
        raise ValueError(
            "Nickname must be 3 to 16 characters using only letters, numbers, spaces, and underscores."
        )

    blocked = load_blocklist()
    normalized = nickname.lower()
    tokens = set(re.split(r"[\s_]+", normalized))
    for bad in blocked:
        if bad in tokens or (len(bad) >= 4 and bad in normalized.replace(" ", "").replace("_", "")):
            raise ValueError("Nickname contains disallowed language.")

    return nickname


def generate_default_nickname() -> str:
    suffix = secrets.token_hex(2).upper()
    return f"Player {suffix}"
