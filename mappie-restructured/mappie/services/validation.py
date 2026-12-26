"""Input checks."""
from __future__ import annotations

import math


def number(n):
    return type(n) in (int, float) and abs(n) < 1e14 and math.isfinite(n)


def point(pt):
    return (type(pt) is list and len(pt) == 2 and all(map(number, pt))
            and abs(pt[0]) < 86 and abs(pt[1]) <= 180)


def coordinate(value, bound):
    return (type(value) in (int, float) and -bound <= value <= bound
            and math.isfinite(value))
