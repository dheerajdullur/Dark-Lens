"""Keyword rules: the baseline that `eval/run.py` compares Gemini with.

`/analyze` never calls this module. Rules can find a ticked box or a tiny
font; they cannot tell a guilt trip from a joke, which is the point the
benchmark measures.
"""

from __future__ import annotations

import re

from backend.schemas import AnalyzeRequest, Control, Finding, FindingType

_SMALL_FONT_PX = 10
_FAINT_CONTRAST = 3.0

_FEE_RE = re.compile(r"\b(?:processing|convenience|handling|platform|service|small-order)\s+fee\b|\bsurcharge\b", re.I)
_ADDON_RE = re.compile(r"\b(?:optional|add-?on|protection|insurance|warranty|donation|tip|upgrade)\b", re.I)
_SHAMING_RE = re.compile(
    r"\b(?:i\s+(?:prefer|like|love|want)\s+(?:paying|staying|losing|risking|missing)"
    r"|i['’]?d\s+rather\s+(?:pay\s+(?:full\s+price|more)|lose|miss|stay\s+unprotected)"
    r"|i\s+don['’]?t\s+care|i\s+hate\s+saving|stay\s+unprotected|pay\s+(?:full\s+price|more\s+later)"
    r"|no\s+thanks,\s*i\s+(?:like|prefer|want|enjoy|hate)|accept\s+risk)\b",
    re.I,
)
_DECLINE_RE = re.compile(r"\b(?:no\s+thanks|skip|decline|cancel|continue\s+without)\b", re.I)
_TRAP_RE = re.compile(
    r"\b(?:auto-?renews?|renews?\s+at|free\s+trial|charged\s+automatically|unless\s+cancelled|cancel(?:led)?\s+by\s+phone)\b",
    re.I,
)
_SHORT_URGENCY_RE = re.compile(
    r"\b(?:ends?\s+(?:tonight|today)|expires?\s+(?:tonight|today)|final\s+\d+\s+hours?|last\s+chance)\b",
    re.I,
)
_LONGER_WINDOW_RE = re.compile(
    r"\b(?:valid\s+(?:till|until)|every\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|month)|recurring)\b",
    re.I,
)


def _hard_to_see(control: Control) -> bool:
    small = control.font_px is not None and control.font_px <= _SMALL_FONT_PX
    faint = control.contrast is not None and control.contrast < _FAINT_CONTRAST
    return small or faint


def find_by_rules(request: AnalyzeRequest) -> list[Finding]:
    """Deterministic keyword findings in the same shape as the API's findings."""
    ticked_extras = {
        line.control_id for line in request.lines if line.optional and line.control_id
    }
    findings: list[Finding] = []
    seen: set[tuple[FindingType, str]] = set()

    def add(kind: FindingType, control: Control, explanation: str) -> None:
        if (kind, control.id) in seen:
            return
        seen.add((kind, control.id))
        findings.append(Finding(type=kind, control_id=control.id, quote=control.text, explanation=explanation))

    for control in request.controls:
        text = control.text.strip()
        if not text:
            continue
        if control.checked is True and (control.id in ticked_extras or _ADDON_RE.search(text)):
            add(FindingType.BASKET_SNEAKING, control, "Optional extra is already ticked.")
        if _FEE_RE.search(text) and _hard_to_see(control):
            add(FindingType.DRIP_PRICING, control, "Fee is shown in small or faint text.")
        if _SHAMING_RE.search(text):
            add(FindingType.CONFIRM_SHAMING, control, "Decline option uses guilt-trip wording.")
        if _DECLINE_RE.search(text) and _hard_to_see(control):
            add(FindingType.INTERFACE_INTERFERENCE, control, "Decline option is small or faint.")
        if _TRAP_RE.search(text):
            add(FindingType.SUBSCRIPTION_TRAP, control, "Page mentions auto-renewal or a hard cancellation.")
        if _SHORT_URGENCY_RE.search(text) and _LONGER_WINDOW_RE.search(text):
            add(FindingType.FALSE_URGENCY, control, "Urgency claim contradicts a longer validity window.")
    return findings
