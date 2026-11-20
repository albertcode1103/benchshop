"""Stable natural ordering for catalog codes across business documents."""
import re


def catalog_code_key(value):
    text = str(value or "").strip().lower()
    return tuple((1, int(part)) if part.isascii() and part.isdigit() else (0, part)
                 for part in re.split(r"([0-9]+)", text) if part)
