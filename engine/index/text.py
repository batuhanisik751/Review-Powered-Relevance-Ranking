"""The text that gets embedded: a profile per place, and chunks of longer text."""

from __future__ import annotations

import re
from collections.abc import Callable

from engine.ingest.merge import MergedPlace

# Wikivoyage files listings under Eat or Drink; as words, say what that means.
CATEGORY_WORDS = {"eat": "place to eat", "drink": "place to drink"}
SENTENCE_END = re.compile(r"(?<=[.!?])\s+|\n+")


def category_words(categories: list[str]) -> list[str]:
    words = (CATEGORY_WORDS.get(c, c.replace("_", " ")) for c in categories)
    return list(dict.fromkeys(w for w in words if w))


def attribute_words(attributes: dict, attributes_config: dict) -> list[str]:
    words = []
    for spec in attributes_config["attributes"]:
        if spec["key"] in attributes:
            value = attributes[spec["key"]]
            word = spec["words"].get(str(value).lower())
            if word:
                words.append(word)
    return words


def neighborhood(place: MergedPlace) -> str | None:
    """The district of a merged Wikivoyage listing ('Boston/South Boston' -> 'South Boston')."""
    for member in place.members:
        if member.source_id == "wikivoyage":
            page = member.source_place_id.split("#", 1)[0]
            if "/" in page:
                return page.rsplit("/", 1)[1]
    return None


def profile_text(place: MergedPlace, attributes_config: dict) -> str:
    """'Name. Categories. Attribute words. Address, neighborhood.' as one short text."""
    parts = [place.primary.name]
    categories = category_words(place.categories)
    if categories:
        parts.append(", ".join(categories).capitalize())
    attributes = attribute_words(place.attributes, attributes_config)
    if attributes:
        parts.append(", ".join(attributes).capitalize())
    address = place.primary.address or next((m.address for m in place.members if m.address), None)
    where = [p for p in (address, neighborhood(place)) if p]
    if where:
        parts.append(", ".join(where))
    return " ".join(p if p.endswith((".", "!", "?")) else p + "." for p in parts)


def _split_long(piece: str, count_tokens: Callable[[str], int], max_tokens: int) -> list[str]:
    """Pack words into chunks under the limit; a single word over it is cut by characters."""
    chunks: list[str] = []
    current = ""
    for word in piece.split():
        candidate = f"{current} {word}" if current else word
        if count_tokens(candidate) <= max_tokens:
            current = candidate
            continue
        if current:
            chunks.append(current)
        if count_tokens(word) <= max_tokens:
            current = word
            continue
        current = ""
        for char in word:
            if current and count_tokens(current + char) > max_tokens:
                chunks.append(current)
                current = ""
            current += char
    if current:
        chunks.append(current)
    return chunks


def chunk_text(text: str, count_tokens: Callable[[str], int], max_tokens: int) -> list[str]:
    """Split text into chunks of at most max_tokens, at sentence ends where possible.

    Nothing is dropped: the chunks hold every word of the text, in order.
    """
    chunks: list[str] = []
    current = ""
    for sentence in (s.strip() for s in SENTENCE_END.split(text)):
        if not sentence:
            continue
        candidate = f"{current} {sentence}" if current else sentence
        if count_tokens(candidate) <= max_tokens:
            current = candidate
            continue
        if current:
            chunks.append(current)
            current = ""
        if count_tokens(sentence) <= max_tokens:
            current = sentence
        else:
            pieces = _split_long(sentence, count_tokens, max_tokens)
            chunks.extend(pieces[:-1])
            current = pieces[-1]
    if current:
        chunks.append(current)
    return chunks
