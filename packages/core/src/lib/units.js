/**
 * The lengths a project is designed and drawn in: millimetres, centimetres, inches, metres, kilometres and feet,
 * as cadgen's `cad/_internal/units.py` sets them out.
 *
 * The model's own unit is always the millimetre. A part in another unit reads, measures and takes
 * its sizes in that unit: each says how many millimetres one of it is (`mmPer`), the word the ribbon
 * says it in, how many decimals a length shows to (`places`), and whether it is `customary` (the
 * inch, the foot), written as ASME writes the inch, with no zero before the point (".25"), and
 * holed with ANSI Inch screws.
 */

const length = (name, word, mmPer, places, customary) => Object.freeze({ name, word, mmPer, places, customary });

export const MM = length("mm", "Millimeters", 1, 2, false);
export const IN = length("in", "Inches", 25.4, 3, true);
/** Every unit, in the order a units menu lists them. */
export const LENGTH_UNITS = Object.freeze([MM, length("cm", "Centimeters", 10, 3, false), IN, length("m", "Meters", 1000, 4, false),
  length("km", "Kilometers", 1e6, 7, false), length("ft", "Feet", 304.8, 4, true)]);
const UNITS = new Map(LENGTH_UNITS.map(each => [each.name, each]));

/** The unit `name` names ("mm", "cm", "in", "m", "km", "ft"); millimetres for none, as a part reads before its units are known. */
export const unitOf = name => UNITS.get(name) ?? MM;

/** `value` to `places` decimals as a size is written: no trailing zeros, never an exponent ("0.5", "12", "0.000001"). */
export function decimals(value, places) {
  const text = value.toFixed(places).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return text === "-0" ? "0" : text;
}

/** A length in `unit`, to its places (or `places`), a customary one with no zero before the point: ".25" in, "0.25" m. */
export function sizeText(value, unit, places = unit.places) {
  const text = decimals(value, places);
  return unit.customary ? text.replace(/^(-?)0\./, "$1.") : text;
}
