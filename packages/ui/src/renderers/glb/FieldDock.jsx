import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@cad/ui/utils";
import { useI18n } from "@cad/ui/i18n";
import { DOCK_FOLD, DOCK_GLASS, DOCK_HAIRLINE, DOCK_KEPT, DOCK_SHAPE, capsuleClass, chipClass, nameClass, partClass, partsClass } from "./dockChrome.js";
import { FEA_BOTTOM_LINE, footCentre, quickEditRow } from "./feaChrome.js";
import { fieldTitle, partAxis } from "./fea/fields.js";

// The gap kept between the dock and the view's sides.
const EDGE_PX = 12;

// No field: the part as it is shaped, uncoloured (Geometry).
export const NO_FIELD = "";

/** Folds `children` to no width while the dock is idle, unless `kept`. */
function Fold({ kept = false, children }) {
  return <span className={kept ? DOCK_KEPT : DOCK_FOLD}><span className="flex min-w-0 items-center overflow-hidden">{children}</span></span>;
}

/**
 * A field result's fields at the view's foot, as UniversalAGI's reservoir viewer's dock offers its fields (its
 * `viewer-dock.tsx`): one dock of chips, Geometry (no field, `NO_FIELD`) and each field the file holds, called by the
 * name the file gives it (`fieldTitle`) as it writes it, in the file's order. A field with parts (a vector,
 * `readFieldResult`'s `parts`: its magnitude, then X, Y, Z) is one capsule: its name and, opening beside it as it is
 * chosen, a hairline and its parts, so the dock widens to them and never jumps. While the pointer is elsewhere the dock
 * dims and folds to the chip chosen, a capsule whole: its parts stay beside its name, the chosen one filled, as an X
 * alone would read as a close button. Nothing is named but what the file names.
 *
 * `value` is the field's attribute, `part` the axis of its part chosen; `onField(attribute)`, `onPart(axis)` (null, the
 * magnitude). Just above Quick Edit's bar, centred; its chips scroll sideways where the view is narrower.
 */
export function FieldDock({ fields, value, part = null, onField, onPart }) {
  const { t } = useI18n();
  const rowRef = useRef(null);
  const [span, setSpan] = useState(null);
  // Centred on Quick Edit's bar (`footCentre`), as far either side as the view leaves it: measured from the page.
  useLayoutEffect(() => {
    const host = rowRef.current?.parentElement;
    if (!host || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      const centre = footCentre(host);
      const width = host.clientWidth;
      if (centre === null || !(width > 0)) return setSpan(null);
      const reach = Math.max(0, Math.min(centre, width - centre) - EDGE_PX);
      setSpan({ left: Math.round(centre - reach), right: Math.round(width - centre - reach) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    const quickEdit = quickEditRow(host);
    if (quickEdit) observer.observe(quickEdit);
    return () => observer.disconnect();
  }, []);
  const choices = [{ attribute: NO_FIELD, label: t("fea.geometry"), parts: [] }, ...fields.map((field) => ({ attribute: field.attribute, label: fieldTitle(field), parts: field.parts }))];
  return (
    // The row spans the view so the dock can take its whole width; only the dock takes the pointer.
    <div ref={rowRef} className="pointer-events-none absolute z-20 flex justify-center"
      style={{ bottom: FEA_BOTTOM_LINE, left: span?.left ?? EDGE_PX, right: span?.right ?? EDGE_PX }}>
      <div role="region" aria-label={t("fea.resultField")} data-field-dock=""
        className="group/dock pointer-events-auto relative isolate flex h-8 min-w-0 max-w-full items-center px-1.5">
        <span aria-hidden="true" className={cn("absolute inset-0 -z-10", DOCK_SHAPE, DOCK_GLASS)} />
        <div role="group" aria-label={t("fea.resultField")} className="flex min-w-0 items-center overflow-x-auto [scrollbar-width:none]">
          {choices.map(({ attribute, label, parts }) => <Fold key={attribute} kept={attribute === value}>
            {parts.length > 1
              ? <span role="group" aria-label={t("fea.fieldParts", { field: label })} className={capsuleClass(attribute === value)}>
                <button type="button" aria-pressed={attribute === value} onClick={() => onField(attribute)} title={label}
                  className={nameClass(attribute === value)} data-field-chip={attribute}>{label}</button>
                <span className={partsClass(attribute === value)}>
                  <span className="flex min-w-0 items-center overflow-hidden pr-1">
                    <span aria-hidden="true" className={DOCK_HAIRLINE} />
                    {parts.map(({ axis }) => <button key={axis ?? "magnitude"} type="button" aria-pressed={axis === part} onClick={() => onPart(axis)}
                      className={partClass(axis === part)} data-field-part={axis ?? "magnitude"}>{axis === null ? t("fea.magnitude") : partAxis(axis)}</button>)}
                  </span>
                </span>
              </span>
              : <button type="button" aria-pressed={attribute === value} onClick={() => onField(attribute)} title={label}
                className={chipClass(attribute === value)} data-field-chip={attribute}>{label}</button>}
          </Fold>)}
        </div>
      </div>
    </div>
  );
}
