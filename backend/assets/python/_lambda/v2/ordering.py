"""Standardreihenfolge auf Heute: Evergreens und Spontanes oben, Serien in der Mitte, Einmaliges unten."""

STEP = 1000


def group(t):
    if t.get("spontan"):
        return 0
    if t.get("long_term"):
        return 2
    return 1


def slot(today_tasks, g):
    """Ordnung für eine neue Aufgabe der Gruppe g: ans Ende ihrer Gruppe, vor die nächste."""
    lo = [t["ordnung"] for t in today_tasks if group(t) <= g and t.get("ordnung") is not None]
    hi = [t["ordnung"] for t in today_tasks if group(t) > g and t.get("ordnung") is not None]
    if not lo and not hi:
        return STEP
    if not lo:
        return min(hi) - STEP
    if not hi:
        return max(lo) + STEP
    low, high = max(lo), min(hi)
    return (low + high) / 2 if low < high else low + 1


def renumber(today_tasks):
    """Nachts: nach Gruppe sortieren, innerhalb der Gruppe die Handreihenfolge behalten."""
    ordered = sorted(today_tasks, key=lambda t: (group(t), t.get("ordnung", 0)))
    return [(t, (i + 1) * STEP) for i, t in enumerate(ordered)]
