"""Administrator-configured work guidance. Labels select text; they never grant access."""
import json
import re

NEUTRAL = "General"


def label(value, limit=80):
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff<>]", " ", value)).strip()[:limit]


def industry(row, site):
    from muster_enterprise import policy
    return (label(getattr(row, "industry", "")) or label(policy.company_domain(row) or "")
            or label(getattr(site, "default_industry", "") or "") or NEUTRAL)


def function(row, site=None):
    value = label(getattr(row, "work_function", "") or "")
    if not value or value.casefold() == NEUTRAL.casefold():
        return NEUTRAL
    if site is not None and value.casefold() not in configured(site)[1]:
        return NEUTRAL
    return value


def configured(site):
    try:
        data = json.loads(getattr(site, "work_guidance", "") or "{}")
    except (TypeError, ValueError):
        return {}, {}
    if not isinstance(data, dict):
        return {}, {}
    pick = lambda key: {label(k).casefold(): v for k, v in (data.get(key) or {}).items()
                        if isinstance(k, str) and isinstance(v, str)} if isinstance(data.get(key), dict) else {}
    return pick("industries"), pick("functions")


def text(row, site):
    from muster_enterprise import evidence
    industries, functions = configured(site)
    parts = [industries.get(label(row.industry).casefold(), ""), functions.get(function(row, site).casefold(), "")]
    return " ".join(evidence.text(part, 1500) for part in parts if part)
