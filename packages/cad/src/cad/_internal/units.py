"""The lengths a project is designed and drawn in: millimetres, centimetres, inches,
metres, kilometres and feet.

The model's own unit is always the millimetre, OCCT's. A part in another unit
multiplies each size by a name for its unit (``INCH = 25.4``, ``M = 1000``), and a
sheet in another unit divides every length it measures by the same factor. Each
unit says how many millimetres one of it is, the names a script gives it, and how
a drawing writes its numbers.

Nothing here imports the kernel.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Unit:
    """One unit a project, a part or a sheet is in.

    ``places`` is how many decimals a length prints to; ``code_places`` how many a part's code
    writes one to: six, as for the millimetre, in the inch and the foot, and in the centimetre, the
    metre and the kilometre as many more as hold them to the millionth of a millimetre too. A ``customary`` unit (the
    inch, the foot) writes its numbers as ASME Y14.5 writes the inch, with no zero
    before the point (``.250``), and its sheets come in ASME Y14.1's lettered sizes.
    ``script_names`` are the names a part's code multiplies its sizes by, upper-case:
    one of them assigned ``mm_per`` marks a part written in this unit.
    """

    name: str
    word: str
    mm_per: float
    places: int
    code_places: int
    customary: bool
    script_names: tuple[str, ...]


MM = Unit("mm", "millimeters", 1.0, 2, 6, False, ("MM",))
CM = Unit("cm", "centimeters", 10.0, 3, 7, False,
          ("CM", "CENTIMETER", "CENTIMETERS", "CENTIMETRE", "CENTIMETRES", "MM_PER_CM"))
IN = Unit("in", "inches", 25.4, 3, 6, True, ("INCH", "INCHES", "IN", "MM_PER_IN", "MM_PER_INCH"))
M = Unit("m", "meters", 1000.0, 4, 9, False, ("M", "METER", "METERS", "METRE", "METRES", "MM_PER_M"))
KM = Unit("km", "kilometers", 1_000_000.0, 7, 12, False,
          ("KM", "KILOMETER", "KILOMETERS", "KILOMETRE", "KILOMETRES", "MM_PER_KM"))
FT = Unit("ft", "feet", 304.8, 4, 6, True, ("FT", "FOOT", "FEET", "MM_PER_FT", "MM_PER_FOOT"))

_BY_NAME = {unit.name: unit for unit in (MM, CM, IN, M, KM, FT)}

#: The units' names, as a project's brief, a trace and a sheet write them.
UNITS = tuple(_BY_NAME)


def unit(name: str) -> Unit:
    """The unit ``name`` names (``"mm"``, ``"cm"``, ``"in"``, ``"m"``, ``"km"``, ``"ft"``).

    Raises:
        ValueError: ``name`` is none of :data:`UNITS`.
    """
    found = _BY_NAME.get(name)
    if found is None:
        raise ValueError(f"units={name!r}: one of {', '.join(UNITS)}")
    return found


def code_places(mm_per: float) -> int:
    """The decimals a script writes a length to in a unit ``mm_per`` millimetres long (a sketch's
    ``unit=``): the table's unit's, else the millimetre's."""
    found = next((each for each in _BY_NAME.values() if abs(mm_per - each.mm_per) < 1e-9 * each.mm_per), MM)
    return found.code_places


def scripted(name: str, value: object) -> Unit | None:
    """The unit a part's ``name = value`` names, where it names one: ``INCH = 25.4`` is the inch.

    A name alone is not enough: ``M = 2`` is a gear's module, not the metre.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    for candidate in _BY_NAME.values():
        if name.upper() in candidate.script_names and abs(float(value) - candidate.mm_per) < 1e-9 * candidate.mm_per:
            return candidate
    return None


def is_script_name(name: str) -> bool:
    """Whether ``name`` is one a part's code gives a unit, whatever its value."""
    return any(name.upper() in candidate.script_names for candidate in _BY_NAME.values())
