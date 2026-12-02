/**
 * A simulation result as CADx writes one: the picture, `<name>.cfd.glb` (a field result, `fieldResult.js`), and its
 * numbers beside it, `<name>.cfd.json` (generator "CADx simulation result": the conditions it was run at, the verdict's
 * headline, the part it was run on). A folder of them is a run's results, which the Model tab lists
 * (`CfdResultsSection.jsx`), one row a result. Pure: the names, the reading, the rows' words and their order.
 */

export const CFD_RESULT_GLB = ".cfd.glb";
export const CFD_RESULT_JSON = ".cfd.json";
export const CFD_GENERATOR = "CADx simulation result";

const plainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const baseName = (path) => String(path || "").split(/[\\/]/).pop() || "";

/** Whether a file is a simulation result's picture, by its name. */
export const isCfdResult = (path) => baseName(path).endsWith(CFD_RESULT_GLB) && baseName(path).length > CFD_RESULT_GLB.length;
/** A result's name: its picture's, less `.cfd.glb`. */
export const cfdStem = (path) => baseName(path).slice(0, -CFD_RESULT_GLB.length);
/** The name of a result's numbers, beside its picture. */
export const cfdNumbersName = (path) => `${cfdStem(path)}${CFD_RESULT_JSON}`;
/** The folder a file is in, its separators forward slashes. */
export const cfdFolder = (path) => String(path || "").replace(/\\/g, "/").replace(/\/[^/]*$/, "");
/** Whether two files are results of one run, two pictures in one folder: a view of either shows the other in place. */
export const cfdSiblings = (from, to) => isCfdResult(from) && isCfdResult(to) && cfdFolder(from) === cfdFolder(to);

/**
 * A result's numbers, from its `.cfd.json`, or null where it is not one (another generator, not an object):
 * `conditions` (each `{ name, value, units }`, in the order the file lists them; a value is a number or words),
 * `headline` (the verdict's, "" for none) and `document` (the part it was run on, as the file names it; "" for none).
 */
export function readCfdNumbers(json) {
  if (!plainObject(json) || json.generator !== CFD_GENERATOR) return null;
  const listed = Array.isArray(json.measurements?.conditions) ? json.measurements.conditions : [];
  const conditions = listed.filter((entry) => plainObject(entry) && (Number.isFinite(entry.value) || (typeof entry.value === "string" && entry.value)))
    .map((entry) => ({ name: String(entry.name ?? ""), value: entry.value, units: typeof entry.units === "string" ? entry.units : "" }));
  return {
    conditions,
    headline: typeof json.verdict?.headline === "string" ? json.verdict.headline : "",
    document: typeof json.document === "string" ? json.document : "",
  };
}

// A number as the viewer writes one: as the file has it, its minus the real one.
const valueText = (value) => (typeof value === "number" ? String(value).replace(/^-/, "−") : value);

/** A result's row's first line: its conditions, "30 m/s · 4 deg", or, with none, its name. */
export function cfdRowTitle(numbers, stem) {
  const words = (numbers?.conditions || []).map(({ value, units }) => (units ? `${valueText(value)} ${units}` : valueText(value)));
  return words.length ? words.join(" · ") : stem;
}

/** The part a result was run on, by name ("blended_wing_drone.step"); "" for none. */
export const cfdPartName = (numbers) => baseName(numbers?.document);

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const compareValue = (left, right) => (typeof left === "number" && typeof right === "number" ? left - right
  : typeof left === "number" ? -1 : typeof right === "number" ? 1 : collator.compare(left, right));

/**
 * The one order of a folder's results: by part (a result run on none last), then by its conditions' values, compared
 * numerically, in the order the file lists them (the first first), then by name.
 * @param {{ stem: string, numbers: ReturnType<typeof readCfdNumbers> }} left
 * @param {{ stem: string, numbers: ReturnType<typeof readCfdNumbers> }} right
 */
export function compareCfdResults(left, right) {
  const [a, b] = [left.numbers?.document || "", right.numbers?.document || ""];
  if (a !== b) return !a ? 1 : !b ? -1 : collator.compare(cfdPartName(left.numbers), cfdPartName(right.numbers)) || collator.compare(a, b);
  const [first, second] = [left.numbers?.conditions || [], right.numbers?.conditions || []];
  for (let at = 0; at < Math.min(first.length, second.length); at += 1) {
    const order = compareValue(first[at].value, second[at].value);
    if (order) return order;
  }
  return first.length - second.length || collator.compare(left.stem, right.stem);
}

/**
 * A folder's results as the Model tab lists them: in the one order (`compareCfdResults`), grouped by the part each was
 * run on (`document`; "" for none), each group `{ document, part, results }` (`part` its name). A folder of one part is
 * one group.
 * @template {{ stem: string, numbers: ReturnType<typeof readCfdNumbers> }} T
 * @param {readonly T[]} results
 * @returns {{ document: string, part: string, results: T[] }[]}
 */
export function cfdResultGroups(results) {
  const groups = [];
  for (const result of [...results].sort(compareCfdResults)) {
    const document = result.numbers?.document || "";
    const last = groups.at(-1);
    if (last && last.document === document) last.results.push(result);
    else groups.push({ document, part: cfdPartName(result.numbers), results: [result] });
  }
  return groups;
}
