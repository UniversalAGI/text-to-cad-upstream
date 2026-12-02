import { useLayoutEffect, useRef, useState } from "react";
import { Palette } from "lucide-react";
import { cn } from "@cad/ui/utils";
import { useI18n } from "@cad/ui/i18n";
import { DOCK_DIVIDER, DOCK_FOLD, DOCK_GLASS, DOCK_KEPT, chipClass } from "./dockChrome.js";
import { FEA_BOTTOM_LINE, footCentre, quickEditRow } from "./feaChrome.js";
import { fieldTitle, partAxis } from "./fea/fields.js";

// The gap kept between the pill and the view's sides.
const EDGE_PX = 12;

// No field: the part as it is shaped, uncoloured (Geometry).
export const NO_FIELD = "";

/** Folds `children` to no width while the dock is idle, unless `kept`. */
function Fold({ kept = false, children }) {
  return <span className={kept ? DOCK_KEPT : DOCK_FOLD}><span className="flex min-w-0 items-center overflow-hidden">{children}</span></span>;
}

/**
 * A field result's fields at the view's foot, as UniversalAGI's reservoir viewer's dock offers its fields (its
 * `viewer-dock.tsx`): one pill of chips, Geometry (no field, `NO_FIELD`) and each field the file holds, called by the
 * name the file gives it (`fieldTitle`) in capitals, in the file's order; after the field chosen, where it is a vector,
 * its parts (`parts`, `fieldParts`: its magnitude, then X, Y, Z); last, the colour bar, shown or hidden (`barShown`).
 * While the pointer is elsewhere the pill dims and folds to the chip chosen (and the part, where one is), and to the
 * colour bar's chip while the bar is hidden, so the way back is in sight. Nothing is named but what the file names.
 *
 * `value` is the field's attribute; `onField(attribute)`, `onPart(component)` (null, the magnitude),
 * `onBarShown(shown)`. Just above Quick Edit's bar, centred; its chips scroll sideways where the view is narrower.
 */
export function FieldDock({ fields, value, parts = [], part = null, onField, onPart, barShown = true, onBarShown }) {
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
  const choices = [{ attribute: NO_FIELD, label: t("fea.geometry") }, ...fields.map((field) => ({ attribute: field.attribute, label: fieldTitle({ ...field, component: null }) }))];
  const chosen = fields.find((field) => field.attribute === value);
  return (
    // The row spans the view so the pill can take its whole width; only the pill takes the pointer.
    <div ref={rowRef} className="pointer-events-none absolute z-20 flex justify-center"
      style={{ bottom: FEA_BOTTOM_LINE, left: span?.left ?? EDGE_PX, right: span?.right ?? EDGE_PX }}>
      <div role="region" aria-label={t("fea.resultField")} data-field-dock=""
        className="group/dock pointer-events-auto relative isolate flex h-8 min-w-0 max-w-full items-center px-1.5">
        <span aria-hidden="true" className={cn("absolute inset-0 -z-10 rounded-full", DOCK_GLASS)} />
        <div role="group" aria-label={t("fea.resultField")} className="flex min-w-0 items-center overflow-x-auto [scrollbar-width:none]">
          {choices.map(({ attribute, label }) => <Fold key={attribute} kept={attribute === value}>
            <button type="button" aria-pressed={attribute === value} onClick={() => onField(attribute)} title={label}
              className={cn(chipClass(attribute === value), attribute !== NO_FIELD && "uppercase")} data-field-chip={attribute}>{label}</button>
          </Fold>)}
        </div>
        {chosen && parts.length ? <>
          <Fold kept={part !== null}><span aria-hidden="true" className={DOCK_DIVIDER} /></Fold>
          <div role="group" aria-label={t("fea.fieldParts", { field: fieldTitle({ ...chosen, component: null }) })} className="flex shrink-0 items-center">
            {parts.map(({ component }) => <Fold key={component ?? "magnitude"} kept={part !== null && component === part}>
              <button type="button" aria-pressed={component === part} onClick={() => onPart(component)} className={chipClass(component === part)}
                data-field-part={component ?? "magnitude"}>{component === null ? t("fea.magnitude") : partAxis(component)}</button>
            </Fold>)}
          </div>
        </> : null}
        {chosen ? <>
          <Fold><span aria-hidden="true" className={DOCK_DIVIDER} /></Fold>
          <Fold kept={!barShown}>
            <button type="button" aria-pressed={barShown} onClick={() => onBarShown(!barShown)} className={chipClass(false)}
              title={t(barShown ? "fea.hideColourBar" : "fea.showColourBar")} data-field-dock-bar="">
              <Palette className="size-3.5" strokeWidth={2} aria-hidden="true" />{t("fea.colourBarChip")}
            </button>
          </Fold>
        </> : null}
      </div>
    </div>
  );
}
