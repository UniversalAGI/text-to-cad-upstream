import { useI18n } from "@cad/ui/i18n";
import ToolPanel from "../kit/tools/ToolPanel.jsx";
import { controlRow } from "./fea/controlRow.jsx";

/**
 * A field result's section of the file sidebar, **Result**: the field it is coloured by, chosen from every field the
 * file holds (`fieldControl`, a stress result's What you see select), the colour bar under the model saying what the
 * colours mean. `onChange(attribute)` chooses one.
 *
 * @param {{ control: object, value: string, onChange(value: string): void }} props
 */
export default function FieldPanel({ control, value, onChange }) {
  const { t } = useI18n();
  return <ToolPanel id="result" title={t("fea.result")} label={t("fea.result")} fit="fixed" collapsible={false}>
    <div className="py-1.5" data-field-result="">{controlRow({ control, value, onChange, t })}</div>
  </ToolPanel>;
}
