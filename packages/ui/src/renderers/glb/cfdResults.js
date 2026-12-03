/**
 * A simulation result as CADx writes one: the picture, `<name>.cfd.glb` (a field result, `fieldResult.js`), and its
 * numbers beside it, `<name>.cfd.json` (generator "CADx simulation result": what it measured, the conditions it was run
 * at, its findings, the part it was run on). A folder of them is a study's runs, which the dock's Runs lists, one row a
 * run, the open one's numbers under them in Results (`CfdResultsSection.jsx`). Pure: the names, the reading, the rows'
 * words and their order.
 */
import { parentFolder } from "../../file-viewer/navigation/FolderExplorer.jsx";

const CFD_RESULT_GLB = ".cfd.glb";
const CFD_RESULT_JSON = ".cfd.json";
const CFD_GENERATOR = "CADx simulation result";

const plainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const baseName = (path) => String(path || "").split(/[\\/]/).pop() || "";

/** Whether a file is a simulation result's picture, by its name. */
export const isCfdResult = (path) => baseName(path).endsWith(CFD_RESULT_GLB) && baseName(path).length > CFD_RESULT_GLB.length;
/** A result's name: its picture's, less `.cfd.glb`. */
export const cfdStem = (path) => baseName(path).slice(0, -CFD_RESULT_GLB.length);
/** The name of a result's numbers, beside its picture. */
export const cfdNumbersName = (path) => `${cfdStem(path)}${CFD_RESULT_JSON}`;
/** Whether two files are results of one run, two pictures in one folder: a view of either shows the other in place. */
export const cfdSiblings = (from, to) => isCfdResult(from) && isCfdResult(to) && parentFolder(from) === parentFolder(to);

// What the file lists of a kind (its outputs, its conditions), each `{ name, value, units }` in its order; one with no
// value to show is left out.
const measured = (listed) => (Array.isArray(listed) ? listed : [])
  .filter((entry) => plainObject(entry) && (Number.isFinite(entry.value) || (typeof entry.value === "string" && entry.value)))
  .map((entry) => ({ name: String(entry.name ?? ""), value: entry.value, units: typeof entry.units === "string" ? entry.units : "" }));

/**
 * A result's numbers, from its `.cfd.json`, or null where it is not one (another generator, not an object):
 * `outputs` and `conditions` (each `{ name, value, units }`, in the order the file lists them; a value is a number or
 * words), `analysis` (what it measured, as the file names it, "aerodynamics"; "" for none), `notes` (its findings'
 * words, in its order), `document` (the part it was run on, as the file names it; "" for none), and `geometry` and
 * `model` (the ids of the geometry and the model it was computed with; "" for none).
 */
export function readCfdNumbers(json) {
  if (!plainObject(json) || json.generator !== CFD_GENERATOR) return null;
  const findings = Array.isArray(json.findings) ? json.findings : [];
  return {
    outputs: measured(json.measurements?.outputs),
    conditions: measured(json.measurements?.conditions),
    analysis: typeof json.analysis === "string" ? json.analysis : "",
    notes: findings.filter((finding) => plainObject(finding) && typeof finding.message === "string" && finding.message).map((finding) => finding.message),
    document: typeof json.document === "string" ? json.document : "",
    geometry: typeof json.geometry === "string" ? json.geometry : "",
    model: typeof json.model === "string" ? json.model : "",
  };
}

// A number as the viewer writes one: as the file has it, its minus the real one.
const valueText = (value) => (typeof value === "number" ? String(value).replace(/^-/, "−") : value);

/** One of a result's outputs or conditions as the viewer writes it: its value and its units, "30 m/s". */
export const cfdMeasureText = ({ value, units }) => (units ? `${valueText(value)} ${units}` : valueText(value));

/** A result's row: its conditions, "30 m/s · 4 deg", or, with none, its name. */
export function cfdRowTitle(numbers, stem) {
  const words = (numbers?.conditions || []).map(cfdMeasureText);
  return words.length ? words.join(" · ") : stem;
}

// The part a result was run on, by name ("blended_wing_drone.step"); "" for none.
const cfdPartName = (numbers) => baseName(numbers?.document);

// The sweep a result is one of: its geometry and model, where its file names a geometry, else the part it was run on.
const cfdSweep = (numbers) => (numbers?.geometry ? `${numbers.geometry}\n${numbers.model}` : numbers?.document || "");

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const compareValue = (left, right) => (typeof left === "number" && typeof right === "number" ? left - right
  : typeof left === "number" ? -1 : typeof right === "number" ? 1 : collator.compare(left, right));

// The one order of a folder's results: by part (a result run on none last), then by sweep, then by its conditions' values, compared
// numerically, in the order the file lists them (the first first), then by name.
function compareCfdResults(left, right) {
  const [a, b] = [left.numbers?.document || "", right.numbers?.document || ""];
  if (a !== b) return !a ? 1 : !b ? -1 : collator.compare(cfdPartName(left.numbers), cfdPartName(right.numbers)) || collator.compare(a, b);
  const [c, d] = [cfdSweep(left.numbers), cfdSweep(right.numbers)];
  if (c !== d) return collator.compare(c, d);
  const [first, second] = [left.numbers?.conditions || [], right.numbers?.conditions || []];
  for (let at = 0; at < Math.min(first.length, second.length); at += 1) {
    const order = compareValue(first[at].value, second[at].value);
    if (order) return order;
  }
  return first.length - second.length || collator.compare(left.stem, right.stem);
}

/**
 * A folder's results as Runs lists them: in the one order (`compareCfdResults`), grouped by sweep (`cfdSweep`: the
 * geometry and model each was computed with, else the part it was run on), each group `{ key, document, part, results }`
 * (`key` its sweep, `part` its part's name). A folder of one sweep is one group.
 * @template {{ stem: string, numbers: ReturnType<typeof readCfdNumbers> }} T
 * @param {readonly T[]} results
 * @returns {{ key: string, document: string, part: string, results: T[] }[]}
 */
export function cfdResultGroups(results) {
  const groups = [];
  for (const result of [...results].sort(compareCfdResults)) {
    const key = cfdSweep(result.numbers);
    const last = groups.at(-1);
    if (last && last.key === key) last.results.push(result);
    else groups.push({ key, document: result.numbers?.document || "", part: cfdPartName(result.numbers), results: [result] });
  }
  return groups;
}
